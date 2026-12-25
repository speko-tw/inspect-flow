"""CMV T4：標準變更與同交易作廢的真 HTTP 驗收。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models import (
    Evidence,
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from tests.api.test_completion_validation import (
    _check,
    _complete,
    _member_id,
    _ready,
)
from tests.api.test_evidence_mutations import _source_points
from tests.api.test_evidence_upload import _jpeg, _upload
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


def test_voids_only_changed_item_and_can_complete_again(
    db_session, make_client, monkeypatch, tmp_path
):
    """AC12／21：X 作廢、Y 保留，歷史可讀，補查後可再次完成。"""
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
            {"outcome": "NA", "na_reason": "未施作"},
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
        r.id: (r.updated_by, r.updated_at, r.recorded_by_snapshot)
        for r in db_session.scalars(select(InspectionResult))
    }
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    old = [r for r in results if r.task_inspection_item_id != other_item.id]
    assert len(old) == 3
    assert all(r.void_reason == "STANDARD_CHANGED" for r in old)
    assert all(r.voided_at is not None for r in old)
    assert all(
        r.voided_at is None for r in results if r.source_point_id in other_ids
    )
    photos = db_session.scalars(select(Evidence)).all()
    assert photos and all(p.void_reason == "STANDARD_CHANGED" for p in photos)
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_at is task.completed_by is None
    assert task.completed_by_snapshot is None
    assert task.proxy_entry is False and task.actual_inspector is None
    # CMV-R15：退回時一併清除代登身分鍵，重新完成才再記錄。
    assert task.actual_inspector_identity_type is None
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None
    assert db_session.get(InspectionPlan, task.plan_id).status == "IN_PROGRESS"
    item = db_session.get(TaskInspectionItem, w["task_item"].id)
    assert item.needs_reinspection and item.item_status == "PENDING"
    summary = _impact(w)[0]
    assert not summary["has_result"] and not summary["has_defects"]
    assert summary["defect_count"] == 0
    assert _complete(w).status_code == 422
    checked = _check(w).json()
    assert not checked["ready"]
    assert checked["summary"]["answered_count"] == len(other_points)
    voided = w["admin"].get(
        f"/api/v1/inspection-tasks/{w['task_id']}/voided-results"
    )
    assert voided.status_code == 200, voided.text
    assert {r["point_id"] for r in voided.json()["items"]} == {
        str(r.source_point_id) for r in old
    }
    assert all(
        r["void_reason"] == "STANDARD_CHANGED" for r in voided.json()["items"]
    )
    # 作廢由管理者執行，結果仍須指向最後實際填寫者。
    assert all(
        not row["recorded_by"]["is_me"] for row in voided.json()["items"]
    )
    assert all(
        (r.updated_by, r.updated_at, r.recorded_by_snapshot)
        == before_writers[r.id]
        for r in old
    )
    for index, point in enumerate(w["points"]):
        saved = _put(
            w,
            {"outcome": "NA", "na_reason": "未施作"},
            point_id=point.source_point_id,
        )
        assert saved.status_code == 201, saved.text
        db_session.refresh(item)
        assert item.needs_reinspection == (index < 2)
    assert _complete(w).status_code == 200
    assert db_session.get(InspectionResult, old[0].id).voided_at is not None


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
    assert w["task_item"].needs_reinspection == (kind != "none")
    assert w["task_item"].item_status == "PENDING"
    assert not _impact(w)[0]["has_result"]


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
    assert w["task_item"].needs_reinspection == reinspect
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
                {"outcome": "NA", "na_reason": "未施作"},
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
    plan = db_session.get(InspectionPlan, task.plan_id)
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
    before_plan_status = plan.status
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
            assert session.get(InspectionResult, result_id).voided_at
            assert session.get(Evidence, photo_id).voided_at
            if state == "completed":
                changed_task = session.get(InspectionTask, task.id)
                assert changed_task.status == "IN_PROGRESS"
                assert changed_task.completed_by is None
                assert changed_task.completed_at is None
                assert changed_task.completed_by_snapshot is None
                assert changed_task.proxy_entry is False
                assert changed_task.actual_inspector is None
                assert changed_task.actual_inspector_identity_type is None
                assert changed_task.actual_inspector_project_member_id is None
                assert changed_task.actual_inspector_user_id is None
                assert session.get(InspectionPlan, plan.id).status == (
                    "IN_PROGRESS"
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
    assert plan.status == before_plan_status
    assert files == {
        p.name: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()
    }


def test_legacy_completed_requires_every_item_after_standard_change(
    db_session, make_client
):
    """AC35：舊完成任務無結果，重查後未修改的 Y 仍須補齊。"""
    w = _result_world(db_session, make_client, multiple_items=True)
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    task.status = "COMPLETED"
    plan = db_session.get(InspectionPlan, task.plan_id)
    plan.status = "COMPLETED"
    db_session.commit()
    changed = _change(w)
    assert changed.status_code == 200, changed.text
    affected = changed.json()["affected_tasks"]
    assert len(affected) == 1
    assert affected[0]["prior_status"] == "COMPLETED"
    assert affected[0]["action"] == "returned_to_in_progress"
    assert affected[0]["needs_reinspection"] is True
    db_session.refresh(w["task_item"])
    assert w["task_item"].needs_reinspection is True
    detail = w["admin"].get(f"/api/v1/inspection-tasks/{w['task_id']}")
    assert detail.status_code == 200, detail.text
    pending = [
        row["id"]
        for row in detail.json()["items"]
        if row["needs_reinspection"]
    ]
    assert pending == [str(w["item"].id)]
    listed = w["admin"].get(
        f"/api/v1/projects/{w['project'].id}/inspection-tasks",
        params={"needs_reinspection": "true"},
    )
    assert listed.status_code == 200, listed.text
    assert [row["id"] for row in listed.json()["items"]] == [w["task_id"]]
    assert _complete(w).status_code == 422
    for point in w["points"]:
        response = _put(
            w,
            {"outcome": "NA", "na_reason": "不適用"},
            point_id=point.source_point_id,
        )
        assert response.status_code == 201, response.text
    checked = _check(w).json()
    assert not checked["ready"]
    other_item = next(
        item for item, _ in w["task_items"] if item.id != w["task_item"].id
    )
    assert any(
        p["item_id"] == str(other_item.id) and p["kind"] == "result_missing"
        for p in checked["problems"]
    )
    assert _complete(w).status_code == 422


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
        created = w["admin"].post(
            f"/api/v1/inspection-plans/{w['plan_id']}/tasks",
            json={"name": "批次結果作廢", "item_ids": [str(w["item"].id)]},
        )
        assert created.status_code == 201, created.text
        task_id = created.json()["id"]
        dispatched = w["admin"].post(
            f"/api/v1/inspection-tasks/{task_id}:dispatch"
        )
        assert dispatched.status_code == 200, dispatched.text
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
    assert len(items) == 4 and all(i.needs_reinspection for i in items)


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
    assert affected[0]["status"] == "IN_PROGRESS"
    assert affected[0]["action"] == "returned_to_in_progress"


def test_standard_change_omits_draft_deleted_before_lock(
    db_session, make_client, monkeypatch
):
    """取鎖前已刪除的草稿不列入影響清單，也不讀取過時狀態。"""
    from app.services import project_inspection_items_edit

    w = _result_world(db_session, make_client)
    created = w["admin"].post(
        f"/api/v1/inspection-plans/{w['plan_id']}/tasks",
        json={"name": "刪除交錯", "item_ids": [str(w["item"].id)]},
    )
    assert created.status_code == 201, created.text
    deleted_id = UUID(created.json()["id"])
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
