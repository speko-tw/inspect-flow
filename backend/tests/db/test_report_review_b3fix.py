"""B3FIX：跨資料庫列印聚合、1200 版量測與不可降版的證據。"""

from datetime import UTC, datetime, timedelta
from time import perf_counter
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from alembic import command
from app.models import Report, ReportEvent, ReportSeries, ReportSnapshot
from app.services import report_events
from app.services.report_print_ready import count_print_ready
from tests.api.conftest import make_client as make_client
from tests.api.test_report_review_b3fix import (
    pending as pending,
)
from tests.api.test_report_review_b3fix import (
    source_env as source_env,
)
from tests.api.test_report_review_b3fix import (
    test_missing_active_default_falls_back_with_warning,
    test_numbering_stale_reason_is_distinct,
    test_single_and_batch_share_numbering_scope,
)
from tests.db.test_migrations import _alembic_config
from tests.db.test_report_sources_b3 import (
    _dispose_shared_engine,
    _seed,
    db_session,
    engine,
    migrated_url,
)

__all__ = [
    "test_missing_active_default_falls_back_with_warning",
    "test_numbering_stale_reason_is_distinct",
    "test_single_and_batch_share_numbering_scope",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "migrated_url",
]


def _history(db, actor, world, count):
    """合成每系列六版，快照與檔案欄位只提供合法 metadata。"""
    now = datetime(2026, 12, 28, 4, tzinfo=UTC)
    series_rows = [
        ReportSeries(
            id=uuid4(),
            project_id=world["project"].id,
            document_number=f"DEMO-RPT-{index:04}",
            created_by=actor.id,
            updated_by=actor.id,
        )
        for index in range(count)
    ]
    db.add_all(series_rows)
    db.flush()
    rows = [
        Report(
            id=uuid4(),
            series_id=series.id,
            project_id=series.project_id,
            template_version_id=world["report"].template_version_id,
            revision=revision,
            letter_index=1,
            send_no=revision,
            created_by=actor.id,
            updated_by=actor.id,
        )
        for series in series_rows
        for revision in range(1, 7)
    ]
    db.add_all(rows)
    db.flush()
    snapshots = [
        ReportSnapshot(
            id=uuid4(),
            report_id=row.id,
            form_revision=1,
            source_revision_hash="a" * 64,
            data_snapshot_json={},
            snapshot_sha256="b" * 64,
            created_by=actor.id,
            updated_by=actor.id,
        )
        for row in rows
    ]
    db.add_all(snapshots)
    db.flush()
    for row, snapshot in zip(rows, snapshots, strict=True):
        row.snapshot_id = snapshot.id
        row.status = "ISSUED" if row.revision == 6 else "SUPERSEDED"
        row.issued_at = now
        row.issued_by = actor.id
        row.issued_by_name = "DEMO"
        row.issued_docx_storage_key = str(uuid4())
        row.issued_pdf_storage_key = str(uuid4())
        row.issued_docx_sha256 = "c" * 64
        row.issued_pdf_sha256 = "d" * 64
    db.flush()
    events = []
    for row in rows:
        if row.revision not in {1, 6}:
            continue
        kinds = (
            [("OWNER_ACCEPTED", "RESPONSE", "EXTERNAL")]
            if (row.revision == 1)
            else [("PRINT_READY", "PRINT", "INTERNAL")]
        )
        for kind, slot, audience in kinds:
            record = ReportEvent(
                id=uuid4(),
                project_id=row.project_id,
                series_id=row.series_id,
                report_id=row.id,
                kind=kind,
                slot=slot,
                slot_no=1,
                audience=audience,
                occurred_on=now.date(),
                created_at=now,
                actor_id=actor.id,
                actor_name="DEMO",
                payload_json={},
            )
            db.add(record)
            events.append(record)
    db.commit()
    return rows, events, now


@pytest.mark.parametrize("series_count", [1, 200])
def test_print_ready_aggregate_fixed_query_count(
    db_session, engine, monkeypatch, series_count
):
    """一個系列及 200×6 版均只發出一條 SELECT，不載入快照或實體。"""
    actor, world = _seed(db_session)
    rows, events, now = _history(db_session, actor, world, series_count)
    monkeypatch.setattr(report_events, "utc_now", lambda: now)
    project_id = world["project"].id
    db_session.expire_all()
    queries = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            queries.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        started = perf_counter()
        result = count_print_ready(db_session, project_id)
        elapsed = perf_counter() - started
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert result == series_count
    assert len(queries) == 1
    assert "report_snapshots" not in queries[0]
    assert "payload_json" not in queries[0]
    assert "issued_docx_storage_key" not in queries[0]
    print(
        f"DEMO {engine.dialect.name} series={series_count} revisions=6 "
        f"queries={len(queries)} elapsed_seconds={elapsed:.6f}"
    )


def test_print_ready_aggregate_matches_all_states(db_session, monkeypatch):
    """接受、拒絕、退回、作廢、更正版與台北 D+14/D+15 同舊政策相符。"""
    actor, world = _seed(db_session)
    rows, events, now = _history(db_session, actor, world, 1)
    clock = [now]
    monkeypatch.setattr(report_events, "utc_now", lambda: clock[0])
    current = rows[-1]

    def matches(expected):
        db_session.flush()
        assert (
            report_events.print_state(current, rows, events)["print_ready"]
            is expected
        )
        assert count_print_ready(db_session, current.project_id) == int(
            expected
        )

    def add(kind, owner, *, void=None, day=None):
        record = ReportEvent(
            id=uuid4(),
            project_id=current.project_id,
            series_id=current.series_id,
            report_id=owner.id,
            kind=kind,
            audience="INTERNAL" if kind == "EVENT_VOIDED" else "EXTERNAL",
            slot={
                "PAPER_RETURNED": "PAPER_RETURN",
                "OWNER_REJECTED": "RESPONSE",
            }.get(kind),
            slot_no=None if void else 1,
            void_of_event_id=void.id if void else None,
            note="DEMO",
            occurred_on=day or now.date(),
            created_at=now,
            actor_id=actor.id,
            actor_name="DEMO",
            payload_json={},
        )
        db_session.add(record)
        events.append(record)
        return record

    matches(True)
    clock[0] = now + timedelta(days=14)
    matches(True)
    clock[0] = now + timedelta(days=15)
    matches(False)
    clock[0] = now
    rejected = add("OWNER_REJECTED", rows[1])
    matches(False)
    add("EVENT_VOIDED", rows[1], void=rejected)
    matches(True)
    returned = add("PAPER_RETURNED", rows[0])
    matches(False)
    add("EVENT_VOIDED", rows[0], void=returned)
    matches(True)
    add("EVENT_VOIDED", current, void=events[1])
    matches(False)


def test_m3_downgrade_fails_without_changing_schema_or_rows(
    db_session, engine
):
    """禁止降版須真跑 migration，版本與既有資料都保留。"""
    from sqlalchemy import inspect, text

    actor, world = _seed(db_session)
    db_session.commit()
    project_id = world["project"].id
    version = db_session.scalar(
        text("SELECT version_num FROM alembic_version")
    )
    assert version == "c1172a1b2c3d"
    tables = inspect(engine).get_table_names()
    db_session.rollback()
    with pytest.raises(RuntimeError, match="M3 不支援降版"):
        command.downgrade(_alembic_config(), "-1")
    assert inspect(engine).get_table_names() == tables
    assert (
        db_session.scalar(text("SELECT version_num FROM alembic_version"))
        == version
    )
    assert (
        db_session.scalar(
            select(Report.id).where(Report.project_id == project_id)
        )
        is not None
    )
