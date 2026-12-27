"""T8 真實交易、鎖序與競爭；同組案例在 SQLite/PostgreSQL 執行。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.inspection_sheets_open import call_operation
from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Evidence,
    IdempotencyRequest,
    InspectionBatch,
    InspectionResult,
    InspectionTask,
    ResultDraft,
    TaskCorrection,
    TaskInspectionItem,
)
from app.services import inspection_sheets_open as service
from app.services.inspection_planning_locks import _lock_task
from app.services.inspection_planning_open import create_sheets
from app.services.planning_common import PlanningError
from app.services.project_lifecycle import LifecycleError
from tests.db.test_sheets_open_core import _request
from tests.db.test_sheets_open_core import setup_open as setup_open
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session


def _open(session, setup_open, count=2, dispatch=False):
    project, source, assignee = setup_open
    body = _request(source, assignee if dispatch else None)
    body["rows"] *= count
    response, _ = create_sheets(
        session, project_id=project, request=body, idempotency_key=uuid4()
    )
    session.commit()
    return response


def _ids(opened):
    return [UUID(row["sheet"]["id"]) for row in opened["items"]]


@pytest.mark.parametrize("kind", ["result", "photo", "draft", "correction"])
def test_any_historical_record_blocks_undo(
    session, operator, setup_open, kind
):
    """R41：僅歷史結果、軟刪照片、舊草稿或更正，任一也必須整組保留。"""
    opened = _open(session, setup_open)
    identity = _ids(opened)[0]
    item = session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == identity
        )
    )
    common = dict(
        project_id=setup_open[0],
        task_id=identity,
        created_by=operator.id,
        updated_by=operator.id,
    )
    if kind == "result":
        record = InspectionResult(
            **common,
            task_inspection_item_id=item.id,
            source_point_id=uuid4(),
            snapshot_revision=1,
            outcome="PASS",
            filled_by_snapshot={},
            judged_by_snapshot={},
            voided_at=utc_now(),
            void_reason="STANDARD_CHANGED",
        )
    elif kind == "photo":
        record = Evidence(
            **common,
            task_inspection_item_id=item.id,
            snapshot_revision=1,
            upload_key=uuid4(),
            request_fingerprint="0" * 64,
            uploader_snapshot={},
            label_source={},
            deleted_at=utc_now(),
            deleted_by=operator.id,
        )
    elif kind == "draft":
        record = ResultDraft(
            **common,
            source_point_id=uuid4(),
            saved_by=operator.id,
            saved_by_snapshot={},
            voided_at=utc_now(),
            void_reason="STANDARD_CHANGED",
        )
    else:
        record = TaskCorrection(
            **common,
            target_type="TASK_META",
            target_id=identity,
            before={},
            after={"name": "DEMO"},
            reason="DEMO",
            corrected_by_snapshot={},
            is_original_inspector=False,
        )
    session.add(record)
    session.commit()
    with pytest.raises(service.SheetOpenError) as raised:
        service.undo_creation_group(
            session, setup_open[0], UUID(opened["creation_group_id"])
        )
    assert raised.value.details == {
        "blocked": [{"task_id": str(identity), "reason": "HAS_RECORD"}]
    }
    session.rollback()
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 2
    )


@pytest.mark.parametrize(
    "operation",
    ["dispatch", "undo", "batch_create", "batch_rename", "batch_delete"],
)
def test_audit_failure_rolls_back_operation(
    session, operator, setup_open, monkeypatch, operation
):
    """每種寫入遇稽核故障均完整回滾，不留下局部狀態或undone標記。"""
    opened = _open(session, setup_open)
    project, _, assignee = setup_open
    batch = service.save_batch(session, project, "DEMO")
    session.commit()

    def fail(*args, **kwargs):
        raise RuntimeError("DEMO audit failure")

    monkeypatch.setattr(service, "record_audit_event", fail)
    with pytest.raises(RuntimeError, match="DEMO audit failure"):
        if operation == "dispatch":
            service.dispatch_tasks(session, project, _ids(opened), assignee)
        elif operation == "undo":
            service.undo_creation_group(
                session, project, UUID(opened["creation_group_id"])
            )
        elif operation == "batch_create":
            service.save_batch(session, project, "DEMO NEW")
        elif operation == "batch_rename":
            service.save_batch(
                session, project, "DEMO NEW", batch_id=batch["id"]
            )
        else:
            service.delete_batch(session, project, batch["id"])
    session.rollback()
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 2
    )
    assert all(
        session.get(InspectionTask, identity).status == "DRAFT"
        for identity in _ids(opened)
    )
    assert session.get(InspectionBatch, batch["id"]).name == "DEMO"
    assert (
        session.scalar(select(func.count()).select_from(InspectionBatch)) == 1
    )
    assert session.scalar(select(IdempotencyRequest)).undone_at is None


@pytest.mark.parametrize("writer_first", [True, False])
@pytest.mark.parametrize("write_kind", ["start", "draft"])
def test_undo_vs_locked_writer(
    engine,
    session,
    operator,
    setup_open,
    monkeypatch,
    writer_first,
    write_kind,
):
    """R50：以真實兩連線交錯鎖取得，禁止寫完被復原或刪完再新增。"""
    opened = _open(session, setup_open, dispatch=True)
    project = setup_open[0]
    identity = _ids(opened)[0]
    actor = operator.id
    session.rollback()
    held, release, second_started = Event(), Event(), Event()
    actual_lock = service.lock_rows

    def undo_lock(db, model, identities, **kwargs):
        rows = actual_lock(db, model, identities, **kwargs)
        if model is InspectionTask and not writer_first:
            held.set()
            assert release.wait(10)
        return rows

    monkeypatch.setattr(service, "lock_rows", undo_lock)

    def writer():
        if not writer_first:
            second_started.set()
        with Session(engine) as db:
            try:
                task = _lock_task(db, identity)
                if writer_first:
                    held.set()
                    assert release.wait(10)
                task.status = "IN_PROGRESS"
                task.started_by, task.started_at = actor, utc_now()
                if write_kind == "draft":
                    db.add(
                        ResultDraft(
                            project_id=project,
                            task_id=identity,
                            source_point_id=uuid4(),
                            saved_by=actor,
                            saved_by_snapshot={},
                            created_by=actor,
                            updated_by=actor,
                        )
                    )
                db.commit()
                return "written"
            except (PlanningError, LifecycleError):
                db.rollback()
                return "missing"

    def undo():
        if writer_first:
            second_started.set()
        with Session(engine) as db:
            try:
                call_operation(
                    db,
                    service.undo_creation_group,
                    project,
                    UUID(opened["creation_group_id"]),
                )
                db.commit()
                return "undone"
            except Exception as error:
                from app.api.errors import APIError

                if not isinstance(error, APIError):
                    raise
                assert error.status_code == 409
                assert error.code == "inspection_task.undo_blocked"
                db.rollback()
                return "blocked"

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(writer if writer_first else undo)
        assert held.wait(10)
        second = pool.submit(undo if writer_first else writer)
        assert second_started.wait(10)
        release.set()
        first_result, second_result = first.result(15), second.result(15)
    assert (first_result, second_result) == (
        ("written", "blocked") if writer_first else ("undone", "missing")
    )
    session.expire_all()
    assert session.scalar(
        select(func.count()).select_from(InspectionTask)
    ) == (2 if writer_first else 0)
    assert session.scalar(select(func.count()).select_from(ResultDraft)) == (
        1 if writer_first and write_kind == "draft" else 0
    )


def test_two_concurrent_undo_requests_delete_only_once(
    engine, session, operator, setup_open
):
    """同批復原串行後第二個請求回204，稽核不重複。"""
    from threading import Barrier

    from app.api.errors import APIError

    opened = _open(session, setup_open)
    project = setup_open[0]
    group = UUID(opened["creation_group_id"])
    start = Barrier(2)
    session.rollback()

    def send():
        with Session(engine) as db:
            start.wait(10)
            try:
                call_operation(db, service.undo_creation_group, project, group)
                db.commit()
                return 204
            except APIError as error:
                db.rollback()
                assert error.code == "inspection_task.open_request_undone"
                return error.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        result = list(pool.map(lambda _: send(), range(2)))
    assert sorted(result) == [204, 204]
    assert (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.event_type == "inspection_task.deleted")
        )
        == 2
    )


@pytest.mark.parametrize("first_action", ["rename", "delete"])
@pytest.mark.parametrize("second_action", ["rename", "delete"])
def test_batch_races_lock_before_reading(
    engine,
    session,
    operator,
    setup_open,
    monkeypatch,
    first_action,
    second_action,
):
    """批次改名撞刪除與雙刪均鎖後重讀，不留重複刪除事件。"""
    from app.api.errors import APIError

    project = setup_open[0]
    batch_id = service.save_batch(session, project, "DEMO race")["id"]
    session.commit()
    session.rollback()
    held, release, started = Event(), Event(), Event()
    actual_lock = service.lock_rows

    def locking(db, model, identities, **kwargs):
        rows = actual_lock(db, model, identities, **kwargs)
        if model is InspectionBatch and not held.is_set():
            held.set()
            assert release.wait(10)
        return rows

    monkeypatch.setattr(service, "lock_rows", locking)

    def send(action, second=False):
        with Session(engine) as db:
            if second:
                started.set()
            try:
                if action == "rename":
                    call_operation(
                        db,
                        service.save_batch,
                        project,
                        "DEMO renamed",
                        batch_id=batch_id,
                    )
                else:
                    call_operation(db, service.delete_batch, project, batch_id)
                db.commit()
                return 204
            except APIError as error:
                db.rollback()
                assert error.status_code in {404, 409}
                return error.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(send, first_action)
        assert held.wait(10)
        second = pool.submit(send, second_action, True)
        assert started.wait(10)
        release.set()
        assert first.result(15) == 204
        assert second.result(15) == (404 if first_action == "delete" else 204)
    session.expire_all()
    deleted = session.scalar(
        select(func.count(AuditLog.id)).where(
            AuditLog.entity_id == batch_id,
            AuditLog.event_type == "inspection_batch.deleted",
        )
    )
    assert deleted == int("delete" in {first_action, second_action})
