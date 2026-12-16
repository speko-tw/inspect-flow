"""RPT-R12：完成預覽時，來源寫入者與修訂檢查到提交之間必須序列化。

同一個測試在 SQLite（全域寫鎖）與 PostgreSQL（列鎖）都執行：
在「重算來源修訂之後、提交之前」讓另一條連線嘗試寫入來源列，
它必須被擋住，提交後再寫入則依既有過期規則讓預覽標過期。
"""

from pathlib import Path
from uuid import UUID

from sqlalchemy import create_engine, select, text, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.models import InspectionPlan, InspectionTask, ProjectZone, Report
from app.services import report_generation as generation
from app.services.report_selection import detect_stale_preview
from tests.api.test_report_generation import (
    _install_output_stubs,
    _make_client,
    _selections,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)
from tests.services.test_report_selection import _world

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


def test_source_writer_waits_between_recheck_and_commit(
    db_session, engine, make_client, monkeypatch, tmp_path: Path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENSRCLOCK")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    project_id = world["project"].id
    result_type, result_id = type(world["result"]), world["result"].id
    probes: dict[str, bool] = {}

    def writer_is_blocked() -> bool:
        """另開連線模擬來源寫入者（鎖 Plan／Task、改分區名）；回傳是否被擋。"""
        if engine.dialect.name == "postgresql":
            blocked = []
            for model in (InspectionPlan, InspectionTask, ProjectZone):
                with Session(engine) as writer:
                    try:
                        writer.execute(
                            select(model.id)
                            .where(model.project_id == project_id)
                            .with_for_update(nowait=True)
                        ).all()
                        blocked.append(False)
                    except OperationalError:
                        blocked.append(True)
                    finally:
                        writer.rollback()
            # rename_project_zone 只 UPDATE 分區列：等不到鎖就會逾時。
            with Session(engine) as writer:
                try:
                    writer.execute(text("SET LOCAL lock_timeout = '300ms'"))
                    writer.execute(
                        update(ProjectZone)
                        .where(ProjectZone.project_id == project_id)
                        .values(name=ProjectZone.name)
                    )
                    blocked.append(False)
                except OperationalError:
                    blocked.append(True)
                finally:
                    writer.rollback()
            return all(blocked)
        # SQLite：0.5 秒逾時，寫鎖仍在產製交易手上就會 database is locked。
        short = create_engine(engine.url, connect_args={"timeout": 0.5})
        try:
            with Session(short) as writer:
                writer.execute(
                    update(ProjectZone)
                    .where(ProjectZone.project_id == project_id)
                    .values(updated_at=ProjectZone.updated_at)
                )
                writer.commit()
            return False
        except OperationalError:
            return True
        finally:
            short.dispose()

    real_complete = generation.complete_preview

    def probing_complete(*args, **kwargs):
        # complete_preview 在重算來源修訂之後、commit 之前被呼叫。
        probes["blocked"] = writer_is_blocked()
        return real_complete(*args, **kwargs)

    monkeypatch.setattr(generation, "complete_preview", probing_complete)
    response = client.post(
        f"/api/v1/projects/{project_id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 201, response.text
    assert probes == {"blocked": True}
    # 寫入者排在完成之後：提交後可以寫，預覽依既有規則被偵測為過期。
    with Session(engine) as writer:
        row = writer.get(result_type, result_id)
        assert row is not None
        row.comment = "提交後更新"
        writer.commit()
    db_session.expire_all()
    report = db_session.get(Report, UUID(response.json()["report_id"]))
    assert report is not None
    assert report.status == "PENDING_ISSUE"
    assert detect_stale_preview(db_session, report.id) is True
