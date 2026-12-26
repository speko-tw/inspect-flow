"""核對工具本身的單元測試：用小型合成資料庫驗證各種差異都被分類。

表名刻意沿用真實名稱：``projects`` 是保留表（不得清空），``evidence``
在 0.8.0 重置範圍內。工具與資料庫種類無關，只在 SQLite 跑一次。
"""

import pytest
from sqlalchemy import create_engine

from tests.db.upgrade.upgrade_audit import (
    ChangedRows,
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    split_create_table,
    summarize,
    take_snapshot,
)

pytestmark = pytest.mark.sqlite_only


@pytest.fixture
def connection(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'audit.db'}")
    with engine.connect() as conn:
        for statement in (
            "CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, "
            "meta JSON, CONSTRAINT ck_name CHECK (name <> 'a,b'))",
            "CREATE TABLE evidence (id INTEGER PRIMARY KEY, "
            "project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, "
            "note TEXT)",
            "CREATE TABLE loose (a TEXT, b TEXT)",
            "CREATE INDEX ix_evidence_note ON evidence (note)",
            "INSERT INTO projects VALUES (1, 'a', '{\"k\": 1}'), "
            "(2, 'b', '{\"k\": 2}')",
            "INSERT INTO evidence VALUES (10, 1, 'x'), (11, 2, 'y')",
            "INSERT INTO loose VALUES ('d', 'd'), ('d', 'd')",
        ):
            conn.exec_driver_sql(statement)
        conn.commit()
        yield conn
    engine.dispose()


def _run(connection, *statements, expect=None):
    expect = expect or UpgradeExpectation()
    before = take_snapshot(connection)
    for statement in statements:
        connection.exec_driver_sql(statement)
    connection.commit()
    return compare_snapshots(before, take_snapshot(connection), expect)


def test_no_change_is_clean(connection):
    assert _run(connection) == []


def test_lost_row_and_changed_content_are_reported(connection):
    problems = _run(
        connection,
        "DELETE FROM evidence WHERE id = 10",
        "UPDATE projects SET name = 'z' WHERE id = 2",
    )
    joined = "\n".join(problems)
    assert "evidence: 筆數 2 -> 1" in joined
    assert "evidence: 原有 1 列在升級後不見了" in joined
    assert "projects: 1 列在未宣告的欄位上內容被改動" in joined


def test_changed_rows_must_match_exactly(connection):
    spec = ChangedRows(columns=frozenset({"name"}), count=1)
    expect = UpgradeExpectation(changed_rows={"projects": spec})
    assert (
        _run(
            connection,
            "UPDATE projects SET name='z' WHERE id=2",
            expect=expect,
        )
        == []
    )
    # 改了兩列、宣告一列：精確列數，多一列也失敗。
    problems = _run(connection, "UPDATE projects SET name='q'", expect=expect)
    assert any("有 2 列被改動，預期 1 列" in p for p in problems)
    # 宣告了卻沒有任何列被改：陳舊宣告。
    problems = _run(connection, expect=expect)
    assert any("有 0 列被改動，預期 1 列" in p for p in problems)
    # 改到宣告以外的欄位。
    problems = _run(
        connection, "UPDATE projects SET meta='{}' WHERE id=2", expect=expect
    )
    assert any("未宣告的欄位上" in p for p in problems)


def test_changed_rows_check_validates_new_value(connection):
    spec = ChangedRows(
        columns=frozenset({"name"}),
        count=1,
        check=lambda old, new: new["name"] == old["name"] + "-renamed",
    )
    expect = UpgradeExpectation(changed_rows={"projects": spec})
    ok = "UPDATE projects SET name = 'b-renamed' WHERE id = 2"
    assert _run(connection, ok, expect=expect) == []
    bad = "UPDATE projects SET name = 'wrong' WHERE id = 1"
    assert any("值不符預期" in p for p in _run(connection, bad, expect=expect))


def test_cleared_requires_empty_and_nonempty_before(connection):
    expect = UpgradeExpectation(cleared=frozenset({"evidence"}))
    assert _run(connection, "DELETE FROM evidence", expect=expect) == []
    # 已經是空的再宣告清空：陳舊。
    assert any("本來就是空的" in p for p in _run(connection, expect=expect))
    connection.exec_driver_sql("INSERT INTO evidence VALUES (12, 1, 'n')")
    connection.commit()
    problems = _run(connection, expect=expect)
    assert any("宣告要清空，但升級後仍有 1 列" in p for p in problems)


def test_protected_tables_cannot_be_cleared_or_dropped():
    with pytest.raises(ValueError, match="保留表"):
        UpgradeExpectation(cleared=frozenset({"projects"}))
    # 報告域 8 張與其他保留表都不得 drop；只有任務域 16 張可以。
    for name in ("audit_logs", "reports", "report_series"):
        with pytest.raises(ValueError, match="任務域 16 張"):
            UpgradeExpectation(dropped_tables=frozenset({name}))
    UpgradeExpectation(dropped_tables=frozenset({"inspection_tasks"}))
    with pytest.raises(ValueError, match="row_delta"):
        UpgradeExpectation(row_delta={"projects": -1})
    with pytest.raises(ValueError, match="重複"):
        UpgradeExpectation(
            cleared=frozenset({"evidence"}), row_delta={"evidence": 1}
        )


def test_row_delta_is_exact(connection):
    expect = UpgradeExpectation(row_delta={"projects": 1})
    assert (
        _run(
            connection,
            "INSERT INTO projects VALUES (3, 'c', NULL)",
            expect=expect,
        )
        == []
    )
    problems = _run(
        connection,
        "INSERT INTO projects VALUES (4, 'd', NULL)",
        "INSERT INTO projects VALUES (5, 'e', NULL)",
        expect=expect,
    )
    assert any("projects: 筆數" in p for p in problems)
    # 宣告 +1 卻沒有新增：陳舊。
    assert any("筆數" in p for p in _run(connection, expect=expect))


def test_structure_changes_must_match_exactly(connection):
    check_gone = "constraint:ck_name"
    stmt = "DROP INDEX ix_evidence_note"
    problems = _run(connection, stmt)
    assert any("結構差異 index:ix_evidence_note 未宣告" in p for p in problems)
    declared = UpgradeExpectation(
        structure_changes={
            "evidence": {
                "index:ix_evidence_note": (
                    "CREATE INDEX ix_evidence_note ON evidence (note)"
                )
            }
        }
    )
    assert (
        _run(
            connection,
            "CREATE INDEX ix_evidence_note ON evidence (note)",
            expect=declared,
        )
        == []
    )
    # 宣告多了、少了都失敗。
    problems = _run(connection, expect=declared)
    assert any("宣告的結構變更沒有發生" in p for p in problems)
    assert check_gone not in "\n".join(problems)


def test_added_column_needs_declared_values(connection):
    structure = {"projects": {"column:floor": "floor TEXT DEFAULT 'x'"}}
    stmt = "ALTER TABLE projects ADD COLUMN floor TEXT DEFAULT 'x'"
    problems = _run(connection, stmt)
    assert any("新增欄位 floor 沒有宣告預期內容" in p for p in problems)
    connection.exec_driver_sql("ALTER TABLE projects DROP COLUMN floor")
    connection.commit()
    expect = UpgradeExpectation(
        structure_changes=structure,
        added_column_values={"projects": {"floor": "x"}},
    )
    assert _run(connection, stmt, expect=expect) == []
    connection.exec_driver_sql("ALTER TABLE projects DROP COLUMN floor")
    connection.commit()
    wrong = UpgradeExpectation(
        structure_changes=structure,
        added_column_values={"projects": {"floor": "y"}},
    )
    assert any("內容不符" in p for p in _run(connection, stmt, expect=wrong))


def test_created_tables_need_exact_row_count_and_removal_is_reported(
    connection,
):
    problems = _run(connection, "CREATE TABLE extra (id INTEGER PRIMARY KEY)")
    assert any("新增的表 ['extra']" in p for p in problems)
    connection.exec_driver_sql("DROP TABLE extra")
    connection.commit()
    ok = UpgradeExpectation(created_tables={"extra": 1})
    assert (
        _run(
            connection,
            "CREATE TABLE extra (id INTEGER PRIMARY KEY)",
            "INSERT INTO extra VALUES (1)",
            expect=ok,
        )
        == []
    )
    connection.exec_driver_sql("DROP TABLE extra")
    connection.commit()
    wrong = UpgradeExpectation(created_tables={"extra": 3})
    problems = _run(
        connection,
        "CREATE TABLE extra (id INTEGER PRIMARY KEY)",
        "INSERT INTO extra VALUES (1)",
        expect=wrong,
    )
    assert any("新表筆數 1，預期 3" in p for p in problems)
    problems = _run(connection, "DROP TABLE loose")
    assert any("消失的表 ['loose']" in p for p in problems)


def test_tables_without_primary_key_are_reconciled_by_count(connection):
    # 兩列內容相同，折疊後只剩一個身分；刪掉一列必須靠 count(*) 抓到。
    problems = _run(connection, "DELETE FROM loose WHERE rowid = 1")
    assert any("loose: 筆數 2 -> 1" in p for p in problems), problems


def test_json_is_compared_by_meaning_not_layout(connection):
    same = _run(
        connection, "UPDATE projects SET meta = '{\"k\":1}' WHERE id=1"
    )
    assert same == []
    problems = _run(
        connection, "UPDATE projects SET meta = '{\"k\":9}' WHERE id=1"
    )
    assert any("projects: 1 列在未宣告的欄位上" in p for p in problems)


def test_stale_declarations_fail(connection):
    expect = UpgradeExpectation(
        changed_rows={"missing_table": ChangedRows(frozenset({"x"}), 1)}
    )
    problems = _run(connection, expect=expect)
    assert any("宣告提到不存在的表" in p for p in problems)


def test_split_create_table_ignores_commas_in_quotes_and_parens():
    sql = (
        "CREATE TABLE \"t\" (a TEXT, CONSTRAINT ck CHECK (a <> 'x,(y'), "
        "b INTEGER DEFAULT (1))"
    )
    _, items, _ = split_create_table(sql)
    assert items == [
        "a TEXT",
        "CONSTRAINT ck CHECK (a <> 'x,(y')",
        "b INTEGER DEFAULT (1)",
    ]


def test_orphans_and_summary(connection):
    connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
    connection.exec_driver_sql("DELETE FROM projects WHERE id = 1")
    connection.commit()
    problems = find_orphans(connection)
    assert any(p.startswith("evidence: 1 列的外鍵") for p in problems)
    assert any("foreign_key_check" in p for p in problems)
    summary = summarize(take_snapshot(connection))
    assert summary["projects"][0] == 1 and len(summary["projects"][1]) == 12


def test_structure_declaration_does_not_hide_content_changes(connection):
    """欄位定義改了仍逐列比對內容；內容真的會變要另外宣告。"""
    expect = UpgradeExpectation(
        structure_changes={"projects": {"column:name": "name TEXT NOT NULL"}}
    )
    before = take_snapshot(connection)
    connection.exec_driver_sql("UPDATE projects SET name = 'changed'")
    connection.commit()
    after = take_snapshot(connection)
    problems = compare_snapshots(before, after, expect)
    assert any("projects: 2 列在未宣告的欄位上" in p for p in problems)
    assert any("宣告的結構變更沒有發生" in p for p in problems)


def test_definition_must_match_and_dialect_specific_form_is_supported(
    connection,
):
    before = take_snapshot(connection)
    connection.exec_driver_sql("DROP INDEX ix_evidence_note")
    connection.commit()
    after = take_snapshot(connection)
    ok = UpgradeExpectation(
        structure_changes={"evidence": {"index:ix_evidence_note": None}}
    )
    assert compare_snapshots(before, after, ok) == []
    wrong = UpgradeExpectation(
        structure_changes={"evidence": {"index:ix_evidence_note": "CREATE X"}}
    )
    assert any(
        "與宣告不符" in p for p in compare_snapshots(before, after, wrong)
    )
    per_dialect = UpgradeExpectation(
        structure_changes={
            "evidence": {"index:ix_evidence_note": {"sqlite": None}}
        }
    )
    assert compare_snapshots(before, after, per_dialect) == []
    missing = UpgradeExpectation(
        structure_changes={
            "evidence": {"index:ix_evidence_note": {"postgresql": None}}
        }
    )
    assert any(
        "沒有宣告 sqlite 的版本" in p
        for p in compare_snapshots(before, after, missing)
    )


def test_partial_reset_is_caught_without_relying_on_declarations(connection):
    """只要這一步清了任何重置表，24 張就必須全空；半套重置即使宣告
    一致也失敗。"""
    connection.exec_driver_sql("CREATE TABLE reports (id INTEGER PRIMARY KEY)")
    connection.exec_driver_sql("INSERT INTO reports VALUES (1)")
    connection.commit()
    expect = UpgradeExpectation(cleared=frozenset({"evidence"}))
    problems = _run(connection, "DELETE FROM evidence", expect=expect)
    assert any("reports: 這一步已重置查驗域" in p for p in problems), problems
    # 一起清掉就通過。
    connection.exec_driver_sql("INSERT INTO evidence VALUES (20, 1, 'z')")
    connection.commit()
    both = UpgradeExpectation(cleared=frozenset({"evidence", "reports"}))
    assert (
        _run(
            connection,
            "DELETE FROM evidence",
            "DELETE FROM reports",
            expect=both,
        )
        == []
    )
