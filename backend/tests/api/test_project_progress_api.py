"""IP-AC18、IP-AC19：專案進度清單與唯讀詳情契約。"""

import collections
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import event, select

from app.db.engine import get_engine
from app.models import InspectionTask, TaskInspectionItem
from tests.api.query_count import select_count
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_planning_query_counts import (
    _create_permission_test_project,
)
from tests.api.test_project_workflow_summary import _grant_permission


def _open_task(client, world, name):
    """用新核心開單 API 建單與需求快照。"""
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": name,
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO 系統"},
                    "checklist_id": str(world["item"].id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    return UUID(response.json()["items"][0]["sheet"]["id"])


def test_progress_filters_cursor_summary_and_detail(db_session, make_client):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    prefix = f"/api/v1/projects/{project_id}/inspection-tasks"
    statuses = (
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
        "COMPLETED",
        "CANCELLED",
        "PENDING",
        "PENDING",
    )
    identifiers = []
    for index in range(len(statuses)):
        identifiers.append(_open_task(admin, world, f"進度任務 {index}"))

    actor_id = world["admin_user"].id
    base_time = datetime(2026, 10, 1, tzinfo=UTC)
    for index, task_id in enumerate(identifiers):
        task = db_session.get(InspectionTask, task_id)
        assert task is not None
        task.status = statuses[index]
        if statuses[index] == "CANCELLED":
            task.cancelled_from_status = "PENDING"
            task.cancellation_reason = "停止查核"
            task.cancelled_at = base_time
            task.cancelled_by = actor_id
        created_minutes = (40, 1, 180, 240, 300, 400, 120)[index]
        dispatched_minutes = (None, 60, 30, 30, 10, 5, 15)[index]
        task.created_at = base_time + timedelta(minutes=created_minutes)
        task.dispatched_at = (
            None
            if dispatched_minutes is None
            else base_time + timedelta(minutes=dispatched_minutes)
        )
        if index in (2, 3):
            task.started_by = world["field_user"].id
            task.started_by_snapshot = {
                "name_zh": world["field_user"].name_zh,
                "source": "event_time",
            }
        if index == 3:
            task.completed_by = world["field_user_two"].id
            task.completed_by_snapshot = {
                "name_zh": "完成當下的歷史姓名",
                "name_source": "event_time",
            }
        if index in (1, 2, 5, 6):
            item = db_session.scalar(
                select(TaskInspectionItem).where(
                    TaskInspectionItem.task_id == task_id
                )
            )
            assert item is not None
            item.needs_reinspection = False
    db_session.commit()

    summary = admin.get(f"/api/v1/projects/{project_id}/workflow-summary")
    assert summary.status_code == 200, summary.text
    expected_counts = summary.json()["task_counts"]
    # 狀態晶片與概況計數同源；作廢單用 VOIDED 檢視。
    views = {
        "DRAFT": "DRAFT",
        "PENDING": "PENDING",
        "IN_PROGRESS": "IN_PROGRESS",
        "COMPLETED": "COMPLETED",
        "CANCELLED": "VOIDED",
    }
    for status, count in expected_counts.items():
        response = admin.get(prefix, params={"view": views[status]})
        assert response.status_code == 200, response.text
        assert len(response.json()["items"]) == count
    assert sum(expected_counts.values()) == len(identifiers)

    # R81：待填、進行中與草稿、已完成；同組依建立時間；作廢單不在主清單。
    expected = [
        identifiers[1],
        identifiers[6],
        identifiers[5],
        identifiers[0],
        identifiers[2],
        identifiers[3],
    ]
    first_page = admin.get(prefix, params={"limit": 2})
    assert first_page.status_code == 200, first_page.text
    assert [UUID(row["id"]) for row in first_page.json()["items"]] == (
        expected[:2]
    )
    seen = []
    cursor = None
    while True:
        params = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        response = admin.get(prefix, params=params)
        assert response.status_code == 200, response.text
        seen.extend(UUID(row["id"]) for row in response.json()["items"])
        cursor = response.json()["next_cursor"]
        if not cursor:
            break
        # cursor 綁定篩選條件，換條件拿舊 cursor 一律 422。
        mixed = admin.get(prefix, params={"view": "PENDING", "cursor": cursor})
        assert mixed.status_code == 422
    assert seen == expected
    for bad in ({"view": "BOGUS"}, {"status": "PENDING"}):
        invalid = admin.get(prefix, params=bad)
        assert invalid.status_code == 422
        assert invalid.json()["error"]["code"] == ("request.validation_failed")

    pending = admin.get(prefix, params={"view": "PENDING"}).json()["items"]
    assert [UUID(row["id"]) for row in pending] == [
        identifiers[1],
        identifiers[6],
        identifiers[5],
    ]

    _create_permission_test_project(
        world,
        db_session,
        project_code="PROGRESS-FOREIGN",
        role_id="inspector",
    )
    all_ids = {row["id"] for row in admin.get(prefix).json()["items"]}
    assert all_ids == {
        str(identifier)
        for index, identifier in enumerate(identifiers)
        if index != 4
    }

    archived_row = next(
        row for row in pending if row["id"] == str(identifiers[5])
    )
    assert "plan" not in archived_row
    assert archived_row["checklist"]["title"]
    assert archived_row["name"] == "進度任務 5"
    # 查核人員看不到草稿，草稿檢視是空的。
    assert (
        world["field"].get(prefix, params={"view": "DRAFT"}).json()["items"]
        == []
    )
    field_list = world["field"].get(prefix)
    assert field_list.status_code == 200
    assert all(row["status"] != "DRAFT" for row in field_list.json()["items"])
    assert len(field_list.json()["items"]) == len(identifiers) - 2

    _grant_permission(
        db_session, world, world["plain_user"], "inspection_task.read"
    )
    detail = world["plain"].get(f"/api/v1/inspection-tasks/{identifiers[3]}")
    assert detail.status_code == 200, detail.text
    assert "plan" not in detail.json()
    # 契約的 PersonRef 只有 id 與姓名；姓名是事件當時的快照。
    assert detail.json()["started_by_user"] == {
        "id": str(world["field_user"].id),
        "name_zh": world["field_user"].name_zh,
    }
    assert detail.json()["completed_by_user"] == {
        "id": str(world["field_user_two"].id),
        "name_zh": "完成當下的歷史姓名",
    }
    pending_detail = world["field"].get(
        f"/api/v1/inspection-tasks/{identifiers[1]}"
    )
    assert pending_detail.status_code == 200, pending_detail.text
    assert pending_detail.json()["started_by_user"] is None
    assert pending_detail.json()["completed_by_user"] is None
    assert (
        world["field"]
        .get(f"/api/v1/inspection-tasks/{identifiers[3]}")
        .status_code
        == 200
    )

    def statements_for(limit):
        statements = []

        def record(conn, cursor, statement, parameters, context, many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        engine = get_engine()
        event.listen(engine, "before_cursor_execute", record)
        try:
            response = admin.get(prefix, params={"limit": limit})
            assert response.status_code == 200, response.text
            assert len(response.json()["items"]) == min(limit, 6)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert statements
        return statements

    # 批次載入：同一種查詢在一頁內不會逐列重複（沒有 N+1）。某些查詢只在
    # 頁面含進行中或已完成的單時才會出現，所以不比總數，而比重複次數。
    for limit in (2, 6):
        counts = collections.Counter(statements_for(limit))
        assert max(counts.values()) <= 2, counts.most_common(2)


def test_completed_actor_fallback_is_batched(db_session, make_client):
    """舊任務沒有身分快照時批次取姓名，不隨任務數增加查詢。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    actors = (world["field_user"], world["field_user_two"])
    expected = {}
    for index in range(6):
        task_id = _open_task(admin, world, f"舊完成任務 {index}")
        actor = actors[index % len(actors)]
        task = db_session.get(InspectionTask, task_id)
        assert task is not None
        task.status = "COMPLETED"
        task.completed_by = actor.id
        task.completed_by_snapshot = None
        expected[str(task.id)] = {
            "id": str(actor.id),
            "name_zh": actor.name_zh,
        }
        db_session.commit()
    prefix = f"/api/v1/projects/{project_id}/inspection-tasks"

    # 清單的 Sheet 不帶完成者；單張詳情在沒有快照時回退讀目前姓名。
    def detail_actors(client):
        rows = {}
        for task_id in expected:
            response = client.get(f"/api/v1/inspection-tasks/{task_id}")
            assert response.status_code == 200, response.text
            rows[task_id] = response.json()["completed_by_user"]
        return rows

    assert detail_actors(admin) == expected
    reader = world["field_reader_user"]
    reader.is_external_collaborator = True
    db_session.commit()
    assert detail_actors(world["field_reader"]) == expected
    # 兩頁都有需查人員的舊任務，避免比較空批次與非空批次的固定差異。
    small_count, small_size = select_count(admin, prefix, limit=4)
    large_count, large_size = select_count(admin, prefix, limit=6)
    assert small_size == 4 and large_size == 6
    assert small_count > 0
    assert small_count == large_count
