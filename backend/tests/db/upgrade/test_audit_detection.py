"""核對工具抓得到哪些事故（SHT-R14）。

每個測試都在可拋棄的目標上，用「只存在於測試內」的模擬 migration 故意
弄壞資料或結構，證明工具會抓到；另有對照組證明正確做法不會誤報。
涵蓋兩大類：

1. 資料：SQLite 開外鍵重建父表的連鎖刪除、PostgreSQL 刪父列的連鎖刪除。
2. 結構：CHECK、唯一約束、部分唯一索引、trigger、欄位型別、NOT NULL、
   預設值、外鍵的 DEFERRABLE 與 ON DELETE、``DROP ... CASCADE`` 帶走的
   外鍵；另有 ``alembic check`` 對漂移的偵測。
"""

import re
import uuid
from collections.abc import Callable

import pytest
from alembic.util.exc import CommandError
from sqlalchemy import Connection, text

from alembic import command
from app.db.engine import dispose_engine
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.harness import DatabaseFactory, Target
from tests.db.upgrade.upgrade_audit import (
    Definition,
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    format_problems,
    split_create_table,
    take_snapshot,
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


def _sqlite_rewrite(
    connection: Connection,
    table: str,
    transform: Callable[[list[str]], list[str]] = lambda items: items,
) -> None:
    """依 batch 重建慣例換掉一張表：建新表、搬資料、刪舊表、改名，
    並把索引與 trigger 抄回去；``transform`` 可改動 CREATE 的項目。"""
    row = connection.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
        (table,),
    ).one()
    extras = [
        r[0]
        for r in connection.exec_driver_sql(
            "SELECT sql FROM sqlite_master WHERE type IN ('index','trigger') "
            "AND tbl_name=? AND sql IS NOT NULL",
            (table,),
        )
    ]
    prefix, items, suffix = split_create_table(row[0])
    temp = f"_tmp_{table}"
    prefix = re.sub(
        r'^(CREATE TABLE\s+)"?' + table + '"?',
        rf'\1"{temp}"',
        prefix,
        count=1,
    )
    connection.exec_driver_sql(prefix + ",\n".join(transform(items)) + suffix)
    connection.exec_driver_sql(f'INSERT INTO "{temp}" SELECT * FROM "{table}"')
    connection.exec_driver_sql(f'DROP TABLE "{table}"')
    # 其他表的 trigger 若引用被重建的表（例如 project_companies 的
    # trigger 更新 companies），預設的 RENAME 會因找不到表而失敗；
    # 重建慣例用舊行為改名。
    connection.exec_driver_sql("PRAGMA legacy_alter_table=ON")
    connection.exec_driver_sql(f'ALTER TABLE "{temp}" RENAME TO "{table}"')
    connection.exec_driver_sql("PRAGMA legacy_alter_table=OFF")
    for statement in extras:
        connection.exec_driver_sql(statement)


def _drop_item(marker: str) -> Callable[[list[str]], list[str]]:
    def transform(items: list[str]) -> list[str]:
        kept = [i for i in items if marker not in i]
        assert len(kept) == len(items) - 1, marker
        return kept

    return transform


def _edit_item(
    marker: str, old: str, new: str
) -> Callable[[list[str]], list[str]]:
    def transform(items: list[str]) -> list[str]:
        out = []
        hit = 0
        for item in items:
            if marker in item:
                assert old in item, (marker, old, item)
                item = item.replace(old, new)
                hit += 1
            out.append(item)
        assert hit == 1, marker
        return out

    return transform


# ------------------------------------------------------------ 資料事故
@pytest.mark.sqlite_only
def test_sqlite_rebuild_with_foreign_keys_on_is_caught(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    with target.connection() as connection:
        # 前提：與正式環境相同，連線開著外鍵。
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        before = take_snapshot(connection)
        _sqlite_rewrite(connection, _CASCADE_PARENT)
        connection.commit()
        after = take_snapshot(connection)
    problems = compare_snapshots(before, after, UpgradeExpectation())
    # 被重建的父表本身筆數不變——這正是只看該表的測試抓不到的地方。
    assert (
        after.tables[_CASCADE_PARENT].row_count
        == before.tables[_CASCADE_PARENT].row_count
    )
    message = format_problems(problems)
    for victim in _CASCADE_VICTIMS:
        assert f"{victim}: 筆數" in message, message
    # 範本建議的 approved_template_id 被 SET NULL，內容也要被抓到。
    assert "template_suggestions: 1 列在未宣告的欄位上" in message, message


@pytest.mark.sqlite_only
def test_sqlite_rebuild_with_foreign_keys_off_is_clean(
    database_factory: DatabaseFactory,
):
    """對照組：規格要求的做法（先關外鍵、重建、檢查、再開）不得誤報，
    排版不同的原樣重建也不得誤報。"""
    target = database_factory.target("populated")
    with target.connection() as connection:
        before = take_snapshot(connection)
        # 必須在任何資料變更之前、且不在交易內關閉，否則是空操作。
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 0
        for table in (_CASCADE_PARENT, "reports", "users"):
            _sqlite_rewrite(connection, table)
        assert (
            connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        )
        connection.commit()
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
        after = take_snapshot(connection)
        problems = compare_snapshots(before, after, UpgradeExpectation())
        problems += find_orphans(connection)
    assert problems == [], format_problems(problems)


def test_postgresql_parent_delete_cascades_and_is_caught(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    if target.backend != "postgresql":
        pytest.skip("postgresql only: 與 SQLite 對應的案例在上方")
    with target.connection() as connection:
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
    message = format_problems(problems)
    for victim in _CASCADE_VICTIMS:
        assert f"{victim}: 筆數" in message, message


def test_postgresql_drop_cascade_loses_foreign_keys_and_is_caught(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    if target.backend != "postgresql":
        pytest.skip("postgresql only: 與 SQLite 對應的案例在上方")
    with target.connection() as connection:
        before = take_snapshot(connection)
        # 「建新表、搬資料、DROP ... CASCADE、改名」：資料全在，但指向
        # 舊表的外鍵（與新表自己的外鍵）都悄悄消失了。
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
    message = format_problems(problems)
    assert after.tables["template_systems"].rows == (
        before.tables["template_systems"].rows
    )
    assert "template_systems: 結構差異 constraint:" in message, message
    assert f"{_CASCADE_PARENT}: 結構差異 constraint:" in message, message


# ------------------------------------------------------------ 結構事故
# 每列：(代號, 表, 預期結構鍵, 升級後的新定義, SQLite 動作, PostgreSQL 語句)。
# SQLite 動作是 CREATE 項目的轉換函式（重建表），或要直接執行的語句。
_STRUCTURE_CASES = [
    (
        "check",
        "reports",
        "constraint:ck_reports_status_valid",
        None,
        _drop_item("CONSTRAINT ck_reports_status_valid"),
        ["ALTER TABLE reports DROP CONSTRAINT ck_reports_status_valid"],
    ),
    (
        "unique",
        "reports",
        "constraint:uq_reports_series_id",
        None,
        _drop_item("CONSTRAINT uq_reports_series_id"),
        ["ALTER TABLE reports DROP CONSTRAINT uq_reports_series_id"],
    ),
    (
        "partial-unique-index",
        "reports",
        "index:uq_reports_current_issued",
        None,
        ["DROP INDEX uq_reports_current_issued"],
        ["DROP INDEX uq_reports_current_issued"],
    ),
    (
        "trigger",
        "template_suggestions",
        "trigger:suggestion_identity_immutable",
        None,
        ["DROP TRIGGER suggestion_identity_immutable"],
        ["DROP TRIGGER suggestion_identity_immutable ON template_suggestions"],
    ),
    (
        "column-type",
        "report_template_versions",
        "column:docx_storage_key",
        {
            "sqlite": "docx_storage_key VARCHAR(100) NOT NULL",
            "postgresql": "character varying(100) NOT NULL",
        },
        _edit_item(
            "docx_storage_key VARCHAR(500)", "VARCHAR(500)", "VARCHAR(100)"
        ),
        [
            "ALTER TABLE report_template_versions ALTER COLUMN "
            "docx_storage_key TYPE VARCHAR(100)"
        ],
    ),
    (
        "not-null",
        "companies",
        "column:name",
        {
            "sqlite": "name VARCHAR(128)",
            "postgresql": "character varying(128)",
        },
        _edit_item("name VARCHAR(128)", " NOT NULL", ""),
        ["ALTER TABLE companies ALTER COLUMN name DROP NOT NULL"],
    ),
    (
        "default",
        "projects",
        "column:company_role",
        {
            "sqlite": "company_role VARCHAR(32) NOT NULL",
            "postgresql": "character varying(32) NOT NULL",
        },
        _edit_item("company_role", "DEFAULT 'contractor' ", ""),
        ["ALTER TABLE projects ALTER COLUMN company_role DROP DEFAULT"],
    ),
    (
        "fk-deferrable",
        "users",
        "constraint:fk_users_company_id_companies",
        {
            "sqlite": (
                "CONSTRAINT fk_users_company_id_companies "
                "FOREIGN KEY(company_id) REFERENCES companies (id)"
            ),
            "postgresql": "FOREIGN KEY (company_id) REFERENCES companies(id)",
        },
        _edit_item(
            "fk_users_company_id_companies",
            " DEFERRABLE INITIALLY DEFERRED",
            "",
        ),
        [
            "ALTER TABLE users ALTER CONSTRAINT "
            "fk_users_company_id_companies NOT DEFERRABLE"
        ],
    ),
    (
        "fk-on-delete",
        "project_zones",
        "constraint:fk_project_zones_project_id_projects",
        {
            "sqlite": (
                "CONSTRAINT fk_project_zones_project_id_projects "
                "FOREIGN KEY(project_id) REFERENCES projects (id)"
            ),
            "postgresql": "FOREIGN KEY (project_id) REFERENCES projects(id)",
        },
        _edit_item(
            "fk_project_zones_project_id_projects", " ON DELETE CASCADE", ""
        ),
        [
            "ALTER TABLE project_zones DROP CONSTRAINT "
            "fk_project_zones_project_id_projects",
            "ALTER TABLE project_zones ADD CONSTRAINT "
            "fk_project_zones_project_id_projects FOREIGN KEY (project_id) "
            "REFERENCES projects (id)",
        ],
    ),
]


_Transform = Callable[[list[str]], list[str]]


def _apply_structure_case(
    target: Target,
    connection: Connection,
    table: str,
    sqlite: _Transform | list[str],
    postgresql: list[str],
) -> None:
    if target.backend == "postgresql":
        for statement in postgresql:
            connection.exec_driver_sql(statement)
        return
    if callable(sqlite):
        # 重建表前先關外鍵（否則連鎖刪除會蓋過我們要觀察的結構差異）。
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        _sqlite_rewrite(connection, table, sqlite)
        connection.commit()
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
    else:
        for statement in sqlite:
            connection.exec_driver_sql(statement)
        connection.commit()


@pytest.mark.parametrize(
    ("case", "table", "key", "definition", "sqlite", "postgresql"),
    _STRUCTURE_CASES,
    ids=[case[0] for case in _STRUCTURE_CASES],
)
def test_structure_loss_is_caught(
    database_factory: DatabaseFactory,
    case: str,
    table: str,
    key: str,
    definition: Definition,
    sqlite: _Transform | list[str],
    postgresql: list[str],
):
    target = database_factory.target("populated")
    with target.connection() as connection:
        before = take_snapshot(connection)
        _apply_structure_case(target, connection, table, sqlite, postgresql)
        after = take_snapshot(connection)
    problems = compare_snapshots(before, after, UpgradeExpectation())
    assert problems, f"{case}: 結構被弄掉卻沒有被抓到"
    assert all(p.startswith(f"{table}: ") for p in problems), problems
    assert any(f"結構差異 {key} 未宣告" in p for p in problems), problems
    # 宣告後通過；宣告了卻沒發生則失敗。
    declared = UpgradeExpectation(structure_changes={table: {key: definition}})
    assert compare_snapshots(before, after, declared) == []
    # 宣告了卻沒發生：失敗。
    stale = UpgradeExpectation(
        structure_changes={table: {key: definition, "index:ghost": None}}
    )
    assert any(
        "宣告的結構變更沒有發生" in p
        for p in compare_snapshots(before, after, stale)
    )
    # 新定義寫錯：失敗，且訊息印出實際值。
    wrong = UpgradeExpectation(
        structure_changes={table: {key: "WRONG DEFINITION"}}
    )
    wrong_problems = compare_snapshots(before, after, wrong)
    assert any("與宣告不符" in p for p in wrong_problems), wrong_problems


def test_alembic_check_catches_schema_drift(
    database_factory: DatabaseFactory, monkeypatch: pytest.MonkeyPatch
):
    """AC09：alembic check 無差異。目標被弄壞後，check 必須失敗。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    config = _alembic_config()
    # 目標停在 v0.7.7，模型已是 head；check 要比對的是升到 head 之後的
    # 結構。第一支 0.8.0 migration 之後升級必須明確同意重置查驗域。
    with monkeypatch.context() as scoped:
        scoped.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
        command.upgrade(config, "head")
    dispose_engine()
    command.check(config)
    with target.connection() as connection:
        connection.exec_driver_sql("DROP INDEX uq_reports_current_issued")
        connection.commit()
    with pytest.raises(CommandError):
        command.check(config)


# ------------------------------------------------ 宣告機制、孤兒（兩種庫）
def test_added_column_needs_declared_content_and_values_are_checked(
    database_factory: DatabaseFactory,
):
    target = database_factory.target("populated")
    with target.connection() as connection:
        before = take_snapshot(connection)
        connection.exec_driver_sql(
            "ALTER TABLE project_zones ADD COLUMN floor VARCHAR(16)"
        )
        connection.exec_driver_sql(
            "UPDATE project_zones SET floor = '1F' WHERE name = '1F 機房'"
        )
        connection.commit()
        after = take_snapshot(connection)
    structure = {
        "project_zones": {
            "column:floor": {
                "sqlite": "floor VARCHAR(16)",
                "postgresql": "character varying(16)",
            }
        }
    }
    # 沒宣告：結構與內容都報。
    undeclared = compare_snapshots(before, after, UpgradeExpectation())
    assert any("新增欄位 floor 沒有宣告預期內容" in p for p in undeclared)
    assert any("結構差異 column:floor 未宣告" in p for p in undeclared)
    # 宣告成「全部為空」：內容被回填的那一列要被抓到。
    wrong = UpgradeExpectation(
        structure_changes=structure,
        added_column_values={"project_zones": {"floor": None}},
    )
    problems = compare_snapshots(before, after, wrong)
    assert any("floor 有 1 列內容不符" in p for p in problems), problems
    right = UpgradeExpectation(
        structure_changes=structure,
        added_column_values={
            "project_zones": {
                "floor": lambda row: "1F" if row["name"] == "1F 機房" else None
            }
        },
    )
    assert compare_snapshots(before, after, right) == []


def test_find_orphans_reports_dangling_child_rows(
    database_factory: DatabaseFactory,
):
    bogus = uuid.UUID("00000000-0000-4000-8000-0000000000aa")
    target = database_factory.target("populated")
    with target.connection() as connection:
        assert find_orphans(connection) == []
        # users.company_id 的外鍵是 DEFERRABLE INITIALLY DEFERRED，
        # 在未提交的交易內可造出孤兒列（兩種資料庫都適用）。
        value = bogus if target.backend == "postgresql" else bogus.hex
        connection.execute(
            text(
                "UPDATE users SET company_id = :c WHERE username = 'viewer1'"
            ),
            {"c": value},
        )
        problems = find_orphans(connection)
    assert any(p.startswith("users: 1 列的外鍵") for p in problems), problems
