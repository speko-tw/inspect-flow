"""CMV-AC07、AC23、AC24：安全讀取、追溯及歷史結果分頁。"""

from uuid import UUID

from sqlalchemy import delete, select

from app.db.clock import utc_now
from app.models import (
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ProjectMemberRole,
    RolePermission,
    UserModulePermission,
)
from tests.api.test_results_write import _put, _result_world


def _read(world, *, office=False, client=None):
    prefix = "" if office else "/field"
    return (client or world["admin" if office else "field"]).get(
        f"/api/v1{prefix}/inspection-tasks/{world['task_id']}/results"
    )


def test_office_permission_safe_projection_and_snapshot_trace(
    db_session, make_client
):
    world = _result_world(db_session, make_client, multiple_items=True)
    assert _read(world, office=True, client=world["reader"]).status_code == 403
    role_id = db_session.scalar(
        select(ProjectMemberRole.role_id)
        .join(
            ProjectMember,
            ProjectMember.id == ProjectMemberRole.project_member_id,
        )
        .where(
            ProjectMember.project_id == world["project"].id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    db_session.add(
        RolePermission(role_id=role_id, code="inspection_result.read")
    )
    db_session.commit()
    created = _put(
        world,
        {
            "outcome": "FAIL",
            "severity": "SEVERE",
            "comment": "缺失",
        },
    )
    assert created.status_code == 201, created.text
    name = world["field_user"].name_zh
    world["field_user"].name_zh = "改名後"
    db_session.commit()
    field = _read(world)
    office = _read(world, office=True, client=world["field"])
    assert field.status_code == office.status_code == 200
    assert field.json()["has_defects"] is True
    assert len(field.json()["items"]) == len(office.json()["items"]) == 2
    assert [len(item["points"]) for item in field.json()["items"]] == [3, 1]
    assert field.json()["items"][1]["points"][0]["result"] is None
    assert office.json()["items"][1]["points"][0]["result"] is None
    answer = field.json()["items"][0]["points"][0]["result"]
    assert answer["recorded_by"] == {"name_zh": name, "is_me": True}
    assert set(answer) == {
        "point_id",
        "outcome",
        "severity",
        "comment",
        "na_reason",
        "measurements",
        "revision",
        "recorded_by",
        "updated_at",
    }
    extra = office.json()["items"][0]["points"][0]["result"]
    assert extra["follow_up"] == {"status": "OPEN", "count": 0, "latest": None}
    assert extra["voided_at"] is None
    row = db_session.scalar(select(InspectionResult))
    assert row.task_id == UUID(world["task_id"])
    assert row.task_inspection_item_id == world["task_item"].id
    assert row.snapshot_revision == world["snapshot"].revision
    assert world["task_item"].task_id == row.task_id
    task = db_session.get(InspectionTask, row.task_id)
    assert task.plan_id == UUID(world["plan_id"])
    assert task.project_id == row.project_id == world["project"].id
    assert row.recorded_by_snapshot["name_zh"] == name


def test_voided_results_are_separate_and_cursor_has_no_gaps(
    db_session, make_client
):
    world = _result_world(db_session, make_client, multiple_items=True)
    for index in range(3):
        assert _put(world, {"outcome": "PASS"}).status_code == 201
        row = db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.voided_at.is_(None)
            )
        )
        row.revision = index + 10
        row.voided_at = utc_now()
        row.void_reason = "STANDARD_CHANGED"
        db_session.commit()
    field = _read(world)
    assert field.status_code == 200
    assert all(
        point["result"] is None for point in field.json()["items"][0]["points"]
    )
    base = f"/api/v1/inspection-tasks/{world['task_id']}/voided-results"
    assert world["field"].get(base).status_code == 403
    assert len(field.json()["items"]) == 2
    assert all(
        point["result"] is None
        for item in field.json()["items"]
        for point in item["points"]
    )
    revisions, cursor = [], None
    while True:
        params = {"limit": 1}
        if cursor:
            params["cursor"] = cursor
        response = world["admin"].get(base, params=params)
        assert response.status_code == 200, response.text
        body = response.json()
        revisions += [row["revision"] for row in body["items"]]
        assert all(
            row["void_reason"] == "STANDARD_CHANGED" for row in body["items"]
        )
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert revisions == [10, 11, 12]
    assert (
        world["admin"].get(base, params={"cursor": "bad"}).status_code == 422
    )


def test_module_switch_and_external_writes_remain_closed(
    db_session, make_client
):
    world = _result_world(db_session, make_client)
    db_session.execute(
        delete(UserModulePermission).where(
            UserModulePermission.user_id == world["field_user"].id
        )
    )
    db_session.commit()
    assert _put(world, {"outcome": "PASS"}).status_code == 403
    assert _read(world).status_code == 403
    world["field_user_two"].is_external_collaborator = True
    db_session.commit()
    assert (
        _put(world, {"outcome": "PASS"}, client=world["field_two"]).status_code
        == 403
    )
    assert (
        _put(world, {"outcome": "PASS"}, client=world["admin"]).status_code
        == 201
    )


def test_legacy_completed_is_not_backfilled_or_changed(
    db_session, make_client
):
    world = _result_world(db_session, make_client)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    task.status = "COMPLETED"
    task.completed_at = utc_now()
    db_session.commit()
    before = task.updated_at
    for office in (False, True):
        read = _read(world, office=office)
        assert read.status_code == 200
        assert all(
            point["result"] is None
            for point in read.json()["items"][0]["points"]
        )
    db_session.refresh(task)
    assert task.status == "COMPLETED" and task.updated_at == before
    assert db_session.scalar(select(InspectionResult)) is None


def test_office_draft_snapshot_requires_task_read(db_session, make_client):
    """IP-R09：結果唯讀權不能繞過草稿 Task 的結構隱藏規則。"""
    world = _result_world(db_session, make_client)
    member_role = db_session.scalar(
        select(ProjectMemberRole.role_id)
        .join(ProjectMember)
        .where(
            ProjectMember.project_id == world["project"].id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    db_session.add(
        RolePermission(role_id=member_role, code="inspection_result.read")
    )
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    task.status = "DRAFT"
    db_session.commit()
    prefix = f"/api/v1/inspection-tasks/{task.id}"
    for endpoint in ("/results", "/voided-results"):
        hidden = world["field"].get(prefix + endpoint)
        assert hidden.status_code == 404, hidden.text
        assert hidden.json()["error"]["code"] == "resource.not_found"
        assert world["admin"].get(prefix + endpoint).status_code == 200
    db_session.add(
        RolePermission(role_id=member_role, code="inspection_task.read")
    )
    db_session.commit()
    for endpoint in ("/results", "/voided-results"):
        visible = world["field"].get(prefix + endpoint)
        assert visible.status_code == 200, visible.text
    assert _read(world).status_code == 404
