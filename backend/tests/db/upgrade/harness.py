"""升級測試的資料庫工廠與執行器。

``DatabaseFactory`` 建好兩個樣板（只有 schema、再加示範資料），之後每個
測試都從樣板複製一份**可拋棄的目標**：SQLite 複製檔案，PostgreSQL 用
``CREATE DATABASE ... TEMPLATE``（需要 CREATEDB 權限，CI 與本機測試
容器的 ``POSTGRES_USER`` 都是超級使用者）。目標彼此獨立，不會重設
``public`` schema，所以真的升級的測試可以放在任何位置、任何順序。

資料變體（``VARIANTS``）對應 SHT-AC09 的各種資料庫：

- ``populated``：完整的示範資料。
- ``reports_only``：只有報告資料列，沒有任何查驗單。
- ``tasks_only``：只有查驗單資料列，沒有報告。
- ``empty``：完全空庫（只有 schema 與 migration 自帶的單例列）。
"""

import itertools
import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ProgrammingError

from alembic import command
from app.db.engine import create_engine_from_settings, dispose_engine
from app.db.settings import DATABASE_URL_ENV_VAR
from tests.db.test_migrations import _alembic_config
from tests.db.upgrade.upgrade_audit import (
    REPORT_DOMAIN_TABLES,
    TASK_DOMAIN_TABLES,
    DatabaseSnapshot,
    UpgradeExpectation,
    compare_snapshots,
    find_orphans,
    take_snapshot,
)
from tests.fixtures.upgrade.populated_v077 import (
    FIXTURE_REVISION,
    PopulatedManifest,
    seed_populated_v077,
)

VARIANTS = ("populated", "reports_only", "tasks_only", "empty")

_VARIANT_CLEARED = {
    # 報告資料列保留；任務域全清，並含指向照片的報告照片參照
    # （它的外鍵指向 evidence）。
    "reports_only": TASK_DOMAIN_TABLES | {"report_photo_references"},
    "tasks_only": REPORT_DOMAIN_TABLES,
}
_counter = itertools.count(1)


@dataclass
class Target:
    """一個可任意升級、破壞的資料庫；用完由工廠回收。"""

    backend: str
    url: str
    variant: str
    manifest: PopulatedManifest
    path: Path | None = None
    name: str | None = None

    def engine(self) -> Engine:
        """連到這個目標的 engine（SQLite 與應用程式一樣開外鍵）。"""
        if self.backend == "postgresql":
            return create_engine(self.url)
        return create_engine_from_settings(self.url)

    @contextmanager
    def connection(self) -> Iterator[Connection]:
        """可寫的連線；帶 ``audit_log_ddl_allowed``，與 alembic 一致。"""
        engine = self.engine()
        try:
            with engine.connect() as connection:
                yield connection.execution_options(audit_log_ddl_allowed=True)
        finally:
            engine.dispose()

    def snapshot(self) -> tuple[DatabaseSnapshot, list[str]]:
        """目前的快照與孤兒列問題。"""
        with self.connection() as connection:
            return take_snapshot(connection), find_orphans(connection)

    def activate(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """讓 alembic 與應用程式讀到這個目標。"""
        monkeypatch.setenv(DATABASE_URL_ENV_VAR, self.url)
        dispose_engine()


@dataclass
class DatabaseFactory:
    """建立樣板並發出可拋棄的目標。"""

    backend: str
    workdir: Path
    base_url: str
    manifest: PopulatedManifest = field(default_factory=PopulatedManifest)
    _created: list[str] = field(default_factory=list)
    _templates: dict[str, Path | str] = field(default_factory=dict)

    # --------------------------------------------------------------- 建置
    def build(self, patch: pytest.MonkeyPatch) -> None:
        """建 schema 樣板（升到 v0.7.7）與示範資料樣板。"""
        schema = self._new_database("schema")
        patch.setenv(DATABASE_URL_ENV_VAR, schema.url)
        dispose_engine()
        command.upgrade(_alembic_config(), FIXTURE_REVISION)
        dispose_engine()
        self._templates["schema"] = schema.path or schema.name or ""
        populated = self._clone("schema", "populated-template")
        engine = populated.engine()
        try:
            self.manifest = seed_populated_v077(engine)
        finally:
            engine.dispose()
        self._templates["populated"] = populated.path or populated.name or ""

    def close(self) -> None:
        """刪除所有 PostgreSQL 資料庫（SQLite 檔案由 pytest 回收）。"""
        dispose_engine()
        if self.backend != "postgresql":
            return
        with self._admin() as admin:
            for name in reversed(self._created):
                admin.exec_driver_sql(
                    f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'
                )

    # --------------------------------------------------------------- 取用
    def target(self, variant: str = "populated") -> Target:
        """複製一份指定變體的可拋棄目標，並確認停在 v0.7.7。"""
        assert variant in VARIANTS, variant
        source = "schema" if variant == "empty" else "populated"
        target = self._clone(source, variant)
        cleared = _VARIANT_CLEARED.get(variant)
        if cleared:
            with target.connection() as connection:
                _clear_tables(connection, cleared)
        # 只確認版本；完整快照與孤兒檢查很貴，樣板建好時已驗證過。
        with target.connection() as connection:
            head = connection.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar_one()
        assert head == FIXTURE_REVISION, head
        return target

    # ------------------------------------------------------------ 內部
    @contextmanager
    def _admin(self) -> Iterator[Connection]:
        engine = create_engine(self.base_url, isolation_level="AUTOCOMMIT")
        try:
            with engine.connect() as connection:
                yield connection
        finally:
            engine.dispose()

    def _new_database(
        self, label: str, template: str | Path | None = None
    ) -> Target:
        """建立空資料庫；給 ``template`` 時從樣板複製。"""
        number = next(_counter)
        if self.backend == "postgresql":
            name = f"ifup_{os.getpid()}_{number}"
            statement = f'CREATE DATABASE "{name}"'
            if template is not None:
                statement += f' TEMPLATE "{template}"'
            with self._admin() as admin:
                if template is not None:
                    # 範本資料庫不得有其他連線；先清掉殘留連線。
                    admin.execute(
                        text(
                            "SELECT pg_terminate_backend(pid) "
                            "FROM pg_stat_activity WHERE datname = :n "
                            "AND pid <> pg_backend_pid()"
                        ),
                        {"n": str(template)},
                    )
                try:
                    admin.exec_driver_sql(statement)
                except ProgrammingError as error:
                    pytest.fail(
                        "升級測試需要 CREATEDB 權限的 PostgreSQL 帳號："
                        f"{error.orig}"
                    )
            self._created.append(name)
            url = (
                make_url(self.base_url)
                .set(database=name)
                .render_as_string(hide_password=False)
            )
            return Target("postgresql", url, label, self.manifest, name=name)
        path = self.workdir / f"{label}-{number}.db"
        if template is not None:
            assert isinstance(template, Path)
            origin = sqlite3.connect(template)
            copy = sqlite3.connect(path)
            try:
                origin.backup(copy)
            finally:
                origin.close()
                copy.close()
        return Target(
            "sqlite", f"sqlite:///{path}", label, self.manifest, path=path
        )

    def _clone(self, template: str, label: str) -> Target:
        return self._new_database(label, self._templates[template])


def _clear_tables(connection: Connection, tables: frozenset[str]) -> None:
    """清空指定表，做出「只有報告列」「只有查驗單列」的變體。

    SQLite 必須在任何資料變更之前、交易之外關閉外鍵才有效；
    PostgreSQL 用一條 TRUNCATE 清多張互相參照（含循環）的表。
    """
    names = sorted(tables)
    if connection.dialect.name == "sqlite":
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        for name in names:
            connection.exec_driver_sql(f'DELETE FROM "{name}"')
        connection.commit()
        assert (
            connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        )
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")
    else:
        quoted = ", ".join(f'"{name}"' for name in names)
        connection.exec_driver_sql(f"TRUNCATE {quoted}")
        connection.commit()


def adapt_to_variant(
    expectation: UpgradeExpectation, before: DatabaseSnapshot
) -> UpgradeExpectation:
    """資料變體裡本來就空的表，不能宣告「要清空」。"""
    cleared = frozenset(
        name
        for name in expectation.cleared
        if name in before.tables and before.tables[name].row_count
    )
    return replace(expectation, cleared=cleared)


def run_upgrade(
    target: Target,
    monkeypatch: pytest.MonkeyPatch,
    config: Config,
    revision: str,
    expectation: UpgradeExpectation,
) -> list[str]:
    """升到 ``revision``，回傳與宣告不符的問題（含孤兒列）。"""
    target.activate(monkeypatch)
    before, _ = target.snapshot()
    with monkeypatch.context() as scoped:
        for key, value in expectation.env.items():
            scoped.setenv(key, value)
        command.upgrade(config, revision)
    dispose_engine()
    after, orphans = target.snapshot()
    problems = compare_snapshots(
        before, after, adapt_to_variant(expectation, before)
    )
    if after.head != revision:
        problems.append(f"升級後版本是 {after.head}，預期 {revision}")
    return problems + orphans
