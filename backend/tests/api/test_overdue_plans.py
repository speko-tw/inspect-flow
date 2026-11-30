"""#778：日期邊界、總覽白名單、稽核、權限及固定查詢數。"""

import json
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import delete, event, select

from app.models import (
    AuditLog,
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectMember,
    ProjectMemberRole,
    Role,
    RolePermission,
    UserModulePermission,
)
from app.services import admin_dashboard
from app.services.inspection_planning import derive_plan_status
from tests.api.test_admin_dashboard import _grant_task_read
from tests.api.test_inspection_planning_api import _planning_world

_PATH = "/api/v1/admin/dashboard/overdue-plans"


def _plan(db, world, name, deadline, states=(), archived=False):
    admin = world["admin_user"]
    plan = InspectionPlan(
        project_id=world["project"].id,
        name=name,
        planned_completion_date=deadline,
        status=derive_plan_status(states),
        is_archived=archived,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add(plan)
    db.flush()
    for state in states:
        db.add(
            InspectionTask(
                project_id=plan.project_id,
                plan_id=plan.id,
                name="任務",
                status=state,
                created_by=admin.id,
                updated_by=admin.id,
                cancelled_from_status="PENDING"
                if state == "CANCELLED"
                else None,
                cancellation_reason="取消" if state == "CANCELLED" else None,
            )
        )
    db.commit()
    return plan


def _taiwan_time(monkeypatch, value):
    monkeypatch.setattr(admin_dashboard, "utc_now", lambda: value)


def test_overdue_boundaries_states_and_projection(
    db_session, make_client, monkeypatch
):
    world = _planning_world(db_session, make_client)
    yesterday = date(2026, 11, 29)
    _taiwan_time(monkeypatch, datetime(2026, 11, 30, 15, 59, tzinfo=UTC))
    yesterday_plan = _plan(
        db_session,
        world,
        "昨天",
        yesterday,
        ("DRAFT", "PENDING", "COMPLETED", "CANCELLED"),
    )
    _plan(db_session, world, "今天", date(2026, 11, 30), ("PENDING",))
    _plan(db_session, world, "未來", date(2026, 12, 1), ("DRAFT",))
    empty_plan = _plan(db_session, world, "空計畫", yesterday)
    _plan(db_session, world, "未設日期", None, ("DRAFT",))
    _plan(db_session, world, "已完成", yesterday, ("COMPLETED", "CANCELLED"))
    _plan(db_session, world, "全取消", yesterday, ("CANCELLED",))
    _plan(db_session, world, "封存", yesterday, ("PENDING",), archived=True)
    _plan(db_session, world, "完成且未設日期", None, ("COMPLETED",))
    _plan(db_session, world, "取消且未設日期", None, ("CANCELLED",))
    _plan(db_session, world, "封存且未設日期", None, archived=True)
    response = world["admin"].get(_PATH)
    assert response.status_code == 200, response.text
    payload = response.json()
    contract_path = Path(__file__).resolve().parents[3] / (
        "frontend/src/admin/dashboard/fixtures/overdue-plans-contract.json"
    )
    expected = json.loads(contract_path.read_text())
    expected["items"][0]["plan_id"] = str(yesterday_plan.id)
    expected["items"][1]["plan_id"] = str(empty_plan.id)
    assert payload == expected
    assert payload["as_of_date"] == "2026-11-30"
    assert payload["overdue_count"] == 2
    assert payload["undated_count"] == 1
    assert {x["name"] for x in payload["items"]} == {"昨天", "空計畫"}
    row = next(x for x in payload["items"] if x["name"] == "昨天")
    assert set(row) == {
        "plan_id",
        "name",
        "planned_completion_date",
        "overdue_days",
        "unfinished_task_count",
        "reschedule_count",
    }
    assert row["overdue_days"] == 1
    assert row["unfinished_task_count"] == 2
    assert row["reschedule_count"] == 0
    _taiwan_time(monkeypatch, datetime(2026, 11, 30, 16, tzinfo=UTC))
    payload = world["admin"].get(_PATH).json()
    assert payload["as_of_date"] == "2026-12-01"
    assert payload["overdue_count"] == 3
    assert (
        next(x for x in payload["items"] if x["name"] == "今天")[
            "overdue_days"
        ]
        == 1
    )


def test_date_api_audit_noop_clear_and_archived(db_session, make_client):
    world = _planning_world(db_session, make_client)
    client = world["admin"]
    created = client.post(
        f"/api/v1/projects/{world['project'].id}/inspection-plans",
        json={"name": "日期", "planned_completion_date": "2026-11-28"},
    )
    assert created.status_code == 201, created.text
    plan_id = created.json()["id"]
    path = f"/api/v1/inspection-plans/{plan_id}"
    for value in ("2026-11-29", "2026-11-29", None, "2026-11-29"):
        response = client.patch(path, json={"planned_completion_date": value})
        assert response.status_code == 200, response.text
        assert response.json()["planned_completion_date"] == value
    events = db_session.scalars(
        select(AuditLog)
        .where(
            AuditLog.event_type == "inspection_plan.completion_date_changed"
        )
        .order_by(AuditLog.created_at, AuditLog.id)
    ).all()
    assert len(events) == 3
    assert events[0].before == {"planned_completion_date": "2026-11-28"}
    assert events[0].after == {"planned_completion_date": "2026-11-29"}
    assert events[1].after == {"planned_completion_date": None}
    assert events[2].before == {"planned_completion_date": None}
    assert all(x.created_by == world["admin_user"].id for x in events)
    assert all(x.project_id == world["project"].id for x in events)
    assert all(x.created_at.tzinfo is not None for x in events)
    assert client.patch(path, json={"name": "改名"}).status_code == 200
    assert client.get(path).json()["planned_completion_date"] == "2026-11-29"
    for body in (
        {},
        {"name": None},
        {"planned_completion_date": "bad"},
        {"planned_completion_date": 1795996800},
        {"planned_completion_date": "2026-11-30T00:00:00Z"},
    ):
        assert client.patch(path, json=body).status_code == 422
    assert (
        world["reader"]
        .patch(path, json={"planned_completion_date": None})
        .status_code
        == 403
    )
    assert client.get(_PATH).json()["items"][0]["reschedule_count"] == 3
    assert client.post(path + ":archive").status_code == 200
    assert (
        client.patch(
            path, json={"name": "禁止", "planned_completion_date": None}
        ).status_code
        == 409
    )
    assert client.get(path).json()["name"] == "改名"
    assert (
        len(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.event_type
                    == "inspection_plan.completion_date_changed"
                )
            ).all()
        )
        == 3
    )


def test_date_and_audit_rollback_together(
    db_session, make_client, monkeypatch
):
    world = _planning_world(db_session, make_client)
    plan = _plan(db_session, world, "原名", date(2026, 11, 28))
    from app.services import inspection_planning

    def fail(*args, **kwargs):
        raise RuntimeError("audit unavailable")

    monkeypatch.setattr(inspection_planning, "record_audit_event", fail)
    with pytest.raises(RuntimeError, match="audit unavailable"):
        world["admin"].patch(
            f"/api/v1/inspection-plans/{plan.id}",
            json={
                "name": "不應保留",
                "planned_completion_date": "2026-11-29",
            },
        )
    db_session.expire_all()
    assert db_session.get(InspectionPlan, plan.id).name == "原名"
    assert db_session.get(InspectionPlan, plan.id).planned_completion_date == (
        date(2026, 11, 28)
    )


def test_overdue_scopes_pagination_and_query_count(
    db_session, make_client, monkeypatch
):
    world = _planning_world(db_session, make_client)
    _taiwan_time(monkeypatch, datetime(2026, 11, 30, tzinfo=UTC))
    for index in range(12):
        _plan(
            db_session, world, f"計畫 {index}", date(2026, 11, 29), ("DRAFT",)
        )
    assert make_client().get(_PATH).status_code == 401
    assert world["reader"].get(_PATH).status_code == 403
    assert (
        world["admin"]
        .get(_PATH, params={"project_id": str(uuid4())})
        .status_code
        == 403
    )
    assert world["admin"].get(_PATH, params={"limit": 101}).status_code == 422
    assert (
        world["admin"].get(_PATH, params={"cursor": "bad"}).status_code == 422
    )
    _grant_task_read(db_session, world, world["plain_user"])
    assert world["plain"].get(_PATH).status_code == 403
    assert (
        world["plain"]
        .get(_PATH, params={"project_id": str(world["project"].id)})
        .status_code
        == 403
    )
    _grant_office(db_session, world, world["plain_user"])
    assert (
        world["plain"]
        .get(_PATH, params={"project_id": str(world["project"].id)})
        .status_code
        == 200
    )
    admin_id = world["admin_user"].id
    counts = []
    for size in (1, 12):
        statements = []

        def collect(
            conn, cursor, statement, params, context, many, output=statements
        ):
            if statement.lstrip().upper().startswith("SELECT"):
                output.append(statement)

        engine = db_session.get_bind()
        event.listen(engine, "before_cursor_execute", collect)
        try:
            payload = admin_dashboard.list_overdue_plans(
                db_session,
                user_id=admin_id,
                project_id=None,
                cursor=None,
                limit=size,
            )
        finally:
            event.remove(engine, "before_cursor_execute", collect)
        assert isinstance(payload["items"], list)
        assert len(payload["items"]) == size
        assert statements
        counts.append(len(statements))
    assert counts[0] == counts[1]
    seen = set()
    cursor = None
    while True:
        payload = (
            world["admin"]
            .get(
                _PATH,
                params={
                    "limit": 5,
                    **({"cursor": cursor} if cursor else {}),
                },
            )
            .json()
        )
        assert payload["overdue_count"] == 12
        ids = {row["plan_id"] for row in payload["items"]}
        assert not seen & ids
        seen |= ids
        cursor = payload["next_cursor"]
        if cursor is None:
            break
    assert len(seen) == 12
    db_session.execute(
        delete(UserModulePermission).where(
            UserModulePermission.user_id == world["plain_user"].id,
            UserModulePermission.permission_code == "inspection.use",
        )
    )
    grant = UserModulePermission(
        user_id=world["plain_user"].id,
        permission_code="all_project_progress.read",
        source="manual",
    )
    db_session.add(grant)
    db_session.commit()
    assert world["plain"].get(_PATH).status_code == 200
    db_session.delete(grant)
    db_session.commit()
    assert world["plain"].get(_PATH).status_code == 403


def _grant_office(db, world, user):
    """提供同專案內業操作，不變更任務草稿的既有讀取規則。"""
    role = db.scalar(
        select(Role).where(Role.name == f"Dashboard {user.username}")
    )
    assert role is not None
    role.permission_codes.append(RolePermission(code="inspection_plan.manage"))
    db.commit()


def test_overdue_cross_project_isolation(db_session, make_client, monkeypatch):
    world = _planning_world(db_session, make_client)
    _taiwan_time(monkeypatch, datetime(2026, 11, 30, tzinfo=UTC))
    admin_id = world["admin_user"].id
    second = Project(
        project_code="OVERDUE-SECOND",
        name="第二專案",
        client_name="業主",
        site_location="工地",
        created_by=admin_id,
        updated_by=admin_id,
    )
    db_session.add(second)
    db_session.commit()
    other = {**world, "project": second}
    first_plan = _plan(
        db_session, world, "第一", date(2026, 11, 29), ("DRAFT", "PENDING")
    )
    second_plan = _plan(
        db_session, other, "第二", date(2026, 11, 28), ("DRAFT",)
    )
    _plan(db_session, world, "第一無日期", None)
    _plan(db_session, other, "第二無日期", None)
    _plan(db_session, other, "第二無日期二", None)
    global_page = world["admin"].get(_PATH).json()
    assert global_page["overdue_count"] == 2
    assert global_page["undated_count"] == 3
    assert {x["plan_id"] for x in global_page["items"]} == {
        str(first_plan.id),
        str(second_plan.id),
    }
    _grant_task_read(db_session, world, world["plain_user"])
    _grant_office(db_session, world, world["plain_user"])
    for client in (world["admin"], world["plain"]):
        response = client.get(
            _PATH, params={"project_id": str(world["project"].id)}
        )
        assert response.status_code == 200, response.text
        page = response.json()
        assert page["overdue_count"] == 1
        assert page["undated_count"] == 1
        assert [x["plan_id"] for x in page["items"]] == [str(first_plan.id)]
        assert page["items"][0]["unfinished_task_count"] == 2
    assert (
        world["plain"]
        .get(_PATH, params={"project_id": str(second.id)})
        .status_code
        == 403
    )
    # 現場即使另有 read，沒有同專案內業操作仍不得讀草稿件數。
    _grant_task_read(db_session, world, world["field_user"])
    assert (
        world["field"]
        .get(_PATH, params={"project_id": str(world["project"].id)})
        .status_code
        == 403
    )
    assert world["plain"].get(_PATH).status_code == 403
    # 把內業操作移到另一專案，不能借用跨專案的內業資格。
    role = db_session.scalar(
        select(Role).where(
            Role.name == f"Dashboard {world['plain_user'].username}"
        )
    )
    assert role is not None
    role.permission_codes = [
        entry
        for entry in role.permission_codes
        if entry.code == "inspection_task.read"
    ]
    office_role = Role(
        name="Other project office",
        created_by=admin_id,
        updated_by=admin_id,
        permission_codes=[RolePermission(code="inspection_plan.manage")],
    )
    db_session.add(office_role)
    db_session.flush()
    db_session.add(
        ProjectMember(
            project_id=second.id,
            user_id=world["plain_user"].id,
            created_by=admin_id,
            updated_by=admin_id,
            role_assignments=[ProjectMemberRole(role_id=office_role.id)],
        )
    )
    db_session.commit()
    assert (
        world["plain"]
        .get(_PATH, params={"project_id": str(world["project"].id)})
        .status_code
        == 403
    )


def test_archived_plan_rejects_date_only_patch(db_session, make_client):
    world = _planning_world(db_session, make_client)
    plan = _plan(
        db_session, world, "封存日期", date(2026, 11, 29), archived=True
    )
    response = world["admin"].patch(
        f"/api/v1/inspection-plans/{plan.id}",
        json={"planned_completion_date": None},
    )
    assert response.status_code == 409, response.text
    db_session.refresh(plan)
    assert plan.planned_completion_date == date(2026, 11, 29)
    assert not db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_plan.completion_date_changed"
        )
    ).all()


def test_overdue_timezone_data_fallback(db_session, make_client, monkeypatch):
    world = _planning_world(db_session, make_client)
    _plan(db_session, world, "跨日", date(2026, 11, 30))
    _taiwan_time(monkeypatch, datetime(2026, 11, 30, 16, tzinfo=UTC))

    def missing_zone(name):
        raise admin_dashboard.ZoneInfoNotFoundError(name)

    monkeypatch.setattr(admin_dashboard, "ZoneInfo", missing_zone)
    response = world["admin"].get(_PATH)
    assert response.status_code == 200, response.text
    assert response.json()["as_of_date"] == "2026-12-01"
    assert response.json()["overdue_count"] == 1
