"""DOM-AC83／105：雙資料庫 schema、批次引用追蹤及升降版。"""

from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import delete, insert, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings
from app.models import Company, Project, ProjectCompany, ProjectCompanySet
from app.services.companies import create_company
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.db.historical_models import ROUND_TRIP_HEAD
from tests.fixed_roles import create_project


@pytest.fixture
def world(db_url, request):
    cfg = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    command.upgrade(cfg, getattr(request, "param", "head"))
    engine = create_engine_from_settings(db_url)
    with Session(engine) as db:
        operator = make_system_admin(
            create_root_user_with_company(db, "DEMO922")
        )
        company = create_company(db, name="DEMO 批次引用公司")
        project = create_project(
            db,
            project_code="DEMO922",
            name="DEMO 工程",
            client_name="DEMO 業主",
            site_location="DEMO 工地",
        )
        # 舊 schema 提交後不能用現行 ORM 整列重新載入未來欄位。
        identifiers = operator.id, company.id, project.id
        db.commit()
        yield db, *identifiers, cfg
    engine.dispose()


def payload(actor, company, project, role="owner"):
    now = datetime.now(UTC)
    return dict(
        id=uuid4(),
        project_id=project,
        company_id=company,
        role_key=role,
        created_at=now,
        updated_at=now,
        created_by=actor,
        updated_by=actor,
    )


def test_core_bulk_references_survive_removal_and_rollback(world):
    db, actor, company, project, _ = world
    assert not db.get(Company, company).has_ever_been_referenced
    # 直接走 Connection + executemany，刻意繞過 ORM before_flush。
    db.connection().execute(
        insert(ProjectCompany),
        [
            payload(actor, company, project),
            payload(actor, company, project, "designer"),
        ],
    )
    db.expire_all()
    assert db.get(Company, company).has_ever_been_referenced
    db.rollback()
    assert not db.get(Company, company).has_ever_been_referenced
    db.connection().execute(
        insert(ProjectCompany),
        [
            payload(actor, company, project),
            payload(actor, company, project, "designer"),
        ],
    )
    db.commit()
    db.execute(
        delete(ProjectCompany).where(ProjectCompany.project_id == project)
    )
    db.commit()
    assert db.get(Company, company).has_ever_been_referenced


@pytest.mark.parametrize(
    "failure",
    ["duplicate", "invalid_role", "missing_company", "delete_company"],
)
def test_database_constraints(world, failure):
    db, actor, company, project, _ = world
    db.connection().execute(
        insert(ProjectCompany), payload(actor, company, project)
    )
    db.commit()
    with pytest.raises(IntegrityError):
        if failure == "delete_company":
            db.connection().execute(
                delete(Company).where(Company.id == company)
            )
        else:
            data = payload(actor, company, project)
            if failure == "invalid_role":
                data["role_key"] = "not_a_role"
            if failure == "missing_company":
                data.update(role_key="designer", company_id=uuid4())
            db.connection().execute(insert(ProjectCompany), data)
        db.commit()
    db.rollback()
    assert len(db.scalars(select(ProjectCompany)).all()) == 1


@pytest.mark.parametrize("world", [ROUND_TRIP_HEAD], indirect=True)
def test_migration_round_trip_preserves_existing_rows(world):
    db, actor, company, project, cfg = world
    db.add(ProjectCompanySet(project_id=project, revision=0))
    db.connection().execute(
        insert(ProjectCompany), payload(actor, company, project)
    )
    db.commit()
    db.close()
    from alembic.script import ScriptDirectory

    scripts = ScriptDirectory.from_config(cfg)
    revision = next(
        r for r in scripts.walk_revisions() if r.doc.startswith("專案相關公司")
    )
    assert isinstance(revision.down_revision, str)
    command.downgrade(cfg, revision.down_revision)
    assert "project_companies" not in inspect(db.bind).get_table_names()
    assert (
        db.scalar(select(Project.name).where(Project.id == project))
        == "DEMO 工程"
    )
    assert db.get(Company, company).name == "DEMO 批次引用公司"
    db.close()
    command.upgrade(cfg, ROUND_TRIP_HEAD)
    assert db.scalars(select(ProjectCompany)).all() == []
    assert db.get(Company, company).has_ever_been_referenced
