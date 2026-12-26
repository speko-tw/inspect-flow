"""位置與批次的 HTTP 契約、權限、欄位錯誤（SHT-AC100～103）。"""

from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import (
    AuditLog,
    Project,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectMember,
    ProjectZone,
)
from app.services.project_zones import ensure_whole_zone
from tests.db.conftest import create_root_user_with_company, make_system_admin


@pytest.fixture
def world(db_session, make_client):
    """僅準備現行固定角色，不依賴已撤回的計畫權限。"""
    admin = create_root_user_with_company(db_session, "DEMO-ADMIN")
    make_system_admin(admin)
    project = Project(
        project_code="DEMO",
        name="示範工程",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.flush()
    whole = ensure_whole_zone(db_session, project.id)
    source = ProjectInspectionItem(
        project_id=project.id,
        title="示範檢查表",
        instruction="示範說明",
        sequence=1,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(source)
    db_session.flush()
    db_session.add(
        ProjectInspectionPoint(
            project_inspection_item_id=source.id,
            title="示範檢查點",
            instruction="示範說明",
            sequence=1,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    clients = {}
    for role in ("admin", "engineer", "inspector", "viewer", "outsider"):
        person = (
            admin
            if role == "admin"
            else create_root_user_with_company(db_session, f"DEMO-{role}")
        )
        if role not in {"admin", "outsider"}:
            db_session.add(
                ProjectMember(
                    project_id=project.id,
                    user_id=person.id,
                    role=role,
                    created_by=admin.id,
                    updated_by=admin.id,
                )
            )
        _, token = create_session(db_session, person)
        client = make_client()
        client.cookies.set(SESSION_COOKIE_NAME, token)
        clients[role] = client
    db_session.commit()
    return clients, f"/api/v1/projects/{project.id}", whole.id, source.id


def test_whole_list_and_protection(world):
    """內建排首、選填樓層不推測；保護錯誤均為409。"""
    clients, base, whole, _ = world
    client = clients["engineer"]
    zone = client.post(base + "/zones", json={"name": "1F 示範位置"})
    assert zone.status_code == 201, zone.text
    assert zone.json()["floor"] is None
    expected = {"id", "name", "floor", "kind", "is_active", "sheet_count"}
    assert set(zone.json()) == expected
    listing = client.get(base + "/zones")
    assert listing.status_code == 200, listing.text
    assert listing.json()["items"][0]["kind"] == "WHOLE"
    assert all(set(item) == expected for item in listing.json()["items"])
    for body in ({"name": "DEMO"}, {"is_active": False}):
        protected = client.patch(base + f"/zones/{whole}", json=body)
        assert protected.status_code == 409, protected.text
        assert protected.json()["error"]["code"] == "project_zone.protected"
    protected = client.delete(base + f"/zones/{whole}")
    assert protected.status_code == 409
    assert protected.json()["error"]["code"] == "project_zone.protected"


def test_bulk_errors_limits_and_permissions(world, db_session):
    """逐列重名定位，100成功101拒絕；低角色不能寫。"""
    clients, base, _, _ = world
    url = base + "/zones:batch-create"
    client = clients["engineer"]
    response = client.post(
        url,
        json={
            "rows": [
                {"name": "DEMO"},
                {"name": " demo "},
                {"name": "跨區／整棟"},
            ]
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"] == [
        {"path": "/rows/0/name", "code": "project_zone.name_conflict"},
        {"path": "/rows/1/name", "code": "project_zone.name_conflict"},
        {"path": "/rows/2/name", "code": "project_zone.name_conflict"},
    ]
    assert (
        db_session.scalar(select(func.count()).select_from(ProjectZone)) == 1
    )
    response = client.post(
        url,
        json={
            "rows": [{"name": f"DEMO {i}", "floor": "F"} for i in range(100)]
        },
    )
    assert response.status_code == 201, response.text
    assert len(response.json()["items"]) == 100
    for rows in (
        [],
        [{"name": f"NEXT {i}"} for i in range(101)],
        [{"name": "DEMO NEW"}, {"name": " demo 1 "}],
    ):
        response = client.post(url, json={"rows": rows})
        assert response.status_code == 422, response.text
    for role in ("viewer", "inspector", "outsider"):
        response = clients[role].post(url, json={"rows": [{"name": "DENY"}]})
        assert response.status_code == 403, response.text
    assert (
        db_session.scalar(select(func.count()).select_from(ProjectZone)) == 101
    )


def test_active_visibility_counts_and_batch_rules(world, db_session):
    """草稿張數對低角色隱藏；停用拒絕新單、保留既有單與引用張數。"""
    clients, base, _, source = world
    client = clients["engineer"]
    zone = client.post(base + "/zones", json={"name": "DEMO Z"}).json()
    batch = client.post(
        base + "/inspection-batches", json={"name": " DEMO B "}
    )
    assert batch.status_code == 201, batch.text
    batch_id = batch.json()["id"]
    duplicate = client.post(
        base + "/inspection-batches", json={"name": "demo b"}
    )
    assert duplicate.status_code == 409, duplicate.text
    assert (
        duplicate.json()["error"]["code"] == "inspection_batch.name_conflict"
    )
    body = {
        "mode": "DRAFT",
        "rows": [
            {
                "name": "示範查驗單",
                "inspection_type": "TEST",
                "system": {"name": "示範系統"},
                "checklist_id": str(source),
                "locations": [{"zone_id": zone["id"]}],
                "batch_id": batch_id,
            }
        ],
    }

    def open_sheet():
        return client.post(
            base + "/inspection-tasks:create-batch",
            json=body,
            headers={"Idempotency-Key": str(uuid4())},
        )

    opened = open_sheet()
    assert opened.status_code == 201, opened.text
    for role, expected in (("engineer", 1), ("viewer", 0), ("inspector", 0)):
        listing = clients[role].get(base + "/zones")
        assert listing.status_code == 200, listing.text
        assert (
            next(
                row
                for row in listing.json()["items"]
                if row["id"] == zone["id"]
            )["sheet_count"]
            == expected
        )
        listing = clients[role].get(base + "/inspection-batches")
        assert listing.status_code == 200, listing.text
        assert listing.json()["items"][0]["sheet_count"] == expected
    changed = client.patch(
        base + f"/zones/{zone['id']}",
        json={
            "name": "DEMO new",
            "floor": "2F",
            "is_active": False,
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["sheet_count"] == 1
    assert len(client.get(base + "/zones").json()["items"]) == 1
    assert (
        len(client.get(base + "/zones?include_inactive=true").json()["items"])
        == 2
    )
    failed = open_sheet()
    assert failed.status_code == 422, failed.text
    deleted = client.delete(base + f"/zones/{zone['id']}")
    assert deleted.status_code == 409, deleted.text
    assert deleted.json()["error"] == {
        "code": "project_zone.in_use",
        "details": {"sheet_count": 1},
    }
    assert (
        client.patch(
            base + f"/zones/{zone['id']}",
            json={
                "is_active": True,
                "floor": None,
            },
        ).status_code
        == 200
    )
    assert open_sheet().status_code == 201
    deleted = client.delete(base + f"/inspection-batches/{batch_id}")
    assert deleted.status_code == 409, deleted.text
    assert deleted.json()["error"]["code"] == "inspection_batch.in_use"
    changed = client.patch(
        base + f"/inspection-batches/{batch_id}", json={"name": "NEXT"}
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["sheet_count"] == 2
    unused = client.post(base + "/zones", json={"name": "UNUSED"}).json()
    assert client.delete(base + f"/zones/{unused['id']}").status_code == 204
    unused = client.post(
        base + "/inspection-batches", json={"name": "UNUSED"}
    ).json()
    assert (
        client.delete(base + f"/inspection-batches/{unused['id']}").status_code
        == 204
    )
    events = set(db_session.scalars(select(AuditLog.event_type)))
    assert {
        "project_zone.active_changed",
        "project_zone.updated",
        "project_zone.deleted",
        "inspection_batch.created",
        "inspection_batch.updated",
        "inspection_batch.deleted",
    } <= events


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": None},
        {"is_active": None},
        {"is_active": "false"},
        {"floor": "F" * 33},
    ],
)
def test_patch_field_validation(world, body):
    """缺欄位、非法null、布林字串、樓層超長皆不得修改位置。"""
    clients, base, whole, _ = world
    response = clients["engineer"].patch(base + f"/zones/{whole}", json=body)
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("failures", [2, 3])
def test_zone_busy_retries_without_partial_write(
    world, db_session, monkeypatch, failures
):
    """SHT-R50：短暫 busy 重試成功；耗盡回 503 且沒有部分位置。"""
    from sqlalchemy.exc import OperationalError

    from app.api.v1 import project_zones as routes

    clients, base, _, _ = world
    original = routes.create_project_zone
    calls = []

    def create(db, **kwargs):
        calls.append(kwargs["name"])
        if len(calls) <= failures:
            raise OperationalError("DEMO", {}, Exception("database is locked"))
        return original(db, **kwargs)

    monkeypatch.setattr(routes, "create_project_zone", create)
    response = clients["engineer"].post(
        base + "/zones", json={"name": "DEMO retry"}
    )
    assert len(calls) == 3
    assert response.status_code == (201 if failures == 2 else 503)
    if failures == 3:
        assert response.json()["error"]["code"] == "server.busy"
    assert db_session.scalar(
        select(func.count()).select_from(ProjectZone).where(
            ProjectZone.name == "DEMO retry"
        )
    ) == (1 if failures == 2 else 0)
