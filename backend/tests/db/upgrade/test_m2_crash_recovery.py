"""M2 真程序中斷仍讓重建與版本標記保持原子性（SHT-R12）。"""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import Engine, event, text

from alembic import command
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.harness import DatabaseFactory
from tests.db.upgrade.upgrade_audit import (
    REPORT_DOMAIN_TABLES,
    TASK_DOMAIN_TABLES,
)

pytestmark = pytest.mark.sqlite_only
_M1 = "b0801c4a7e11"
_M2 = "b0802d6f9a31"
_BACKEND = Path(__file__).parents[3]

# 子程序只觀察真 SQL 與 DBAPI commit；os._exit 不會執行例外清理。
_CHILD = r"""
import os
import sys
from alembic import command
from sqlalchemy import Engine, event
from tests.db.test_migrations import _alembic_config

stage = sys.argv[1]
revision = "b0802d6f9a31"
def crash():
    print("CRASH_POINT " + stage, flush=True)
    os._exit(88)
def normalized(statement):
    return " ".join(statement.lower().replace('"', '').split())
def is_stamp(statement, parameters):
    return ("update alembic_version" in normalized(statement)
            and (revision in statement or revision in str(parameters)))
def before(conn, cursor, statement, parameters, context, many):
    if stage == "before_stamp" and is_stamp(statement, parameters):
        crash()
def after(conn, cursor, statement, parameters, context, many):
    sql = normalized(statement)
    hits = {
        "merged_sequences": sql.startswith("insert into report_sequences"),
        "deleted_reports": sql == "delete from reports",
        "dropped_tasks": sql.startswith("drop table inspection_tasks"),
        "created_domain": sql.startswith("create table evidence_variants"),
        "fk_check": sql == "pragma foreign_key_check",
        "stamp_written": is_stamp(statement, parameters),
        "fk_on": (sql == "pragma foreign_keys=on"
                  and conn.info.get("m2_restore_foreign_keys", False)),
    }
    if hits.get(stage):
        crash()
def connected(conn):
    original = conn.dialect.do_commit
    def commit(dbapi_connection):
        original(dbapi_connection)
        if stage != "committed" or not conn.info.get(
            "m2_restore_foreign_keys"
        ):
            return
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("SELECT version_num FROM alembic_version")
            row = cursor.fetchone()
        finally:
            cursor.close()
        if row == (revision,):
            crash()
    conn.dialect.do_commit = commit

event.listen(Engine, "engine_connect", connected)
event.listen(Engine, "before_cursor_execute", before)
event.listen(Engine, "after_cursor_execute", after)
command.upgrade(_alembic_config(), revision)
raise AssertionError("fault point was not reached: " + stage)
"""


def _assert_preserved(before, after) -> None:
    """逐表保留資料／報告結構，編號高水位只許增加。"""
    for name, table in before.tables.items():
        if name in TASK_DOMAIN_TABLES:
            if name in after.tables:
                assert after.tables[name].row_count == 0
        elif name in REPORT_DOMAIN_TABLES:
            assert after.tables[name].row_count == 0
            assert after.tables[name].structure == table.structure
        elif name != "report_sequences":
            assert after.tables[name] == table
    old = before.tables["report_sequences"].rows
    new = after.tables["report_sequences"].rows
    for key, row in old.items():
        assert key in new
        assert new[key]["last_sequence"] >= row["last_sequence"]


@pytest.mark.parametrize(
    "stage",
    [
        "merged_sequences",
        "deleted_reports",
        "dropped_tasks",
        "created_domain",
        "fk_check",
        "before_stamp",
        "stamp_written",
        "committed",
        "fk_on",
    ],
)
def test_m2_crash_is_atomic_and_rerunnable(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    stage: str,
) -> None:
    """提交前完整回 M1，提交後完整為 M2；兩者皆可正常重跑。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), _M1)
    before, orphans = target.snapshot()
    assert orphans == []
    child = subprocess.run(
        [sys.executable, "-c", _CHILD, stage],
        cwd=_BACKEND,
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    (tmp_path / "child.stdout").write_text(child.stdout)
    (tmp_path / "child.stderr").write_text(child.stderr)
    assert child.returncode == 88, child.stdout + child.stderr
    assert f"CRASH_POINT {stage}" in child.stdout
    crashed, orphans = target.snapshot()
    assert orphans == []
    if stage in {"committed", "fk_on"}:
        assert crashed.head == _M2
        _assert_preserved(before, crashed)
        assert "inspection_plans" not in crashed.tables
        assert "inspection_batches" in crashed.tables
    else:
        assert crashed == before
    command.upgrade(_alembic_config(), _M2)
    recovered, orphans = target.snapshot()
    assert orphans == [] and recovered.head == _M2
    _assert_preserved(before, recovered)
    with target.connection() as connection:
        assert connection.scalar(text("PRAGMA foreign_keys")) == 1
        assert (
            connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        )
    command.upgrade(_alembic_config(), _M2)
    repeated, orphans = target.snapshot()
    assert repeated == recovered and orphans == []


@pytest.mark.parametrize("allowed", [False, True])
def test_m2_restores_foreign_keys_on_the_migration_connection(
    database_factory: DatabaseFactory,
    monkeypatch: pytest.MonkeyPatch,
    allowed: bool,
) -> None:
    """成功與守門失敗都在原連線歸還池前恢復外鍵。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), _M1)
    if not allowed:
        monkeypatch.delenv("INSPECTFLOW_ALLOW_DOMAIN_RESET")
    observed = []

    def checked_in(dbapi_connection, _record):
        if dbapi_connection is not None:
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys")
                observed.append(cursor.fetchone()[0])
            finally:
                cursor.close()

    event.listen(Engine, "checkin", checked_in)
    try:
        if allowed:
            command.upgrade(_alembic_config(), _M2)
        else:
            with pytest.raises(RuntimeError, match="升級中止") as error:
                command.upgrade(_alembic_config(), _M2)
            message = str(error.value)
            assert "本次 M2 保護閘門尚未清除資料" in message
            assert "停在 b0801c4a7e11（M1）" in message
            assert "請先備份資料庫與照片目錄" in message
            assert "不要直接重跑升級" in message
            assert "部署手冊 5.1" in message
            assert "docker compose run" not in message
            assert "alembic upgrade head" not in message
    finally:
        event.remove(Engine, "checkin", checked_in)
    assert observed and set(observed) == {1}
