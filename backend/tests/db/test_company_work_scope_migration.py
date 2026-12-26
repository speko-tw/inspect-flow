"""DOM-AC84、AC91：公司承接工項資料轉換與 migration 還原。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import (
    Column,
    MetaData,
    Table,
    Uuid,
    bindparam,
    create_engine,
    inspect,
    text,
)
from sqlalchemy.orm import Session

from alembic import command
from app.db import clock
from app.db.base import uuid7
from app.models import Company
from tests.db.conftest import (
    _historical_user,
    build_root_user,
    create_root_user_with_company,
)
from tests.db.historical_models import ROUND_TRIP_HEAD
from tests.db.test_migrations import _alembic_config

BASELINE = "b1034c0a1d2e"


def _run(conn, sql, **params):
    """以相同 UUID 型別綁定 SQLite 與 PostgreSQL 測試參數。"""
    statement = text(sql).bindparams(
        *(
            bindparam(key, type_=Uuid())
            for key, value in params.items()
            if isinstance(value, UUID)
        )
    )
    return conn.execute(statement, params)


def _legacy_company(session, employee_no, company_name):
    """只用基線實際欄位建立公司，避免新 ORM 欄位污染舊結構。"""
    self_id = uuid7()
    company_id = uuid7()
    user = build_root_user(employee_no, company_id, self_id=self_id)
    user_columns = {
        column["name"]
        for column in inspect(session.connection()).get_columns("users")
    }
    session.add(_historical_user(user, user_columns))
    session.flush()
    company_columns = {
        column["name"]
        for column in inspect(session.connection()).get_columns("companies")
    }
    historical_companies = Table(
        "companies",
        MetaData(),
        *(
            Column(column.name, column.type, primary_key=column.primary_key)
            for column in Company.__table__.columns
            if column.name in company_columns
        ),
    )
    session.execute(
        historical_companies.insert().values(
            id=company_id,
            name=company_name,
            is_active=True,
            created_by=self_id,
            updated_by=self_id,
            created_at=clock.utc_now(),
            updated_at=clock.utc_now(),
        )
    )
    session.commit()
    return company_id, self_id


def _category(conn, actor_id, code, name, sort_order):
    category_id = uuid4()
    _run(
        conn,
        "INSERT INTO work_categories "
        "(id, name, code, sort_order, created_by, updated_by, created_at, "
        "updated_at) VALUES (:id, :name, :code, :sort_order, :actor, :actor, "
        "CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
        id=category_id,
        name=name,
        code=code,
        sort_order=sort_order,
        actor=actor_id,
    )
    return category_id


def _link(conn, company_id, category_id):
    _run(
        conn,
        "INSERT INTO company_work_categories (company_id, work_category_id) "
        "VALUES (:company, :category)",
        company=company_id,
        category=category_id,
    )


def test_upgrade_converts_only_linked_names_and_downgrade_restores_schema(
    db_url,
):
    config = _alembic_config()
    command.upgrade(config, BASELINE)
    engine = create_engine(db_url)
    try:
        with Session(engine) as db:
            first_id, actor_id = _legacy_company(
                db, "WORKSCOPEMIG", "已關聯公司"
            )
            second_id, _ = _legacy_company(db, "WORKSCOPEKEEP", "未關聯公司")
        with engine.begin() as conn:
            cat_b = _category(conn, actor_id, "B", "乙工程", 1)
            cat_a = _category(conn, actor_id, "A", " 甲 工程 ", 1)
            cat_last = _category(conn, actor_id, "Z", "丙工程", None)
            _category(conn, actor_id, "C", "未關聯類別", 0)
            _link(conn, first_id, cat_b)
            _link(conn, first_id, cat_a)
            _link(conn, first_id, cat_last)
            _run(
                conn,
                "INSERT INTO company_contacts (id, company_id, name, title, "
                "phone, email, is_primary, position, created_by, updated_by, "
                "created_at, updated_at) VALUES "
                "(:id, :company, :name, :title, "
                ":phone, :email, TRUE, 0, :actor, :actor, CURRENT_TIMESTAMP, "
                "CURRENT_TIMESTAMP)",
                id=uuid7(),
                company=first_id,
                name="既有窗口",
                title="工地主任",
                phone="0900-000-001",
                email="contact@example.com",
                actor=actor_id,
            )
        command.upgrade(config, ROUND_TRIP_HEAD)
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        assert "company_work_categories" not in tables
        assert "work_categories" not in tables
        assert "company_contacts" in tables
        columns = {
            col["name"]: col for col in inspector.get_columns("companies")
        }
        assert columns["work_scope"]["type"].__class__.__name__ == "TEXT"
        assert columns["work_scope"]["nullable"] is True
        with engine.connect() as conn:
            values = _run(
                conn,
                "SELECT id, name, work_scope, vendor_code, remarks "
                "FROM companies WHERE id IN (:first, :second)",
                first=first_id,
                second=second_id,
            ).all()
            contact = _run(
                conn,
                "SELECT name, title, phone, email FROM company_contacts "
                "WHERE company_id=:company",
                company=first_id,
            ).one()
        by_id = {UUID(str(row.id)): row for row in values}
        assert by_id[first_id].work_scope == " 甲 工程 、乙工程、丙工程"
        assert by_id[first_id].name == "已關聯公司"
        assert by_id[second_id].work_scope is None
        assert by_id[second_id].vendor_code is None
        assert contact == (
            "既有窗口",
            "工地主任",
            "0900-000-001",
            "contact@example.com",
        )
        command.downgrade(config, BASELINE)
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        assert {
            "work_categories",
            "company_work_categories",
            "company_contacts",
        } <= tables
        columns = {col["name"] for col in inspector.get_columns("companies")}
        assert "work_scope" not in columns
        assert {"vendor_code", "erp_vendor_code", "remarks"} <= columns
        index_names = {
            item["name"] for item in inspector.get_indexes("work_categories")
        }
        if engine.dialect.name == "sqlite":
            with engine.connect() as conn:
                index_names.update(
                    conn.execute(
                        text(
                            "SELECT name FROM sqlite_master "
                            "WHERE type = 'index' AND tbl_name = "
                            "'work_categories'"
                        )
                    ).scalars()
                )
        assert {
            "ix_work_categories_name_lower",
            "ix_work_categories_code_lower",
        } <= index_names
        assert "uq_company_contacts_primary" in {
            item["name"] for item in inspector.get_indexes("company_contacts")
        }
        with engine.connect() as conn:
            assert (
                _run(
                    conn, "SELECT count(*) FROM company_work_categories"
                ).scalar_one()
                == 0
            )
            assert (
                _run(conn, "SELECT count(*) FROM work_categories").scalar_one()
                == 0
            )
            assert _run(
                conn,
                "SELECT name, vendor_code, remarks "
                "FROM companies WHERE id=:id",
                id=second_id,
            ).one() == ("未關聯公司", None, None)
            assert (
                _run(
                    conn,
                    "SELECT name FROM company_contacts WHERE company_id=:id",
                    id=first_id,
                ).scalar_one()
                == "既有窗口"
            )
        command.upgrade(config, ROUND_TRIP_HEAD)
    finally:
        engine.dispose()


def test_upgrade_succeeds_when_both_retired_tables_are_empty(db_url):
    config = _alembic_config()
    command.upgrade(config, BASELINE)
    engine = create_engine(db_url)
    try:
        with Session(engine) as db:
            company_id, _ = _legacy_company(
                db, "WORKSCOPEEMPTY", "既有空表公司"
            )
        command.upgrade(config, "head")
        with engine.connect() as conn:
            row = _run(
                conn,
                "SELECT name, work_scope FROM companies WHERE id=:id",
                id=company_id,
            ).one()
        assert row == ("既有空表公司", None)
        assert {"work_categories", "company_work_categories"}.isdisjoint(
            inspect(engine).get_table_names()
        )
    finally:
        engine.dispose()


def test_current_head_missing_work_scope_is_rejected(db_url):
    config = _alembic_config()
    command.upgrade(config, "head")
    engine = create_engine(db_url)
    try:
        with engine.begin() as connection:
            connection.exec_driver_sql(
                "ALTER TABLE companies DROP COLUMN work_scope"
            )
        with Session(engine) as db:
            with pytest.raises(
                AssertionError, match="current company schema is incomplete"
            ):
                create_root_user_with_company(db, "WORKSCOPEGUARD")
    finally:
        engine.dispose()
