"""專案相關公司與集合 revision；引用旗標不能被批次寫入繞過。"""

import sqlalchemy as sa

# SQLite 日後以 batch 重建 companies 前，須先移除此 migration 的
# project_companies 引用 trigger，重建完成再以相同 SQL 恢復。
# 否則 SQLite 在 ALTER TABLE RENAME 時會因暫不存在 companies 而拒絕。
from alembic import op

revision = "b1223a0922001"
down_revision = "b1108a1e0001"
branch_labels = None
depends_on = None
# 新表為空；trigger 僅在日後寫入關係時維護 companies，不回填舊資料。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """建立空集合表與角色表，資料庫端追蹤所有新增／改值引用。"""
    op.create_table(
        "project_company_sets",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column(
            "revision", sa.Integer(), nullable=False, server_default="0"
        ),
        sa.PrimaryKeyConstraint("project_id"),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], ondelete="CASCADE"
        ),
        sa.CheckConstraint("revision >= 0", name="revision_nonnegative"),
    )
    op.create_table(
        "project_companies",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("role_key", sa.String(32), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"]),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["company_id"], ["companies.id"], ondelete="RESTRICT"
        ),
        sa.UniqueConstraint("project_id", "role_key"),
        sa.CheckConstraint(
            "role_key IN ('owner', 'contractor', 'supervisor', "
            "'designer', 'project_manager')",
            name="role_key_valid",
        ),
    )
    op.create_index(
        "ix_project_companies_company_id", "project_companies", ["company_id"]
    )
    # DOM-AC105：ORM flush hook 不涵蓋 Core／executemany，須在 DB 同交易
    # 標記；以下 trigger 語法依 dialect 分支，其餘 schema 由 Alembic 管理。
    if op.get_bind().dialect.name == "sqlite":
        for action in ("INSERT", "UPDATE OF company_id"):
            suffix = "insert" if action == "INSERT" else "update"
            op.execute(
                sa.text(
                    f"CREATE TRIGGER project_company_reference_{suffix} "
                    f"AFTER {action} ON project_companies BEGIN "
                    "UPDATE companies SET has_ever_been_referenced = TRUE "
                    "WHERE id = NEW.company_id; END"
                )
            )
    else:
        op.execute(
            sa.text(
                "CREATE FUNCTION mark_project_company_reference() "
                "RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                "UPDATE companies SET has_ever_been_referenced = TRUE "
                "WHERE id = NEW.company_id; RETURN NEW; END; $$"
            )
        )
        op.execute(
            sa.text(
                "CREATE TRIGGER project_company_reference "
                "AFTER INSERT OR UPDATE OF company_id ON project_companies "
                "FOR EACH ROW EXECUTE FUNCTION "
                "mark_project_company_reference()"
            )
        )


def downgrade() -> None:
    """移除本功能結構，保留既有 Project／Company 與曾引用事實。"""
    op.drop_table("project_companies")
    op.drop_table("project_company_sets")
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("DROP FUNCTION mark_project_company_reference()"))
