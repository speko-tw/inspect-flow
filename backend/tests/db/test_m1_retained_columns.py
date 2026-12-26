"""0.8.0 M1 的專屬測試（SHT-R13、R14、AC09、AC10、AC100）。

逐表筆數與結構的核對由 ``tests/db/upgrade`` 的升級鏈完成（M1 的宣告在
``upgrade_expectations.py``）。這裡補它不會自動涵蓋的事：

- 閘門的訊息、旗標值的判讀、中止後資料庫原樣不動。
- 補列與改名的內容細節（操作者、稽核事件、截斷、改名編號）。
- 補列途中失敗時的行為與重跑；downgrade 還原結構。
- 兩種資料庫都真的擋得下違反 CHECK 與唯一索引的寫入。
- 模型建出來的索引與 migration 建出來的一致。
"""

import json
import os
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
import sqlalchemy as sa
from sqlalchemy.exc import DBAPIError

from alembic import command
from app.db.base import Base
from app.db.engine import dispose_engine
from tests.db.conftest import db_url as db_url  # noqa: F401
from tests.db.reset_postgres_schema import reset_public_schema
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.conftest import (
    database_factory as database_factory,  # noqa: F401
)
from tests.db.upgrade.harness import RESET_FLAG, DatabaseFactory, Target
from tests.db.upgrade.upgrade_audit import (
    ChangedRows,
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    take_snapshot,
)
from tests.db.upgrade.upgrade_expectations import (
    M1_REVISION,
    RENAMED_ZONE_NAME,
    WHOLE_ZONE_NAME,
)
from tests.fixtures.upgrade.populated_v077 import FIXTURE_REVISION

_MEASUREMENT_TABLES = (
    "template_measurement_fields",
    "project_measurement_fields",
)


# ------------------------------------------------------------------ 輔助
def _upgrade(
    target: Target,
    monkeypatch: pytest.MonkeyPatch,
    *,
    flag: str | None = "1",
    revision: str = M1_REVISION,
) -> None:
    """升到 ``revision``；``flag`` 為 None 代表不設重置旗標。"""
    target.activate(monkeypatch)
    with monkeypatch.context() as scoped:
        if flag is None:
            scoped.delenv(RESET_FLAG, raising=False)
        else:
            scoped.setenv(RESET_FLAG, flag)
        try:
            command.upgrade(_alembic_config(), revision)
        finally:
            dispose_engine()


def _head(target: Target) -> str:
    with target.connection() as connection:
        return connection.execute(
            sa.text("SELECT version_num FROM alembic_version")
        ).scalar_one()


def _rows(target: Target, sql: str, **params: Any) -> list[dict[str, Any]]:
    with target.connection() as connection:
        return [
            dict(row)
            for row in connection.execute(sa.text(sql), params).mappings()
        ]


def _columns(target: Target, table: str) -> set[str]:
    with target.connection() as connection:
        return {
            column["name"]
            for column in sa.inspect(connection).get_columns(table)
        }


def _uuid_value(target: Target) -> Any:
    """依資料庫給新主鍵：SQLite 存 32 字元十六進位，PostgreSQL 用 uuid。"""
    value = uuid.uuid4()
    return value if target.backend == "postgresql" else value.hex


def _clash_count(target: Target) -> int:
    return len(
        _rows(
            target,
            "SELECT id FROM project_zones WHERE name = :name",
            name=WHOLE_ZONE_NAME,
        )
    )


def _project_count(target: Target) -> int:
    return _rows(target, "SELECT count(*) AS n FROM projects")[0]["n"]


def _expected_snapshot(target: Target, user_id: Any) -> str:
    """稽核的操作者身分快照（ALG-R29 的格式）：獨立於 migration 重算。"""
    user = _rows(
        target,
        "SELECT username, name_zh, company_id, is_external_collaborator "
        "FROM users WHERE id = :id",
        id=user_id,
    )[0]
    name_zh = user["name_zh"] or ""
    name = name_zh if name_zh.strip() else user["username"]
    company = None
    if user["company_id"] is not None:
        company = _rows(
            target,
            "SELECT name FROM companies WHERE id = :id",
            id=user["company_id"],
        )[0]["name"]
    if user["is_external_collaborator"]:
        if company is None and name_zh.strip():
            return "外部協作人員（未填單位）"
        if company is None:
            return name
        return f"{name}．外部協作人員．{company}"
    return name if company is None else f"{name}．{company}"


def _moment(value: Any) -> datetime:
    """SQLite 回傳字串、PostgreSQL 回傳帶時區的時間；統一成無時區 UTC。"""
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if value.tzinfo is not None:
        value = value.astimezone(UTC).replace(tzinfo=None)
    return value


def _spread_project_creators(target: Target) -> dict[Any, Any]:
    """把專案的建立者輪流改成不同的非系統帳號，回傳 {專案: 建立者}。

    示範資料的專案建立者全是系統帳號，補列時「用系統帳號」與「用專案
    建立者」看不出差別；先讓兩者不同，測試才分得出誰被當成操作者。
    """
    others = [
        row["id"]
        for row in _rows(
            target,
            "SELECT id FROM users WHERE is_system = :no ORDER BY username",
            no=False,
        )
    ]
    assert len(others) >= 3
    projects = [
        row["id"]
        for row in _rows(target, "SELECT id FROM projects ORDER BY id")
    ]
    creators = {
        project: others[index % len(others)]
        for index, project in enumerate(projects)
    }
    with target.connection() as connection:
        for project, creator in creators.items():
            connection.execute(
                sa.text("UPDATE projects SET created_by = :c WHERE id = :p"),
                {"c": creator, "p": project},
            )
        connection.commit()
    return creators


# ------------------------------------------------------------------ 閘門
@pytest.mark.parametrize("flag", [None, "0", "true", "yes", ""])
def test_gate_aborts_with_explanation_and_leaves_database_untouched(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    flag: str | None,
):
    """只有明確的 ``1`` 才算同意；中止時版本、資料與結構都原樣。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    with pytest.raises(RuntimeError) as error:
        _upgrade(target, monkeypatch, flag=flag)
    message = str(error.value)
    for needle in (
        "備份",
        "刪除所有查驗單與報告",
        f"{RESET_FLAG}=1",
        # 容器部署的寫法：旗標必須用 -e 傳進 migrate 容器。
        f"docker compose run --rm --no-deps -e {RESET_FLAG}=1 migrate",
        f"{RESET_FLAG}=1 alembic upgrade head",
        # 只講成立的事：沒有做任何變更、停在 v0.7.7、更早版本要還原備份。
        "沒有做任何變更",
        "v0.7.7",
        "還原升級前的備份",
        "compose 或 .env",
    ):
        assert needle in message, message
    assert "舊版程式可照常啟動" not in message
    assert _head(target) == FIXTURE_REVISION
    after, orphans = target.snapshot()
    assert not orphans
    assert compare_snapshots(before, after, UpgradeExpectation()) == []
    assert "task_id" not in _columns(target, "audit_logs")


@pytest.mark.parametrize("variant", ["reports_only", "tasks_only"])
def test_gate_sees_either_domain_alone(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    variant: str,
):
    target = database_factory.target(variant)
    with pytest.raises(RuntimeError, match="備份"):
        _upgrade(target, monkeypatch, flag=None)
    assert _head(target) == FIXTURE_REVISION


def test_empty_database_needs_no_flag(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """24 張表都沒有資料時不要求同意（新安裝與沒有查驗紀錄的資料庫）。"""
    target = database_factory.target("empty")
    _upgrade(target, monkeypatch, flag=None)
    assert _head(target) == M1_REVISION


def test_missing_system_account_falls_back_to_project_creator(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """找不到唯一的內建系統帳號（不完整的資料庫）不中止升級：補列與
    改名事件改以各專案的建立者為操作者，各記各的（身分快照也是各自的）。"""
    target = database_factory.target("populated")
    creators = _spread_project_creators(target)
    assert len(set(creators.values())) >= 3
    with target.connection() as connection:
        connection.execute(
            sa.text(
                "UPDATE users SET is_system = :off, username = 'demo-admin', "
                "email = 'demo-admin@example.test', name_zh = 'DEMO 管理者' "
                "WHERE is_system = :on"
            ),
            {"off": False, "on": True},
        )
        connection.commit()
    snapshots = {
        creator: _expected_snapshot(target, creator)
        for creator in set(creators.values())
    }
    assert len(set(snapshots.values())) >= 3
    _upgrade(target, monkeypatch)
    whole = _rows(
        target,
        "SELECT project_id, created_by, updated_by FROM project_zones "
        "WHERE kind = 'WHOLE'",
    )
    assert len(whole) == len(creators)
    for row in whole:
        creator = creators[row["project_id"]]
        assert row["created_by"] == row["updated_by"] == creator
    events = _rows(
        target,
        "SELECT project_id, created_by, actor_snapshot FROM audit_logs "
        "WHERE event_type = 'project_zone.updated'",
    )
    assert len(events) == 2
    for event in events:
        creator = creators[event["project_id"]]
        assert event["created_by"] == creator
        assert event["actor_snapshot"] == snapshots[creator]
    renamed = _rows(
        target,
        "SELECT project_id, updated_by FROM project_zones WHERE name = :name",
        name=RENAMED_ZONE_NAME,
    )
    assert len(renamed) == 2
    for row in renamed:
        assert row["updated_by"] == creators[row["project_id"]]


# ------------------------------------------------------------------ 補列
def test_whole_zone_backfill_details(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    target = database_factory.target("populated")
    projects = _project_count(target)
    clashing = {
        row["id"]: row["project_id"]
        for row in _rows(
            target,
            "SELECT id, project_id FROM project_zones WHERE name = :name",
            name=WHOLE_ZONE_NAME,
        )
    }
    assert projects == 5 and len(clashing) == 2
    system = _rows(
        target, "SELECT id FROM users WHERE is_system = :yes", yes=True
    )[0]["id"]
    # 專案建立者都不是系統帳號：操作者仍必須是系統帳號。
    creators = _spread_project_creators(target)
    assert system not in creators.values()
    old_updated = {
        zone_id: _moment(
            _rows(
                target,
                "SELECT updated_at FROM project_zones WHERE id = :id",
                id=zone_id,
            )[0]["updated_at"]
        )
        for zone_id in clashing
    }
    system_snapshot = _expected_snapshot(target, system)
    assert system_snapshot.strip()
    _upgrade(target, monkeypatch)

    whole = _rows(target, "SELECT * FROM project_zones WHERE kind = 'WHOLE'")
    assert len(whole) == projects
    assert len({row["project_id"] for row in whole}) == projects
    for row in whole:
        assert row["name"] == WHOLE_ZONE_NAME
        assert row["name_key"] == WHOLE_ZONE_NAME.casefold()
        assert row["floor"] is None
        assert bool(row["is_active"]) is True
        assert row["created_by"] == row["updated_by"] == system
        assert row["created_by"] != creators[row["project_id"]]
    # 其餘位置都不是 WHOLE，也都保持啟用。
    others = _rows(target, "SELECT * FROM project_zones WHERE kind <> 'WHOLE'")
    assert others and all(
        row["kind"] == "ZONE" and bool(row["is_active"]) for row in others
    )

    # 撞名的位置改名並各留一筆稽核事件。
    for zone_id, project_id in clashing.items():
        zone = _rows(
            target,
            "SELECT name, name_key, updated_by, updated_at, kind "
            "FROM project_zones WHERE id = :id",
            id=zone_id,
        )[0]
        assert zone["name"] == RENAMED_ZONE_NAME
        assert zone["name_key"] == RENAMED_ZONE_NAME.casefold()
        assert zone["updated_by"] == system
        assert zone["kind"] == "ZONE"
        events = _rows(
            target,
            "SELECT * FROM audit_logs WHERE entity_id = :id "
            "AND event_type = 'project_zone.updated'",
            id=zone_id,
        )
        assert len(events) == 1
        event = events[0]
        assert event["entity_type"] == "project_zone"
        assert event["project_id"] == project_id
        assert event["created_by"] == system != creators[project_id]
        assert event["task_id"] is None
        assert event["actor_snapshot"] == system_snapshot
        # 改名要更新時間，且與稽核事件同一刻。
        assert _moment(zone["updated_at"]) > old_updated[zone_id]
        assert _moment(zone["updated_at"]) == _moment(event["created_at"])

        # SQLite 以文字保存 JSON；PostgreSQL 回傳已解析的值。
        def decode(value: Any) -> Any:
            return json.loads(value) if isinstance(value, str) else value

        assert decode(event["before"]) == {"name": WHOLE_ZONE_NAME}
        assert decode(event["after"]) == {"name": RENAMED_ZONE_NAME}


def test_default_system_name_is_truncated_to_64_characters(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    target = database_factory.target("populated")
    sources = {
        row["id"]: row["source_system_name"]
        for row in _rows(
            target,
            "SELECT id, source_system_name FROM project_inspection_items",
        )
    }
    assert any(name and len(name) > 64 for name in sources.values())
    _upgrade(target, monkeypatch)
    for row in _rows(
        target,
        "SELECT id, default_system_name, default_system_code, "
        "inspection_type FROM project_inspection_items",
    ):
        source = sources[row["id"]]
        assert row["default_system_name"] == (
            None if source is None else source[:64]
        )
        assert row["default_system_code"] is None
        assert row["inspection_type"] is None


def test_second_clash_gets_a_numbered_name(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """專案裡「（原有）」名稱也被占用時改名不可再撞名：依序加編號。"""
    target = database_factory.target("populated")
    project = _rows(
        target,
        "SELECT project_id FROM project_zones WHERE name = :name LIMIT 1",
        name=WHOLE_ZONE_NAME,
    )[0]["project_id"]
    template = _rows(
        target,
        "SELECT * FROM project_zones WHERE project_id = :p LIMIT 1",
        p=project,
    )[0]
    occupied = dict(template)
    occupied.update(
        id=_uuid_value(target),
        name=RENAMED_ZONE_NAME,
        name_key=RENAMED_ZONE_NAME.casefold(),
    )
    with target.connection() as connection:
        columns = ", ".join(occupied)
        values = ", ".join(f":{name}" for name in occupied)
        connection.execute(
            sa.text(
                f"INSERT INTO project_zones ({columns}) VALUES ({values})"
            ),
            occupied,
        )
        connection.commit()
    _upgrade(target, monkeypatch)
    names = {
        row["name"]
        for row in _rows(
            target,
            "SELECT name FROM project_zones WHERE project_id = :p",
            p=project,
        )
    }
    assert {
        WHOLE_ZONE_NAME,
        RENAMED_ZONE_NAME,
        "跨區／整棟（原有 2）",
    } <= names


# ------------------------------------------------- 途中失敗、重跑、downgrade
_SQLITE_BOOM = (
    "CREATE TRIGGER m1_boom BEFORE INSERT ON project_zones "
    "BEGIN SELECT RAISE(ABORT, 'm1 test failure'); END"
)
_PG_BOOM = (
    "CREATE FUNCTION m1_boom() RETURNS trigger LANGUAGE plpgsql AS "
    "$$ BEGIN RAISE EXCEPTION 'm1 test failure'; END $$",
    "CREATE TRIGGER m1_boom BEFORE INSERT ON project_zones "
    "FOR EACH ROW EXECUTE FUNCTION m1_boom()",
)


def _arm_failure(target: Target) -> None:
    with target.connection() as connection:
        if target.backend == "sqlite":
            connection.exec_driver_sql(_SQLITE_BOOM)
        else:
            for statement in _PG_BOOM:
                connection.exec_driver_sql(statement)
        connection.commit()


def _disarm_failure(target: Target) -> None:
    with target.connection() as connection:
        if target.backend == "sqlite":
            connection.exec_driver_sql("DROP TRIGGER m1_boom")
        else:
            connection.exec_driver_sql("DROP TRIGGER m1_boom ON project_zones")
            connection.exec_driver_sql("DROP FUNCTION m1_boom()")
        connection.commit()


def test_failure_while_backfilling_is_rerunnable(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """補列途中失敗：版本與資料維持升級前；原因排除後重跑能完成。

    SQLite 的 DDL 不在交易內，加欄已生效（PostgreSQL 則整支回滾）；
    兩者的共同保證是版本與列內容不變、舊版仍可啟動，且重跑不會因為
    欄位或索引已存在而失敗，也不會重複補列或重複寫稽核事件。
    """
    target = database_factory.target("populated")
    _arm_failure(target)
    zones_before = _rows(target, "SELECT * FROM project_zones ORDER BY id")
    audit_before = _rows(target, "SELECT id FROM audit_logs ORDER BY id")
    with pytest.raises(DBAPIError):
        _upgrade(target, monkeypatch)
    assert _head(target) == FIXTURE_REVISION
    if target.backend == "postgresql":
        assert "kind" not in _columns(target, "project_zones")
    columns = _columns(target, "project_zones")
    kept = [name for name in zones_before[0] if name in columns]
    assert [
        {name: row[name] for name in kept}
        for row in _rows(target, "SELECT * FROM project_zones ORDER BY id")
    ] == [{name: row[name] for name in kept} for row in zones_before]
    assert (
        _rows(target, "SELECT id FROM audit_logs ORDER BY id") == audit_before
    )

    _disarm_failure(target)
    _upgrade(target, monkeypatch)
    assert _head(target) == M1_REVISION
    projects = _project_count(target)
    assert (
        _rows(
            target,
            "SELECT count(*) AS n FROM project_zones WHERE kind = 'WHOLE'",
        )[0]["n"]
        == projects
    )
    assert (
        _rows(
            target,
            "SELECT count(*) AS n FROM audit_logs "
            "WHERE event_type = 'project_zone.updated'",
        )[0]["n"]
        == 2
    )
    with target.connection() as connection:
        assert find_orphans(connection) == []
    target.activate(monkeypatch)
    # 上面保留 M1 原有斷言；完整 metadata 比對須先走到目前的 M2 head。
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(_alembic_config(), "head")
    command.check(_alembic_config())


def test_second_run_after_partial_ddl_does_not_duplicate(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """已升級的資料庫被倒回舊版本號後重跑（等同 SQLite 加欄後失敗的
    殘局）：不重複補列、不重複改名、不重複寫稽核事件。"""
    target = database_factory.target("populated")
    _upgrade(target, monkeypatch)
    counts = {
        table: _rows(target, f"SELECT count(*) AS n FROM {table}")[0]["n"]
        for table in (
            "project_zones",
            "audit_logs",
            "project_inspection_items",
        )
    }
    with target.connection() as connection:
        connection.execute(
            sa.text("UPDATE alembic_version SET version_num = :v"),
            {"v": FIXTURE_REVISION},
        )
        connection.commit()
    _upgrade(target, monkeypatch)
    assert _head(target) == M1_REVISION
    assert counts == {
        table: _rows(target, f"SELECT count(*) AS n FROM {table}")[0]["n"]
        for table in counts
    }


def test_downgrade_restores_structure_and_keeps_data(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """downgrade 後結構與升級前逐項相同；內建位置移除，已改名的位置與
    稽核事件保留（稽核紀錄不可變）。"""
    target = database_factory.target("populated")
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    clashes = _clash_count(target)
    _upgrade(target, monkeypatch)
    command.downgrade(_alembic_config(), FIXTURE_REVISION)
    dispose_engine()
    after, orphans = target.snapshot()
    assert not orphans
    expectation = UpgradeExpectation(
        row_delta={"audit_logs": clashes},
        changed_rows={
            "project_zones": ChangedRows(
                columns=frozenset(
                    {"name", "name_key", "updated_by", "updated_at"}
                ),
                count=clashes,
            )
        },
    )
    assert compare_snapshots(before, after, expectation) == []
    assert _head(target) == FIXTURE_REVISION


def test_downgrade_refuses_before_any_change_when_whole_zone_is_in_use(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """已有查驗單引用內建 WHOLE 位置時，downgrade 在任何變更之前中止：
    索引、筆數、版本與全部資料都不變（SQLite 的 DDL 逐句提交，等刪列失敗
    就太晚了）。"""
    target = database_factory.target("tasks_only")
    _upgrade(target, monkeypatch)
    task = _rows(
        target,
        "SELECT id, project_id FROM inspection_tasks ORDER BY id LIMIT 1",
    )[0]
    whole = _rows(
        target,
        "SELECT id FROM project_zones WHERE kind = 'WHOLE' "
        "AND project_id = :p",
        p=task["project_id"],
    )[0]["id"]
    with target.connection() as connection:
        connection.execute(
            sa.text("UPDATE inspection_tasks SET zone_id = :z WHERE id = :t"),
            {"z": whole, "t": task["id"]},
        )
        connection.commit()
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    with pytest.raises(RuntimeError, match="降版中止") as error:
        command.downgrade(_alembic_config(), FIXTURE_REVISION)
    dispose_engine()
    assert "inspection_tasks" in str(error.value)
    assert "還原升級前的備份" in str(error.value)
    assert _head(target) == M1_REVISION
    after, orphans = target.snapshot()
    assert not orphans
    assert compare_snapshots(before, after, UpgradeExpectation()) == []
    structure = after.tables["project_zones"].structure
    assert "index:uq_project_zones_whole" in structure
    assert "index:ix_project_zones_project_id_is_active" in structure
    assert "index:ix_audit_logs_task_id_created_at" in (
        after.tables["audit_logs"].structure
    )
    assert "task_id" in _columns(target, "audit_logs")
    # 引用解除後 downgrade 可以完成。
    with target.connection() as connection:
        connection.execute(
            sa.text("UPDATE inspection_tasks SET zone_id = NULL"),
        )
        connection.commit()
    command.downgrade(_alembic_config(), FIXTURE_REVISION)
    dispose_engine()
    assert _head(target) == FIXTURE_REVISION
    assert "kind" not in _columns(target, "project_zones")


# -------------------------------------------------------------- 約束與索引
def _expect_rejected(target: Target, sql: str, **params: Any) -> None:
    with pytest.raises(DBAPIError):
        with target.connection() as connection:
            connection.execute(sa.text(sql), params)
            connection.commit()


@pytest.mark.parametrize("table", _MEASUREMENT_TABLES)
def test_measurement_checks_are_enforced_on_both_databases(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    table: str,
):
    target = database_factory.target("populated")
    _upgrade(target, monkeypatch)
    any_row = f"WHERE id = (SELECT id FROM {table} LIMIT 1)"
    # value_format 只能是 PLAIN／DATETIME。
    _expect_rejected(
        target, f"UPDATE {table} SET value_format = 'BAD' {any_row}"
    )
    # time_role 只能搭配 DATETIME，且值只能是 START／END。
    _expect_rejected(
        target, f"UPDATE {table} SET time_role = 'START' {any_row}"
    )
    # DATETIME 必須是 text 且沒有單位：既有列是 number，不能直接改。
    _expect_rejected(
        target,
        f"UPDATE {table} SET value_format = 'DATETIME' WHERE id = "
        f"(SELECT id FROM {table} WHERE field_type = 'number' LIMIT 1)",
    )
    # 合法的日期時間欄：text、無單位、DATETIME、有起訖角色。
    template = dict(_rows(target, f"SELECT * FROM {table} LIMIT 1")[0])
    template.update(
        id=_uuid_value(target),
        name="DEMO 開始時間",
        field_type="text",
        unit=None,
        value_format="DATETIME",
        time_role="START",
    )
    columns = ", ".join(template)
    values = ", ".join(f":{name}" for name in template)
    with target.connection() as connection:
        connection.execute(
            sa.text(f"INSERT INTO {table} ({columns}) VALUES ({values})"),
            template,
        )
        connection.commit()
    # 同一列再改成不合法的角色值仍被擋下。
    _expect_rejected(
        target,
        f"UPDATE {table} SET time_role = 'MIDDLE' WHERE name = :name",
        name="DEMO 開始時間",
    )
    # 新插入而沒指定的欄位取預設：必填、PLAIN、無角色。
    plain = dict(template)
    plain.update(
        id=_uuid_value(target), name="DEMO 一般欄", value_format="PLAIN"
    )
    plain.pop("required")
    plain.pop("time_role")
    plain.update(field_type="text", unit=None)
    columns = ", ".join(plain)
    values = ", ".join(f":{name}" for name in plain)
    with target.connection() as connection:
        connection.execute(
            sa.text(f"INSERT INTO {table} ({columns}) VALUES ({values})"),
            plain,
        )
        connection.commit()
    row = _rows(
        target,
        f"SELECT required, time_role FROM {table} WHERE name = :name",
        name="DEMO 一般欄",
    )[0]
    assert bool(row["required"]) is True and row["time_role"] is None


@pytest.mark.parametrize(
    ("table", "column", "legal"),
    [
        ("template_items", "inspection_type", ("INTAKE", "BUILD", "TEST")),
        (
            "project_inspection_items",
            "inspection_type",
            ("INTAKE", "BUILD", "TEST"),
        ),
        ("project_zones", "kind", ("ZONE",)),
    ],
)
def test_enum_checks_reject_illegal_values_and_allow_legal_ones(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    table: str,
    column: str,
    legal: tuple[str, ...],
):
    """類型與位置種類的 CHECK：非法值（含小寫、空字串）被擋，合法值
    與（類型可空）空值可寫。兩種資料庫都要擋得住。"""
    target = database_factory.target("populated")
    _upgrade(target, monkeypatch)
    pick = f"WHERE id = (SELECT id FROM {table} ORDER BY id LIMIT 1)"
    for bad in ("OTHER", "intake", "whole", ""):
        _expect_rejected(
            target, f"UPDATE {table} SET {column} = :v {pick}", v=bad
        )
    for good in legal:
        with target.connection() as connection:
            connection.execute(
                sa.text(f"UPDATE {table} SET {column} = :v {pick}"),
                {"v": good},
            )
            connection.commit()
    if column == "inspection_type":
        with target.connection() as connection:
            connection.execute(
                sa.text(f"UPDATE {table} SET {column} = NULL {pick}")
            )
            connection.commit()
        _expect_rejected(target, f"UPDATE {table} SET {column} = 'x' {pick}")
    else:
        # kind 不可空。
        _expect_rejected(target, f"UPDATE {table} SET {column} = NULL {pick}")


def test_unique_indexes_are_enforced_on_both_databases(
    database_factory: DatabaseFactory,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    target = database_factory.target("populated")
    _upgrade(target, monkeypatch)
    # 每個專案至多一個 WHOLE。
    zone = dict(
        _rows(
            target, "SELECT * FROM project_zones WHERE kind = 'WHOLE' LIMIT 1"
        )[0]
    )
    zone.update(
        id=_uuid_value(target), name="另一個整棟", name_key="另一個整棟"
    )
    columns = ", ".join(zone)
    values = ", ".join(f":{name}" for name in zone)
    with pytest.raises(DBAPIError):
        with target.connection() as connection:
            connection.execute(
                sa.text(
                    f"INSERT INTO project_zones ({columns}) VALUES ({values})"
                ),
                zone,
            )
            connection.commit()
    # 系統代碼忽略大小寫與前後空白不得重複；空值可以有很多個。
    ids = [
        row["id"]
        for row in _rows(
            target, "SELECT id FROM template_systems ORDER BY id LIMIT 2"
        )
    ]
    assert len(ids) == 2
    with target.connection() as connection:
        connection.execute(
            sa.text("UPDATE template_systems SET code = 'HVAC' WHERE id = :i"),
            {"i": ids[0]},
        )
        connection.commit()
    _expect_rejected(
        target,
        "UPDATE template_systems SET code = ' hvac ' WHERE id = :i",
        i=ids[1],
    )
    assert (
        _rows(
            target,
            "SELECT count(*) AS n FROM template_systems WHERE code IS NULL",
        )[0]["n"]
        >= 1
    )


def test_model_and_migration_agree_on_new_objects(
    db_url: str,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
):
    """``alembic check`` 不比對 CHECK 與 SQLite 的運算式索引；這裡直接
    拿模型建出的結構與 migration 建出的結構比對新增的索引、欄位與約束名稱。"""
    engine = sa.create_engine(db_url)
    try:
        Base.metadata.create_all(engine)
        with engine.connect() as connection:
            from_models = take_snapshot(connection)
    finally:
        engine.dispose()
    if db_url.startswith("postgresql"):
        reset_public_schema(db_url)
    else:
        os.remove(db_url.removeprefix("sqlite:///"))
    dispose_engine()
    command.upgrade(_alembic_config(), "head")
    dispose_engine()
    engine = sa.create_engine(db_url)
    try:
        with engine.connect() as connection:
            from_migration = take_snapshot(connection)
    finally:
        engine.dispose()
    new_indexes = {
        "project_zones": [
            "uq_project_zones_whole",
            "ix_project_zones_project_id_is_active",
        ],
        "template_systems": ["ix_template_systems_code_lower"],
        "audit_logs": ["ix_audit_logs_task_id_created_at"],
    }
    for table, names in new_indexes.items():
        for name in names:
            key = f"index:{name}"
            assert (
                from_models.tables[table].structure[key]
                == from_migration.tables[table].structure[key]
            ), key
    # 兩個庫都用同一組約束名稱。
    named_checks: list[tuple[str, str]] = [
        ("project_zones", "ck_project_zones_kind_valid"),
        ("template_items", "ck_template_items_inspection_type_valid"),
        (
            "project_inspection_items",
            "ck_project_inspection_items_inspection_type_valid",
        ),
    ]
    for table in _MEASUREMENT_TABLES:
        prefix = "measurement" if table.startswith("template") else "project"
        named_checks += [
            (table, f"ck_{table}_{prefix}_{suffix}")
            for suffix in (
                "value_format_valid",
                "time_role_valid",
                "datetime_shape",
            )
        ]
    for table, name in named_checks:
        if from_migration.dialect == "postgresql":
            for snapshot in (from_models, from_migration):
                assert f"constraint:{name}" in snapshot.tables[table].structure
        else:
            for snapshot in (from_models, from_migration):
                assert any(
                    name in definition
                    for definition in snapshot.tables[table].structure.values()
                ), name
    # 新增欄位的型別、可空與預設值一致（SQLite 內嵌 CHECK 的欄位——
    # kind、inspection_type、value_format、time_role——由上面的約束名稱
    # 檢查涵蓋）。
    for table, names in {
        "project_zones": ["floor", "is_active"],
        "template_systems": ["code"],
        "audit_logs": ["task_id"],
        "project_inspection_items": [
            "default_system_name",
            "default_system_code",
        ],
        **{table: ["required"] for table in _MEASUREMENT_TABLES},
    }.items():
        for name in names:
            assert (
                from_models.tables[table].structure[f"column:{name}"]
                == from_migration.tables[table].structure[f"column:{name}"]
            ), (table, name)
