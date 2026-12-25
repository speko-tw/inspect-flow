"""保護閘門的升級測試骨架（SHT-R13、AC09 前半）。

0.8.0 的第一支 migration 還沒合併，所以這裡用「只存在於測試內」的
模擬 migration 證明下列斷言**寫得出來且會成功**，之後真的 M1、M2 只要
把 ``probe_config`` 換成真實路徑即可重用：

- 不設旗標、資料庫有查驗單或報告資料列：升級中止，錯誤訊息提到備份，
  ``alembic_version``、全部資料、結構都與升級前相同（含只有報告列、
  只有查驗單列兩種變體）。
- 完全空庫：不設旗標也能升級。
- 設 ``INSPECTFLOW_ALLOW_DOMAIN_RESET=1``：升級成功，差異與宣告相符。
- 閘門若放在第一個 DDL 之後（SQLite 的 DDL 逐支提交），中止後會留下
  殘餘，工具抓得到；PostgreSQL 的交易式 DDL 則會整個回滾。這就是規格
  要求閘門必須在第一支 migration 開頭的原因。
"""

from pathlib import Path

import pytest

from alembic import command
from app.db.engine import dispose_engine
from tests.db.upgrade.harness import (
    DatabaseFactory,
    assert_gate_aborts,
    count_reset_rows,
    probe_config,
    run_upgrade,
)
from tests.db.upgrade.upgrade_audit import (
    RESETTABLE_TABLES,
    UpgradeExpectation,
    compare_snapshots,
    format_problems,
)
from tests.fixtures.upgrade.populated_v077 import FIXTURE_REVISION

_FLAG = {"INSPECTFLOW_ALLOW_DOMAIN_RESET": "1"}
_ADDED = UpgradeExpectation(
    structure_changes={
        "project_zones": {
            "column:probe_floor": {
                "sqlite": "probe_floor VARCHAR(16)",
                "postgresql": "character varying(16)",
            }
        }
    },
    added_column_values={"project_zones": {"probe_floor": None}},
)


@pytest.mark.parametrize(
    "variant", ["populated", "reports_only", "tasks_only"]
)
def test_gate_aborts_without_flag_and_leaves_everything_unchanged(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    variant: str,
):
    target = database_factory.target(variant)
    config, revision = probe_config(tmp_path, gate="first")
    assert_gate_aborts(target, monkeypatch, config, revision)


@pytest.mark.parametrize("table", sorted(RESETTABLE_TABLES))
def test_gate_sees_every_reset_table_one_at_a_time(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    table: str,
):
    """24 張重置表逐表各測一次：只有這一張有一列、其餘皆空，閘門也必須
    擋下。閘門漏數任何一張，那張表的資料就會在沒有備份提示下被刪。"""
    target = database_factory.target_with_only(table)
    counts = count_reset_rows(target)
    assert counts[table] == 1 and sum(counts.values()) == 1, counts
    config, revision = probe_config(tmp_path, gate="first")
    assert_gate_aborts(target, monkeypatch, config, revision, full=False)


def test_gate_does_not_block_an_empty_database(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    target = database_factory.target("empty")
    config, revision = probe_config(tmp_path, gate="first")
    problems = run_upgrade(target, monkeypatch, config, revision, _ADDED)
    assert problems == [], format_problems(problems)


@pytest.mark.parametrize(
    "variant", ["populated", "reports_only", "tasks_only"]
)
def test_flag_allows_the_upgrade_and_matches_declarations(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    variant: str,
):
    target = database_factory.target(variant)
    config, revision = probe_config(tmp_path, gate="first")
    expectation = UpgradeExpectation(
        structure_changes=_ADDED.structure_changes,
        added_column_values=_ADDED.added_column_values,
        env=_FLAG,
    )
    problems = run_upgrade(target, monkeypatch, config, revision, expectation)
    assert problems == [], format_problems(problems)


def test_late_gate_leaves_residue_only_where_ddl_is_not_transactional(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    target = database_factory.target("populated")
    config, revision = probe_config(tmp_path, gate="late")
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    with pytest.raises(RuntimeError, match="請先備份"):
        command.upgrade(config, revision)
    dispose_engine()
    after, _ = target.snapshot()
    problems = compare_snapshots(before, after, UpgradeExpectation())
    # 版本沒升，但 SQLite 的 ADD COLUMN 已經生效：舊版仍可啟動與否取決於
    # 這個殘餘，所以閘門必須在第一個 DDL 之前。
    assert after.head == FIXTURE_REVISION
    if target.backend == "sqlite":
        assert any("column:probe_floor" in p for p in problems), problems
    else:
        assert problems == [], format_problems(problems)
