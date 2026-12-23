"""DOM-AC106：既有專案回填、約束、降升版與業務資料保留。"""

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings
from app.models import Project
from tests.db.conftest import create_root_user_with_company
from tests.db.test_migrations import _alembic_config


def test_existing_projects_round_trip(db_url):
    config = _alembic_config()
    command.upgrade(config, "b1212a1e0003")
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine, expire_on_commit=False) as db:
            actor = create_root_user_with_company(db, "LIFECYCLE-DEMO")
            project = Project(
                project_code="DEMO",
                name="示範工程",
                client_name="示範業主",
                site_location="示範工地",
                company_role="contractor",
                created_by=actor.id,
                updated_by=actor.id,
            )
            db.add(project)
            db.commit()
        command.upgrade(config, "b1108a1e0001")
        with engine.connect() as connection:
            row = connection.execute(
                text(
                    "SELECT project_code, name, lifecycle_state, "
                    "lifecycle_revision, archived_at FROM projects"
                )
            ).one()
            assert tuple(row) == ("DEMO", "示範工程", "ACTIVE", 0, None)
        for sql in (
            "UPDATE projects SET lifecycle_state = 'INVALID'",
            "UPDATE projects SET lifecycle_state = NULL",
            "UPDATE projects SET lifecycle_revision = -1",
        ):
            with pytest.raises(IntegrityError), engine.begin() as connection:
                connection.execute(text(sql))
        command.downgrade(config, "b1212a1e0003")
        assert "lifecycle_state" not in {
            column["name"]
            for column in inspect(engine).get_columns("projects")
        }
        command.upgrade(config, "head")
        with engine.connect() as connection:
            assert connection.execute(
                text(
                    "SELECT project_code, name, lifecycle_state FROM projects"
                )
            ).one() == ("DEMO", "示範工程", "ACTIVE")
    finally:
        engine.dispose()
