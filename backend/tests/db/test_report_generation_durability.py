"""RPT-R11／R12：預覽提交回覆遺失時，保留成功產物。"""

import hashlib
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Report, ReportGenerationAttempt
from app.services import report_generation as generation
from app.storage import LocalStorage
from tests.api.test_report_generation import _install_output_stubs, _selections
from tests.db.conftest import create_root_user_with_company
from tests.db.test_evidence_office_postgresql import migrated_url
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
)
from tests.services.test_report_selection import _world

__all__ = ["migrated_url", "_dispose_shared_engine", "db_session", "engine"]


@pytest.mark.parametrize("notification", ["after_commit", "before_callback"])
def test_preview_lost_commit_reply_keeps_published_artifacts(
    db_session, engine, monkeypatch, tmp_path, notification
):
    """分別模擬 after_commit 後、DB commit 後但 callback 前失聯。"""
    root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "DEMO")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    project_id, user_id = world["project"].id, user.id
    selections = _selections(world)
    db_session.rollback()
    original = Session.commit
    injected = []

    def lost_reply(session):
        publishing = any(
            isinstance(row, Report) and row.status == "PENDING_ISSUE"
            for row in session.identity_map.values()
        )
        if publishing and not injected:
            injected.append(True)
            if notification == "before_callback":
                # 真的 Session.commit 會先送出 before_commit（已嘗試提交），
                # 再發 DBAPI commit；這裡略過 Session 的流程，補上同一個事件。
                session.dispatch.before_commit(session)
                # 真 DBAPI commit 已落地，Session 尚未收到 after_commit。
                session.connection().connection.driver_connection.commit()
                raise OSError("injected commit acknowledgement lost")
            original(session)
            raise OSError("injected commit acknowledgement lost")
        return original(session)

    monkeypatch.setattr(Session, "commit", lost_reply)
    result = generation.generate_report(
        db_session,
        LocalStorage(root),
        project_id=project_id,
        actor_id=user_id,
        selections=selections,
    )
    assert injected == [True]
    assert isinstance(result, generation.GenerationFailure)
    with Session(engine) as fresh:
        report = fresh.scalars(
            select(Report).where(
                Report.project_id == project_id,
                Report.preview_docx_storage_key.is_not(None),
            )
        ).one()
        assert report.status == "PENDING_ISSUE"
        attempt = fresh.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report.id
            )
        ).one()
        assert attempt.status == "SUCCEEDED"
        for key, digest in (
            (report.preview_docx_storage_key, report.preview_docx_sha256),
            (report.preview_pdf_storage_key, report.preview_pdf_sha256),
        ):
            assert key is not None
            with LocalStorage(root).open(UUID(key)) as stream:
                assert hashlib.sha256(stream.read()).hexdigest() == digest
