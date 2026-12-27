"""CMV T4：標準變更與同交易作廢的真 HTTP 驗收。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import object_session

from app.models import (
    Evidence,
    InspectionResult,
    InspectionTask,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from tests.api.result_payloads import not_applicable_result
from tests.api.test_completion_validation import (
    _check,
    _complete,
    _member_id,
    _ready,
)
from tests.api.test_evidence_mutations import (
    _changed_standards,
    _source_points,
)
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_inspection_planning_api import (
    _dispatched_field_task,
    _patch_item_from_open_version,
)
from tests.api.test_results_write import (
    _put,
    _result_world,
)
from tests.api.test_results_write import (
    test_standard_edit_and_result_write_serialize_in_both_orders as _race,
)


def _change(w, *, reinspect=True, **body):
    body.setdefault("inspection_points", _changed_standards(w))
    return _patch_item_from_open_version(
        w["admin"],
        f"/api/v1/projects/{w['project'].id}/inspection-items/{w['item'].id}",
        json={
            "title": "更新標準",
            "apply_to_open_sheets": True,
            "reinspect": reinspect,
            **body,
        },
    )


def _draft(w, name):
    response = w["admin"].post(
        f"/api/v1/projects/{w['project'].id}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": name,
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO 系統"},
                    "checklist_id": str(w["item"].id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert response.status_code == 201, response.text
    return UUID(response.json()["items"][0]["sheet"]["id"])


def _impact(w):
    """使用這份檢查表的單；`has_result` 以資料庫的有效結果或有效照片判斷。

    檢查表端點的 `has_record` 把作廢的歷史也算進去，不能回答「現在還有沒有
    有效資料」（AC22），所以有效與否直接看資料列。
    """
    response = w["admin"].get(
        f"/api/v1/projects/{w['project'].id}/inspection-items/"
        f"{w['item'].id}/tasks"
    )
    assert response.status_code == 200, response.text
    db = object_session(w["task_item"])
    assert db is not None
    db.expire_all()
    rows = response.json()["items"]
    for row in rows:
        task_id = UUID(str(row["id"]))
        valid_result = db.scalar(
            select(InspectionResult.id).where(
                InspectionResult.task_id == task_id,
                InspectionResult.voided_at.is_(None),
            )
        )
        valid_photo = db.scalar(
            select(Evidence.id).where(
                Evidence.task_id == task_id,
                Evidence.voided_at.is_(None),
                Evidence.deleted_at.is_(None),
            )
        )
        row["has_result"] = valid_result is not None or valid_photo is not None
    return rows


def _photo(w, monkeypatch, tmp_path):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    response = _upload(
        w,
        w["task_id"],
        w["task_item"].id,
        w["points"][0].source_point_id,
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 201, response.text
    return UUID(response.json()["id"])


def test_completed_source_change_preserves_results_photos_and_identity(
    db_session, make_client, monkeypatch, tmp_path
):
    """SHT：已完成單的結果、照片、完成及代登身分一律不回退。"""
    w = _result_world(db_session, make_client, multiple_items=True)
    _ready(w, monkeypatch, tmp_path, defect=True)
    updated = _put(
        w,
        {"outcome": "PASS", "expected_revision": 1},
        client=w["field_two"],
    )
    assert updated.status_code == 200, updated.text
    other_item, other_snapshot = next(
        (item, snapshot)
        for item, snapshot in w["task_items"]
        if item.id != w["task_item"].id
    )
    other_points = db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == other_snapshot.id
        )
    ).all()
    other_ids = []
    for point in other_points:
        saved = _put(
            w,
            not_applicable_result("無法量測"),
            point_id=point.source_point_id,
        )
        assert saved.status_code == 201, saved.text
        other_ids.append(point.source_point_id)
    completed = _complete(
        w,
        {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, w["project"], w["field_user_two"]
            ),
        },
    )
    assert completed.status_code == 200, completed.text
    # 完成回應只回單本身；有無缺失改從結果讀取端確認。
    read = w["field"].get(
        f"/api/v1/field/inspection-tasks/{w['task_id']}/results"
    )
    assert read.status_code == 200, read.text
    assert read.json()["has_defects"]
    db_session.expire_all()
    stored = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert stored.actual_inspector_identity_type == "PROJECT_MEMBER"
    assert stored.actual_inspector_user_id == w["field_user_two"].id
    assert _impact(w)[0]["has_result"]
    db_session.expire_all()
    before_writers = {
        r.id: (r.updated_by, r.updated_at, r.filled_by_snapshot)
        for r in db_session.scalars(select(InspectionResult))
    }
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == 3 + len(other_points)
    assert all(result.voided_at is None for result in results)
    assert all(
        (result.updated_by, result.updated_at, result.filled_by_snapshot)
        == before_writers[result.id]
        for result in results
    )
    photos = db_session.scalars(select(Evidence)).all()
    assert photos and all(photo.voided_at is None for photo in photos)
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert task.status == "COMPLETED"
    assert task.completed_at is not None and task.completed_by is not None
    assert task.completed_by_snapshot is not None
    assert task.proxy_entry is True
    assert task.actual_inspector_identity_type == "PROJECT_MEMBER"
    assert task.actual_inspector_user_id == w["field_user_two"].id
    item = db_session.get(TaskInspectionItem, w["task_item"].id)
    assert not item.needs_reinspection
    assert item.item_status == "COMPLETED"
    assert _impact(w)[0]["has_result"]
    history = w["admin"].get(
        f"/api/v1/inspection-tasks/{w['task_id']}/voided-results"
    )
    assert history.status_code == 200, history.text
    assert history.json()["items"] == []


def test_changed_item_must_be_refilled_before_completion(
    db_session, make_client, monkeypatch, tmp_path
):
    """SHT-R48：X 作廢、Y 保留，缺項擋完成，補填後才能完成。"""
    w = _result_world(db_session, make_client, multiple_items=True)
    _ready(w, monkeypatch, tmp_path)
    _, other_snapshot = next(
        (item, snapshot)
        for item, snapshot in w["task_items"]
        if item.id != w["task_item"].id
    )
    other_points = list(
        db_session.scalars(
            select(TaskSnapshotPoint).where(
                TaskSnapshotPoint.snapshot_id == other_snapshot.id
            )
        )
    )
    assert other_points
    for point in other_points:
        saved = _put(
            w,
            not_applicable_result("無法量測"),
            point_id=point.source_point_id,
        )
        assert saved.status_code == 201, saved.text
    assert _check(w).json()["ready"] is True
    unchanged_ids = {point.source_point_id for point in other_points}
    before = {
        result.id: (result.revision, result.updated_at, result.voided_at)
        for result in db_session.scalars(select(InspectionResult))
        if result.source_point_id in unchanged_ids
    }
    revised_points = _source_points(w)
    for definition in revised_points:
        definition["text_standard"] = {"text": "DEMO 新標準"}
    changed = _change(w, inspection_points=revised_points)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    results = list(db_session.scalars(select(InspectionResult)))
    changed_ids = {point.source_point_id for point in w["points"]}
    assert all(
        result.voided_at is not None
        and result.void_reason == "STANDARD_CHANGED"
        for result in results
        if result.source_point_id in changed_ids
    )
    assert {
        result.id: (result.revision, result.updated_at, result.voided_at)
        for result in results
        if result.source_point_id in unchanged_ids
    } == before
    checked = _check(w)
    assert checked.status_code == 200, checked.text
    assert checked.json()["summary"]["answered_count"] == len(other_points)
    problems = checked.json()["problems"]
    assert {row["point_id"] for row in problems} == {
        str(identity) for identity in changed_ids
    }
    assert {row["kind"] for row in problems} == {"needs_refill"}
    # SHT 完成契約：缺項回 409；422 僅用於請求格式或欄位驗證。
    blocked = _complete(w)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"] == {
        "code": "inspection_task.items_incomplete",
        "details": {"problems": problems},
    }
    for identity in changed_ids:
        saved = _put(
            w,
            not_applicable_result("重新查核無法量測"),
            point_id=identity,
        )
        assert saved.status_code == 201, saved.text
    assert _check(w).json()["ready"] is True
    completed = _complete(w)
    assert completed.status_code == 200, completed.text
    db_session.expire_all()
    assert (
        db_session.get(InspectionTask, UUID(w["task_id"])).status
        == "COMPLETED"
    )
    assert {
        result.id: (result.revision, result.updated_at, result.voided_at)
        for result in db_session.scalars(select(InspectionResult))
        if result.source_point_id in unchanged_ids
    } == before


@pytest.mark.parametrize("kind", ["none", "result", "photo"])
def test_has_result_and_pending_reinspection_use_real_records(
    db_session, make_client, monkeypatch, tmp_path, kind
):
    """AC22：未完成亦依有效資料標記；無資料不沿用舊完成旗標。"""
    w = _result_world(db_session, make_client)
    if kind == "result":
        assert _put(w, {"outcome": "PASS"}).status_code == 201
    elif kind == "photo":
        _photo(w, monkeypatch, tmp_path)
    else:
        w["task_item"].item_status = "COMPLETED"
        db_session.commit()
    assert _impact(w)[0]["has_result"] == (kind != "none")
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    db_session.refresh(w["task_item"])
    assert not w["task_item"].needs_reinspection
    assert w["task_item"].item_status == "PENDING"
    assert not _impact(w)[0]["has_result"]
    if kind == "result":
        result = db_session.scalar(select(InspectionResult))
        assert result is not None and result.voided_at is not None
        assert result.void_reason == "STANDARD_CHANGED"
        history = w["admin"].get(
            f"/api/v1/inspection-tasks/{w['task_id']}/voided-results"
        )
        assert history.status_code == 200, history.text
        assert history.json()["items"]
        assert all(not row["filled_by_me"] for row in history.json()["items"])


@pytest.mark.parametrize("reinspect", [True, False])
@pytest.mark.parametrize("with_result", [True, False])
def test_cancelled_sheet_ignores_checklist_changes_and_restore_keeps_records(
    db_session, make_client, monkeypatch, tmp_path, reinspect, with_result
):
    """SHT-R48：作廢的單不隨檢查表變更；恢復時結果、照片不變、不重算快照。"""
    w = _result_world(db_session, make_client)
    if with_result:
        assert _put(w, {"outcome": "PASS"}).status_code == 201
    photo_id = _photo(w, monkeypatch, tmp_path)
    cancelled = w["admin"].post(
        f"/api/v1/inspection-tasks/{w['task_id']}:cancel",
        json={"reason": "暫停"},
    )
    assert cancelled.status_code == 200, cancelled.text
    changed = _change(w, reinspect=reinspect)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    result = db_session.scalar(select(InspectionResult))
    assert (result is not None) == with_result
    photo = db_session.get(Evidence, photo_id)
    assert result is None or result.voided_at is None
    assert photo.voided_at is None
    assert _impact(w)[0]["has_result"]
    restored = w["admin"].post(
        f"/api/v1/inspection-tasks/{w['task_id']}:restore"
    )
    assert restored.status_code == 200, restored.text
    if result is not None:
        db_session.refresh(result)
        assert result.voided_at is None
    db_session.refresh(photo)
    db_session.refresh(w["task_item"])
    assert photo.voided_at is None
    assert not w["task_item"].needs_reinspection
    assert _impact(w)[0]["has_result"]


def test_text_correction_retains_measurements_and_rejects_structure_edits(
    db_session, make_client
):
    """AC22：只改文字保留點位、欄位及結果；結構變動改走強制重新查核（SHT-R48）。"""
    from app.models import ResultMeasurement

    w = _result_world(db_session, make_client)
    points = _source_points(w)
    points[0]["measurement_fields"] = [
        {"client_id": str(uuid4()), "name": "觀察", "field_type": "text"}
    ]
    first = _change(w, inspection_points=points)
    assert first.status_code == 200, first.text
    points = _source_points(w)
    field_id = points[0]["measurement_fields"][0]["id"]
    saved = _put(
        w,
        {
            "outcome": "PASS",
            "measurements": [{"field_id": field_id, "value": "完整"}],
        },
    )
    assert saved.status_code == 201, saved.text
    corrected = _change(w, reinspect=False, instruction="修正說明")
    assert corrected.status_code == 200, corrected.text
    db_session.expire_all()
    result = db_session.scalar(select(InspectionResult))
    assert result.voided_at is None
    measurement = db_session.scalar(select(ResultMeasurement))
    assert str(measurement.source_field_id) == field_id
    assert measurement.value == "完整"
    read = w["field"].get(
        f"/api/v1/field/inspection-tasks/{w['task_id']}/results"
    )
    assert read.status_code == 200, read.text
    assert (
        read.json()["items"][0]["points"][0]["result"]["point_id"]
        == (saved.json()["point_id"])
    )
    # SHT-R48：新版不再因結構變動回 422；增減點位照常套用，沒動到的點位保留
    # 結果，改到實測欄的點位則強制重新查核（舊結果標為標準已變更）。
    added = _change(
        w,
        reinspect=False,
        inspection_points=[
            *points,
            {
                "sequence": 4,
                "title": "新增",
                "instruction": "檢查",
                "evidence_requirements": [{"min_count": 1}],
            },
        ],
    )
    assert added.status_code == 200, added.text
    db_session.expire_all()
    assert db_session.scalar(select(InspectionResult)).voided_at is None
    points = _source_points(w)
    points[0]["measurement_fields"] = []
    forced = _change(w, reinspect=False, inspection_points=points)
    assert forced.status_code == 200, forced.text
    db_session.expire_all()
    result = db_session.scalar(select(InspectionResult))
    assert result.voided_at is not None
    assert result.void_reason == "STANDARD_CHANGED"


@pytest.mark.parametrize("state", ["in_progress", "completed", "restoring"])
def test_failure_rolls_back_source_results_photos_and_snapshots(
    db_session, make_client, monkeypatch, tmp_path, state
):
    """AC21：在作廢後注入稽核失敗，含恢復交易全部回滾。"""
    from app.services import (
        inspection_planning_item_usage,
        inspection_planning_tasks,
        inspection_sheets_actions,
        project_inspection_items_edit,
    )

    w = _result_world(db_session, make_client)
    assert _put(w, {"outcome": "PASS"}).status_code == 201
    photo_id = _photo(w, monkeypatch, tmp_path)
    restoring = state == "restoring"
    if state == "completed":
        for point in w["points"][1:]:
            response = _put(
                w,
                not_applicable_result("無法量測"),
                point_id=point.source_point_id,
            )
            assert response.status_code == 201, response.text
        response = _complete(
            w,
            {
                "proxy_entry": True,
                "actual_inspector": "現場人員",
                "actual_inspector_identity_type": "EXTERNAL",
            },
        )
        assert response.status_code == 200, response.text
    if restoring:
        cancelled = w["admin"].post(
            f"/api/v1/inspection-tasks/{w['task_id']}:cancel",
            json={"reason": "暫停"},
        )
        assert cancelled.status_code == 200, cancelled.text
        assert _change(w).status_code == 200
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    completion_fields = (
        "status",
        "completed_by",
        "completed_at",
        "completed_by_snapshot",
        "proxy_entry",
        "actual_inspector",
        "actual_inspector_identity_type",
        "actual_inspector_project_member_id",
    )
    before_completion = tuple(getattr(task, key) for key in completion_fields)
    before_title = w["item"].title
    before_revision = w["item"].standard_revision
    result_id = db_session.scalar(select(InspectionResult.id))
    snapshots = db_session.scalars(select(TaskRequirementSnapshot)).all()
    before_snapshots = [(s.id, s.is_current) for s in snapshots]
    # 只比對影像檔；SQLite 的 WAL 位元組在回滾後也可能不同，不代表資料有變。
    files = {
        p.name: p.read_bytes()
        for p in tmp_path.rglob("*")
        if p.is_file() and not p.name.startswith("test.db")
    }
    original = inspection_planning_tasks.record_audit_event
    seen = []

    def check_and_fail(session, event_type):
        # 恢復不再套用作廢期間的變更（SHT-R48），所以只有進行中的檢查表
        # 變更會在失敗當下已經作廢結果與照片。
        assert bool(session.get(InspectionResult, result_id).voided_at) == (
            state == "in_progress"
        )
        assert bool(session.get(Evidence, photo_id).voided_at) == (
            state == "in_progress"
        )
        if state == "completed":
            changed_task = session.get(InspectionTask, task.id)
            assert (
                tuple(getattr(changed_task, key) for key in completion_fields)
                == before_completion
            )
        seen.append(event_type)
        raise RuntimeError("injected transaction failure")

    def fail(session, event_type, **kwargs):
        if event_type == "inspection_task.restored":
            check_and_fail(session, event_type)
        return original(session, event_type, **kwargs)

    # 恢復的稽核事件在作廢之後寫入；檢查表變更改在「套用到未完成單」完成後
    # 才注入失敗（新版稽核先於套用，不能再拿稽核事件當注入點）。
    for module in (
        inspection_planning_item_usage,
        inspection_planning_tasks,
        inspection_sheets_actions,
    ):
        monkeypatch.setattr(module, "record_audit_event", fail)
    original_apply = project_inspection_items_edit.apply_sheet_changes

    def fail_after_apply(db, *args, **kwargs):
        outcome = original_apply(db, *args, **kwargs)
        db.flush()
        check_and_fail(db, "project_inspection_item.updated")
        return outcome

    monkeypatch.setattr(
        project_inspection_items_edit, "apply_sheet_changes", fail_after_apply
    )
    with pytest.raises(RuntimeError, match="injected transaction failure"):
        if restoring:
            w["admin"].post(f"/api/v1/inspection-tasks/{w['task_id']}:restore")
        else:
            _change(w)
    assert len(seen) == 1
    db_session.expire_all()
    assert db_session.get(InspectionResult, result_id).voided_at is None
    assert db_session.get(Evidence, photo_id).voided_at is None
    assert w["item"].title == before_title
    assert w["item"].standard_revision == before_revision
    assert [(s.id, s.is_current) for s in snapshots] == before_snapshots
    assert not w["task_item"].needs_reinspection
    assert tuple(getattr(task, key) for key in completion_fields) == (
        before_completion
    )
    assert files == {
        p.name: p.read_bytes()
        for p in tmp_path.rglob("*")
        if p.is_file() and not p.name.startswith("test.db")
    }


def test_legacy_completed_without_results_is_not_reopened(
    db_session, make_client
):
    """完成單即使缺少舊結果，也不因來源更動回退或重建快照。"""
    w = _result_world(db_session, make_client, multiple_items=True)
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    task.status = "COMPLETED"
    db_session.commit()
    before = [
        (snapshot.id, snapshot.is_current) for _, snapshot in w["task_items"]
    ]
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    db_session.refresh(task)
    assert task.status == "COMPLETED"
    assert [
        (snapshot.id, snapshot.is_current) for _, snapshot in w["task_items"]
    ] == before
    assert db_session.scalar(select(InspectionResult)) is None
    # 變更結果不再回「受影響的單」清單；完成單沒有被標成待重查，改直接看列。
    for task_item, _ in w["task_items"]:
        db_session.refresh(task_item)
        assert task_item.needs_reinspection is False


@pytest.mark.parametrize("first", ["result", "standard"])
def test_standard_and_result_overlap_voids_committed_old_point(
    db_session, make_client, first, capsys
):
    """AC34：沿用 T2 真重疊與 PG 鎖探針，補驗先提交者必作廢。"""
    _race(db_session, make_client, first, capsys)
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == (1 if first == "result" else 0)
    assert all(r.void_reason == "STANDARD_CHANGED" for r in results)
    assert all(r.voided_at is not None for r in results)


def test_impact_and_standard_update_batch_results_across_tasks(
    db_session, make_client
):
    """有效結果的讀取及作廢不隨 Task 數增加 SELECT。"""
    from sqlalchemy import event

    from app.db.engine import get_engine
    from tests.api.query_count import select_count

    w = _result_world(db_session, make_client)
    task_ids = [w["task_id"]]
    assert _put(w, {"outcome": "PASS"}).status_code == 201
    url = (
        f"/api/v1/projects/{w['project'].id}/inspection-items/"
        f"{w['item'].id}/tasks"
    )
    one, rows = select_count(w["admin"], url)
    assert one > 0 and rows == 1
    statements = []

    def record(conn, cursor, statement, params, context, many):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    engine = get_engine()

    edit_number = 0

    def edit_count():
        nonlocal edit_number
        edit_number += 1
        statements.clear()
        event.listen(engine, "before_cursor_execute", record)
        try:
            response = _change(
                w,
                title=f"標準 {edit_number}",
                inspection_points=_changed_standards(w, str(edit_number)),
            )
            assert response.status_code == 200, response.text
            return len(statements)
        finally:
            event.remove(engine, "before_cursor_execute", record)

    edit_one = edit_count()
    assert edit_one > 0
    assert _put(w, {"outcome": "PASS"}).status_code == 201
    for _ in range(3):
        _, task_id = _dispatched_field_task(w, "批次結果作廢")
        task_ids.append(task_id)
        started = w["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
        assert started.status_code == 200, started.text
        saved = _put(dict(w, task_id=task_id), {"outcome": "PASS"})
        assert saved.status_code == 201, saved.text
    many, rows = select_count(w["admin"], url)
    assert rows == 4 and many == one
    impact_rows = _impact(w)
    assert all(row["has_result"] for row in impact_rows), impact_rows
    # 套用到每張未完成單是逐張比對該單目前的快照（SHT-R48），查詢數隨單數
    # 小幅線性增加；守住「每多一張單最多多 12 次」（實測 11），
    # 不再要求完全持平。
    assert edit_count() <= edit_one + 12 * len(task_ids[1:])
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == 5
    assert all(result.voided_at for result in results)
    items = db_session.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id.in_([UUID(t) for t in task_ids])
        )
    ).all()
    assert len(items) == 4 and all(not i.needs_reinspection for i in items)


def test_restore_after_checklist_changes_does_not_touch_results(
    db_session, make_client
):
    """SHT-R48：恢復作廢的單不套用期間的檢查表變更，也不寫任何結果作廢。"""
    from sqlalchemy import event

    from app.db.engine import get_engine

    w = _result_world(db_session, make_client, multiple_items=True)
    engine = get_engine()
    statements = []

    def record(conn, cursor, statement, params, context, many):
        statements.append(statement.lstrip().upper())

    for _, snapshot in w["task_items"]:
        point = db_session.scalar(
            select(TaskSnapshotPoint).where(
                TaskSnapshotPoint.snapshot_id == snapshot.id
            )
        )
        saved = _put(w, {"outcome": "PASS"}, point_id=point.source_point_id)
        assert saved.status_code == 201, saved.text
    cancelled = w["admin"].post(
        f"/api/v1/inspection-tasks/{w['task_id']}:cancel",
        json={"reason": "暫停"},
    )
    assert cancelled.status_code == 200, cancelled.text
    for item_key in ("item", "item_two"):
        changed = _patch_item_from_open_version(
            w["admin"],
            f"/api/v1/projects/{w['project'].id}/inspection-items/"
            f"{w[item_key].id}",
            json={
                "title": f"{item_key} 新標準",
                "apply_to_open_sheets": True,
                "reinspect": True,
            },
        )
        assert changed.status_code == 200, changed.text
    statements.clear()
    event.listen(engine, "before_cursor_execute", record)
    try:
        restored = w["admin"].post(
            f"/api/v1/inspection-tasks/{w['task_id']}:restore"
        )
        assert restored.status_code == 200, restored.text
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert not [
        sql
        for sql in statements
        if sql.startswith("UPDATE INSPECTION_RESULTS ")
    ]
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == 2
    assert all(result.voided_at is None for result in results)
