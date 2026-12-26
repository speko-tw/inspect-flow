"""DOM-R94、RPT-R25：封存與核發失敗、成員異動交錯的雙資料庫回歸。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    Report,
    ReportGenerationAttempt,
    User,
)
from app.services import project_members as members
from app.services import report_issuance as issuance
from app.services.operator import get_current_operator
from app.services.project_lifecycle import lock_lifecycle
from app.services.report_pdf import PdfConversionError
from app.storage import LocalStorage, get_storage_settings
from tests.api.permission_world import build_permission_world
from tests.api.test_report_issuance import _issue, _lifecycle
from tests.api.test_report_issuance import pending as pending
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)
from tests.db.test_project_lifecycle_postgresql import _wait_for_lock

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


@pytest.mark.parametrize("archive", [False, True])
@pytest.mark.parametrize("failure", ["pdf", "unexpected"])
def test_failed_issuance_respects_latest_lifecycle(
    pending, db_session, engine, monkeypatch, archive, failure
):
    """獨立 HTTP 交易先封存再讓轉檔失敗；結案則仍須留下失敗紀錄。"""
    world, admin, client, base, report_id = pending
    project_id = world["project"].id
    _lifecycle(client, base, "CLOSED", 0)
    storage = LocalStorage(get_storage_settings().root)
    before_keys = set(storage.iter_keys())
    with Session(engine) as probe:
        before_attempts = list(
            probe.scalars(select(ReportGenerationAttempt.id))
        )
        before_failures = list(
            probe.scalars(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.generation_failed"
                )
            )
        )
    converted = []

    def fail(_docx, *, preview):
        if archive:
            _lifecycle(client, base, "ARCHIVED", 1)
        converted.append(True)
        if failure == "pdf":
            raise PdfConversionError("conversion")
        raise RuntimeError("DEMO renderer failure")

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", fail)
    response = _issue(client, base)
    assert converted == [True]
    assert response.status_code == (409 if archive else 503), response.text
    if archive:
        assert response.json()["error"]["code"] == "project.archived"
    with Session(engine) as probe:
        project = probe.get(Project, project_id)
        report = probe.get(Report, report_id)
        assert project is not None and report is not None
        assert project.lifecycle_state == ("ARCHIVED" if archive else "CLOSED")
        assert report.status == "PENDING_ISSUE"
        assert report.preview_stale is False
        assert report.issued_at is None
        attempts = list(probe.scalars(select(ReportGenerationAttempt)))
        failures = list(
            probe.scalars(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.generation_failed"
                )
            )
        )
        assert len(attempts) == len(before_attempts) + (not archive)
        assert len(failures) == len(before_failures) + (not archive)
        if not archive:
            assert sum(a.status == "FAILED" for a in attempts) == 1
    assert set(storage.iter_keys()) == before_keys


def test_failure_record_holds_lifecycle_lock_until_commit(
    pending, engine, monkeypatch
):
    """失敗稽核寫入到提交之間，封存仍須等待共用生命週期鎖。"""
    world, _admin, client, base, _report_id = pending
    project_id = world["project"].id
    _lifecycle(client, base, "CLOSED", 0)
    real_audit = issuance.record_audit_event
    probed = []
    short = (
        create_engine(engine.url, connect_args={"timeout": 0.3})
        if engine.dialect.name == "sqlite"
        else engine
    )

    def fail(_docx, *, preview):
        raise PdfConversionError("conversion")

    def audit(db, event_type, **kwargs):
        if event_type == "report.generation_failed":
            with Session(short) as writer:
                if engine.dialect.name == "postgresql":
                    writer.execute(text("SET LOCAL lock_timeout = '300ms'"))
                with pytest.raises(OperationalError) as blocked:
                    lock_lifecycle(writer, project_id)
                if engine.dialect.name == "postgresql":
                    assert getattr(blocked.value.orig, "sqlstate", None) == (
                        "55P03"
                    )
                else:
                    assert "locked" in str(blocked.value)
                writer.rollback()
                probed.append(True)
        return real_audit(db, event_type, **kwargs)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", fail)
    monkeypatch.setattr(issuance, "record_audit_event", audit)
    try:
        response = _issue(client, base)
        assert response.status_code == 503, response.text
        assert probed == [True]
        # 正向對照：提交後同一把鎖可立即取得。
        with Session(short) as writer:
            assert (
                lock_lifecycle(writer, project_id).lifecycle_state == "CLOSED"
            )
    finally:
        if short is not engine:
            short.dispose()


@pytest.mark.parametrize("operation", ["remove", "role"])
def test_parallel_member_removal_returns_not_found(
    db_session, engine, make_client, monkeypatch, operation
):
    """不同操作者／登入交易競爭同一成員，等待者應回既有的 404 契約。"""
    world = build_permission_world(db_session, make_client)
    target_id = world.user("viewer").id
    first_actor_id = world.user("manager").id
    path = f"/api/v1/projects/{world.project.id}/members/{target_id}"
    first_client = world.client("manager")
    second_client = world.client("manager2")
    # 清掉 fixture 的唯讀交易，避免 SQLite 持有不相干的快照。
    db_session.rollback()
    held, waiting, release = Event(), Event(), Event()
    pids = {}
    real_lock = members._lock_project

    def gated_lock(db, project_id):
        actor_id = get_current_operator(db).id
        if actor_id == first_actor_id:
            real_lock(db, project_id)
            if engine.dialect.name == "postgresql":
                pids["holder"] = db.scalar(text("SELECT pg_backend_pid()"))
            held.set()
            assert release.wait(timeout=10)
        else:
            if engine.dialect.name == "postgresql":
                pids["waiter"] = db.scalar(text("SELECT pg_backend_pid()"))
                waiting.set()
            real_lock(db, project_id)

    def observe_sqlite_wait(_conn, _cursor, statement, *_args):
        # SQLite 的登入 touch／生命週期守門先取得全域寫鎖。
        if (
            engine.dialect.name == "sqlite"
            and held.is_set()
            and not release.is_set()
            and (
                statement.startswith("UPDATE auth_sessions SET ")
                or (
                    statement.startswith("UPDATE projects SET ")
                    and "lifecycle_revision=projects.lifecycle_revision"
                    in statement
                )
            )
        ):
            waiting.set()

    def second_request():
        if operation == "remove":
            return second_client.delete(path)
        return second_client.put(path + "/roles", json={"role_id": "engineer"})

    monkeypatch.setattr(members, "_lock_project", gated_lock)
    # API 使用快取的共用 engine；事件須掛在真正處理請求的引擎上。
    from app.db.engine import get_engine

    event.listen(get_engine(), "before_cursor_execute", observe_sqlite_wait)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(first_client.delete, path)
            try:
                assert held.wait(timeout=10)
                second = pool.submit(second_request)
                assert waiting.wait(timeout=10)
                if engine.dialect.name == "postgresql":
                    _wait_for_lock(engine, pids["waiter"], pids["holder"])
            finally:
                release.set()
            first_response = first.result(timeout=10)
            second_response = second.result(timeout=10)
        assert first_response.status_code == 204, first_response.text
        assert second_response.status_code == 404, second_response.text
        assert second_response.json()["error"]["code"] == "resource.not_found"
    finally:
        event.remove(
            get_engine(), "before_cursor_execute", observe_sqlite_wait
        )
    with Session(engine) as probe:
        assert probe.get(User, target_id) is not None
        assert (
            probe.scalar(
                select(ProjectMember.id).where(
                    ProjectMember.user_id == target_id
                )
            )
            is None
        )
        removed = probe.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "project_member.removed"
            )
        ).all()
        assert len(removed) == 1
        assert removed[0].created_by == first_actor_id
