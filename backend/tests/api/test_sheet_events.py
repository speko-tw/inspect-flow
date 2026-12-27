"""單頁「紀錄」：GET /inspection-tasks/{id}/events（SHT 端點 45）。

涵蓋 SHT-R52、SHT-AC58：只回這張單的事件、白名單摘要、權限與草稿
可見度、分頁、固定查詢數，以及真回應通過契約。
"""

from uuid import UUID, uuid4

from sqlalchemy import event, insert, select

from app.db.clock import utc_now
from app.db.engine import get_engine
from app.models import AuditLog
from app.schemas import inspection_sheet as wire
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _put, _result_world
from tests.api.test_sheets_open_core import _request
from tests.api.wire_time_guard import guard_clients


def _events(client, task_id, **params):
    response = client.get(
        f"/api/v1/inspection-tasks/{task_id}/events", params=params
    )
    return response


def _by_type(items):
    grouped: dict[str, list] = {}
    for row in items:
        grouped.setdefault(row["event_type"], []).append(row)
    return grouped


def test_events_cover_result_overwrite_bulk_na_and_deficiency_flow(
    db_session, make_client, monkeypatch, tmp_path
):
    world = guard_clients(_result_world(db_session, make_client))
    task_id = world["task_id"]
    point_a, point_b, point_c = (p.source_point_id for p in world["points"])
    # 首次填寫不記；第二次改判才有覆寫事件，且只列有變動的前一版欄位。
    first = _put(
        world, {"outcome": "PASS", "comment": "符合"}, point_id=point_a
    )
    assert first.status_code == 201, first.text
    changed = _put(
        world,
        {
            "outcome": "FAIL",
            "severity": "MINOR",
            "comment": "有缺",
            "expected_revision": 1,
        },
        point_id=point_a,
    )
    assert changed.status_code in (200, 201), changed.text
    # 草稿被批次不適用取代：件數留在事件裡。
    draft = world["field"].put(
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point_b}",
        json={"expected_version": None, "comment": "暫存"},
    )
    assert draft.status_code == 201, draft.text
    bulk = world["field"].post(
        f"/api/v1/inspection-tasks/{task_id}/results:bulk-na",
        json={
            "point_ids": [str(point_b), str(point_c)],
            "na_reason": "未施作",
        },
    )
    assert bulk.status_code == 200, bulk.text

    response = _events(world["admin"], task_id)
    assert response.status_code == 200, response.text
    page = wire.SheetEventPage.model_validate(response.json())
    grouped = _by_type(response.json()["items"])
    overwritten = grouped["inspection_result.overwritten"][0]["summary"]
    assert overwritten["point_id"] == str(point_a)
    assert overwritten["point_title"]
    assert overwritten["previous"]["outcome"] == "PASS"
    assert overwritten["previous"]["comment"] == "符合"
    assert "measurements" not in overwritten["previous"]
    assert overwritten["previous_by"]
    bulk_na = grouped["inspection_task.bulk_na"][0]["summary"]
    assert bulk_na == {"point_count": 2, "discarded_draft_count": 1}
    # 白名單：沒有原始 before／after、沒有帳號或使用者 id 欄。
    for row in response.json()["items"]:
        assert set(row) == {
            "id",
            "event_type",
            "occurred_at",
            "actor",
            "summary",
        }
        text = str(row["summary"])
        assert "recorded_by" not in text and "filled_by_me" not in text
    assert page.items[0].actor.name_zh
    stamps = [row["occurred_at"] for row in response.json()["items"]]
    assert stamps == sorted(stamps, reverse=True)


def test_events_include_deficiency_follow_up_and_exclude_other_sheets(
    db_session, make_client, monkeypatch, tmp_path
):
    world = guard_clients(_result_world(db_session, make_client))
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    task_id = str(task_id)
    point = world["points"][0].source_point_id
    registered = world["admin"].post(
        f"/api/v1/inspection-tasks/{task_id}/results/{point}/deficiencies",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "place_note": "東側第 2 跨",
            "description": "吊架鬆脫",
            "severity": "MODERATE",
        },
    )
    assert registered.status_code == 201, registered.text
    follow_up = world["admin"].post(
        _url(world, point),
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "method": "OTHER", "note": "施工中"},
    )
    assert follow_up.status_code == 201, follow_up.text
    # 另一張單的事件與沒有 task_id 的舊事件都不得出現。
    other = _planning_other_sheet_event(db_session, world)
    legacy = insert(AuditLog).values(
        id=uuid4(),
        created_at=utc_now(),
        created_by=world["admin_user"].id,
        actor_snapshot="舊事件",
        project_id=world["project"].id,
        task_id=None,
        event_type="inspection_task.renamed",
        entity_type="inspection_task",
        entity_id=UUID(task_id),
        before={"name": "a"},
        after={"name": "b"},
    )
    db_session.execute(legacy)
    db_session.commit()

    response = _events(world["admin"], task_id)
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert all(row["id"] != str(other) for row in items)
    assert "舊事件" not in str(items)
    grouped = _by_type(items)
    deficiency = grouped["inspection_result.deficiency_registered"][0]
    assert deficiency["summary"]["place_note"] == "東側第 2 跨"
    assert deficiency["summary"]["severity"] == "MODERATE"
    assert deficiency["summary"]["point_title"]
    follow = grouped["inspection_result.follow_up_registered"][0]["summary"]
    assert follow["state"] == "IMPROVING" and follow["method"] == "OTHER"
    assert "note" not in follow
    assert follow["photo_count"] == 0


def _planning_other_sheet_event(db_session, world):
    """直接補一筆屬於別張單的事件，驗證不外洩。"""
    other_task = uuid4()
    row_id = uuid4()
    db_session.execute(
        insert(AuditLog).values(
            id=row_id,
            created_at=utc_now(),
            created_by=world["admin_user"].id,
            actor_snapshot="別張單",
            project_id=world["project"].id,
            task_id=other_task,
            event_type="inspection_task.cancelled",
            entity_type="inspection_task",
            entity_id=other_task,
            before={"status": "PENDING"},
            after={"status": "CANCELLED", "cancellation_reason": "別單"},
        )
    )
    db_session.commit()
    return row_id


def test_events_permissions_and_draft_visibility(db_session, make_client):
    world = guard_clients(_planning_world(db_session, make_client))
    base = f"/api/v1/projects/{world['project'].id}"
    body = _request(world)
    body["mode"] = "DRAFT"
    created = world["admin"].post(
        base + "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    draft_id = created.json()["items"][0]["sheet"]["id"]
    live = world["admin"].post(
        base + "/inspection-tasks:create-batch",
        json={
            **_request(world),
            "mode": "DISPATCH",
            "rows": [
                {
                    **_request(world)["rows"][0],
                    "name": "DEMO 紀錄單",
                    "assignee_id": str(world["field_user"].id),
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    live_id = live.json()["items"][0]["sheet"]["id"]
    # 草稿單：工程師以上才讀得到，查核人員當作不存在。
    assert _events(world["admin"], draft_id).status_code == 200
    assert _events(world["field"], draft_id).status_code == 404
    # 查閱人員低於查核人員門檻；非成員不洩漏單是否存在。
    assert _events(world["reader"], live_id).status_code == 403
    assert _events(world["outsider"], live_id).status_code == 404
    assert _events(world["field"], live_id).status_code == 200
    assert _events(world["admin"], str(uuid4())).status_code == 404
    page = wire.SheetEventPage.model_validate(
        _events(world["field"], live_id).json()
    )
    assert {item.event_type for item in page.items} >= {
        "inspection_task.created",
        "inspection_task.dispatched",
    }


def test_events_page_with_cursor_and_fixed_query_count(
    db_session, make_client
):
    world = guard_clients(_result_world(db_session, make_client))
    task_id = world["task_id"]
    points = [p.source_point_id for p in world["points"]]
    for revision, outcome in enumerate(("FAIL", "PASS", "FAIL", "PASS")):
        body: dict[str, object] = {"outcome": outcome, "comment": outcome}
        if outcome == "FAIL":
            body["severity"] = "MINOR"
        if revision:
            body["expected_revision"] = revision
        assert _put(world, body, point_id=points[0]).status_code in (200, 201)
    everything = _events(world["admin"], task_id).json()["items"]
    walked, cursor = [], None
    while True:
        params = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        page = _events(world["admin"], task_id, **params).json()
        walked += page["items"]
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert [row["id"] for row in walked] == [row["id"] for row in everything]
    assert len(everything) >= 4
    garbage = _events(world["admin"], task_id, cursor="zzz")
    assert garbage.status_code == 422

    # 要掛在 API 實際使用的引擎上；掛錯引擎會抓到 0 筆，0 等於 0 照樣通過。
    engine = get_engine()

    def statements(limit):
        seen = []

        def record(conn, cursor_, statement, *rest):
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            assert (
                _events(world["admin"], task_id, limit=limit).status_code
                == 200
            )
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert seen, "沒有抓到任何 SQL：監聽的引擎不對"
        return len(seen)

    # 同一種事件的頁，列數變多、查詢數不變（沒有 N+1）。
    before = statements(100)
    for revision, outcome in enumerate(("FAIL", "PASS", "FAIL", "PASS"), 4):
        body: dict[str, object] = {"outcome": outcome, "comment": outcome}
        if outcome == "FAIL":
            body["severity"] = "MINOR"
        body["expected_revision"] = revision
        assert _put(world, body, point_id=points[0]).status_code in (200, 201)
    assert statements(100) == before


def test_cancel_and_restore_events_carry_the_sheet_id(db_session, make_client):
    """作廢與恢復事件寫入時帶 task_id，才會出現在單的紀錄裡。"""
    world = guard_clients(_planning_world(db_session, make_client))
    base = f"/api/v1/projects/{world['project'].id}"
    created = world["admin"].post(
        base + "/inspection-tasks:create-batch",
        json={
            **_request(world),
            "mode": "DISPATCH",
            "rows": [
                {
                    **_request(world)["rows"][0],
                    "assignee_id": str(world["field_user"].id),
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    task_id = created.json()["items"][0]["sheet"]["id"]
    sheet = f"/api/v1/inspection-tasks/{task_id}"
    assert (
        world["admin"]
        .post(sheet + ":cancel", json={"reason": "示範作廢"})
        .status_code
        == 200
    )
    assert world["admin"].post(sheet + ":restore").status_code == 200
    renamed = world["admin"].patch(
        sheet,
        json={
            "expected_row_version": world["admin"]
            .get(sheet)
            .json()["row_version"],
            "name": "DEMO 改名後",
        },
    )
    assert renamed.status_code == 200, renamed.text
    grouped = _by_type(_events(world["admin"], task_id).json()["items"])
    assert grouped["inspection_task.cancelled"][0]["summary"] == {
        "from_status": "PENDING",
        "reason": "示範作廢",
    }
    assert grouped["inspection_task.restored"][0]["summary"]["status"]
    changed = grouped["inspection_task.updated"][0]["summary"]["changed"]
    assert changed["name"]["to"] == "DEMO 改名後"
    rows = db_session.scalars(
        select(AuditLog).where(AuditLog.entity_id == UUID(task_id))
    ).all()
    assert rows and all(row.task_id == UUID(task_id) for row in rows)
