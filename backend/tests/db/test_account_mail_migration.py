"""AUT-R57、DOM-R96：帳號郵件接在數值標準後且能獨立降級。"""

from pathlib import Path

from alembic.config import Config
from sqlalchemy import inspect

from alembic import command
from app.db.engine import create_engine_from_settings
from tests.db.historical_models import ROUND_TRIP_HEAD

_PREVIOUS = "c1226a1b2c3d"
_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"


def test_account_mail_upgrade_downgrade(db_url):
    """只撤回帳號郵件結構，保留先前逾期彙整資料表。"""
    config = Config(str(_CONFIG))
    command.upgrade(config, ROUND_TRIP_HEAD)
    engine = create_engine_from_settings(db_url)
    try:
        assert "mail_tokens" in inspect(engine).get_table_names()
        assert "email_verified_at" in {
            c["name"] for c in inspect(engine).get_columns("users")
        }
        command.downgrade(config, _PREVIOUS)
        tables = inspect(engine).get_table_names()
        assert "mail_tokens" not in tables
        assert "mail_rate_slots" not in tables
        assert "mail_notification_settings" in tables
        assert "email_verified_at" not in {
            c["name"] for c in inspect(engine).get_columns("users")
        }
        command.upgrade(config, ROUND_TRIP_HEAD)
        assert "mail_tokens" in inspect(engine).get_table_names()
    finally:
        engine.dispose()
