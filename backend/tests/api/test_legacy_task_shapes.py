"""主線舊畫面仍讀的欄位與參數（過渡，移除條件見暫存程式移除清單）。

舊現場頁（field/api.ts）逐欄驗證 `location`、`item_summary`、`items`；
舊進度頁與任務頁讀 `item_summary`、`items[].needs_reinspection`、
`current_snapshot.title`。新契約拿掉這些欄位時舊畫面整頁拒絕，所以保留。
"""

from uuid import uuid4

from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_sheets_open_core import _request
from tests.api.wire_time_guard import guard_clients


def _open(world, mode="DISPATCH"):
    base = f"/api/v1/projects/{world['project'].id}"
    body = _request(world)
    body["mode"] = mode
    row = {**body["rows"][0], "name": f"DEMO 舊畫面 {uuid4().hex[:6]}"}
    if mode == "DISPATCH":
        row["assignee_id"] = str(world["field_user"].id)
    body["rows"] = [row]
    created = world["admin"].post(
        base + "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    return created.json()["items"][0]["sheet"]


def _old_field_task(row):
    """對照 origin/main 的 isFieldTask。"""
    assert isinstance(row["id"], str) and isinstance(row["project_name"], str)
    assert row["status"] in {"PENDING", "IN_PROGRESS", "COMPLETED"}
    assert isinstance(row["dispatched_at"], str)
    location = row["location"]
    assert set(location) == {"zone_name", "location_text"}
    summary = row["item_summary"]
    assert set(summary) == {"first_title", "item_count"}
    assert isinstance(summary["item_count"], int)


def test_field_list_and_detail_keep_the_old_screen_shape(
    db_session, make_client
):
    world = guard_clients(_planning_world(db_session, make_client))
    sheet = _open(world)
    # 舊現場頁：limit=10，不帶新的 view／floor／q，只要未完成的單。
    page = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={"assigned_to_me": "true", "limit": 10},
    )
    assert page.status_code == 200, page.text
    rows = page.json()["items"]
    assert [row["id"] for row in rows] == [sheet["id"]]
    for row in rows:
        _old_field_task(row)
    assert rows[0]["item_summary"]["first_title"]
    assert rows[0]["item_summary"]["item_count"] == 1
    by_status = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={"assigned_to_me": "true", "limit": 10, "status": "PENDING"},
    )
    assert [row["id"] for row in by_status.json()["items"]] == [sheet["id"]]
    detail = world["field"].get(
        f"/api/v1/field/inspection-tasks/{sheet['id']}"
    )
    assert detail.status_code == 200, detail.text
    body = detail.json()
    _old_field_task({**body, "status": "PENDING"})
    assert body["cancellation_reason"] is None
    assert body["items"], "舊現場詳情要有 items"
    item = body["items"][0]
    assert isinstance(item["title"], str) and "inspection_points" in item
    point = item["inspection_points"][0]
    assert {
        "sequence",
        "title",
        "instruction",
        "text_standard",
        "numeric_standard",
        "measurement_fields",
        "evidence_requirements",
    } <= set(point)
    for field in point["measurement_fields"]:
        assert field["field_type"] in {"text", "number"}
        assert set(field) == {"id", "name", "field_type", "unit"}
    for need in point["evidence_requirements"]:
        assert set(need) == {
            "evidence_type",
            "required",
            "min_count",
            "max_count",
        }
    assert body["started_by"] is None


def test_old_completed_field_list_has_total_count(db_session, make_client):
    world = guard_clients(_planning_world(db_session, make_client))
    sheet = _open(world)
    world["field"].post(f"/api/v1/inspection-tasks/{sheet['id']}:start")
    page = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={
            "assigned_to_me": "true",
            "status": "COMPLETED",
            "completed_within_days": 14,
            "limit": 10,
        },
    )
    assert page.status_code == 200, page.text
    assert page.json()["items"] == []
    assert page.json()["total_count"] == 0
    in_progress = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={"status": "IN_PROGRESS", "limit": 10},
    )
    assert [r["id"] for r in in_progress.json()["items"]] == [sheet["id"]]


def test_project_list_and_task_detail_keep_the_old_office_shape(
    db_session, make_client
):
    world = guard_clients(_planning_world(db_session, make_client))
    sheet = _open(world)
    base = f"/api/v1/projects/{world['project'].id}/inspection-tasks"
    # 舊進度頁以 status 篩選，needs_reinspection=true 恆為空。
    pending = world["admin"].get(base, params={"status": "PENDING"})
    assert pending.status_code == 200, pending.text
    row = pending.json()["items"][0]
    assert row["id"] == sheet["id"]
    assert (
        row["item_summary"]["count"] == 1
        and row["item_summary"]["first_title"]
    )
    assert row["items"][0]["needs_reinspection"] is False
    assert row["items"][0]["current_snapshot"]["title"]
    assert row["inspection_level"] and "assignee_id" in row
    assert row["zone_id"] is None or isinstance(row["zone_id"], str)
    for key in (
        "cancellation_reason",
        "cancelled_from",
        "started_by",
        "completed_by",
        "completed_by_user",
        "updated_at",
    ):
        assert key in row
    recheck = world["admin"].get(base, params={"needs_reinspection": "true"})
    assert recheck.status_code == 200 and recheck.json()["items"] == []
    drafts = world["admin"].get(base, params={"status": "DRAFT"})
    assert drafts.json()["items"] == []
    detail = world["admin"].get(f"/api/v1/inspection-tasks/{sheet['id']}")
    full = detail.json()["items"][0]["current_snapshot"]
    assert full["inspection_points"], "任務頁要看到完整快照"
    dispatched = world["admin"].post(
        f"/api/v1/inspection-tasks/{_open(world, 'DRAFT')['id']}:dispatch",
        json={"assignee_id": str(world["field_user"].id)},
    )
    assert dispatched.status_code == 200, dispatched.text
    assert dispatched.json()["item_summary"]["count"] == 1
