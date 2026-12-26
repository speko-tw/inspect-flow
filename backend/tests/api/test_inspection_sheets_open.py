"""T8 的真實 HTTP 契約與整批原子性（SHT-AC05、24～26）。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.db.clock import utc_now
from app.models import AuditLog, InspectionTask, ProjectZone, ResultDraft
from app.schemas.inspection_sheet import Sheet
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_sheets_open_core import _request


@pytest.fixture
def world(db_session, make_client):
    """各案例使用獨立專案及有效檢查表。"""
    return _planning_world(db_session, make_client)


def _base(world):
    return f"/api/v1/projects/{world['project'].id}"


def _open(world, count=1, **values):
    body = _request(world)
    body["rows"] = [{**body["rows"][0], **values} for _ in range(count)]
    key = {"Idempotency-Key": str(uuid4())}
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:create-batch", json=body, headers=key
    )
    assert response.status_code == 201, response.text
    return response.json(), body, key


def test_batch_crud_casefold_and_usage(world, db_session):
    """AC05：Unicode重名、改名引用同步、草稿與作廢也擋刪除。"""
    client, path = world["admin"], _base(world) + "/inspection-batches"
    assert client.get(path).json() == {"items": []}
    first = client.post(path, json={"name": " Straße "})
    assert first.status_code == 201, first.text
    batch = first.json()
    assert batch["name"] == "Straße" and batch["sheet_count"] == 0
    assert set(batch) == {"id", "name", "sheet_count"}
    conflict = client.post(path, json={"name": " STRASSE "})
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "inspection_batch.name_conflict"
    assert (
        client.patch(
            path + "/" + batch["id"], json={"name": "Straße"}
        ).status_code
        == 200
    )
    other = client.post(path, json={"name": "DEMO other"}).json()
    assert (
        client.patch(
            path + "/" + batch["id"], json={"name": other["name"]}
        ).status_code
        == 409
    )
    opened, _, _ = _open(world, batch_id=batch["id"])
    assert client.delete(path + "/" + batch["id"]).status_code == 409
    renamed = client.patch(
        path + "/" + batch["id"], json={"name": "DEMO renamed"}
    )
    assert renamed.status_code == 200 and renamed.json()["sheet_count"] == 1
    assert (
        next(
            row
            for row in client.get(path).json()["items"]
            if row["id"] == batch["id"]
        )["sheet_count"]
        == 1
    )
    assert world["reader"].get(path).json()["items"][1]["sheet_count"] == 0
    dispatched = client.post(
        _base(world) + "/inspection-tasks:dispatch-batch",
        json={
            "task_ids": [opened["items"][0]["sheet"]["id"]],
            "assignee_id": str(world["field_user"].id),
        },
    )
    assert dispatched.status_code == 200, dispatched.text
    assert dispatched.json()["items"][0]["batch"]["name"] == "DEMO renamed"
    task = db_session.get(
        InspectionTask, UUID(opened["items"][0]["sheet"]["id"])
    )
    db_session.refresh(task)
    with db_session.no_autoflush:
        task.status = "CANCELLED"
        task.cancelled_from_status = "PENDING"
        task.cancelled_at, task.cancelled_by = (
            utc_now(),
            world["admin_user"].id,
        )
        task.cancellation_reason = "DEMO"
    db_session.commit()
    assert client.delete(path + "/" + batch["id"]).status_code == 409
    assert client.delete(path + "/" + other["id"]).status_code == 204
    events = db_session.scalars(
        select(AuditLog.event_type).where(
            AuditLog.entity_id == UUID(other["id"])
        )
    ).all()
    assert set(events) == {
        "inspection_batch.created",
        "inspection_batch.deleted",
    }


@pytest.mark.parametrize(
    "name,status",
    [(" x ", 201), (" x" + "a" * 63 + " ", 201), ("  ", 422), ("a" * 65, 422)],
)
def test_batch_name_boundaries(world, name, status):
    """批次名稱在 trim 後限制一至六十四字。"""
    assert (
        world["admin"]
        .post(_base(world) + "/inspection-batches", json={"name": name})
        .status_code
        == status
    )


def test_cross_project_batch_and_role_boundaries(world):
    """不存在／跨專案識別皆404；現場與查閱角色不可寫標籤。"""
    path = _base(world) + "/inspection-batches"
    for method in ("patch", "delete"):
        kwargs = {"json": {"name": "DEMO"}} if method == "patch" else {}
        assert (
            getattr(world["admin"], method)(
                path + "/" + str(uuid4()), **kwargs
            ).status_code
            == 404
        )
    for role in ("reader", "field", "outsider"):
        assert world[role].post(path, json={"name": "DEMO"}).status_code in {
            403,
            404,
        }
    assert world["outsider"].get(path).status_code == 404


def test_duplicates_casefold_null_zone_remain_advisory(world, db_session):
    """AC26：含雙null位置與Unicode casefold；完成或作廢不列入。"""
    opened, _, _ = _open(world, 3, name=" Straße ")
    ids = [UUID(row["sheet"]["id"]) for row in opened["items"]]
    task = db_session.get(InspectionTask, ids[1])
    task.status = "COMPLETED"
    db_session.commit()
    actor = world["admin_user"].id
    different_zone = ProjectZone(
        project_id=world["project"].id,
        name="DEMO different",
        created_by=actor,
        updated_by=actor,
    )
    db_session.add(different_zone)
    db_session.commit()
    path = _base(world) + "/inspection-tasks:check-duplicates"
    response = world["admin"].post(
        path,
        json={
            "items": [
                {"name": " STRASSE ", "zone_id": None},
                {"name": "strasse", "zone_id": str(different_zone.id)},
            ]
        },
    )
    assert response.status_code == 200, response.text
    assert {row["id"] for row in response.json()["items"][0]["matches"]} == {
        str(ids[0]),
        str(ids[2]),
    }
    assert response.json()["items"][1]["matches"] == []
    assert response.json()["items"][0]["matches"][0]["created_at"].endswith(
        "Z"
    )
    _open(world, name="STRASSE")


@pytest.mark.parametrize(
    "count,status", [(0, 422), (1, 200), (50, 200), (51, 422)]
)
def test_duplicate_limits(world, count, status):
    """查重複一次接受一至五十組。"""
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:check-duplicates",
        json={"items": [{"name": "DEMO"}] * count},
    )
    assert response.status_code == status, response.text


def test_dispatch_atomic_validation_and_sheet_response(world, db_session):
    """AC24：任一缺失整組不派出，成功回完整Sheet及兩個事件。"""
    opened, _, _ = _open(world, 2)
    ids = [row["sheet"]["id"] for row in opened["items"]]
    path = _base(world) + "/inspection-tasks:dispatch-batch"
    bad = world["admin"].post(
        path,
        json={
            "task_ids": [*ids, str(uuid4())],
            "assignee_id": str(world["field_user"].id),
        },
    )
    assert bad.status_code == 409, bad.text
    assert len(bad.json()["error"]["details"]["task_ids"]) == 1
    db_session.expire_all()
    assert all(
        db_session.get(InspectionTask, UUID(identity)).status == "DRAFT"
        for identity in ids
    )
    response = world["admin"].post(
        path,
        json={"task_ids": ids, "assignee_id": str(world["field_user"].id)},
    )
    assert response.status_code == 200, response.text
    for sheet in response.json()["items"]:
        assert sheet["status"] == "PENDING" and sheet["row_version"] == 2
        assert sheet["dispatched_at"].endswith("Z")
        assert set(sheet) == set(Sheet.model_fields)
        assert set(sheet) == set(opened["items"][0]["sheet"]) | {
            "started_by_user"
        }
        assert sheet["started_by_user"] is None
        events = db_session.scalars(
            select(AuditLog).where(AuditLog.task_id == UUID(sheet["id"]))
        ).all()
        assert {entry.event_type for entry in events} == {
            "inspection_task.created",
            "inspection_task.dispatched",
            "inspection_task.assigned",
        }
    assert (
        world["admin"]
        .post(
            path,
            json={"task_ids": ids, "assignee_id": str(world["field_user"].id)},
        )
        .status_code
        == 409
    )


@pytest.mark.parametrize("kind", ["viewer", "inactive", "foreign", "pending"])
def test_invalid_assignee_never_dispatches(world, db_session, kind):
    """AC28：查閱、停用、跨專案與未啟用帳號均422且路徑明確。"""
    opened, _, _ = _open(world)
    person = world["reader_user"] if kind == "viewer" else world["field_user"]
    if kind == "inactive":
        person.is_active = False
    elif kind == "pending":
        person.account_activation = "pending_invitation"
    db_session.commit()
    assignee = uuid4() if kind == "foreign" else person.id
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:dispatch-batch",
        json={
            "task_ids": [opened["items"][0]["sheet"]["id"]],
            "assignee_id": str(assignee),
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"] == [
        {"path": "/assignee_id", "code": "inspection_task.invalid_assignee"}
    ]


def test_undo_deletes_complete_group_and_replay_is_gone(world, db_session):
    """AC25：混合草稿與待填全刪，復原重送204，原開單鍵仍409。"""
    opened, body, key = _open(world, 2)
    path = _base(world) + "/inspection-tasks"
    dispatched = world["admin"].post(
        path + ":dispatch-batch",
        json={
            "task_ids": [opened["items"][0]["sheet"]["id"]],
            "assignee_id": str(world["field_user"].id),
        },
    )
    assert dispatched.status_code == 200, dispatched.text
    undone = world["admin"].post(
        path + ":undo-batch",
        json={"creation_group_id": opened["creation_group_id"]},
    )
    assert undone.status_code == 204, undone.text
    for row in opened["items"]:
        assert db_session.get(InspectionTask, UUID(row["sheet"]["id"])) is None
        event = db_session.scalar(
            select(AuditLog).where(
                AuditLog.task_id == UUID(row["sheet"]["id"]),
                AuditLog.event_type == "inspection_task.deleted",
            )
        )
        assert event.before["via"] == "undo_batch"
    repeated = world["admin"].post(
        path + ":undo-batch",
        json={"creation_group_id": opened["creation_group_id"]},
    )
    assert repeated.status_code == 204, repeated.text
    replay = world["admin"].post(
        path + ":create-batch", json=body, headers=key
    )
    assert replay.status_code == 409, replay.text
    assert replay.json()["error"]["code"] == (
        "inspection_task.open_request_undone"
    )


@pytest.mark.parametrize(
    "kind", ["MISSING", "STARTED", "HAS_RECORD", "COMPLETED", "CANCELLED"]
)
def test_undo_blocked_preserves_whole_group(world, db_session, kind):
    """復原列出每張不合格原因，歷史草稿亦阻擋且優先於已開始。"""
    opened, _, _ = _open(world, 2)
    identity = UUID(opened["items"][1]["sheet"]["id"])
    task = db_session.get(InspectionTask, identity)
    if kind == "MISSING":
        db_session.delete(task)
    elif kind in {"STARTED", "HAS_RECORD"}:
        task.status = "IN_PROGRESS"
        if kind == "HAS_RECORD":
            db_session.add(
                ResultDraft(
                    project_id=task.project_id,
                    task_id=task.id,
                    source_point_id=uuid4(),
                    saved_by=world["admin_user"].id,
                    saved_by_snapshot={},
                    voided_at=utc_now(),
                    void_reason="STANDARD_CHANGED",
                    created_by=world["admin_user"].id,
                    updated_by=world["admin_user"].id,
                )
            )
    elif kind == "COMPLETED":
        task.status = "COMPLETED"
    else:
        with db_session.no_autoflush:
            task.status = "CANCELLED"
            task.cancelled_from_status = "PENDING"
            task.cancelled_at, task.cancelled_by = (
                utc_now(),
                world["admin_user"].id,
            )
            task.cancellation_reason = "DEMO"
    db_session.commit()
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:undo-batch",
        json={"creation_group_id": opened["creation_group_id"]},
    )
    assert response.status_code == 409, response.text
    assert response.json()["error"]["details"]["blocked"] == [
        {"task_id": str(identity), "reason": kind}
    ]
    db_session.expire_all()
    assert (
        db_session.get(
            InspectionTask, UUID(opened["items"][0]["sheet"]["id"])
        ).status
        == "DRAFT"
    )
