"""將公司工項類別轉為承接工項文字。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "2f1088c7d4a1"
down_revision: str | Sequence[str] | None = "a64b82e1f309"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAY_CHANGE_ROWS = [
    {"table": "companies", "reason": "回填既有公司的 work_scope"},
]


def upgrade() -> None:
    """依公司關聯與既有排序回填名稱，再移除舊表。"""
    op.add_column("companies", sa.Column("work_scope", sa.Text()))
    connection = op.get_bind()
    rows = connection.execute(
        sa.text(
            "SELECT links.company_id, categories.name, categories.sort_order, "
            "categories.code, categories.id "
            "FROM company_work_categories AS links "
            "JOIN work_categories AS categories "
            "ON categories.id = links.work_category_id "
            "ORDER BY links.company_id, categories.sort_order IS NULL, "
            "categories.sort_order, categories.code, categories.id"
        )
    ).all()
    grouped: dict[object, list[str]] = {}
    for row in rows:
        grouped.setdefault(row.company_id, []).append(row.name)
    for company_id, names in grouped.items():
        connection.execute(
            sa.text(
                "UPDATE companies SET work_scope = :work_scope "
                "WHERE id = :company_id"
            ),
            {"work_scope": "、".join(names), "company_id": company_id},
        )
    op.drop_table("company_work_categories")
    op.drop_index(
        "ix_work_categories_code_lower", table_name="work_categories"
    )
    op.drop_index(
        "ix_work_categories_name_lower", table_name="work_categories"
    )
    op.drop_table("work_categories")


def downgrade() -> None:
    """還原舊結構，不從自由文字反推類別關聯。"""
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
    op.drop_column("companies", "work_scope")
