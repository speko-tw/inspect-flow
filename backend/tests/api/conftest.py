"""Isolated migrated database and HTTP client for management API tests."""

import os
from collections.abc import Callable, Generator
from pathlib import Path

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, make_url, text
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import (
    create_engine_from_settings,
    dispose_engine,
    get_engine,
)
from app.db.settings import DATABASE_URL_ENV_VAR
from app.main import create_app
from tests.db.reset_postgres_schema import (
    TEST_POSTGRES_URL_ENV_VAR,
    reset_public_schema,
)

_BACKEND_DIR = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _dispose_engine() -> Generator[None, None, None]:
    dispose_engine()
    try:
        yield
    finally:
        dispose_engine()


@pytest.fixture
def migrated_url(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[str, None, None]:
    """提供隔離SQLite，或依明確旗標使用本票隔離PostgreSQL。"""
    use_postgresql = os.environ.get("INSPECTFLOW_API_TEST_POSTGRES") == "1"
    if use_postgresql:
        url = os.environ[TEST_POSTGRES_URL_ENV_VAR]
        reset_public_schema(url)
    else:
        url = f"sqlite:///{tmp_path / 'test.db'}"
    monkeypatch.setenv(DATABASE_URL_ENV_VAR, url)
    command.upgrade(Config(str(_BACKEND_DIR / "alembic.ini")), "head")
    try:
        yield url
    finally:
        dispose_engine()
        if use_postgresql:
            reset_public_schema(url)


@pytest.fixture
def engine(migrated_url: str) -> Generator[Engine, None, None]:
    db_engine = create_engine_from_settings(migrated_url)
    try:
        if db_engine.dialect.name == "postgresql":
            with db_engine.connect() as connection:
                assert connection.dialect.name == "postgresql"
                assert (
                    connection.execute(
                        text("SELECT current_database()")
                    ).scalar_one()
                    == make_url(migrated_url).database
                )
        yield db_engine
    finally:
        db_engine.dispose()


@pytest.fixture
def db_session(engine: Engine) -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session


@pytest.fixture
def make_client(engine: Engine) -> Callable[[], TestClient]:
    def create_client() -> TestClient:
        # 確認API應用與 db_session 使用同一個測試資料庫。
        assert get_engine().url == engine.url
        return TestClient(create_app(), base_url="https://testserver")

    return create_client


@pytest.fixture
def perm_world(db_session: Session, make_client):
    """固定角色與管理權的共用測試世界（#1071、#1075）。"""
    from tests.api.permission_world import build_permission_world

    return build_permission_world(db_session, make_client)
