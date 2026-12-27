"""RPT-R42：雙資料庫引用、作廢接點及真實 PostgreSQL 冪等阻塞。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Event
from typing import TypedDict
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.errors import APIError
from app.auth.dependencies import acting_as
from app.models import Report, ReportSelection, ReportSnapshot, User
from app.services.report_batch import create_report_batch
from app.services.report_task_references import (
    detach_task_from_open_reports,
    lock_open_reports_for_task,
    report_refs_for_tasks,
)
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    migrated_url,
)
from tests.db.test_project_lifecycle_postgresql import _wait_for_lock
from tests.report_snapshots import snapshot_payload
from tests.services.test_report_selection import _world

__all__ = ["_dispose_shared_engine", "db_session", "engine", "migrated_url"]


class _BatchArgs(TypedDict):
    """保留併發測試每個參數的實際型別，不把混合字典當成單一型別。"""

    project_id: UUID
    actor_id: UUID
    task_ids: list[UUID]
    group_by: list[str]
    template_version_id: UUID | None
    idempotency_key: UUID


def _seed(db):
    """建立兩個收錄節點來驗證同張單不重複列同一報告。"""
    actor = create_root_user_with_company(db, "DEMOB3REFS")
    make_system_admin(actor)
    db.flush()
    world = _world(db, actor)
    for order, item in enumerate([world["task_item"], world["recheck_item"]]):
        db.add(
            ReportSelection(
                report_id=world["report"].id,
                selection_type="inspection_item",
                source_record_id=item.id,
                selected=True,
                display_order=order,
                created_by=actor.id,
                updated_by=actor.id,
            )
        )
    db.flush()
    return actor, world


def _issued(db, actor, report, status):
    """只建立滿足 DB 核發不變式的合成版本，不假稱實際轉檔。"""
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=1,
        source_revision_hash="a" * 64,
        data_snapshot_json=snapshot_payload(),
        snapshot_sha256="b" * 64,
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(snapshot)
    db.flush()
    report.snapshot_id = snapshot.id
    report.status = status
    report.issued_at = datetime(2026, 12, 20, tzinfo=UTC)
    report.issued_by = actor.id
    report.issued_by_name = "示範經理"
    report.issued_docx_storage_key = "demo/issued.docx"
    report.issued_pdf_storage_key = "demo/issued.pdf"
    report.issued_docx_sha256 = "c" * 64
    report.issued_pdf_sha256 = "d" * 64
    db.flush()


@pytest.mark.parametrize(
    "status",
    [
        "DRAFT",
        "GENERATING",
        "PENDING_ISSUE",
        "ISSUED",
        "SUPERSEDED",
        "CANCELLED",
    ],
)
def test_refs_are_unique_and_exclude_historical_or_cancelled(
    db_session, status
):
    actor, world = _seed(db_session)
    report = world["report"]
    if status in {"ISSUED", "SUPERSEDED"}:
        _issued(db_session, actor, report, status)
    else:
        report.status = status
        db_session.flush()
    task_id = world["task"].id
    visible = report_refs_for_tasks(
        db_session, [task_id], include_unissued=True
    )
    assert len(visible[task_id]) == int(
        status not in {"SUPERSEDED", "CANCELLED"}
    )
    readonly = report_refs_for_tasks(
        db_session, [task_id], include_unissued=False
    )
    assert len(readonly[task_id]) == int(status == "ISSUED")
    with acting_as(actor):
        if status == "ISSUED":
            # 鎖定接點只取鎖；作廢 API 在重驗權限後才判斷已核發守門。
            assert lock_open_reports_for_task(db_session, task_id) == []
            assert visible[task_id][0]["state"] == "ISSUED"
        else:
            locked = lock_open_reports_for_task(db_session, task_id)
            detach_task_from_open_reports(
                db_session, task_id, locked, actor.id
            )
            rows = list(
                db_session.scalars(
                    select(ReportSelection).where(
                        ReportSelection.report_id == report.id
                    )
                )
            )
            if status in {"DRAFT", "GENERATING", "PENDING_ISSUE"}:
                assert rows == []
                assert report.preview_stale is True
            else:
                assert len(rows) == 2


def test_same_batch_key_waits_then_replays_committed_response(
    db_session, engine
):
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL blocking graph")
    actor, world = _seed(db_session)
    actor_id, task_id, project_id = (
        actor.id,
        world["task"].id,
        world["project"].id,
    )
    version_id = world["report"].template_version_id
    db_session.commit()
    key = uuid4()
    args: _BatchArgs = _BatchArgs(
        project_id=project_id,
        actor_id=actor_id,
        task_ids=[task_id],
        group_by=[],
        template_version_id=version_id,
        idempotency_key=key,
    )
    with acting_as(actor):
        expected, replay = create_report_batch(db_session, **args)
    assert replay is False
    first_pid = db_session.scalar(text("SELECT pg_backend_pid()"))
    ready, waiter_pid = Event(), []

    def contender():
        with Session(engine) as second:
            contender_actor = second.get(User, actor_id)
            assert contender_actor is not None
            waiter_pid.append(second.scalar(text("SELECT pg_backend_pid()")))
            ready.set()
            with acting_as(contender_actor):
                result = create_report_batch(second, **args)
            second.commit()
            return result

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(contender)
        try:
            assert ready.wait(10)
            _wait_for_lock(engine, waiter_pid[0], first_pid)
        finally:
            db_session.commit()
        actual, replay = future.result(timeout=10)
    assert replay is True
    assert actual == expected
    assert db_session.scalar(select(func.count()).select_from(Report)) == 2


def test_child_set_change_retries_without_partial_batch(
    db_session, monkeypatch
):
    """重現首次列舉與鎖單之間新增子項的窗口，不能偷偷收未鎖來源。"""
    from app.models import (
        IdempotencyRequest,
        InspectionTask,
        ProjectInspectionItem,
        TaskInspectionItem,
    )
    from app.services import report_batch as batch

    actor, world = _seed(db_session)
    checklist = ProjectInspectionItem(
        project_id=world["project"].id,
        sequence=99,
        title="示範新增檢查表",
        instruction="",
        created_by=actor.id,
        updated_by=actor.id,
    )
    db_session.add(checklist)
    db_session.flush()
    actual_lock = batch.lock_rows
    inserted = []

    def inject(db, model, ids, **kwargs):
        locked = actual_lock(db, model, ids, **kwargs)
        if model is InspectionTask and not inserted:
            child = TaskInspectionItem(
                task_id=world["task"].id,
                project_id=world["project"].id,
                project_inspection_item_id=checklist.id,
                item_status="COMPLETED",
                created_by=actor.id,
                updated_by=actor.id,
            )
            db.add(child)
            db.flush()
            inserted.append(child.id)
        return locked

    monkeypatch.setattr(batch, "lock_rows", inject)
    with acting_as(actor), pytest.raises(APIError) as caught:
        create_report_batch(
            db_session,
            project_id=world["project"].id,
            actor_id=actor.id,
            task_ids=[world["task"].id],
            group_by=[],
            template_version_id=world["report"].template_version_id,
            idempotency_key=uuid4(),
        )
    assert caught.value.code.value == "server.busy"
    assert inserted
    assert db_session.scalar(select(func.count()).select_from(Report)) == 1
    assert (
        db_session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 0
    )


@pytest.mark.parametrize("commit_void", [False, True])
def test_selection_waits_for_void_then_rechecks(
    db_session, engine, commit_void
):
    """新增收錄在單的作廢鎖後等待；作廢成功拒收，回滾則可保存。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL blocking graph")
    from app.models import InspectionTask
    from app.services.lock_rows import lock_rows
    from app.services.report_selection import save_report_selections
    from app.services.report_state import lock_report_row

    actor, world = _seed(db_session)
    for selection in list(db_session.scalars(select(ReportSelection))):
        db_session.delete(selection)
    db_session.commit()
    actor_id, task_id = actor.id, world["task"].id
    report_id, item_id = world["report"].id, world["task_item"].id
    first_pid = db_session.scalar(text("SELECT pg_backend_pid()"))
    task = lock_rows(db_session, InspectionTask, [task_id])[0]
    task.status = "CANCELLED"
    task.cancelled_from_status = "COMPLETED"
    task.cancellation_reason = "示範作廢"
    task.cancelled_at = datetime(2026, 12, 21, tzinfo=UTC)
    task.cancelled_by = actor_id
    db_session.flush()
    ready, waiter_pid = Event(), []

    def select_source():
        with Session(engine) as second:
            second_actor = second.get(User, actor_id)
            assert second_actor is not None
            waiter_pid.append(second.scalar(text("SELECT pg_backend_pid()")))
            ready.set()
            try:
                with acting_as(second_actor):
                    lock_report_row(second, report_id)
                    save_report_selections(
                        second,
                        report_id,
                        actor_id,
                        [
                            {
                                "selection_type": "inspection_item",
                                "source_record_id": str(item_id),
                                "selected": True,
                            }
                        ],
                    )
                second.commit()
                return "saved"
            except APIError:
                second.rollback()
                return "rejected"

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(select_source)
        try:
            assert ready.wait(10)
            _wait_for_lock(engine, waiter_pid[0], first_pid)
        finally:
            if commit_void:
                db_session.commit()
            else:
                db_session.rollback()
        assert future.result(timeout=10) == (
            "rejected" if commit_void else "saved"
        )
    rows = list(
        db_session.scalars(
            select(ReportSelection).where(
                ReportSelection.report_id == report_id,
            )
        )
    )
    assert len(rows) == int(not commit_void)
