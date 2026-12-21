"""#1083：正式轉換在 SQLite 與 PostgreSQL 使用同一套驗收。"""

from pathlib import Path

from alembic.config import Config

from alembic import command
from app.db.engine import create_engine_from_settings
from tests.cli.permission_apply_support import (
    exercise_apply,
    exercise_post_commit_failure,
    exercise_stale_digest,
)


def _migrated_engine(db_url: str):
    ini = Path(__file__).resolve().parents[2] / "alembic.ini"
    command.upgrade(Config(str(ini)), "head")
    return create_engine_from_settings(db_url)


def test_permission_apply_full_flow(db_url: str, capsys, tmp_path):
    engine = _migrated_engine(db_url)
    try:
        exercise_apply(engine, capsys, tmp_path)
    finally:
        engine.dispose()


def test_permission_apply_rejects_stale_digest(db_url: str, capsys, tmp_path):
    engine = _migrated_engine(db_url)
    try:
        exercise_stale_digest(engine, capsys, tmp_path)
    finally:
        engine.dispose()


def test_permission_apply_post_commit_failure_exit_3(
    db_url: str, capsys, tmp_path
):
    engine = _migrated_engine(db_url)
    try:
        exercise_post_commit_failure(engine, capsys, tmp_path, "mismatch")
    finally:
        engine.dispose()
