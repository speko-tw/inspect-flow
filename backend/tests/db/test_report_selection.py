"""RPT-AC02、AC12：用遷移後資料庫驗證勾選寫入及來源過期。"""

from pathlib import Path

from alembic.config import Config
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings
from app.services.report_selection import (
    detect_stale_preview,
    list_report_sources,
    save_report_selections,
)
from app.services.report_view_model import build_report_view_model
from tests.db.conftest import create_root_user_with_company
from tests.services.test_report_selection import _world

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"


def test_report_selection_persists_and_detects_database_source_changes(
    db_url,
):
    command.upgrade(Config(str(_CONFIG)), "head")
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            operator = create_root_user_with_company(session, "RPT900DB")
            world = _world(session, operator)
            report_id = world["report"].id
            save_report_selections(
                session,
                report_id,
                operator.id,
                [
                    {
                        "selection_type": "inspection_item",
                        "source_record_id": world["task_item"].id,
                        "selected": True,
                    },
                    {
                        "selection_type": "inspection_point",
                        "source_record_id": world["point"].id,
                        "selected": True,
                    },
                    {
                        "selection_type": "result",
                        "source_record_id": world["result"].id,
                        "selected": True,
                    },
                ],
            )
            view_model = build_report_view_model(
                session,
                report_id,
                generated_by=operator.id,
                generated_at=world["task_item"].created_at,
            )
            session.flush()
            report = world["report"]
            from app.models import ReportSnapshot

            snapshot = ReportSnapshot(
                report_id=report_id,
                form_revision=report.form_revision,
                source_revision_hash=view_model["source_revision_hash"],
                data_snapshot_json=view_model,
                snapshot_sha256="a" * 64,
                created_by=operator.id,
                updated_by=operator.id,
            )
            session.add(snapshot)
            session.flush()
            report.snapshot_id = snapshot.id
            report.status = "PENDING_ISSUE"
            report.preview_stale = False
            session.commit()

            session.expire_all()
            current = list_report_sources(session, report_id)
            assert (
                current["source_revision_hash"]
                == view_model["source_revision_hash"]
            )
            assert detect_stale_preview(session, report_id) is False
            report_row = session.get(type(report), report_id)
            result_row = session.get(type(world["result"]), world["result"].id)
            assert report_row is not None and result_row is not None
            result_row.comment = "合成 DB 來源更新"
            session.commit()
            assert detect_stale_preview(session, report_id) is True
            session.commit()
    finally:
        engine.dispose()
