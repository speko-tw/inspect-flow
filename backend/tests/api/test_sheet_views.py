"""查驗單清單、單張、統計、概況與現場清單的真回應契約與可見範圍。

涵蓋 SHT-R58、R80～R85、R88、R105 與 AC80～AC87、AC97、AC104、AC105。
每支端點的回應都用同一份契約模型驗證，形狀不符直接失敗。
"""

from datetime import date, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select, update

from app.db.clock import utc_now
from app.db.engine import get_engine
from app.models import (
    DeficiencyFollowUp,
    InspectionResult,
    InspectionTask,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.schemas import inspection_sheet as wire
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_sheets_open_core import _request
from tests.api.wire_time_guard import guard_clients


@pytest.fixture
def world(db_session, make_client):
    # 每個回應都過時間格式守門（API-R09）。
    return guard_clients(_planning_world(db_session, make_client))


def _base(world):
    return f"/api/v1/projects/{world['project'].id}"


def _open(world, count=1, mode="DISPATCH", **values):
    body = _request(world)
    body["mode"] = mode
    if mode == "DISPATCH":
        values.setdefault("assignee_id", str(world["field_user"].id))
    name = values.pop("name", "DEMO sheet")
    body["rows"] = [
        {**body["rows"][0], "name": f"{name} {i}", **values}
        for i in range(count)
    ]
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    return [row["sheet"]["id"] for row in response.json()["items"]]


def _set(db, task_id, **columns):
    db.execute(
        update(InspectionTask)
        .where(InspectionTask.id == UUID(task_id))
        .values(**columns)
    )
    db.commit()


def _listed(world, client="admin", **params):
    response = world[client].get(
        _base(world) + "/inspection-tasks", params=params
    )
    assert response.status_code == 200, response.text
    page = wire.SheetPage.model_validate(response.json())
    return response.json(), page


def _all(world, client="admin", **params):
    """帶同樣條件載入全部頁，回傳單的 id 清單。"""
    ids, cursor = [], None
    while True:
        query = {**params, "limit": 2}
        if cursor:
            query["cursor"] = cursor
        body, _ = _listed(world, client, **query)
        ids += [row["id"] for row in body["items"]]
        cursor = body["next_cursor"]
        if not cursor:
            return ids


def _stats(world, client="admin", **params):
    response = world[client].get(
        _base(world) + "/inspection-task-stats", params=params
    )
    assert response.status_code == 200, response.text
    wire.SheetStats.model_validate(response.json())
    return response.json()


def _make_zone(world, name="DEMO 3F", floor="3F"):
    response = world["admin"].post(
        _base(world) + "/zones", json={"name": name, "floor": floor}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _complete_with_deficiency(db, world, task_id, *, states=()):
    """把單直接標成已完成，並建立一筆有效不符合與缺失；`states` 是改善紀錄。"""
    task = db.get(InspectionTask, UUID(task_id))
    item = db.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    snapshot = db.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    point = db.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == snapshot.id
        )
    )
    admin = world["admin_user"]
    who = {"name_zh": "DEMO", "user_id": str(admin.id)}
    result = InspectionResult(
        project_id=task.project_id,
        task_id=task.id,
        task_inspection_item_id=item.id,
        source_point_id=point.source_point_id,
        snapshot_revision=snapshot.revision,
        outcome="FAIL",
        severity="MODERATE",
        comment="DEMO",
        filled_by_snapshot=who,
        judged_by_snapshot=who,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add(result)
    db.flush()
    deficiency = ResultDeficiency(
        project_id=task.project_id,
        task_id=task.id,
        result_id=result.id,
        source_point_id=point.source_point_id,
        seq=1,
        description="DEMO",
        severity="MODERATE",
        origin="AUTO",
        created_by_snapshot=who,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add(deficiency)
    db.flush()
    for state in states:
        db.add(
            DeficiencyFollowUp(
                deficiency_id=deficiency.id,
                state=state,
                note="DEMO",
                upload_key=uuid4(),
                request_fingerprint="0" * 64,
                response={},
                created_by_snapshot=who,
                created_by=admin.id,
                updated_by=admin.id,
            )
        )
        db.flush()
    task.status = "COMPLETED"
    task.started_at = task.completed_at = utc_now()
    task.started_by = task.completed_by = admin.id
    task.inspection_date = date(2026, 12, 20)
    db.commit()
    return deficiency


def test_detail_and_list_responses_pass_the_contract(world):
    ids = _open(world, 2)
    for client in ("admin", "field", "reader"):
        detail = world[client].get(f"/api/v1/inspection-tasks/{ids[0]}")
        assert detail.status_code == 200, detail.text
        sheet = wire.SheetDetail.model_validate(detail.json())
        assert sheet.points and sheet.photo_count == 0
    page = _listed(world)[1]
    assert {str(row.id) for row in page.items} == set(ids)


def test_draft_is_hidden_from_everything_below_engineer(world):
    """草稿單：清單、計數、統計、詳情對查閱與查核人員都不存在（R58）。"""
    drafts = _open(world, 2, mode="DRAFT", name="DRAFT")
    live = _open(world, 1, name="LIVE")
    for client in ("reader", "field"):
        listed = _listed(world, client)[1]
        assert [str(r.id) for r in listed.items] == live
        stats = _stats(world, client)
        assert stats["total"] == 1
        assert stats["by_view"]["DRAFT"] is None
        assert all(row["draft"] is None for row in stats["by_system"])
        missing = world[client].get(f"/api/v1/inspection-tasks/{drafts[0]}")
        assert missing.status_code == 404
        assert _listed(world, client, view="DRAFT")[0]["items"] == []
    admin_stats = _stats(world)
    assert admin_stats["by_view"]["DRAFT"] == 2
    assert admin_stats["total"] == 3
    assert {s["draft"] for s in admin_stats["by_system"]} == {2}
    seen = world["admin"].get(f"/api/v1/inspection-tasks/{drafts[0]}")
    assert seen.status_code == 200


def test_viewer_sees_no_draft_counts_inside_a_sheet(world):
    """暫存數與暫存內容對查閱人員為空（R58），查核人員看得到。"""
    (task_id,) = _open(world)
    world["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
    points = (
        world["field"]
        .get(f"/api/v1/inspection-tasks/{task_id}/results")
        .json()["items"][0]["points"]
    )
    point = points[0]["point_id"]
    saved = world["field"].put(
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point}",
        json={"expected_version": None, "comment": "DEMO"},
    )
    assert saved.status_code == 201, saved.text
    seen = world["field"].get(f"/api/v1/inspection-tasks/{task_id}").json()
    assert seen["progress"]["draft_count"] == 1
    assert seen["points"][0]["draft"]["comment"] == "DEMO"
    assert seen["last_photo"] is None
    hidden = world["reader"].get(f"/api/v1/inspection-tasks/{task_id}").json()
    assert hidden["progress"]["draft_count"] is None
    assert hidden["points"][0]["draft"] is None
    wire.SheetDetail.model_validate(hidden)


def test_list_filters_and_sort(world):
    first = _open(world, 2, name="Alpha", system={"name": "HVAC"})
    second = _open(
        world,
        1,
        name="beta",
        system={"name": "Plumbing"},
        inspection_type="BUILD",
        locations=[{"zone_id": _make_zone(world)}],
        assignee_id=str(world["field_user_two"].id),
    )
    unassigned = _open(world, 1, mode="DRAFT", name="Gamma")
    assert _all(world, inspection_type="INTAKE") == []
    assert set(_all(world, inspection_type="BUILD")) == set(second)
    assert set(_all(world, system_name="hvac")) == set(first)
    assert set(_all(world, assignee_id="NONE")) == set(unassigned)
    assert set(_all(world, assignee_id=str(world["field_user"].id))) == set(
        first
    )
    assert set(_all(world, q="ALPH")) == set(first)
    assert set(_all(world, q="3F")) == set(second)
    assert set(_all(world, name_exact=" ALPHA 0 ")) == {first[0]}
    assert set(_all(world, view="DRAFT")) == set(unassigned)
    assert set(_all(world, view="PENDING")) == set(first + second)
    ordered = [
        row["system"]["name"]
        for row in _listed(world, sort="BY_SYSTEM")[0]["items"]
    ]
    assert ordered == sorted(ordered, key=str.casefold)


def test_cursor_is_bound_to_the_filters_and_paging_is_complete(world):
    ids = _open(world, 5)
    page = _listed(world, limit=2)[0]
    assert page["next_cursor"]
    walked = _all(world)
    assert set(walked) == set(ids) and len(walked) == len(ids)
    other = world["admin"].get(
        _base(world) + "/inspection-tasks",
        params={"cursor": page["next_cursor"], "view": "PENDING"},
    )
    assert other.status_code == 422
    assert other.json()["error"]["code"] == "request.validation_failed"
    garbage = world["admin"].get(
        _base(world) + "/inspection-tasks", params={"cursor": "zzz"}
    )
    assert garbage.status_code == 422


def test_default_order_puts_open_deficiencies_first_and_voided_last(
    world, db_session
):
    waiting, running, done_clean, done_open = _open(world, 4)
    world["field"].post(f"/api/v1/inspection-tasks/{running}:start")
    _complete_with_deficiency(
        db_session, world, done_clean, states=("IMPROVED",)
    )
    _complete_with_deficiency(
        db_session, world, done_open, states=("IMPROVING",)
    )
    voided = _open(world, 1, name="VOID")[0]
    _set(
        db_session,
        voided,
        status="CANCELLED",
        cancelled_from_status="PENDING",
        cancelled_at=utc_now(),
        cancelled_by=world["admin_user"].id,
        cancellation_reason="DEMO",
    )
    assert _all(world) == [done_open, waiting, running, done_clean]
    assert _all(world, view="VOIDED") == [voided]
    assert _all(world, view="DEFICIENCY_OPEN") == [done_open]
    assert _all(world, view="COMPLETED_CLEAN") == [done_clean]
    assert set(_all(world, view="COMPLETED")) == {done_open, done_clean}
    cancelled = next(
        row
        for row in _listed(world, view="VOIDED")[0]["items"]
        if row["id"] == voided
    )
    assert cancelled["cancelled"]["from_status"] == "PENDING"
    assert cancelled["cancelled"]["by"]["id"] == str(world["admin_user"].id)
    row = next(r for r in _listed(world)[0]["items"] if r["id"] == done_open)
    assert row["deficiency"] == {"total": 1, "open": 1}
    assert "delete" not in row["allowed_actions"]
    assert row["has_record"] is True


def test_stats_equal_list_counts_and_exclude_their_own_dimension(
    world, db_session
):
    (a, b) = _open(world, 2, system={"name": "HVAC"})
    _open(
        world,
        1,
        name="C",
        inspection_type="BUILD",
        system={"name": "Plumbing"},
        assignee_id=str(world["field_user_two"].id),
        locations=[{"zone_id": _make_zone(world)}],
    )
    _complete_with_deficiency(db_session, world, a, states=())
    _set(db_session, b, due_date=date(2020, 1, 1))
    stats = _stats(world)
    assert stats["total"] == 3
    assert stats["by_type"] == {"INTAKE": 0, "BUILD": 1, "TEST": 2}
    for view in (
        "PENDING",
        "DEFICIENCY_OPEN",
        "OVERDUE",
        "COMPLETED_CLEAN",
    ):
        assert stats["by_view"][view] == len(_all(world, view=view))
    # 類型維度不套用類型篩選，但套用目前狀態；狀態維度排除自己。
    narrowed = _stats(world, inspection_type="BUILD", view="PENDING")
    assert narrowed["by_type"] == {"INTAKE": 0, "BUILD": 1, "TEST": 1}
    assert narrowed["total"] == 1
    assert narrowed["by_view"]["DEFICIENCY_OPEN"] == 0
    assert narrowed["by_view"]["PENDING"] == 1
    systems = {row["name"]: row for row in stats["by_system"]}
    assert systems["HVAC"]["count"] == 2 and systems["Plumbing"]["count"] == 1
    assert systems["HVAC"]["done"] == 0 and systems["HVAC"]["total"] == 2
    people = {row["id"]: row["count"] for row in stats["by_assignee"]}
    assert people[str(world["field_user"].id)] == 2
    assert people[str(world["field_user_two"].id)] == 1
    assert stats["voided_count"] == 0


def test_list_and_stats_use_a_fixed_number_of_queries(world):
    # 要掛在 API 實際使用的引擎上；掛錯引擎會抓到 0 筆，0 等於 0 照樣通過。
    engine = get_engine()

    def count_for(path, **params):
        statements = []

        def record(conn, cursor, statement, *rest):
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            response = world["admin"].get(path, params=params)
            assert response.status_code == 200, response.text
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert statements, "沒有抓到任何 SQL：監聽的引擎不對"
        return len(statements)

    _open(world, 3)
    small = {
        "list": count_for(_base(world) + "/inspection-tasks", limit=100),
        "stats": count_for(_base(world) + "/inspection-task-stats"),
    }
    _open(world, 12, name="MORE")
    large = {
        "list": count_for(_base(world) + "/inspection-tasks", limit=100),
        "stats": count_for(_base(world) + "/inspection-task-stats"),
    }
    assert large == small


def test_start_and_complete_return_the_sheet_contract(world):
    (task_id,) = _open(world)
    started = world["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert started.status_code == 200, started.text
    sheet = wire.Sheet.model_validate(started.json())
    assert sheet.status == "IN_PROGRESS"
    assert sheet.started_by_user and sheet.started_by_user.name_zh
    assert "fill" in {a.value for a in sheet.allowed_actions}
    assert started.json()["created_at"].endswith("Z")
    refused = world["field"].post(
        f"/api/v1/inspection-tasks/{task_id}:complete"
    )
    assert refused.status_code == 409


def test_field_list_header_counts_floors_and_pagination(world):
    ground = _make_zone(world, "DEMO 1F 東", "1F")
    basement = _make_zone(world, "DEMO B1 機房", "B1")
    roof = _make_zone(world, "DEMO 屋頂", "RF")
    ids = {}
    for name, zone in (
        ("g", ground),
        ("b", basement),
        ("r", roof),
        ("n", None),
    ):
        ids[name] = _open(
            world,
            1,
            name=name,
            inspection_type="BUILD" if zone else "TEST",
            locations=[{"zone_id": zone}],
        )[0]
    world["field"].post(f"/api/v1/inspection-tasks/{ids['g']}:start")
    response = world["field"].get("/api/v1/field/inspection-tasks")
    assert response.status_code == 200, response.text
    header = wire.FieldSheetPage.model_validate(response.json()).header
    assert header.counts.model_dump() == {
        "WAITING": 3,
        "INCOMPLETE": 1,
        "DONE": 0,
    }
    assert [(f.floor, f.count) for f in header.floors] == [
        ("B1", 1),
        ("1F", 1),
        ("RF", 1),
        (None, 1),
    ]
    assert header.needs_after_photos == 0
    waiting = (
        world["field"]
        .get("/api/v1/field/inspection-tasks", params={"view": "WAITING"})
        .json()
    )
    assert len(waiting["items"]) == 3
    assert waiting["header"]["counts"]["INCOMPLETE"] == 1
    by_floor = (
        world["field"]
        .get("/api/v1/field/inspection-tasks", params={"floor": "NONE"})
        .json()
    )
    assert [row["name"] for row in by_floor["items"]] == ["n 0"]
    searched = (
        world["field"]
        .get("/api/v1/field/inspection-tasks", params={"q": "機房"})
        .json()
    )
    assert searched["items"][0]["zone"]["name"] == "DEMO B1 機房"
    first = (
        world["field"]
        .get("/api/v1/field/inspection-tasks", params={"limit": 2})
        .json()
    )
    assert first["next_cursor"]
    second = (
        world["field"]
        .get(
            "/api/v1/field/inspection-tasks",
            params={"limit": 2, "cursor": first["next_cursor"]},
        )
        .json()
    )
    assert len(first["items"]) + len(second["items"]) == 4
    detail = world["field"].get(f"/api/v1/field/inspection-tasks/{ids['g']}")
    assert detail.status_code == 200, detail.text
    wire.FieldSheetDetail.model_validate(detail.json())
    assert detail.json()["checklist"]["title"]
    assert (
        world["reader"].get("/api/v1/field/inspection-tasks").status_code
        == 403
    )


def test_needs_after_photos_counts_improving_deficiencies_without_photos(
    world, db_session
):
    (task_id,) = _open(world)
    _complete_with_deficiency(
        db_session, world, task_id, states=("IMPROVING",)
    )
    page = world["field"].get("/api/v1/field/inspection-tasks").json()
    assert page["header"]["needs_after_photos"] == 1
    assert page["header"]["counts"]["DONE"] == 1
    waiting = world["field"].get(
        "/api/v1/field/inspection-tasks", params={"view": "WAITING"}
    )
    assert waiting.json()["header"]["needs_after_photos"] == 1


def test_summary_cards_equal_list_counts_and_matrix(world, db_session):
    a, b, c = _open(world, 3)
    draft = _open(world, 1, mode="DRAFT", name="DRAFT")[0]
    _complete_with_deficiency(db_session, world, a, states=())
    _complete_with_deficiency(db_session, world, b, states=("IMPROVED",))
    _set(db_session, c, due_date=date.today() - timedelta(days=3))
    response = world["admin"].get(_base(world) + "/workflow-summary")
    assert response.status_code == 200, response.text
    summary = wire.WorkflowSummary.model_validate(response.json())
    cards = summary.cards
    assert cards.waiting == len(_all(world, view="PENDING"))
    assert cards.deficiency_open == len(_all(world, view="DEFICIENCY_OPEN"))
    assert cards.reportable == len(
        _all(world, view="COMPLETED", in_report="NONE")
    )
    assert cards.overdue == len(_all(world, view="OVERDUE")) == 1
    assert cards.dispatched_by_me_open == len(
        _all(world, dispatched_by_me="true")
    )
    row = summary.matrix.rows[0]
    cell = row.cells.TEST
    assert cell and cell.total == 3 and cell.done == 1
    assert cell.deficiency_open == 1 and cell.draft == 1
    assert row.cells.INTAKE is None
    assert summary.matrix.totals.INTAKE is None
    assert summary.matrix.totals.all.total == 3
    assert summary.draft_count == 1
    assert summary.onboarding.has_sheets is True
    assert summary.viewer_project_role == "engineer"
    assert summary.can_view_intake_quantities is True
    assert draft not in _all(world, "reader")
    viewer = world["reader"].get(_base(world) + "/workflow-summary").json()
    wire.WorkflowSummary.model_validate(viewer)
    assert viewer["draft_count"] is None
    assert viewer["reports"]["pending_issue"] is None
    cell = viewer["matrix"]["rows"][0]["cells"]["TEST"]
    assert cell["draft"] is None and cell["total"] == 3
    assert viewer["can_view_intake_quantities"] is True
    field = world["field"].get(_base(world) + "/workflow-summary").json()
    assert field["can_view_intake_quantities"] is False
    assert field["viewer_project_role"] == "inspector"


def test_intake_quantities_roles_and_grouping(world):
    for qty in ("1.5", "1.5"):
        _open(
            world,
            1,
            name="避震器",
            inspection_type="INTAKE",
            received_qty_unit="組",
            locations=[{"zone_id": None, "received_qty": qty}],
        )
    _open(
        world,
        1,
        name="避震器",
        inspection_type="INTAKE",
        received_qty_unit="個",
        locations=[{"zone_id": None, "received_qty": "2"}],
    )
    _open(
        world,
        1,
        name="DRAFT 管",
        mode="DRAFT",
        inspection_type="INTAKE",
        received_qty_unit="支",
        locations=[{"zone_id": None, "received_qty": "9"}],
    )
    _open(world, 1, name="沒填數量", inspection_type="INTAKE")
    path = _base(world) + "/intake-quantities"
    response = world["reader"].get(path)
    assert response.status_code == 200, response.text
    data = wire.IntakeQuantities.model_validate(response.json())
    rows = {(row.name, row.unit): row for row in data.rows}
    assert str(rows[("避震器 0", "組")].total_qty) == "3"
    assert rows[("避震器 0", "組")].sheet_count == 2
    assert str(rows[("避震器 0", "組")].unfinished_qty) == "3"
    assert str(rows[("避震器 0", "個")].total_qty) == "2"
    assert all(row.unit != "支" for row in data.rows)
    assert [m.name for m in data.missing_qty_sheets] == ["沒填數量 0"]
    assert world["admin"].get(path).status_code == 200
    assert world["field"].get(path).status_code == 403
    assert world["outsider"].get(path).status_code == 404


def test_improving_follow_up_accepts_a_method_and_photo_form_names_fields(
    world, db_session
):
    """CMV-R13：處置方式是選填單選，「改善中」也可填；只依單的類型限制。

    改善照片表單缺 `sha256` 時，錯誤指到欄位。
    """
    (task_id,) = _open(world)
    deficiency = _complete_with_deficiency(db_session, world, task_id)
    base = f"/api/v1/inspection-tasks/{task_id}/deficiencies/{deficiency.id}"
    for method in ("RETEST", "OTHER", None):
        body = {"state": "IMPROVING", "note": "DEMO"}
        if method:
            body["method"] = method
        created = world["field"].post(
            base + "/follow-ups",
            json=body,
            headers={"Idempotency-Key": str(uuid4())},
        )
        assert created.status_code == 201, created.text
        wire.FollowUpOut.model_validate(created.json())
    wrong_type = world["field"].post(
        base + "/follow-ups",
        json={"state": "IMPROVING", "note": "DEMO", "method": "REWORK"},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert wrong_type.status_code == 422
    assert wrong_type.json()["error"]["fields"] == [
        {"path": "/method", "code": "field.invalid"}
    ]
    missing = world["field"].post(
        base + "/follow-up-photos",
        data={"capture_source": "camera"},
        files={"file": ("a.jpg", b"x", "image/jpeg")},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert missing.status_code == 422
    assert missing.json()["error"]["fields"] == [
        {"path": "/sha256", "code": "field.required"}
    ]
    malformed = world["field"].post(
        base + "/follow-up-photos",
        data={"capture_source": "camera", "sha256": "zz"},
        files={"file": ("a.jpg", b"x", "image/jpeg")},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert malformed.json()["error"]["fields"] == [
        {"path": "/sha256", "code": "field.invalid"}
    ]


def test_checklist_responses_carry_only_contract_fields(world):
    """P2：檢查表回應不再帶重複欄位，清單與單筆都通過契約。"""
    base = _base(world) + "/inspection-items"
    listed = world["admin"].get(base, params={"include": "points"})
    assert listed.status_code == 200, listed.text
    page = wire.ChecklistPage.model_validate(listed.json())
    assert page.items
    extras = {
        "project_id",
        "sequence",
        "source_template_name",
        "source_category_name",
        "source_system_name",
        "applied_at",
    }
    assert not extras & set(listed.json()["items"][0])
    target = f"{base}/{page.items[0].id}"
    preview = world["admin"].post(
        target + ":preview-change",
        json={
            "instruction": "DEMO",
            "content_version": page.items[0].content_version,
        },
    )
    assert preview.status_code == 200, preview.text
    wire.ChecklistPreview.model_validate(preview.json())


def test_list_and_stats_stay_fast_at_two_thousand_sheets(world):
    """每頁清單與統計在 2,000 張單時各不超過 300 毫秒（取三次最佳）。"""
    import time

    # 一次最多開 50 張，分 40 批。
    for round_ in range(40):
        _open(world, 50, name=f"P{round_}", system={"name": f"S{round_ % 4}"})
    path = _base(world)

    def best(url, **params):
        times = []
        for _ in range(3):
            start = time.perf_counter()
            response = world["admin"].get(url, params=params)
            times.append(time.perf_counter() - start)
            assert response.status_code == 200, response.text
        return min(times)

    assert best(path + "/inspection-tasks", limit=100) < 0.3
    assert best(path + "/inspection-tasks", limit=100, view="PENDING") < 0.3
    assert best(path + "/inspection-task-stats") < 0.3
    assert best(path + "/workflow-summary") < 0.3


def test_system_names_use_one_normalization_everywhere(world, db_session):
    """全形、大小寫與前後空白視為同一個系統：建立、篩選、統計、矩陣一致。"""
    first = _open(world, 1, name="A", system={"name": "DEMO Ａ"})
    second = _open(world, 1, name="B", system={"name": " demo a "})
    third = _open(world, 1, name="C", system={"name": "Ｐlumbing"})
    # 建立時沿用先建的拼法，不會裂成兩個系統。
    sheets = {
        row["id"]: row["system"]["name"] for row in _listed(world)[0]["items"]
    }
    assert sheets[second[0]] == sheets[first[0]] == "DEMO Ａ"
    # 就算資料庫裡已有不同拼法（舊資料），查詢也併成一個系統。
    db_session.execute(
        update(InspectionTask)
        .where(InspectionTask.id == UUID(second[0]))
        .values(system_name="demo a")
    )
    db_session.commit()
    for spelling in ("DEMO Ａ", "demo a", " ＤＥＭＯ　Ａ ", "Demo A"):
        found = {
            r["id"] for r in _listed(world, system_name=spelling)[0]["items"]
        }
        assert found == {first[0], second[0]}, spelling
    stats = _stats(world)
    groups = [row for row in stats["by_system"] if row["count"]]
    assert sorted(row["count"] for row in groups) == [1, 2]
    matrix = world["admin"].get(_base(world) + "/workflow-summary").json()
    cells = [
        row["cells"]["TEST"]["total"]
        for row in matrix["matrix"]["rows"]
        if row["cells"]["TEST"]
    ]
    assert sorted(cells) == [1, 2]
    assert third
