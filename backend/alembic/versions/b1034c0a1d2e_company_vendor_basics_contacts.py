"""company vendor basics, contacts and work categories

Revision ID: b1034c0a1d2e
Revises: a927b1c2d3e4
Create Date: 2026-12-13 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# DOM-R48、R80、R85～R87（#1034）。歷史 migration 只用內建型別。
revision: str = "b1034c0a1d2e"
down_revision: str | Sequence[str] | None = "a927b1c2d3e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """既有公司的新欄位保持空值，不回填任何資料。"""
    op.add_column("companies", sa.Column("vendor_code", sa.String(length=32)))
    op.add_column(
        "companies", sa.Column("erp_vendor_code", sa.String(length=32))
    )
    op.add_column("companies", sa.Column("remarks", sa.String(length=2000)))
    op.create_index(
        "ix_companies_vendor_code_lower",
        "companies",
        [sa.text("lower(vendor_code)")],
        unique=True,
    )

    op.create_table(
        "work_categories",
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column("code", sa.String(length=8), nullable=False),
        sa.Column("name_en", sa.String(length=128), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_work_categories_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_work_categories_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_work_categories")),
    )
    op.create_index(
        "ix_work_categories_name_lower",
        "work_categories",
        [sa.text("lower(name)")],
        unique=True,
    )
    op.create_index(
        "ix_work_categories_code_lower",
        "work_categories",
        [sa.text("lower(code)")],
        unique=True,
    )

    op.create_table(
        "company_work_categories",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("work_category_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
            name=op.f("fk_company_work_categories_company_id_companies"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["work_category_id"],
            ["work_categories.id"],
            name=op.f(
                "fk_company_work_categories_work_category_id_work_categories"
            ),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint(
            "company_id",
            "work_category_id",
            name=op.f("pk_company_work_categories"),
        ),
    )

    op.create_table(
        "company_contacts",
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("title", sa.String(length=128), nullable=True),
        sa.Column("phone", sa.String(length=32), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=True),
        sa.Column(
            "is_primary",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column(
            "position", sa.Integer(), server_default="0", nullable=False
        ),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
            name=op.f("fk_company_contacts_company_id_companies"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_company_contacts_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_company_contacts_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_company_contacts")),
    )
    op.create_index(
        "ix_company_contacts_company_id", "company_contacts", ["company_id"]
    )
    op.create_index(
        "uq_company_contacts_primary",
        "company_contacts",
        ["company_id"],
        unique=True,
        postgresql_where=sa.text("is_primary"),
        sqlite_where=sa.text("is_primary = 1"),
    )


def downgrade() -> None:
    """依相依順序移除；既有公司的原有欄位不受影響。"""
    op.drop_index("uq_company_contacts_primary", table_name="company_contacts")
    op.drop_index(
        "ix_company_contacts_company_id", table_name="company_contacts"
    )
    op.drop_table("company_contacts")
    op.drop_table("company_work_categories")
    op.drop_index(
        "ix_work_categories_code_lower", table_name="work_categories"
    )
    op.drop_index(
        "ix_work_categories_name_lower", table_name="work_categories"
    )
    op.drop_table("work_categories")
    op.drop_index("ix_companies_vendor_code_lower", table_name="companies")
    # 不走 batch：SQLite 重建 companies 會被其他表的外鍵擋下。
    for name in ("remarks", "erp_vendor_code", "vendor_code"):
        op.drop_column("companies", name)
