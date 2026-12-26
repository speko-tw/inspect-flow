"""T8 對T6位置、數量與查重複狀態的真HTTP交接。"""

from uuid import UUID, uuid4

from sqlalchemy import func, select

from app.db.clock import utc_now
from app.models import IdempotencyRequest, InspectionTask, ProjectZone
from tests.api.test_inspection_sheets_open import (
    _base,
    _open,
)
from tests.api.test_inspection_sheets_open import (
    world as world,
)
from tests.api.test_sheets_open_core import _request


def test_core_quantity_and_location_boundaries_remain_atomic(
    world, db_session
):
    """A5：零負數、精度、單邊數量、位置重複／過量都不可留下單與冪等列。"""
    client = world["admin"]
    path = _base(world) + "/inspection-tasks:create-batch"
    for qty, unit in [
        ("0", "組"),
        ("-1", "組"),
        ("1.0001", "組"),
        ("1000000000", "組"),
        ("1", None),
        (None, "組"),
    ]:
        body = _request(world)
        body["rows"][0].update(
            inspection_type="INTAKE",
            received_qty_unit=unit,
            locations=[{"zone_id": None, "received_qty": qty}],
        )
        response = client.post(
            path, json=body, headers={"Idempotency-Key": str(uuid4())}
        )
        assert response.status_code == 422, response.text
    actor, project = world["admin_user"].id, world["project"].id
    whole = db_session.scalar(
        select(ProjectZone).where(
            ProjectZone.project_id == project, ProjectZone.kind == "WHOLE"
        )
    )
    if whole is None:
        whole = ProjectZone(
            project_id=project,
            name="跨區／整棟",
            kind="WHOLE",
            created_by=actor,
            updated_by=actor,
        )
        db_session.add(whole)
        db_session.commit()
    whole_id = str(whole.id)
    for kind, locations in [
        ("BUILD", [{"zone_id": None}]),
        ("TEST", [{"zone_id": whole_id}] * 2),
        ("TEST", [{"zone_id": None}] * 51),
    ]:
        body = _request(world)
        body["rows"][0].update(inspection_type=kind, locations=locations)
        response = client.post(
            path, json=body, headers={"Idempotency-Key": str(uuid4())}
        )
        assert response.status_code == 422, response.text
    assert (
        db_session.scalar(select(func.count()).select_from(InspectionTask))
        == 0
    )
    assert (
        db_session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 0
    )
    for kind in ["BUILD", "INTAKE", "TEST"]:
        body = _request(world)
        body["rows"][0].update(
            inspection_type=kind,
            locations=[{"zone_id": whole_id if kind == "BUILD" else None}],
        )
        response = client.post(
            path, json=body, headers={"Idempotency-Key": str(uuid4())}
        )
        assert response.status_code == 201, response.text
    oversized = _request(world)
    oversized["rows"] *= 200
    assert (
        client.post(
            path, json=oversized, headers={"Idempotency-Key": str(uuid4())}
        ).status_code
        == 422
    )
    assert (
        db_session.scalar(select(func.count()).select_from(InspectionTask))
        == 3
    )


def test_duplicate_query_includes_only_unfinished_states(world, db_session):
    """AC26：DRAFT/PENDING/IN_PROGRESS都提示，完成與作廢不提示且仍可開單。"""
    opened, _, _ = _open(world, 5, name="DEMO duplicate states")
    ids = [UUID(row["sheet"]["id"]) for row in opened["items"]]
    actor = world["admin_user"].id
    assignee = world["field_user"].id
    with db_session.no_autoflush:
        for identity, status in zip(
            ids,
            ["DRAFT", "PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
            strict=True,
        ):
            task = db_session.get(InspectionTask, identity)
            task.status = status
            if status == "PENDING":
                task.assignee_id = assignee
                task.dispatched_at, task.dispatched_by = utc_now(), actor
            elif status == "IN_PROGRESS":
                task.started_at, task.started_by = utc_now(), actor
            elif status == "CANCELLED":
                task.cancelled_from_status = "PENDING"
                task.assignee_id = assignee
                task.dispatched_at, task.dispatched_by = utc_now(), actor
                task.cancelled_at, task.cancelled_by = utc_now(), actor
                task.cancellation_reason = "DEMO"
    db_session.commit()
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:check-duplicates",
        json={"items": [{"name": " demo DUPLICATE states ", "zone_id": None}]},
    )
    assert response.status_code == 200, response.text
    matches = response.json()["items"][0]["matches"]
    assert {row["id"] for row in matches} == {
        str(identity) for identity in ids[:3]
    }
    pending = next(row for row in matches if row["id"] == str(ids[1]))
    assert pending["assignee_name"] == world["field_user"].name_zh
    assert all(row["created_at"].endswith("Z") for row in matches)
    _open(world, name="DEMO duplicate states")
