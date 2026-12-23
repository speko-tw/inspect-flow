"""專案公司真實 API：角色、差異保存、CAS、引用與交易（DOM-AC83）。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import func, select

from app.models import AuditLog
from app.services.companies import create_company, delete_company


def path(world):
    return f"/api/v1/projects/{world.project.id}/companies"


def put(world, items, revision=0, actor="admin"):
    return world.client(actor).put(
        path(world), json={"expected_revision": revision, "items": items}
    )


def relation(company, role="owner"):
    return {"role_key": role, "company_id": str(company.id)}


@pytest.mark.parametrize(
    "actor,read,write",
    [
        ("admin", 200, 200),
        ("manager", 200, 200),
        ("engineer", 200, 200),
        ("inspector", 200, 403),
        ("viewer", 200, 403),
        ("stranger", 403, 403),
        ("all_projects_mgr", 403, 403),
        ("people_mgr", 403, 403),
        ("template_mgr", 403, 403),
    ],
)
def test_project_company_gates(perm_world, actor, read, write):
    world = perm_world
    response = world.client(actor).get(path(world))
    assert response.status_code == read
    if read == 200:
        assert response.json()["items"] == []
        assert response.json()["revision"] == 0
    assert put(world, [], actor=actor).status_code == write
    response = world.client(actor).get(path(world) + "/candidates")
    assert response.status_code == write
    if write == 200:
        assert all(
            set(row) == {"id", "name", "is_active"}
            for row in response.json()["items"]
        )


def test_candidates_scope_and_server_revalidation(perm_world):
    world = perm_world
    own = create_company(world.db, name="DEMO 本人公司")
    other = create_company(world.db, name="DEMO 其他公司")
    disabled = create_company(world.db, name="DEMO 停用公司", is_active=False)
    world.user("engineer").company_id = own.id
    world.db.commit()
    endpoint = path(world) + "/candidates"
    rows = world.client("engineer").get(endpoint).json()["items"]
    assert {row["id"] for row in rows} == {str(own.id)}
    assert put(world, [relation(other)], actor="engineer").status_code == 422
    assert put(world, [relation(disabled)]).status_code == 422
    assert put(world, [relation(other)]).status_code == 200
    rows = world.client("engineer").get(endpoint).json()["items"]
    assert {row["id"] for row in rows} == {str(own.id), str(other.id)}
    assert (
        put(
            world,
            [relation(own), relation(other, "supervisor")],
            1,
            "engineer",
        ).status_code
        == 200
    )
    # 公司關係不授權任何非成員存取。
    assert world.client("stranger").get(path(world)).status_code == 403


def test_revision_noop_conflict_validation_and_clear(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 工程公司")
    world.db.commit()
    items = [relation(company), relation(company, "contractor")]
    response = put(world, items)
    assert response.status_code == 200, response.text
    assert response.json()["revision"] == 1
    assert put(world, items, 1).json()["revision"] == 1
    assert put(world, [], 0).status_code == 409
    assert put(world, [items[0], items[0]], 1).status_code == 422
    assert put(world, [relation(company, "unknown")], 1).status_code == 422
    assert put(world, [], 1).json()["revision"] == 2
    assert world.client("admin").get(path(world)).json()["items"] == []
    world.db.expire_all()
    events = world.db.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "project.updated",
            AuditLog.entity_id == world.project.id,
        )
    ).all()
    assert len(events) == 2
    assert events[0].before["company_revision"] == 0
    assert events[0].after["company_revision"] == 1
    assert len(events[0].after["companies"]) == 2


def test_retired_relation_preserved_but_cannot_copy_role(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 歷史公司")
    other = create_company(world.db, name="DEMO 新公司")
    world.db.commit()
    old = relation(company)
    assert put(world, [old]).status_code == 200
    world.db.refresh(company)
    assert company.has_ever_been_referenced
    company.is_active = False
    world.db.commit()
    assert put(world, [old], 1).json()["revision"] == 1
    assert (
        put(world, [old, relation(company, "designer")], 1).status_code == 422
    )
    assert (
        delete_company(world.db, company, confirmed_name=company.name)
        == "retired"
    )
    world.db.commit()
    response = put(world, [old, relation(other, "designer")], 1)
    assert response.status_code == 200, response.text
    historical = next(
        row for row in response.json()["items"] if row["role_key"] == "owner"
    )
    assert historical["company_deleted_at"] is not None
    assert historical["company_name"] == company.name
    assert response.json()["revision"] == 2


def test_audit_failure_rolls_back_all_changes(perm_world, monkeypatch):
    world = perm_world
    company = create_company(world.db, name="DEMO 回滾公司")
    world.db.commit()

    def fail(*args, **kwargs):
        raise RuntimeError("audit unavailable")

    monkeypatch.setattr(
        "app.services.project_companies.record_audit_event", fail
    )
    with pytest.raises(RuntimeError, match="audit unavailable"):
        put(world, [relation(company)])
    response = world.client("admin").get(path(world)).json()
    assert response["revision"] == 0
    assert response["items"] == []
    world.db.refresh(company)
    assert not company.has_ever_been_referenced


def test_two_simultaneous_puts_only_one_wins(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 競爭公司")
    # 兩位寫入者都必須能選這家公司，才能只驗證 revision 競爭。
    world.user("manager").company_id = company.id
    world.db.commit()
    endpoint = path(world)
    items = [relation(company)]
    clients = [world.client("admin"), world.client("manager")]
    barrier = Barrier(2)

    def submit(client):
        barrier.wait(timeout=10)
        return client.put(
            endpoint, json={"expected_revision": 0, "items": items}
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(submit, clients))
    assert sorted(statuses) == [200, 409]
    assert world.client("admin").get(endpoint).json()["revision"] == 1
    assert (
        world.db.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "project.updated",
                AuditLog.entity_id == world.project.id,
            )
        )
        == 1
    )


def test_delete_impact_counts_distinct_related_projects(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 被引用公司")
    world.db.commit()
    assert (
        put(
            world, [relation(company), relation(company, "designer")]
        ).status_code
        == 200
    )
    endpoint = f"/api/v1/projects/{world.other_project.id}/companies"
    response = world.client("admin").put(
        endpoint, json={"expected_revision": 0, "items": [relation(company)]}
    )
    assert response.status_code == 200
    response = world.client("people_mgr").get(
        f"/api/v1/companies/{company.id}/delete-impact"
    )
    assert response.status_code == 200
    assert response.json()["project_company_count"] == 2
    assert world.project.name not in response.text
    assert world.other_project.name not in response.text


@pytest.mark.parametrize(
    "change,status", [("is_admin", 422), ("is_active", 403)]
)
def test_service_rechecks_current_actor_state(perm_world, change, status):
    """鎖後不得沿用先前載入的管理員旗標或啟用狀態。"""
    from sqlalchemy import update

    from app.api.errors import APIError
    from app.models import User
    from app.services.project_companies import replace_company_set

    world = perm_world
    caller = world.user("engineer")
    caller.is_admin = True
    company = create_company(world.db, name="DEMO 非本人公司")
    world.db.commit()
    assert caller.is_admin
    # Core 更新刻意保留 identity map 中的舊值，模擬等待鎖期間被撤權。
    world.db.connection().execute(
        update(User).where(User.id == caller.id).values(**{change: False})
    )
    with pytest.raises(APIError) as error:
        replace_company_set(
            world.db,
            world.project.id,
            caller,
            expected_revision=0,
            items=[("owner", company.id)],
        )
    assert error.value.status_code == status


def test_r1_invalid_company_has_role_field(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 停用", is_active=False)
    world.db.commit()
    response = put(world, [relation(company, "designer")])
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"path": "/items/0/company_id", "code": "field.invalid"}
    ]


def test_r1_audit_keeps_company_name_after_rename(perm_world):
    world = perm_world
    company = create_company(world.db, name="DEMO 當時名稱")
    world.db.commit()
    assert put(world, [relation(company)]).status_code == 200
    company.name = "DEMO 日後改名"
    world.db.commit()
    event = world.db.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "project.updated",
            AuditLog.entity_id == world.project.id,
        )
    ).one()
    assert event.after["company_names"] == {"owner": "DEMO 當時名稱"}


@pytest.mark.parametrize("state,status", [("CLOSED", 200), ("ARCHIVED", 409)])
def test_r1_company_lifecycle(perm_world, state, status):
    world = perm_world
    world.project.lifecycle_state = state
    world.db.commit()
    response = put(world, [])
    assert response.status_code == status
    if status == 409:
        assert response.json()["error"]["code"] == "project.archived"


@pytest.mark.parametrize("state", ["ACTIVE", "CLOSED", "ARCHIVED"])
@pytest.mark.parametrize("actor", ["admin", "engineer", "viewer"])
def test_r1_summary_company_capability_survives_closed(
    perm_world, state, actor
):
    world = perm_world
    world.project.lifecycle_state = state
    world.db.commit()
    response = world.client(actor).get(
        f"/api/v1/projects/{world.project.id}/workflow-summary"
    )
    assert response.status_code == 200
    data = response.json()
    assert data["can_update_companies"] == (
        state != "ARCHIVED" and actor != "viewer"
    )
    if state != "ACTIVE":
        assert "project.update" not in data["viewer_permission_codes"]


def test_r2_422_lists_only_changed_roles(perm_world):
    """已保留的停用公司不得被標成不能選用，只標真的新增的角色。"""
    world = perm_world
    company = create_company(world.db, name="DEMO 歷史業主")
    world.db.commit()
    old = relation(company)
    assert put(world, [old]).status_code == 200
    world.db.refresh(company)
    company.is_active = False
    world.db.commit()
    response = put(
        world,
        [relation(company, "supervisor"), old, relation(company, "designer")],
        1,
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"path": "/items/0/company_id", "code": "field.invalid"},
        {"path": "/items/2/company_id", "code": "field.invalid"},
    ]
