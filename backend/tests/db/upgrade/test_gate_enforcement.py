"""自動閘門檢查本身的證明（SHT-R13）。

真實升級鏈目前是空的，``test_upgrade_chain`` 裡針對旗標與閘門的自動
檢查不會執行。這裡用測試內的「假 migration + 假登記」證明三種錯誤都
會被抓到，而正確的組合不會誤報：

1. 沒有閘門（宣告了旗標，但 migration 不檢查任何表）。
2. 閘門漏數一張表（只有那張表有資料時沒被擋下）。
3. 漏宣告旗標（第一支 migration，或宣告了 ``cleared`` 的 migration）。
"""

from pathlib import Path

import pytest

from tests.db.upgrade.harness import (
    RESET_FLAG,
    DatabaseFactory,
    declaration_problems,
    gate_problems,
    probe_config,
)
from tests.db.upgrade.upgrade_audit import (
    RESETTABLE_TABLES,
    UpgradeExpectation,
)

_ADDED = {
    "project_zones": {
        "column:probe_floor": {
            "sqlite": "probe_floor VARCHAR(16)",
            "postgresql": "character varying(16)",
        }
    }
}
_FLAGGED = UpgradeExpectation(
    structure_changes=_ADDED,
    added_column_values={"project_zones": {"probe_floor": None}},
    env={RESET_FLAG: "1"},
)
# 逐表驗證的抽樣：一張任務域的父表、一張子表、一張報告域表。
_SAMPLE = ["inspection_plans", "evidence_variants", "report_snapshots"]


def _run(
    factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    *,
    gate: str,
    gated: list[str] | None = None,
    tables: list[str],
) -> list[str]:
    config, revision = probe_config(tmp_path, gate=gate, gated=gated)
    return gate_problems(
        factory,
        monkeypatch,
        config,
        [revision],
        {revision: _FLAGGED},
        tables,
    )


def test_correct_gate_passes(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    problems = _run(
        database_factory, monkeypatch, tmp_path, gate="first", tables=_SAMPLE
    )
    assert problems == []


def test_missing_gate_is_caught(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    """宣告了旗標，但 migration 完全沒有閘門：任何一張表都擋不下。"""
    problems = _run(
        database_factory,
        monkeypatch,
        tmp_path,
        gate="none",
        tables=["inspection_tasks"],
    )
    assert len(problems) == 1, problems
    assert "只有 inspection_tasks 有資料時閘門沒有擋下" in problems[0]


def test_gate_that_skips_one_table_is_caught(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    """閘門漏數 ``inspection_plans``：只有那張表有資料時被放行。"""
    gated = sorted(RESETTABLE_TABLES - {"inspection_plans"})
    problems = _run(
        database_factory,
        monkeypatch,
        tmp_path,
        gate="first",
        gated=gated,
        tables=["inspection_plans", "inspection_tasks"],
    )
    assert len(problems) == 1, problems
    assert "只有 inspection_plans 有資料時閘門沒有擋下" in problems[0]


def test_first_migration_without_flag_is_caught():
    steps = ["ee0303a1e001", "ee0303a1e002"]
    problems = declaration_problems(
        steps,
        {
            "ee0303a1e001": UpgradeExpectation(),
            "ee0303a1e002": UpgradeExpectation(env={RESET_FLAG: "1"}),
        },
    )
    assert len(problems) == 1
    assert "ee0303a1e001" in problems[0]
    assert "v0.7.7 之後的第一支 migration" in problems[0]
    assert RESET_FLAG in problems[0]


def test_unregistered_first_migration_is_caught():
    """完全沒登記的第一支 migration 也算漏宣告。"""
    problems = declaration_problems(["ee0303a1e001"], {})
    assert len(problems) == 1 and "必須在" in problems[0]


def test_cleared_without_flag_is_caught_on_any_revision():
    steps = ["ee0303a1e001", "ee0303a1e002"]
    flagged = UpgradeExpectation(env={RESET_FLAG: "1"})
    problems = declaration_problems(
        steps,
        {
            "ee0303a1e001": flagged,
            "ee0303a1e002": UpgradeExpectation(cleared=frozenset({"reports"})),
        },
    )
    assert len(problems) == 1
    assert "ee0303a1e002" in problems[0] and "宣告了 cleared" in problems[0]


def test_correct_declarations_pass():
    steps = ["ee0303a1e001", "ee0303a1e002"]
    flagged = UpgradeExpectation(env={RESET_FLAG: "1"})
    assert (
        declaration_problems(
            steps,
            {
                "ee0303a1e001": flagged,
                "ee0303a1e002": UpgradeExpectation(
                    cleared=frozenset({"reports"}), env={RESET_FLAG: "1"}
                ),
            },
        )
        == []
    )
    # 旗標值不是 "1" 不算宣告。
    assert declaration_problems(
        ["ee0303a1e001"],
        {"ee0303a1e001": UpgradeExpectation(env={RESET_FLAG: "0"})},
    )
