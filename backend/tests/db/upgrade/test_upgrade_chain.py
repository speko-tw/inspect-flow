"""從 v0.7.7 逐支 migration 升到 head（SHT-R15、AC09、AC11）。

四種資料變體（完整、只有報告列、只有查驗單列、全空）都跑完整條真實
升級鏈。宣告了重置旗標的 migration 會自動多跑一次「不設旗標必須中止」；
升級鏈會自動對這些 migration 逐表驗證閘門（``test_real_gate_sees_every_
reset_table``，24 張各一次）；第一支 migration 與任何宣告 ``cleared`` 的
migration 若沒宣告旗標，``test_reset_flag_is_declared_where_required``
直接失敗。這些自動檢查目前沒有可執行的對象，由
``test_gate_enforcement.py`` 用測試內的假登記證明三種錯誤都會被抓到。

目前 v0.7.7 就是 head，所以逐步清單是空的，等於證明 head→head 不變；
之後每多一支 migration，這裡自動多一步，並以 ``upgrade_expectations`` 的
宣告核對資料與結構。終點另跑 ``alembic check``（模型與資料庫無差異）。
"""

import pytest
from alembic.script import ScriptDirectory

from alembic import command
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.harness import (
    RESET_FLAG,
    DatabaseFactory,
    chain_problems,
    declaration_problems,
    gate_problems,
)
from tests.db.upgrade.upgrade_audit import (
    RESETTABLE_TABLES,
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


def test_reset_flag_is_declared_where_required():
    """第一支 migration 與任何宣告 cleared 的 migration 必須宣告重置旗標。

    沒宣告就不會觸發閘門檢查，真閘門不存在時升級鏈也會全綠。
    """
    steps, _ = _steps_after_fixture()
    problems = declaration_problems(steps, EXPECTATIONS)
    assert not problems, format_problems(problems)


@pytest.mark.parametrize("table", sorted(RESETTABLE_TABLES))
def test_real_gate_sees_every_reset_table(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    table: str,
):
    """打在真實升級鏈上：宣告旗標的每支 migration，只要 24 張重置表
    任一張有一列，不設旗標就必須中止（逐表一次，漏一張就失敗）。"""
    steps, _ = _steps_after_fixture()
    flagged = [
        revision
        for revision in steps
        if RESET_FLAG in EXPECTATIONS.get(revision, UpgradeExpectation()).env
    ]
    if not flagged:
        pytest.skip("升級鏈目前沒有宣告重置旗標的 migration")
    problems = gate_problems(
        database_factory,
        monkeypatch,
        _alembic_config(),
        steps,
        EXPECTATIONS,
        [table],
    )
    assert not problems, format_problems(problems)


def test_every_expectation_belongs_to_a_real_migration():
    steps, _ = _steps_after_fixture()
    unknown = set(EXPECTATIONS) - set(steps)
    assert not unknown, f"登記了不存在於升級路徑的 migration：{unknown}"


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
    problems = chain_problems(target, monkeypatch, config, steps, EXPECTATIONS)
    assert not problems, format_problems(problems)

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
    command.check(config)
