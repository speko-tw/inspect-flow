"""#778：make check-postgres 的逾期日期／跨專案驗收入口。"""

from collections.abc import Generator
from pathlib import Path

import pytest
from alembic.config import Config
from sqlalchemy import Engine

from alembic import command
from app.db.engine import create_engine_from_settings, dispose_engine
from tests.api.conftest import db_session as db_session
from tests.api.conftest import make_client as make_client
from tests.db.upgrade.conftest import database_factory as database_factory


@pytest.fixture(autouse=True)
def _dispose_shared_engine():
    dispose_engine()
    yield
    dispose_engine()


@pytest.fixture
def migrated_url(database_factory, monkeypatch) -> str:
    target = database_factory.target("empty")
    target.activate(monkeypatch)
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    command.upgrade(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini")),
        "head",
    )
    return target.url


@pytest.fixture
def engine(request, migrated_url: str) -> Generator[Engine, None, None]:
    test_engine = create_engine_from_settings(migrated_url)
    assert test_engine.dialect.name == request.config.getoption("--db-backend")
    try:
        yield test_engine
    finally:
        test_engine.dispose()


def test_overdue_boundaries_and_projection_on_database(
    db_session, make_client, monkeypatch
):
    """ADM-AC57：CI 的真 PostgreSQL 入口實跑日期與聚合投影。"""
    from tests.api.test_overdue_plans import (
        test_overdue_boundaries_states_and_projection as assert_boundaries,
    )

    assert_boundaries(db_session, monkeypatch)


def test_overdue_cross_project_isolation_on_database(
    db_session, make_client, monkeypatch
):
    """ADM-AC58：CI 的真 PostgreSQL 入口實跑跨專案計數及授權。"""
    from tests.api.test_overdue_plans import (
        test_overdue_cross_project_isolation as assert_isolation,
    )

    assert_isolation(db_session, monkeypatch)


def test_overdue_scopes_and_query_count_on_database(
    db_session, make_client, monkeypatch
):
    """真資料庫保留權限、固定查詢數及游標斷言。"""
    from tests.api.test_overdue_plans import (
        test_overdue_scopes_pagination_and_query_count as assert_scopes,
    )

    assert_scopes(db_session, make_client, monkeypatch)


def test_digest_concurrent_enqueue_on_database(
    db_session, engine, monkeypatch
):
    """保留雙session每日彙整並發的真 PostgreSQL 斷言。"""
    from sqlalchemy.orm import sessionmaker

    from app.mail import overdue
    from tests.api.test_overdue_digest import (
        World,
        test_concurrent_enqueue_is_deadlock_free_and_idempotent,
    )

    monkeypatch.setattr(overdue, "is_email_verified", lambda user: True)
    test_concurrent_enqueue_is_deadlock_free_and_idempotent(
        World(db_session),
        db_session,
        sessionmaker(bind=engine),
        engine,
        None,
    )
