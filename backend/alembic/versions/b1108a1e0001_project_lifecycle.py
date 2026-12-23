"""專案結案、封存與可逆恢復（DOM-R43、DOM-R94）。"""

import sqlalchemy as sa

from alembic import op

revision = "b1108a1e0001"
down_revision = "b1212a1e0003"
branch_labels = None
depends_on = None
# 既有資料以新增欄位的 server default 回填 ACTIVE，保留所有業務資料。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """加入生命週期；不改 Plan／Task 的封存或狀態。"""
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.add_column(
        "projects",
        sa.Column(
            "lifecycle_state",
            sa.String(16),
            sa.CheckConstraint(
                "lifecycle_state IN ('ACTIVE', 'CLOSED', 'ARCHIVED')",
                name=op.f("ck_projects_lifecycle_state"),
            ),
            nullable=False,
            server_default="ACTIVE",
        ),
    )
    op.add_column(
        "projects",
        sa.Column(
            "lifecycle_revision",
            sa.Integer(),
            sa.CheckConstraint(
                "lifecycle_revision >= 0",
                name=op.f("ck_projects_lifecycle_revision"),
            ),
            nullable=False,
            server_default="0",
        ),
    )
    op.add_column(
        "projects",
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """開發用降版；正式回滾依備份還原。"""
    op.drop_column("projects", "archived_at")
    op.drop_column("projects", "lifecycle_revision")
    op.drop_column("projects", "lifecycle_state")
