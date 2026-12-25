"""核對工具本身的單元測試：用小型合成資料庫驗證各種差異都被分類。

工具與資料庫種類無關，所以只在 SQLite 跑一次。
"""

import pytest
from sqlalchemy import create_engine

from tests.db.upgrade.upgrade_audit import (
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    summarize,
    take_snapshot,
)

pytestmark = pytest.mark.sqlite_only


@pytest.fixture
def connection(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'audit.db'}")
    with engine.connect() as conn:
        for statement in (
            "CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT)",
            "CREATE TABLE child (id INTEGER PRIMARY KEY, "
            "parent_id INTEGER REFERENCES parent(id) ON DELETE CASCADE, "
            "note TEXT)",
            "INSERT INTO parent VALUES (1, 'a'), (2, 'b')",
            "INSERT INTO child VALUES (10, 1, 'x'), (11, 2, 'y')",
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
        "DELETE FROM child WHERE id = 10",
        "UPDATE parent SET name = 'z' WHERE id = 2",
    )
    joined = "\n".join(problems)
    assert "child: 筆數 2 -> 1" in joined
    assert "child: 原有 1 列在升級後不見了" in joined
    assert "parent: 1 列內容被改動" in joined


def test_mutable_columns_allow_content_change_but_not_row_loss(connection):
    expect = UpgradeExpectation(
        mutable_columns={"parent": frozenset({"name"})}
    )
    assert _run(connection, "UPDATE parent SET name='z'", expect=expect) == []


def test_cleared_requires_empty_and_ignores_content(connection):
    expect = UpgradeExpectation(cleared=frozenset({"child"}))
    assert _run(connection, "DELETE FROM child", expect=expect) == []
    problems = _run(
        connection, "INSERT INTO child VALUES (12, 1, 'n')", expect=expect
    )
    assert any("宣告要清空" in p for p in problems)


def test_row_delta_must_match_exactly_and_old_rows_survive(connection):
    expect = UpgradeExpectation(row_delta={"parent": 1})
    assert (
        _run(connection, "INSERT INTO parent VALUES (3, 'c')", expect=expect)
        == []
    )
    problems = _run(
        connection,
        "INSERT INTO parent VALUES (4, 'd')",
        "INSERT INTO parent VALUES (5, 'e')",
        expect=expect,
    )
    assert any("parent: 筆數" in p for p in problems)


def test_negative_row_delta_is_rejected():
    with pytest.raises(ValueError):
        UpgradeExpectation(row_delta={"parent": -1})


def test_stale_declarations_fail(connection):
    expect = UpgradeExpectation(
        added_columns={"parent": frozenset({"ghost"})},
        mutable_columns={"missing_table": frozenset({"x"})},
    )
    problems = _run(connection, expect=expect)
    joined = "\n".join(problems)
    assert "parent: 新增欄位 [] 與宣告 ['ghost'] 不符" in joined
    assert "宣告提到不存在的表" in joined


def test_undeclared_table_creation_is_reported(connection):
    problems = _run(connection, "CREATE TABLE extra (id INTEGER PRIMARY KEY)")
    assert any("新增的表 ['extra']" in p for p in problems)


def test_declared_table_creation_with_row_count_passes(connection):
    expect = UpgradeExpectation(
        created_tables=frozenset({"extra"}), row_delta={"extra": 1}
    )
    problems = _run(
        connection,
        "CREATE TABLE extra (id INTEGER PRIMARY KEY)",
        "INSERT INTO extra VALUES (1)",
        expect=expect,
    )
    assert problems == []


def test_undeclared_table_removal_is_reported(connection):
    problems = _run(connection, "DROP TABLE child")
    assert any("消失的表 ['child']" in p for p in problems)


def test_orphans_and_summary(connection):
    connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
    connection.exec_driver_sql("DELETE FROM parent WHERE id = 1")
    connection.commit()
    problems = find_orphans(connection)
    assert any(p.startswith("child: 1 列的外鍵") for p in problems)
    assert any("foreign_key_check" in p for p in problems)
    summary = summarize(take_snapshot(connection))
    assert summary["parent"][0] == 1 and len(summary["parent"][1]) == 12
