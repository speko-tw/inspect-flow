"""從 v0.7.7 逐支 migration 升到 head（SHT-R15、AC09、AC11）。

四種資料變體（完整、只有報告列、只有查驗單列、全空）都跑完整條真實
升級鏈。宣告了重置旗標的 migration 會自動多跑一次「不設旗標必須中止」；
M1、M2 的作者另請在自己的測試呼叫 ``harness.target_with_only`` 逐表驗證
閘門（見 ``test_gate_simulation.py`` 的 24 張重置表參數化範例）。

目前 v0.7.7 就是 head，所以逐步清單是空的，等於證明 head→head 不變；
之後每多一支 migration，這裡自動多一步，並以 ``upgrade_expectations`` 的
宣告核對資料與結構。終點另跑 ``alembic check``（模型與資料庫無差異）。
"""

import pytest
from alembic.script import ScriptDirectory

from alembic import command
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.harness import (
    DatabaseFactory,
    assert_gate_aborts,
    has_gated_rows,
    run_upgrade,
)
from tests.db.upgrade.upgrade_audit import (
    UpgradeExpectation,
    compare_snapshots,
    format_problems,
    summarize,
)
from tests.db.upgrade.upgrade_expectations import EXPECTATIONS
from tests.fixtures.upgrade.populated_v077 import FIXTURE_REVISION


def _steps_after_fixture() -> tuple[list[str], str]:
    script = ScriptDirectory.from_config(_alembic_config())
    heads = script.get_heads()
    assert len(heads) == 1, f"migration 出現分岔：{heads}"
    steps: list[str] = []
    for revision in script.walk_revisions():
        if revision.revision == FIXTURE_REVISION:
            break
        steps.append(revision.revision)
    else:
        pytest.fail(f"歷史中找不到夾具版本 {FIXTURE_REVISION}")
    steps.reverse()
    return steps, heads[0]


def test_every_expectation_belongs_to_a_real_migration():
    steps, _ = _steps_after_fixture()
    unknown = set(EXPECTATIONS) - set(steps)
    assert not unknown, f"登記了不存在於升級路徑的 migration：{unknown}"


_RESET_FLAG = "INSPECTFLOW_ALLOW_DOMAIN_RESET"


@pytest.mark.parametrize(
    "variant", ["populated", "reports_only", "tasks_only", "empty"]
)
def test_upgrade_chain_matches_expectations(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    variant: str,
):
    """逐支升級，每一步都用該支的宣告核對；終點跑 alembic check。"""
    target = database_factory.target(variant)
    config = _alembic_config()
    steps, head = _steps_after_fixture()
    for revision in steps:
        expectation = EXPECTATIONS.get(revision, UpgradeExpectation())
        if _RESET_FLAG in expectation.env and has_gated_rows(target):
            # 宣告要靠重置旗標的 migration，不設旗標時必須中止，而且
            # 版本、資料、結構都不變（SHT-R13）；空庫沒有資料可保護。
            assert_gate_aborts(target, monkeypatch, config, revision)
        problems = run_upgrade(
            target, monkeypatch, config, revision, expectation
        )
        assert not problems, f"{revision}: " + format_problems(problems)

    # head -> head：再升一次什麼都不能變（含結構）。
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    command.upgrade(config, "head")
    after, orphans = target.snapshot()
    assert after.head == head
    assert orphans == []
    assert summarize(before) == summarize(after)
    assert compare_snapshots(before, after, UpgradeExpectation()) == []

    # 模型與資料庫沒有漂移（AC09 要求結構原樣、alembic check 無差異）。
    command.check(config)
