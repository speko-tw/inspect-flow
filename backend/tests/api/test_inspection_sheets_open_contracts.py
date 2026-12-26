"""T8 共用契約、系統去重與不受冪等保留期限制的復原。"""

from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, select

from app.auth.dependencies import acting_as
from app.db.clock import utc_now
from app.models import (
    AuditLog,
    IdempotencyRequest,
    InspectionBatch,
    InspectionTask,
    ProjectMember,
    ProjectZone,
    TemplateCategory,
    TemplateSystem,
)
from tests.api.test_inspection_sheets_open import (
    _base,
    _open,
)
from tests.api.test_inspection_sheets_open import (
    world as world,
)
from tests.fixed_roles import create_project
from tests.sheet_fixtures import make_sheet_task


def test_system_library_duplicates_keep_code_and_source(world, db_session):
    """R05：跨分類同名仍只回LIBRARY，不能讓無代碼者蓋掉已設代碼。"""
    actor = world["admin_user"].id
    categories = [
        TemplateCategory(
            name=f"DEMO category {index}",
            created_by=actor,
            updated_by=actor,
        )
        for index in range(2)
    ]
    db_session.add_all(categories)
    db_session.flush()
    first, second = sorted([uuid4(), uuid4()])
    db_session.add_all(
        [
            TemplateSystem(
                id=first,
                category_id=categories[0].id,
                name="DEMO library",
                code="DEMO-CODE",
                created_by=actor,
                updated_by=actor,
            ),
            TemplateSystem(
                id=second,
                category_id=categories[1].id,
                name="demo LIBRARY",
                code=None,
                created_by=actor,
                updated_by=actor,
            ),
        ]
    )
    db_session.commit()
    response = world["admin"].get(_base(world) + "/inspection-systems")
    assert response.status_code == 200, response.text
    matches = [
        row
        for row in response.json()["items"]
        if row["name"].casefold() == "demo library"
    ]
    assert matches == [
        {
            "name": "DEMO library",
            "code": "DEMO-CODE",
            "source": "LIBRARY",
        }
    ]


def test_undo_survives_idempotency_cleanup_and_detects_missing_member(
    world,
    db_session,
):
    """R25：清掉可逾期冪等列後，永久created事件仍能核對全部原始成員。"""
    opened, _, _ = _open(world, 2)
    group = UUID(opened["creation_group_id"])
    db_session.execute(
        delete(IdempotencyRequest).where(
            IdempotencyRequest.resource_group_id == group,
        )
    )
    db_session.commit()
    path = _base(world) + "/inspection-tasks:undo-batch"
    response = world["admin"].post(
        path,
        json={"creation_group_id": str(group)},
    )
    assert response.status_code == 204, response.text
    assert not list(db_session.scalars(select(InspectionTask)))
    again = world["admin"].post(
        path,
        json={"creation_group_id": str(group)},
    )
    assert again.status_code == 204, again.text
    deleted = list(
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "inspection_task.deleted",
                AuditLog.before["creation_group_id"].as_string() == str(group),
            )
        )
    )
    assert len(deleted) == 2

    opened, _, _ = _open(world, 2)
    group = UUID(opened["creation_group_id"])
    missing = UUID(opened["items"][1]["sheet"]["id"])
    db_session.execute(
        delete(IdempotencyRequest).where(
            IdempotencyRequest.resource_group_id == group,
        )
    )
    db_session.delete(db_session.get(InspectionTask, missing))
    db_session.commit()
    rejected = world["admin"].post(
        path,
        json={"creation_group_id": str(group)},
    )
    assert rejected.status_code == 409, rejected.text
    assert rejected.json()["error"]["details"]["blocked"] == [
        {"task_id": str(missing), "reason": "MISSING"},
    ]
    db_session.expire_all()
    assert (
        db_session.get(
            InspectionTask,
            UUID(opened["items"][0]["sheet"]["id"]),
        )
        is not None
    )


@pytest.mark.parametrize(
    "count,status", [(0, 422), (1, 200), (50, 200), (51, 422)]
)
def test_dispatch_size_boundaries(world, db_session, count, status):
    """R24：50張同時成功，0/51在任何單改變前拒絕。"""
    opened, _, _ = _open(world, count if count in {1, 50} else 1)
    ids = [row["sheet"]["id"] for row in opened["items"]]
    requested = ids if count in {1, 50} else [str(uuid4())] * count
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:dispatch-batch",
        json={
            "task_ids": requested,
            "assignee_id": str(world["field_user"].id),
        },
    )
    assert response.status_code == status, response.text
    db_session.expire_all()
    tasks = list(db_session.scalars(select(InspectionTask)))
    assert len(tasks) == len(ids)
    assert {task.status for task in tasks} == (
        {"PENDING"} if status == 200 else {"DRAFT"}
    )
    if status == 200:
        assert len(response.json()["items"]) == count


def test_system_sources_latest_code_and_snapshot(world, db_session):
    """AC04：三種來源、代碼優先、最近使用、null、排序與單上快照獨立。"""
    actor = world["admin_user"].id
    opened, _, _ = _open(world, 2, system={"name": "DEMO fallback"})
    old, recent = [
        db_session.get(InspectionTask, UUID(row["sheet"]["id"]))
        for row in opened["items"]
    ]
    now = utc_now()
    with db_session.no_autoflush:
        old.system_code, old.created_at = "OLD", now - timedelta(days=2)
        recent.system_code, recent.created_at = (
            "RECENT",
            now - timedelta(days=1),
        )
        world["item"].default_system_name = "DEMO shared"
        world["item"].default_system_code = "PROJECT"
        world["item_two"].default_system_name = "DEMO project null"
        world["item_two"].default_system_code = None
    category = TemplateCategory(
        name="DEMO sources", created_by=actor, updated_by=actor
    )
    db_session.add(category)
    db_session.flush()
    libraries = [
        TemplateSystem(
            category_id=category.id,
            name=name,
            code=code,
            created_by=actor,
            updated_by=actor,
        )
        for name, code in [
            ("DEMO shared", "LIBRARY"),
            ("DEMO fallback", None),
            ("DEMO library null", None),
        ]
    ]
    db_session.add_all(libraries)
    db_session.commit()
    response = world["admin"].get(_base(world) + "/inspection-systems")
    assert response.status_code == 200, response.text
    rows = response.json()["items"]
    assert [row["name"].casefold() for row in rows] == sorted(
        row["name"].casefold() for row in rows
    )
    by_name = {row["name"]: row for row in rows}
    assert by_name["DEMO shared"] == {
        "name": "DEMO shared",
        "code": "LIBRARY",
        "source": "BOTH",
    }
    assert by_name["DEMO fallback"]["code"] == "RECENT"
    assert by_name["DEMO fallback"]["source"] == "BOTH"
    assert by_name["DEMO project null"]["source"] == "PROJECT"
    assert by_name["DEMO project null"]["code"] is None
    assert by_name["DEMO library null"]["source"] == "LIBRARY"
    assert by_name["DEMO library null"]["code"] is None
    created, _, _ = _open(world, system={"name": " demo SHARED "})
    sheet = created["items"][0]["sheet"]
    assert sheet["system"] == {"name": "DEMO shared", "code": "LIBRARY"}
    libraries[0].name, libraries[0].code = "DEMO renamed library", "RENAMED"
    db_session.commit()
    db_session.expire_all()
    saved = db_session.get(InspectionTask, UUID(sheet["id"]))
    assert (saved.system_name, saved.system_code) == ("DEMO shared", "LIBRARY")


def test_latest_empty_system_code_preserves_earlier_value(world, db_session):
    """最近單與檢查表未填代碼，不得沖掉較早使用值。"""
    opened, _, _ = _open(world, 2, system={"name": "DEMO fallback"})
    old, recent = [
        db_session.get(InspectionTask, UUID(row["sheet"]["id"]))
        for row in opened["items"]
    ]
    with db_session.no_autoflush:
        old.system_code = "EARLIER"
        old.created_at = utc_now() - timedelta(days=2)
        recent.system_code = None
        world["item"].default_system_name = "DEMO fallback"
        world["item"].default_system_code = None
    db_session.commit()
    rows = (
        world["admin"]
        .get(_base(world) + "/inspection-systems")
        .json()["items"]
    )
    assert (
        next(row for row in rows if row["name"] == "DEMO fallback")["code"]
        == "EARLIER"
    )
    created, _, _ = _open(world, system={"name": "DEMO fallback"})
    assert created["items"][0]["sheet"]["system"]["code"] == "EARLIER"


def _operations(world, batch, opened):
    """各端點採有效body，確保拒絕確實來自授權或生命週期守門。"""
    base = _base(world)
    return [
        ("GET", base + "/inspection-batches", None, False),
        ("POST", base + "/inspection-batches", {"name": "DEMO denied"}, True),
        (
            "PATCH",
            base + "/inspection-batches/" + batch["id"],
            {"name": "DEMO denied"},
            True,
        ),
        ("DELETE", base + "/inspection-batches/" + batch["id"], None, True),
        ("GET", base + "/inspection-systems", None, False),
        (
            "POST",
            base + "/inspection-tasks:check-duplicates",
            {"items": [{"name": "DEMO"}]},
            True,
        ),
        (
            "POST",
            base + "/inspection-tasks:dispatch-batch",
            {
                "task_ids": [opened["items"][0]["sheet"]["id"]],
                "assignee_id": str(world["field_user"].id),
            },
            True,
        ),
        (
            "POST",
            base + "/inspection-tasks:undo-batch",
            {"creation_group_id": opened["creation_group_id"]},
            True,
        ),
    ]


def test_all_endpoint_access_and_nonmember_hiding(
    world, db_session, make_client
):
    """A5：每個真實端點均驗401／404／403，讀取仍開放查閱角色。"""
    opened, _, _ = _open(world)
    batch = (
        world["admin"]
        .post(
            _base(world) + "/inspection-batches", json={"name": "DEMO guarded"}
        )
        .json()
    )
    anonymous = make_client()
    for method, path, body, write in _operations(world, batch, opened):
        kwargs = {"json": body} if body is not None else {}
        assert anonymous.request(method, path, **kwargs).status_code == 401
        assert (
            world["outsider"].request(method, path, **kwargs).status_code
            == 404
        )
        for role in ["reader", "field", "plain"]:
            response = world[role].request(method, path, **kwargs)
            assert response.status_code == (
                403 if write or role == "plain" else 200
            ), (role, method, path, response.text)
    db_session.expire_all()
    assert (
        db_session.get(
            InspectionTask, UUID(opened["items"][0]["sheet"]["id"])
        ).status
        == "DRAFT"
    )
    assert (
        db_session.get(InspectionBatch, UUID(batch["id"])).name
        == "DEMO guarded"
    )


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_every_write_rechecks_lifecycle_without_side_effects(
    world, db_session, state
):
    """既有生命週期守門涵蓋所有POST，包含查重；GET仍可讀。"""
    opened, _, _ = _open(world)
    batch = (
        world["admin"]
        .post(
            _base(world) + "/inspection-batches", json={"name": "DEMO guarded"}
        )
        .json()
    )
    world["project"].lifecycle_state = state
    if state == "ARCHIVED":
        world["project"].archived_at = utc_now()
    db_session.commit()
    before = len(list(db_session.scalars(select(AuditLog))))
    for method, path, body, write in _operations(world, batch, opened):
        kwargs = {"json": body} if body is not None else {}
        response = world["admin"].request(method, path, **kwargs)
        mutates = write
        assert response.status_code == (409 if mutates else 200), response.text
        if mutates:
            assert (
                response.json()["error"]["code"] == "project." + state.lower()
            )
    db_session.expire_all()
    assert len(list(db_session.scalars(select(AuditLog)))) == before
    assert (
        db_session.get(
            InspectionTask, UUID(opened["items"][0]["sheet"]["id"])
        ).status
        == "DRAFT"
    )
    assert (
        db_session.get(InspectionBatch, UUID(batch["id"])).name
        == "DEMO guarded"
    )


def test_shared_request_models_reject_extra_missing_and_null(
    world, db_session
):
    """真router接上T1模型，非schema-only；非法body不能留下任何列。"""
    base = _base(world)
    cases = [
        (base + "/inspection-batches", {"name": "DEMO", "extra": True}),
        (base + "/inspection-batches", {}),
        (base + "/inspection-batches", {"name": None}),
        (
            base + "/inspection-tasks:check-duplicates",
            {"items": [{"name": "DEMO", "extra": True}]},
        ),
        (
            base + "/inspection-tasks:check-duplicates",
            {"items": [{"name": None}]},
        ),
        (
            base + "/inspection-tasks:dispatch-batch",
            {"task_ids": [str(uuid4())]},
        ),
        (
            base + "/inspection-tasks:dispatch-batch",
            {"task_ids": [str(uuid4())], "assignee_id": None},
        ),
        (
            base + "/inspection-tasks:undo-batch",
            {"creation_group_id": str(uuid4()), "extra": True},
        ),
        (base + "/inspection-tasks:undo-batch", {"creation_group_id": None}),
    ]
    for path, body in cases:
        response = world["admin"].post(path, json=body)
        assert response.status_code == 422, response.text
        assert response.json()["error"]["fields"]
    assert not list(db_session.scalars(select(InspectionBatch)))
    assert not list(db_session.scalars(select(InspectionTask)))


def test_engineer_can_manage_and_dispatch_intake_with_canonical_quantity(
    world, db_session
):
    """工程師端到端派出，數量與日期用完整Sheet共用線上格式。"""
    member = db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == world["project"].id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    member.role = "engineer"
    db_session.commit()
    batch = world["field"].post(
        _base(world) + "/inspection-batches", json={"name": "DEMO engineer"}
    )
    assert batch.status_code == 201, batch.text
    opened, _, _ = _open(
        world,
        inspection_type="INTAKE",
        received_qty_unit="組",
        locations=[{"zone_id": None, "received_qty": "1.500"}],
        arrival_date="2026-12-25",
        batch_id=batch.json()["id"],
    )
    response = world["field"].post(
        _base(world) + "/inspection-tasks:dispatch-batch",
        json={
            "task_ids": [opened["items"][0]["sheet"]["id"]],
            "assignee_id": str(world["field_user"].id),
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["items"][0]["intake"]["received_qty"] == "1.5"
    assert (
        response.json()["items"][0]["intake"]["arrival_date"] == "2026-12-25"
    )


def test_foreign_resources_and_invalid_transition_are_atomic(
    world, db_session
):
    """有效外來UUID不可冒充本專案資源；一張非法派出整批不變。"""
    opened, _, _ = _open(world, 2)
    actor = world["admin_user"].id
    with acting_as(world["admin_user"]):
        foreign = create_project(
            db_session,
            project_code="DEMO-FOREIGN",
            name="DEMO foreign",
            client_name="示範公司",
            site_location="DEMO",
        )
    db_session.flush()
    audit = {"created_by": actor, "updated_by": actor}
    batch = InspectionBatch(
        project_id=foreign.id, name="DEMO foreign", **audit
    )
    zone = ProjectZone(project_id=foreign.id, name="DEMO foreign", **audit)
    task = make_sheet_task(
        project_id=foreign.id, status="DRAFT", name="DEMO foreign", **audit
    )
    db_session.add_all([batch, zone, task])
    db_session.commit()
    base = _base(world)
    for method in ["patch", "delete"]:
        kwargs = (
            {"json": {"name": "DEMO renamed"}} if method == "patch" else {}
        )
        response = getattr(world["admin"], method)(
            base + "/inspection-batches/" + str(batch.id), **kwargs
        )
        assert response.status_code == 404, response.text
    for identity in [zone.id, uuid4()]:
        response = world["admin"].post(
            base + "/inspection-tasks:check-duplicates",
            json={"items": [{"name": "DEMO", "zone_id": str(identity)}]},
        )
        assert response.status_code == 422, response.text
        assert response.json()["error"]["fields"] == [
            {
                "path": "/items/0/zone_id",
                "code": "inspection_task.invalid_zone",
            }
        ]
    own = opened["items"][0]["sheet"]["id"]
    pending = opened["items"][1]["sheet"]["id"]
    body = {"task_ids": [pending], "assignee_id": str(world["field_user"].id)}
    assert (
        world["admin"]
        .post(base + "/inspection-tasks:dispatch-batch", json=body)
        .status_code
        == 200
    )
    response = world["admin"].post(
        base + "/inspection-tasks:dispatch-batch",
        json={**body, "task_ids": [own, pending, str(task.id)]},
    )
    assert response.status_code == 409, response.text
    assert set(response.json()["error"]["details"]["task_ids"]) == {
        pending,
        str(task.id),
    }
    db_session.expire_all()
    assert db_session.get(InspectionTask, UUID(own)).status == "DRAFT"
    assert db_session.get(InspectionTask, UUID(pending)).status == "PENDING"
    assert db_session.get(InspectionTask, task.id).status == "DRAFT"
