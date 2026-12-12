"""DOM-AC84：廠商基本資料 migration 升降版、既有公司與資料庫約束。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import Uuid, bindparam, create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.models import Company
from tests.db.conftest import create_root_user_with_company
from tests.db.test_migrations import _alembic_config

PARENT = "a927b1c2d3e4"
NEW_COLUMNS = {"vendor_code", "erp_vendor_code", "remarks"}
NEW_TABLES = {"work_categories", "company_work_categories", "company_contacts"}


def _run(conn, sql, **params):
    """UUID 參數以 Uuid 型別綁定：SQLite 存 CHAR(32)、PostgreSQL 存 uuid。"""
    statement = text(sql).bindparams(
        *(
            bindparam(key, type_=Uuid())
            for key, value in params.items()
            if isinstance(value, UUID)
        )
    )
    return conn.execute(statement, params)


def _insert_category(conn, code, name, actor):
    # 主鍵是真正的 UUID，和工項代碼無關。
    _run(
        conn,
        "INSERT INTO work_categories (id, name, code, created_by, "
        "updated_by, created_at, updated_at) VALUES "
        "(:id, :name, :code, :actor, :actor, CURRENT_TIMESTAMP, "
        "CURRENT_TIMESTAMP)",
        id=uuid4(),
        name=name,
        code=code,
        actor=actor,
    )


def test_round_trip_keeps_existing_companies_and_new_fields_are_empty(db_url):
    config = _alembic_config()
    command.upgrade(config, PARENT)
    engine = create_engine(db_url)
    try:
        with Session(engine) as db:
            actor = create_root_user_with_company(db, "VENDOR-MIG")
            company_id = actor.company_id
            assert company_id is not None
            db.commit()
        assert NEW_TABLES.isdisjoint(inspect(engine).get_table_names())
        command.upgrade(config, "head")
        columns = {c["name"] for c in inspect(engine).get_columns("companies")}
        assert NEW_COLUMNS <= columns
        assert NEW_TABLES <= set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            row = _run(
                conn,
                "SELECT name, vendor_code, erp_vendor_code, remarks "
                "FROM companies WHERE id = :id",
                id=company_id,
            ).one()
        assert row.name
        assert (row.vendor_code, row.erp_vendor_code, row.remarks) == (
            None,
            None,
            None,
        )
        command.downgrade(config, PARENT)
        inspector = inspect(engine)
        assert NEW_TABLES.isdisjoint(inspector.get_table_names())
        assert NEW_COLUMNS.isdisjoint(
            {c["name"] for c in inspector.get_columns("companies")}
        )
        with engine.connect() as conn:
            kept = _run(
                conn,
                "SELECT name FROM companies WHERE id = :id",
                id=company_id,
            ).scalar_one()
        assert kept == row.name
        command.upgrade(config, "head")
    finally:
        engine.dispose()


def test_database_enforces_case_insensitive_uniqueness(db_url):
    command.upgrade(_alembic_config(), "head")
    engine = create_engine(db_url)
    try:
        with Session(engine) as db:
            actor = create_root_user_with_company(db, "VENDOR-UNIQ")
            actor_id = actor.id
            db.add_all(
                [
                    Company(
                        name="示範甲",
                        vendor_code="DEMO-01",
                        created_by=actor.id,
                        updated_by=actor.id,
                    ),
                    # 空的廠商代碼可以有多筆。
                    Company(
                        name="示範乙",
                        created_by=actor.id,
                        updated_by=actor.id,
                    ),
                    Company(
                        name="示範丙",
                        created_by=actor.id,
                        updated_by=actor.id,
                    ),
                ]
            )
            db.commit()
            db.add(
                Company(
                    name="示範丁",
                    vendor_code="demo-01",
                    created_by=actor.id,
                    updated_by=actor.id,
                )
            )
            with pytest.raises(IntegrityError):
                db.flush()
            db.rollback()
        with engine.begin() as conn:
            _insert_category(conn, "EL", "水電", actor_id)
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                _insert_category(conn, "el", "電力", actor_id)
    finally:
        engine.dispose()


def test_database_allows_one_primary_contact_per_company(db_url):
    command.upgrade(_alembic_config(), "head")
    engine = create_engine(db_url)
    try:
        with Session(engine) as db:
            actor = create_root_user_with_company(db, "VENDOR-PRIM")
            company_id = actor.company_id
            assert company_id is not None
            actor_id = actor.id
            db.commit()

        def add(session, name, primary):
            _run(
                session,
                "INSERT INTO company_contacts (id, company_id, name, "
                "phone, is_primary, position, created_by, updated_by, "
                "created_at, updated_at) VALUES (:id, :company, :name, "
                "'0900-000-000', :primary, 0, :actor, :actor, "
                "CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                id=uuid4(),
                company=company_id,
                name=name,
                primary=primary,
                actor=actor_id,
            )

        with engine.begin() as conn:
            add(conn, "甲", True)
            add(conn, "乙", False)
            add(conn, "丙", False)
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                add(conn, "丁", True)
    finally:
        engine.dispose()
