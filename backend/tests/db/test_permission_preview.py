"""#1200：同一驗收在既有 SQLite／PostgreSQL CI 入口執行。"""

from pathlib import Path

from alembic.config import Config

from alembic import command
from app.db.engine import create_engine_from_settings
from tests.cli.permission_preview_support import exercise_preview


def test_permission_preview_snapshot_and_write_guard(db_url: str):
    """以真 migration、非空舊資料驗證雙資料庫唯讀交易及全表不變。"""
    ini = Path(__file__).resolve().parents[2] / "alembic.ini"
    command.upgrade(Config(str(ini)), "head")
    engine = create_engine_from_settings(db_url)
    try:
        exercise_preview(engine)
    finally:
        engine.dispose()
