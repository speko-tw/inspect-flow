"""M2 在有資料的歷史庫保護永久資料與報告編號（SHT-AC09）。"""

import pytest
from sqlalchemy import inspect, text

from alembic import command
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.harness import DatabaseFactory
from tests.db.upgrade.upgrade_audit import (
    REPORT_DOMAIN_TABLES,
    TASK_DOMAIN_TABLES,
    find_orphans,
)


@pytest.mark.parametrize(
    "variant", ["populated", "reports_only", "tasks_only", "empty"]
)
def test_m2_clears_only_reset_domain(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    variant: str,
):
    """使用原升級工廠，逐表驗證保留列與報告結構。"""
    target = database_factory.target(variant)
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), "b0801c4a7e11")
    before, _ = target.snapshot()
    from tests.fixtures.upgrade.report_number_floor import required_high_water

    numbers: dict[str, list[str]] = {}
    for row in before.tables["report_series"].rows.values():
        numbers.setdefault(str(row["project_id"]), []).append(
            row["document_number"]
        )
    floors = required_high_water(numbers)
    command.upgrade(_alembic_config(), "b0802d6f9a31")
    after, _ = target.snapshot()
    for name, table in before.tables.items():
        if name in TASK_DOMAIN_TABLES:
            if name in after.tables:
                assert after.tables[name].row_count == 0
            continue
        if name in REPORT_DOMAIN_TABLES:
            assert after.tables[name].row_count == 0
            assert after.tables[name].structure == table.structure
        elif name != "report_sequences":
            assert after.tables[name] == table
    with target.connection() as connection:
        assert find_orphans(connection) == []
        tables = inspect(connection).get_table_names()
        assert "inspection_plans" not in tables
        assert "result_follow_ups" not in tables
        assert {
            "inspection_batches",
            "result_drafts",
            "result_deficiencies",
            "deficiency_follow_ups",
            "idempotency_requests",
        } <= set(tables)
        sequences = list(
            connection.execute(
                text(
                    "SELECT project_id, scope_key, last_sequence "
                    "FROM report_sequences"
                )
            ).mappings()
        )
        by_scope = {
            (str(r["project_id"]).replace("-", ""), r["scope_key"]): r[
                "last_sequence"
            ]
            for r in sequences
        }
        for key, floor in floors.items():
            assert by_scope[key] >= floor
        for row in sequences:
            key = (str(row["project_id"]).replace("-", ""), row["scope_key"])
            old = [
                old
                for old in before.tables["report_sequences"].rows.values()
                if (str(old["project_id"]).replace("-", ""), old["scope_key"])
                == key
            ]
            if old:
                assert row["last_sequence"] >= old[0]["last_sequence"]


@pytest.mark.parametrize(
    "table", sorted(TASK_DOMAIN_TABLES | REPORT_DOMAIN_TABLES)
)
def test_m2_guard_checks_every_reset_table(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    table: str,
):
    """M1 已完成後，M2 仍逐張拒絕未明確同意的單表資料。"""
    from tests.db.upgrade.harness import assert_gate_aborts

    target = database_factory.target_with_only(table)
    target.activate(monkeypatch)
    with monkeypatch.context() as scoped:
        scoped.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
        command.upgrade(_alembic_config(), "b0801c4a7e11")
    assert_gate_aborts(
        target, monkeypatch, _alembic_config(), "b0802d6f9a31", full=False
    )


def test_m2_downgrade_is_rejected_without_changing_schema(
    database_factory: DatabaseFactory, monkeypatch: pytest.MonkeyPatch
):
    """不可逆重建在降版前拒絕，不改版本、結構與已保留資料。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), "b0802d6f9a31")
    before, _ = target.snapshot()
    with pytest.raises(RuntimeError, match="不可逆|不支援|備份"):
        command.downgrade(_alembic_config(), "b0801c4a7e11")
    after, _ = target.snapshot()
    assert after == before


@pytest.mark.sqlite_only
def test_m2_foreign_key_failure_lists_rows_and_rolls_back(
    database_factory: DatabaseFactory, monkeypatch: pytest.MonkeyPatch
):
    """舊庫保留表已有孤兒時，回報具體位置並回滾整個 M2。"""
    import sqlite3

    target = database_factory.target("populated")
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), "b0801c4a7e11")
    assert target.path is not None
    with sqlite3.connect(target.path) as raw:
        raw.execute("PRAGMA foreign_keys=OFF")
        identity = raw.execute(
            "SELECT id FROM project_members LIMIT 1"
        ).fetchone()
        assert identity is not None
        raw.execute(
            "UPDATE project_members SET project_id = ? WHERE id = ?",
            ("f" * 32, identity[0]),
        )
        assert raw.execute("PRAGMA foreign_key_check").fetchall()
    before, _ = target.snapshot()
    with pytest.raises(RuntimeError, match="project_members") as caught:
        command.upgrade(_alembic_config(), "b0802d6f9a31")
    assert "rowid" in str(caught.value)
    assert "projects" in str(caught.value)
    after, _ = target.snapshot()
    assert after == before
