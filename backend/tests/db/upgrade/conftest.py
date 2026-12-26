"""升級測試共用夾具：整個測試階段建一次樣板，每個測試複製可拋棄的目標。

細節見 ``harness.py``。夾具是 session 範圍：PostgreSQL 的資料庫名稱
帶 pid 與序號，不碰 ``public`` schema，不會被其他測試的重設影響。
"""

import os
from collections.abc import Generator

import pytest

from tests.db.reset_postgres_schema import TEST_POSTGRES_URL_ENV_VAR
from tests.db.upgrade.harness import DatabaseFactory


@pytest.fixture(scope="session")
def database_factory(
    request: pytest.FixtureRequest,
    tmp_path_factory: pytest.TempPathFactory,
) -> Generator[DatabaseFactory, None, None]:
    """建好 v0.7.7 樣板；結束時回收所有資料庫並還原環境。"""
    backend: str = (
        request.config.getoption("--db-backend", default="sqlite") or "sqlite"
    )
    patch = pytest.MonkeyPatch()
    factory = DatabaseFactory(
        backend=backend,
        workdir=tmp_path_factory.mktemp("upgrade"),
        base_url=(
            os.environ[TEST_POSTGRES_URL_ENV_VAR]
            if backend == "postgresql"
            else ""
        ),
    )
    try:
        factory.build(patch)
    finally:
        # 建置時才暫借環境變數，不讓它漏到其他測試。
        patch.undo()
    try:
        yield factory
    finally:
        factory.close()
