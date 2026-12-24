"""RPT-AC06：精確回填舊內建名稱與旗標，不碰相近自訂樣板。"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import MetaData, Table, create_engine, select
from sqlalchemy.orm import Session

from alembic import command
from tests.db.conftest import create_root_user_with_company
from tests.db.test_migrations import _alembic_config


def test_lifecycle_migration_renames_only_legacy_builtin_rows(db_url):
    config = _alembic_config()
    command.upgrade(config, "c905a1e00001")
    engine = create_engine(db_url)
    try:
        with Session(engine) as session:
            actor = create_root_user_with_company(session, "TPLMIG908")
            session.commit()
            legacy_rows = [
                (uuid4(), "InspectFlow R2 demonstration"),
                (uuid4(), "InspectFlow R2 demonstration (built-in 2)"),
                (uuid4(), "InspectFlow R2 demonstration (built-in 10)"),
                (uuid4(), "InspectFlow R2 demonstration (built-in 100)"),
                (uuid4(), "通用自主檢查表"),
                (uuid4(), "InspectFlow R2 demonstration internal notes"),
                (uuid4(), "InspectFlow R2 demonstration (built-in 1)"),
                (uuid4(), "InspectFlow R2 demonstration (built-in 01)"),
            ]
            templates = Table(
                "report_templates", MetaData(), autoload_with=engine
            )
            now = datetime.now(UTC)
            session.execute(
                templates.insert(),
                [
                    {
                        "id": row_id.hex,
                        "name": name,
                        "created_by": actor.id.hex,
                        "updated_by": actor.id.hex,
                        "created_at": now,
                        "updated_at": now,
                    }
                    for row_id, name in legacy_rows
                ],
            )
            versions = Table(
                "report_template_versions", MetaData(), autoload_with=engine
            )
            session.execute(
                versions.insert(),
                [
                    {
                        "id": uuid4().hex,
                        "template_id": row_id.hex,
                        "version": 1,
                        "docx_storage_key": str(uuid4()),
                        "mapping_json": {},
                        "created_by": actor.id.hex,
                        "updated_by": actor.id.hex,
                        "created_at": now,
                        "updated_at": now,
                    }
                    for row_id, _ in legacy_rows
                ],
            )
            session.commit()

        command.upgrade(config, "head")
        with engine.connect() as connection:
            templates = Table(
                "report_templates", MetaData(), autoload_with=connection
            )
            rows = {
                # SQLite 讀回字串、PostgreSQL 讀回 UUID 物件。
                UUID(str(row.id)): (
                    row.name,
                    row.is_builtin,
                    row.description,
                )
                for row in connection.execute(
                    select(
                        templates.c.id,
                        templates.c.name,
                        templates.c.is_builtin,
                        templates.c.description,
                    )
                )
            }
            versions = Table(
                "report_template_versions",
                MetaData(),
                autoload_with=connection,
            )
            shipped = {
                UUID(str(row.template_id))
                for row in connection.execute(
                    select(versions.c.template_id).where(
                        versions.c.is_system.is_(True)
                    )
                )
            }
            # 升級不替管理者做選擇：沒有自選，之後跟著系統版面更新。
            assert all(
                row == (None, 1)
                for row in connection.execute(
                    select(
                        templates.c.version_chosen_at,
                        templates.c.metadata_revision,
                    )
                )
            )
        ids_by_name = {name: row_id for row_id, name in legacy_rows}
        canonical_id = ids_by_name["InspectFlow R2 demonstration"]
        suffix_id = ids_by_name["InspectFlow R2 demonstration (built-in 2)"]
        ten_id = ids_by_name["InspectFlow R2 demonstration (built-in 10)"]
        hundred_id = ids_by_name["InspectFlow R2 demonstration (built-in 100)"]
        collision_id = ids_by_name["通用自主檢查表"]
        nearby_id = ids_by_name["InspectFlow R2 demonstration internal notes"]
        invalid_one_id = ids_by_name[
            "InspectFlow R2 demonstration (built-in 1)"
        ]
        invalid_zero_id = ids_by_name[
            "InspectFlow R2 demonstration (built-in 01)"
        ]
        assert shipped == {canonical_id, suffix_id, ten_id, hundred_id}
        assert rows[canonical_id] == (
            "通用自主檢查表（系統內建 3）",
            True,
            "",
        )
        assert rows[suffix_id] == (
            "通用自主檢查表（系統內建 2）",
            True,
            "",
        )
        assert rows[ten_id] == (
            "通用自主檢查表（系統內建 10）",
            True,
            "",
        )
        assert rows[hundred_id] == (
            "通用自主檢查表（系統內建 100）",
            True,
            "",
        )
        assert rows[collision_id] == ("通用自主檢查表", False, "")
        assert rows[nearby_id] == (
            "InspectFlow R2 demonstration internal notes",
            False,
            "",
        )
        assert rows[invalid_one_id] == (
            "InspectFlow R2 demonstration (built-in 1)",
            False,
            "",
        )
        assert rows[invalid_zero_id] == (
            "InspectFlow R2 demonstration (built-in 01)",
            False,
            "",
        )
    finally:
        engine.dispose()
