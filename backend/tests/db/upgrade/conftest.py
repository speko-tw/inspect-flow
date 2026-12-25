"""升級測試共用夾具：整個模組只建一次「有資料的 v0.7.7 資料庫」。

建一次要幾秒（alembic 從頭升到 v0.7.7 再寫資料），所以：

- SQLite：建在樣板檔，每個測試用 SQLite backup API 複製一份再動。
- PostgreSQL：建在目標資料庫，會改資料的測試放在交易裡、結束時回滾；
  真的執行 alembic 升級的測試會永久改動它，必須最後執行，並先呼叫
  ``PopulatedDb.consume()``，之後再要求沙盒會立刻失敗而不是默默用到
  被改過的資料。

PostgreSQL 的公開 schema 會被其他測試重設，所以這個夾具只能在單一
測試模組內使用（scope=module），不可升成 session。
"""

import os
import sqlite3
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import pytest
from sqlalchemy import Connection, Engine, create_engine

from alembic import command
from app.db.engine import create_engine_from_settings, dispose_engine
from app.db.settings import DATABASE_URL_ENV_VAR
from tests.db.reset_postgres_schema import (
    TEST_POSTGRES_URL_ENV_VAR,
    reset_public_schema,
)
from tests.db.test_migrations import _alembic_config
from tests.fixtures.upgrade.populated_v077 import (
    FIXTURE_REVISION,
    PopulatedManifest,
    seed_populated_v077,
)


@dataclass
class PopulatedDb:
    """一個已寫入示範資料、停在 v0.7.7 的資料庫。"""

    backend: str
    url: str
    manifest: PopulatedManifest
    template: Path | None = None
    consumed: bool = False

    def engine(self) -> Engine:
        """回傳連到目前這份資料庫的 engine（呼叫端負責 dispose）。"""
        if self.backend == "postgresql":
            return create_engine(self.url)
        return create_engine_from_settings(self.url)

    def consume(self) -> None:
        """宣告接下來會永久改動這份資料庫；之後不得再開沙盒。"""
        self.consumed = True

    @contextmanager
    def sandbox(self, tmp_path: Path) -> Iterator[Connection]:
        """給一條可任意破壞的連線，離開後資料庫回到原狀。

        連線帶 ``audit_log_ddl_allowed``，與 ``alembic/env.py`` 一致，
        讓模擬的 DDL 不會被稽核表的唯寫守衛擋下。
        """
        assert not self.consumed, "資料庫已被升級測試改動，不可再開沙盒"
        if self.backend == "postgresql":
            engine = self.engine()
            connection = engine.connect().execution_options(
                audit_log_ddl_allowed=True
            )
            transaction = connection.begin()
            try:
                yield connection
            finally:
                transaction.rollback()
                connection.close()
                engine.dispose()
            return
        assert self.template is not None
        copy_path = tmp_path / "sandbox.db"
        source = sqlite3.connect(self.template)
        target = sqlite3.connect(copy_path)
        try:
            source.backup(target)
        finally:
            source.close()
            target.close()
        engine = create_engine_from_settings(f"sqlite:///{copy_path}")
        connection = engine.connect().execution_options(
            audit_log_ddl_allowed=True
        )
        try:
            yield connection
        finally:
            connection.close()
            engine.dispose()


@pytest.fixture(scope="module")
def populated_db(
    request: pytest.FixtureRequest,
    tmp_path_factory: pytest.TempPathFactory,
) -> Generator[PopulatedDb, None, None]:
    """建好「有資料的 v0.7.7 資料庫」；結束時還原環境。"""
    backend: str = (
        request.config.getoption("--db-backend", default="sqlite") or "sqlite"
    )
    patch = pytest.MonkeyPatch()
    template = None
    if backend == "postgresql":
        url = os.environ[TEST_POSTGRES_URL_ENV_VAR]
        reset_public_schema(url)
    else:
        template = tmp_path_factory.mktemp("upgrade") / "template.db"
        url = f"sqlite:///{template}"
    patch.setenv(DATABASE_URL_ENV_VAR, url)
    dispose_engine()
    try:
        command.upgrade(_alembic_config(), FIXTURE_REVISION)
        engine = (
            create_engine(url)
            if backend == "postgresql"
            else create_engine_from_settings(url)
        )
        try:
            manifest = seed_populated_v077(engine)
        finally:
            engine.dispose()
        yield PopulatedDb(backend, url, manifest, template)
    finally:
        dispose_engine()
        if backend == "postgresql":
            reset_public_schema(url)
        patch.undo()
