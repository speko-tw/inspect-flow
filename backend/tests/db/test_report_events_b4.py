"""RPT-AC70：真 PostgreSQL 列鎖使並行列印標示只有一筆生效。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Event

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.errors import APIError
from app.auth.dependencies import acting_as
from app.models import AuditLog, ReportEvent, User
from app.services import report_events
from tests.api.test_report_delivery_b4 import _publish
from tests.db.test_project_lifecycle_postgresql import _wait_for_lock
from tests.db.test_report_sources_b3 import (
    _dispose_shared_engine,
    _seed,
    db_session,
    engine,
    migrated_url,
)

__all__ = ["_dispose_shared_engine", "db_session", "engine", "migrated_url"]


@pytest.mark.parametrize("commit_first", [False, True])
def test_concurrent_print_mark_waits_and_rechecks(
    db_session, engine, monkeypatch, commit_first
):
    """提交時後到者被拒絕，回滾時後到者成功；用阻塞圖證明真的相遇。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("row-lock interleave requires PostgreSQL")
    now = datetime(2026, 12, 28, 4, tzinfo=UTC)
    monkeypatch.setattr(report_events, "utc_now", lambda: now)
    actor, world = _seed(db_session)
    report = world["report"]
    _publish(db_session, actor, report, now)
    project_id, report_id, actor_id = report.project_id, report.id, actor.id
    with acting_as(actor):
        report_events.register_event(
            db_session, project_id, report_id, actor, "SENT"
        )
        report_events.register_event(
            db_session, project_id, report_id, actor, "OWNER_ACCEPTED"
        )
    db_session.commit()
    with acting_as(actor):
        report_events.register_event(
            db_session, project_id, report_id, actor, "PRINT_READY"
        )
    holder_pid = db_session.scalar(text("SELECT pg_backend_pid()"))
    ready, waiter_pid = Event(), []

    def contender():
        with Session(engine) as second:
            second_actor = second.get(User, actor_id)
            assert second_actor is not None
            waiter_pid.append(second.scalar(text("SELECT pg_backend_pid()")))
            ready.set()
            try:
                with acting_as(second_actor):
                    report_events.register_event(
                        second,
                        project_id,
                        report_id,
                        second_actor,
                        "PRINT_READY",
                    )
                second.commit()
                return "created"
            except APIError as exc:
                second.rollback()
                return exc.code.value

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(contender)
        try:
            assert ready.wait(10)
            _wait_for_lock(engine, waiter_pid[0], holder_pid)
        finally:
            if commit_first:
                db_session.commit()
            else:
                db_session.rollback()
        result = future.result(timeout=10)
    expected = (
        "report.print_ready_already_registered" if commit_first else "created"
    )
    assert result == expected
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(ReportEvent)
            .where(
                ReportEvent.report_id == report_id,
                ReportEvent.kind == "PRINT_READY",
            )
        )
        == 1
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.entity_id == report_id,
                AuditLog.event_type == "report.print_ready_marked",
            )
        )
        == 1
    )
