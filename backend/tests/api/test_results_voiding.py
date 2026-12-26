"""CMV T4：標準變更與同交易作廢的真 HTTP 驗收。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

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
from tests.api.test_evidence_mutations import _source_points
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_inspection_planning_api import _dispatched_field_task
from tests.api.test_results_write import (
    _put,
    _result_world,
)
from tests.api.test_results_write import (
    test_standard_edit_and_result_write_serialize_in_both_orders as _race,
)


def _change(w, *, reinspect=True, **body):
    return w["admin"].patch(
        f"/api/v1/projects/{w['project'].id}/inspection-items/{w['item'].id}",
        json={"title": "更新標準", "reinspect": reinspect, **body},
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
    response = w["admin"].get(
        f"/api/v1/projects/{w['project'].id}/inspection-items/"
        f"{w['item'].id}/tasks"
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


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
    assert completed.json()["has_defects"]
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
    assert {row["kind"] for row in problems} == {"result_missing"}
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
        assert all(
            not row["recorded_by"]["is_me"] for row in history.json()["items"]
        )


@pytest.mark.parametrize("reinspect", [True, False])
@pytest.mark.parametrize("with_result", [True, False])
def test_cancelled_records_change_only_when_restored(
    db_session, make_client, monkeypatch, tmp_path, reinspect, with_result
):
    """AC22：取消期間保留資料，恢復交易才套用變更與作廢。"""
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
    db_session.refresh(photo)
    db_session.refresh(w["task_item"])
    if result is not None:
        assert (result.voided_at is not None) == reinspect
    assert (photo.voided_at is not None) == reinspect
    assert not w["task_item"].needs_reinspection
    assert _impact(w)[0]["has_result"] != reinspect


def test_text_correction_retains_measurements_and_rejects_structure_edits(
    db_session, make_client
):
    """AC22：保留點位／欄位及結果，不允許不要時變更集合。"""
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
    for changed_points in (
        points[:2],
        [*points, {"sequence": 4, "title": "新增", "instruction": "檢查"}],
    ):
        rejected = _change(
            w, reinspect=False, inspection_points=changed_points
        )
        assert rejected.status_code == 422, rejected.text
    points[0]["measurement_fields"] = []
    rejected = _change(w, reinspect=False, inspection_points=points)
    assert rejected.status_code == 422, rejected.text


@pytest.mark.parametrize("state", ["in_progress", "completed", "restoring"])
def test_failure_rolls_back_source_results_photos_and_snapshots(
    db_session, make_client, monkeypatch, tmp_path, state
):
    """AC21：在作廢後注入稽核失敗，含恢復交易全部回滾。"""
    from app.services import (
        inspection_planning_item_usage,
        inspection_planning_tasks,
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
    files = {
        p.name: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()
    }
    original = inspection_planning_tasks.record_audit_event
    seen = []

    def fail(session, event_type, **kwargs):
        if event_type in {
            "project_inspection_item.updated",
            "inspection_task.restored",
        }:
            assert bool(
                session.get(InspectionResult, result_id).voided_at
            ) == (state != "completed")
            assert bool(session.get(Evidence, photo_id).voided_at) == (
                state != "completed"
            )
            if state == "completed":
                changed_task = session.get(InspectionTask, task.id)
                assert (
                    tuple(
                        getattr(changed_task, key) for key in completion_fields
                    )
                    == before_completion
                )
            seen.append(event_type)
            raise RuntimeError("injected transaction failure")
        return original(session, event_type, **kwargs)

    # 拆檔後兩個事件分屬不同模組，兩處都要注入同一個失敗替身。
    for module in (inspection_planning_item_usage, inspection_planning_tasks):
        monkeypatch.setattr(module, "record_audit_event", fail)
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
        p.name: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()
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
    affected = changed.json()["affected_tasks"]
    assert len(affected) == 1
    assert affected[0]["prior_status"] == "COMPLETED"
    assert affected[0]["status"] == "COMPLETED"
    assert affected[0]["action"] == "updated"
    assert affected[0]["needs_reinspection"] is False
    db_session.expire_all()
    db_session.refresh(task)
    assert task.status == "COMPLETED"
    assert [
        (snapshot.id, snapshot.is_current) for _, snapshot in w["task_items"]
    ] == before
    assert db_session.scalar(select(InspectionResult)) is None
    listed = w["admin"].get(
        f"/api/v1/projects/{w['project'].id}/inspection-tasks",
        params={"needs_reinspection": "true"},
    )
    assert listed.status_code == 200, listed.text
    assert listed.json()["items"] == []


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
            response = _change(w, title=f"標準 {edit_number}")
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
    assert all(row["has_result"] for row in _impact(w))
    assert edit_count() == edit_one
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


def test_restore_batches_result_voiding_across_changed_items(
    db_session, make_client, capsys
):
    """恢復一／兩個變更項目皆只發出一次結果作廢 UPDATE。"""
    from sqlalchemy import event

    from app.db.engine import get_engine

    w = _result_world(db_session, make_client, multiple_items=True)
    engine = get_engine()
    counts = []
    statements = []

    def record(conn, cursor, statement, params, context, many):
        statements.append(statement.lstrip().upper())

    for changed_count in (1, 2):
        for _, snapshot in w["task_items"]:
            point = db_session.scalar(
                select(TaskSnapshotPoint).where(
                    TaskSnapshotPoint.snapshot_id == snapshot.id
                )
            )
            creating = changed_count == 1 or snapshot == w["snapshot"]
            body: dict[str, str | int] = {"outcome": "PASS"}
            if not creating:
                body["expected_revision"] = 1
            saved = _put(w, body, point_id=point.source_point_id)
            assert saved.status_code == (201 if creating else 200), saved.text
        cancelled = w["admin"].post(
            f"/api/v1/inspection-tasks/{w['task_id']}:cancel",
            json={"reason": "暫停"},
        )
        assert cancelled.status_code == 200, cancelled.text
        changed = _change(w, title=f"恢復標準 {changed_count}")
        assert changed.status_code == 200, changed.text
        if changed_count == 2:
            changed = w["admin"].patch(
                f"/api/v1/projects/{w['project'].id}/inspection-items/"
                f"{w['item_two'].id}",
                json={"title": "另一項目新標準", "reinspect": True},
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
        updates = [
            sql
            for sql in statements
            if sql.startswith("UPDATE INSPECTION_RESULTS ")
        ]
        selects = [sql for sql in statements if sql.startswith("SELECT")]
        assert selects and len(updates) == 1
        counts.append(len(selects))
        db_session.expire_all()
        results = db_session.scalars(select(InspectionResult)).all()
        assert sum(r.voided_at is not None for r in results) == (
            1 if changed_count == 1 else 3
        )
    # 快照及來源標準仍按不同項目載入；明列現況，不宣稱整條路徑 O(1)。
    assert counts[0] > 0 and 0 < counts[1] <= counts[0] + 10
    with capsys.disabled():
        print(
            f"T4 restore {engine.dialect.name} SELECT counts: {counts}; "
            "result UPDATE: [1, 1]",
            flush=True,
        )


def test_standard_change_action_uses_locked_task_status(
    db_session, make_client, monkeypatch
):
    """回應採用鎖後狀態，避免取鎖前的舊狀態誤述退回動作。"""
    from sqlalchemy import update

    from app.services import project_inspection_items_edit

    w = _result_world(db_session, make_client)
    original = project_inspection_items_edit.update_project_item_usage

    def complete_before_lock(session, **kwargs):
        session.execute(
            update(InspectionTask)
            .where(InspectionTask.id == UUID(w["task_id"]))
            .values(status="COMPLETED")
            .execution_options(synchronize_session=False)
        )
        return original(session, **kwargs)

    monkeypatch.setattr(
        project_inspection_items_edit,
        "update_project_item_usage",
        complete_before_lock,
    )
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    affected = changed.json()["affected_tasks"]
    assert len(affected) == 1
    assert affected[0]["prior_status"] == "COMPLETED"
    assert affected[0]["status"] == "COMPLETED"
    assert affected[0]["action"] == "updated"


def test_standard_change_omits_draft_deleted_before_lock(
    db_session, make_client, monkeypatch
):
    """取鎖前已刪除的草稿不列入影響清單，也不讀取過時狀態。"""
    from app.services import project_inspection_items_edit

    w = _result_world(db_session, make_client)
    deleted_id = _draft(w, "刪除交錯")
    original = project_inspection_items_edit.update_project_item_usage

    def delete_before_lock(session, **kwargs):
        task = session.get(InspectionTask, deleted_id)
        assert task.status == "DRAFT"
        session.delete(task)
        session.flush()
        return original(session, **kwargs)

    monkeypatch.setattr(
        project_inspection_items_edit,
        "update_project_item_usage",
        delete_before_lock,
    )
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    assert [row["task_id"] for row in changed.json()["affected_tasks"]] == [
        w["task_id"]
    ]
    assert db_session.get(InspectionTask, deleted_id) is None
