"""CMV-AC17、AC21：改善登記 migration 升降版與單一 head。"""

from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import JSON, create_engine, inspect, text

from alembic import command

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_BASE_REVISION = "c879a1b2c3d4"
_REVISION = "aa880f01d234"


def test_result_follow_up_migration_is_single_head_and_reversible(db_url):
    config = Config(str(_BACKEND_DIR / "alembic.ini"))
    script = ScriptDirectory.from_config(config)
    (head,) = script.get_heads()
    # 後續 migration 可接續，但複查 revision 必須仍在唯一 head 的歷程中。
    assert _REVISION in {
        revision.revision
        for revision in script.iterate_revisions(head, "base")
    }
    assert "bb991f01d234" not in {
        revision.revision for revision in script.walk_revisions()
    }
    assert script.get_revision(_REVISION).down_revision == _BASE_REVISION

    command.upgrade(config, _REVISION)
    engine = create_engine(db_url)
    try:
        inspector = inspect(engine)
        assert "result_follow_ups" in inspector.get_table_names()
        snapshot_column = next(
            column
            for column in inspector.get_columns("result_follow_ups")
            if column["name"] == "created_by_snapshot"
        )
        assert isinstance(snapshot_column["type"], JSON)
        assert snapshot_column["nullable"] is False
        evidence_columns = {
            column["name"] for column in inspector.get_columns("evidence")
        }
        assert {"result_id", "follow_up_id"} <= evidence_columns
        with engine.connect() as connection:
            version = connection.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar_one()
        assert version == _REVISION
    finally:
        engine.dispose()

    command.downgrade(config, _BASE_REVISION)
    engine = create_engine(db_url)
    try:
        inspector = inspect(engine)
        assert "result_follow_ups" not in inspector.get_table_names()
        evidence_columns = {
            column["name"] for column in inspector.get_columns("evidence")
        }
        assert not {"result_id", "follow_up_id"} & evidence_columns
    finally:
        engine.dispose()

    command.upgrade(config, _REVISION)
