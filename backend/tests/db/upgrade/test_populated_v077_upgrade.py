"""「有資料的 v0.7.7 資料庫」升級測試（SHT-R14、R15、AC09～AC11）。

怎麼接新的 migration（只要補宣告，不必改這個檔）：

1. 新 migration 合併前，在 ``upgrade_expectations.EXPECTATIONS`` 以它的
   revision id 為 key，登記 ``UpgradeExpectation``：哪些表會清空
   （``cleared``）、多幾列（``row_delta``）、哪些欄位會被改寫
   （``mutable_columns``）、新增／移除哪些欄位或表、需要的環境變數
   （``env``，例如 ``INSPECTFLOW_ALLOW_DOMAIN_RESET=1``）。
2. 沒登記的 migration 視為「完全不准改動資料與結構」，下面的升級測試
   會逐支升級並比對，未宣告的差異（少一列、內容變了、外鍵消失、孤兒列）
   與宣告卻沒發生的事一律失敗。
3. 需要驗證專屬行為（保護閘門中止、編號高水位）請另寫測試，核對工具
   ``take_snapshot`` / ``compare_snapshots`` / ``find_orphans`` 可直接重用。

此檔也用「只存在於測試內」的模擬 migration 證明工具真的抓得到
連鎖刪除：SQLite 開啟外鍵時重建父表、PostgreSQL 刪父列與
``DROP ... CASCADE``。SQLite 與 PostgreSQL 都會跑（``--db-backend``）。

PostgreSQL 的資料庫在模組內共用，所以真的升級的測試必須放在最後。
"""

import re
import uuid
from pathlib import Path

import pytest
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, text

from alembic import command
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.conftest import PopulatedDb
from tests.db.upgrade.upgrade_audit import (
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    format_problems,
    summarize,
    take_snapshot,
)
from tests.db.upgrade.upgrade_expectations import EXPECTATIONS
from tests.fixtures.upgrade.populated_v077 import (
    FIXTURE_REVISION,
    WHOLE_ZONE_NAME,
)

# 模擬事故用的父表：底下有多層 ON DELETE CASCADE 的範本庫。
_CASCADE_PARENT = "template_categories"
_CASCADE_VICTIMS = {
    "template_systems",
    "template_items",
    "template_inspection_points",
    "template_text_standards",
    "template_measurement_fields",
    "template_numeric_standards",
    "template_evidence_requirements",
}


# ------------------------------------------------------------ 夾具本身
def test_fixture_populates_every_table_consistently(populated_db):
    engine = populated_db.engine()
    try:
        with engine.connect() as connection:
            snapshot = take_snapshot(connection)
            orphans = find_orphans(connection)
            zone_counts = dict(
                connection.execute(
                    text(
                        "SELECT project_id, count(*) FROM project_zones "
                        "WHERE name = :name GROUP BY project_id"
                    ),
                    {"name": WHOLE_ZONE_NAME},
                ).all()
            )
    finally:
        engine.dispose()

    assert snapshot.head == FIXTURE_REVISION
    empty = sorted(n for n, t in snapshot.tables.items() if not t.rows)
    assert empty == [], f"夾具沒有涵蓋這些表：{empty}"
    assert orphans == []
    manifest = populated_db.manifest
    assert len(manifest.project_keys) == 4
    assert len(zone_counts) == len(manifest.projects_with_whole_zone) == 2
    released = [
        flag for rows in manifest.series_numbers.values() for _, flag in rows
    ]
    assert True in released and False in released


# ------------------------------------------- 工具抓得到連鎖刪除（SQLite）
def _sqlite_rebuild(connection: Connection, table: str) -> None:
    """依 batch 重建慣例換掉一張表：建新表、搬資料、刪舊表、改名。"""
    row = connection.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
        (table,),
    ).one()
    indexes = [
        r[0]
        for r in connection.exec_driver_sql(
            "SELECT sql FROM sqlite_master WHERE type='index' "
            "AND tbl_name=? AND sql IS NOT NULL",
            (table,),
        )
    ]
    temp = f"_tmp_{table}"
    create = re.sub(
        r'^CREATE TABLE\s+"?' + table + '"?',
        f'CREATE TABLE "{temp}"',
        row[0],
        count=1,
    )
    connection.exec_driver_sql(create)
    connection.exec_driver_sql(f'INSERT INTO "{temp}" SELECT * FROM "{table}"')
    connection.exec_driver_sql(f'DROP TABLE "{table}"')
    connection.exec_driver_sql(f'ALTER TABLE "{temp}" RENAME TO "{table}"')
    for statement in indexes:
        connection.exec_driver_sql(statement)


@pytest.mark.sqlite_only
def test_sqlite_rebuild_with_foreign_keys_on_is_caught(
    populated_db: PopulatedDb, tmp_path: Path
):
    with populated_db.sandbox(tmp_path) as connection:
        # 前提：與正式環境相同，連線開著外鍵。
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        before = take_snapshot(connection)
        _sqlite_rebuild(connection, _CASCADE_PARENT)
        connection.commit()
        after = take_snapshot(connection)
        problems = compare_snapshots(before, after, UpgradeExpectation())

    # 被重建的父表本身筆數不變——這正是空庫與只看該表的測試抓不到的地方。
    assert len(after.tables[_CASCADE_PARENT].rows) == len(
        before.tables[_CASCADE_PARENT].rows
    )
    text_ = format_problems(problems)
    for victim in _CASCADE_VICTIMS:
        assert f"{victim}: 筆數" in text_, text_
    # 範本建議的 approved_template_id 被 SET NULL，內容也要被抓到。
    assert "template_suggestions: 1 列內容被改動" in text_, text_


@pytest.mark.sqlite_only
def test_sqlite_rebuild_with_foreign_keys_off_is_clean(
    populated_db: PopulatedDb, tmp_path: Path
):
    """對照組：SPEC 要求的做法（先關外鍵、重建、檢查、再開）不得誤報。"""
    with populated_db.sandbox(tmp_path) as connection:
        before = take_snapshot(connection)
        # 必須在任何資料變更之前、且不在交易內關閉，否則是空操作。
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 0
        _sqlite_rebuild(connection, _CASCADE_PARENT)
        assert (
            connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        )
        connection.commit()
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
        after = take_snapshot(connection)
        problems = compare_snapshots(before, after, UpgradeExpectation())
        problems += find_orphans(connection)
    assert problems == [], format_problems(problems)


# ---------------------------------------- 工具抓得到連鎖刪除（PostgreSQL）
def _require_postgresql(populated_db: PopulatedDb) -> None:
    if populated_db.backend != "postgresql":
        pytest.skip("postgresql only: 與 SQLite 對應的案例在上方")


def test_postgresql_parent_delete_cascades_and_is_caught(
    populated_db: PopulatedDb, tmp_path: Path
):
    _require_postgresql(populated_db)
    with populated_db.sandbox(tmp_path) as connection:
        before = take_snapshot(connection)
        # 「先刪父表資料再原樣塞回」：父表筆數不變，ON DELETE CASCADE
        # 的整串子孫卻已被刪光。
        connection.exec_driver_sql(
            f"CREATE TEMP TABLE _saved AS SELECT * FROM {_CASCADE_PARENT}"
        )
        connection.exec_driver_sql(f"DELETE FROM {_CASCADE_PARENT}")
        connection.exec_driver_sql(
            f"INSERT INTO {_CASCADE_PARENT} SELECT * FROM _saved"
        )
        after = take_snapshot(connection)
        problems = compare_snapshots(before, after, UpgradeExpectation())
    assert len(after.tables[_CASCADE_PARENT].rows) == len(
        before.tables[_CASCADE_PARENT].rows
    )
    text_ = format_problems(problems)
    for victim in _CASCADE_VICTIMS:
        assert f"{victim}: 筆數" in text_, text_


def test_postgresql_drop_cascade_loses_foreign_keys_and_is_caught(
    populated_db: PopulatedDb, tmp_path: Path
):
    _require_postgresql(populated_db)
    with populated_db.sandbox(tmp_path) as connection:
        before = take_snapshot(connection)
        # 「建新表、搬資料、DROP ... CASCADE、改名」：資料全在，
        # 但指向舊表的外鍵（與新表自己的外鍵）都悄悄消失了。
        connection.exec_driver_sql(
            f"CREATE TABLE _new (LIKE {_CASCADE_PARENT} INCLUDING ALL)"
        )
        connection.exec_driver_sql(
            f"INSERT INTO _new SELECT * FROM {_CASCADE_PARENT}"
        )
        connection.exec_driver_sql(f"DROP TABLE {_CASCADE_PARENT} CASCADE")
        connection.exec_driver_sql(
            f"ALTER TABLE _new RENAME TO {_CASCADE_PARENT}"
        )
        after = take_snapshot(connection)
        problems = compare_snapshots(before, after, UpgradeExpectation())
    assert after.tables["template_systems"].rows == (
        before.tables["template_systems"].rows
    )
    text_ = format_problems(problems)
    assert "template_systems: 外鍵組成改變" in text_, text_
    assert f"{_CASCADE_PARENT}: 外鍵組成改變" in text_, text_


# ------------------------------------------------ 宣告機制與孤兒（兩種庫）
def test_undeclared_column_is_flagged_and_declared_one_passes(
    populated_db: PopulatedDb, tmp_path: Path
):
    with populated_db.sandbox(tmp_path) as connection:
        before = take_snapshot(connection)
        connection.exec_driver_sql(
            "ALTER TABLE project_zones ADD COLUMN floor VARCHAR(16)"
        )
        after = take_snapshot(connection)
    undeclared = compare_snapshots(before, after, UpgradeExpectation())
    assert any("project_zones: 新增欄位" in p for p in undeclared), undeclared
    declared = UpgradeExpectation(
        added_columns={"project_zones": frozenset({"floor"})}
    )
    assert compare_snapshots(before, after, declared) == []


def test_find_orphans_reports_dangling_child_rows(
    populated_db: PopulatedDb, tmp_path: Path
):
    bogus = uuid.UUID("00000000-0000-4000-8000-0000000000aa")
    with populated_db.sandbox(tmp_path) as connection:
        assert find_orphans(connection) == []
        # users.company_id 的外鍵是 DEFERRABLE INITIALLY DEFERRED，
        # 在未提交的交易內可造出孤兒列（兩種資料庫都適用）。
        value = bogus if populated_db.backend == "postgresql" else bogus.hex
        connection.execute(
            text(
                "UPDATE users SET company_id = :c WHERE username = 'viewer1'"
            ),
            {"c": value},
        )
        problems = find_orphans(connection)
    assert any(p.startswith("users: 1 列的外鍵") for p in problems), problems


# ---------------------------------------------- 真的升級（必須放最後）
def test_populated_database_upgrades_to_head_without_unexpected_changes(
    populated_db: PopulatedDb, monkeypatch: pytest.MonkeyPatch
):
    """逐支 migration 升級，每一步都用該支的宣告核對。

    目前 v0.7.7 就是 head，所以沒有任何一步，等於證明 head→head 不變；
    之後每多一支 migration，這裡自動多一步，且沒宣告就失敗。
    """
    populated_db.consume()
    config = _alembic_config()
    script = ScriptDirectory.from_config(config)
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

    unknown = set(EXPECTATIONS) - set(steps)
    assert not unknown, f"登記了不存在於升級路徑的 migration：{unknown}"

    def snapshot():
        engine = populated_db.engine()
        try:
            with engine.connect() as connection:
                return take_snapshot(connection), find_orphans(connection)
        finally:
            engine.dispose()

    start, start_orphans = snapshot()
    assert start.head == FIXTURE_REVISION
    assert start_orphans == []
    for revision in steps:
        expectation = EXPECTATIONS.get(revision, UpgradeExpectation())
        before, _ = snapshot()
        with monkeypatch.context() as scoped:
            for key, value in expectation.env.items():
                scoped.setenv(key, value)
            command.upgrade(config, revision)
        after, orphans = snapshot()
        assert after.head == revision
        problems = compare_snapshots(before, after, expectation) + orphans
        assert not problems, f"{revision}: " + format_problems(problems)

    # head -> head：再升一次什麼都不能變。
    before, _ = snapshot()
    command.upgrade(config, "head")
    after, orphans = snapshot()
    assert summarize(before) == summarize(after)
    assert after.head == heads[0]
    assert orphans == []
    assert compare_snapshots(before, after, UpgradeExpectation()) == []
