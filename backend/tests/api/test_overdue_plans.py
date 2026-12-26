"""SHT：逾期單的日期邊界、投影、隔離、分頁與固定查詢數。"""

from datetime import UTC, date, datetime
from typing import Any, cast

from sqlalchemy import event

from app.services import admin_dashboard, overdue_sheets
from tests.api.test_overdue_digest import World, _login

_PATH = "/api/v1/admin/dashboard/overdue-sheets"


def _items(payload: dict[str, object]) -> list[dict[str, Any]]:
    """先驗證投影集合形狀，再讓測試讀取明確的列欄位。"""
    rows = payload["items"]
    assert isinstance(rows, list)
    assert all(isinstance(row, dict) for row in rows)
    return cast(list[dict[str, Any]], rows)


def test_overdue_boundaries_states_and_projection(db_session, monkeypatch):
    """有日期仍須為待填或進行中；臺灣午夜才換日。"""
    world = World(db_session)
    due = date(2026, 11, 30)
    for name, state, deadline in (
        ("待填", "PENDING", due),
        ("進行", "IN_PROGRESS", due),
        ("草稿", "DRAFT", due),
        ("完成", "COMPLETED", due),
        ("取消", "CANCELLED", due),
        ("明天", "PENDING", date(2026, 12, 2)),
        ("無日期", "PENDING", None),
    ):
        world.sheet(name, deadline, tasks=[(state, None)])
    world.sheet("封存專案", due, tasks=[("PENDING", None)], archived=True)
    for stamp, expected in (
        (datetime(2026, 11, 30, 15, 59, tzinfo=UTC), set()),
        (datetime(2026, 11, 30, 16, 0, tzinfo=UTC), {"待填", "進行"}),
    ):
        monkeypatch.setattr(admin_dashboard, "utc_now", lambda s=stamp: s)
        payload = admin_dashboard.list_overdue_sheets(
            db_session,
            user_id=world.admin.id,
            project_id=None,
            cursor=None,
            limit=50,
        )
        assert {row["name"] for row in _items(payload)} == expected
        for row in _items(payload):
            assert set(row) == {
                "project_id",
                "project_name",
                "sheet_id",
                "name",
                "due_date",
                "overdue_days",
                "status",
                "assignee_name",
            }
            assert row["overdue_days"] == 1
            assert row["project_id"] == world.project.id
            assert row["assignee_name"] is None


def test_overdue_scopes_pagination_and_query_count(
    db_session, make_client, monkeypatch
):
    """同一路徑正向校準查詢探針，整頁不隨單數增加查詢。"""
    import pytest

    from app.api.errors import APIError

    world = World(db_session)
    outsider = world.user()
    assignee = world.user()
    assignee.name_zh = "示範負責人"
    for index in range(12):
        world.sheet(f"示範{index}", tasks=[("PENDING", assignee)])
    monkeypatch.setattr(
        admin_dashboard,
        "utc_now",
        lambda: datetime(2026, 12, 1, tzinfo=UTC),
    )
    assert make_client().get(_PATH).status_code == 401
    client = _login(db_session, make_client, world.admin)
    response = client.get(_PATH)
    assert response.status_code == 200, response.text
    assert len(response.json()["items"]) == 12
    assert client.get(_PATH, params={"limit": 101}).status_code == 422
    denied = _login(db_session, make_client, outsider)
    assert denied.get(_PATH).status_code == 403
    with pytest.raises(APIError) as failure:
        admin_dashboard.list_overdue_sheets(
            db_session,
            user_id=outsider.id,
            project_id=None,
            cursor=None,
            limit=50,
        )
    assert failure.value.status_code == 403
    counts = []
    statements = []

    def collect(connection, cursor, statement, params, context, many):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    actor_id = world.admin.id
    bind = db_session.get_bind()
    event.listen(bind, "before_cursor_execute", collect)
    try:
        for size in (1, 12):
            statements.clear()
            payload = admin_dashboard.list_overdue_sheets(
                db_session,
                user_id=actor_id,
                project_id=None,
                cursor=None,
                limit=size,
            )
            assert len(_items(payload)) == size
            assert statements
            assert all(
                item["assignee_name"] == "示範負責人"
                for item in _items(payload)
            )
            counts.append(len(statements))
        assert counts[0] == counts[1]
    finally:
        event.remove(bind, "before_cursor_execute", collect)
    cursor = None
    seen = set()
    while True:
        payload = admin_dashboard.list_overdue_sheets(
            db_session,
            user_id=world.admin.id,
            project_id=None,
            cursor=cursor,
            limit=5,
        )
        ids = {row["sheet_id"] for row in _items(payload)}
        assert not seen & ids
        seen |= ids
        cursor = payload["next_cursor"]
        assert cursor is None or isinstance(cursor, str)
        if cursor is None:
            break
    assert len(seen) == 12


def test_overdue_cross_project_isolation(db_session, monkeypatch):
    """指定專案不得包含另一專案的逾期單。"""
    world = World(db_session)
    first = world.sheet("第一專案", tasks=[("PENDING", None)])
    other = world.new_project("示範另一專案")
    world.sheet("第二專案", project=other, tasks=[("PENDING", None)])
    monkeypatch.setattr(
        admin_dashboard,
        "utc_now",
        lambda: datetime(2026, 12, 1, tzinfo=UTC),
    )
    payload = admin_dashboard.list_overdue_sheets(
        db_session,
        user_id=world.admin.id,
        project_id=world.project.id,
        cursor=None,
        limit=50,
    )
    assert [row["sheet_id"] for row in _items(payload)] == [first.id]


def test_overdue_timezone_data_fallback(monkeypatch):
    """精簡映像缺時區資料，仍以臺灣 UTC+8 判日。"""

    def missing_zone(name):
        raise overdue_sheets.ZoneInfoNotFoundError(name)

    monkeypatch.setattr(overdue_sheets, "ZoneInfo", missing_zone)
    assert overdue_sheets.taipei_today(
        datetime(2026, 11, 30, 16, tzinfo=UTC)
    ) == date(2026, 12, 1)


def test_permanent_summaries_use_sheets_without_plan(db_session):
    """保留統計與下一步讀新單，結案仍計、封存不計工作量。"""
    from sqlalchemy import select

    from app.models import User
    from app.services.project_workflow_summary import (
        get_project_workflow_summary,
    )
    from app.services.projects_console import _project_totals
    from tests.db.conftest import make_system_admin

    world = World(db_session)
    for user in db_session.scalars(select(User)):
        user.is_system = False
    make_system_admin(world.admin)
    world.sheet("待填", tasks=[("PENDING", None)])
    world.sheet("進行", tasks=[("IN_PROGRESS", None)])
    world.sheet("完成", tasks=[("COMPLETED", None)])
    world.sheet("草稿", tasks=[("DRAFT", None)])
    world.project.lifecycle_state = "CLOSED"
    db_session.commit()
    counts = admin_dashboard._task_counts(
        db_session, project_ids={world.project.id}
    )
    assert counts["pending_count"] == counts["in_progress_count"] == 1
    assert counts["completed_count"] == 1
    assert counts["completion_denominator_count"] == 3
    totals = _project_totals()
    row = (
        db_session.execute(
            select(totals).where(totals.c.project_id == world.project.id)
        )
        .mappings()
        .one()
    )
    assert row["pending_count"] == row["in_progress_count"] == 1
    assert row["undispatched_count"] == 1
    summary = get_project_workflow_summary(
        db_session, project_id=world.project.id
    )
    assert "plan_count" not in summary
    assert "create_plan" not in {
        step["code"] for step in summary["next_steps"]
    }
    assert summary["task_counts"]["PENDING"] == 1
    world.project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    counts = admin_dashboard._task_counts(
        db_session, project_ids={world.project.id}
    )
    assert counts["pending_count"] == counts["in_progress_count"] == 0
