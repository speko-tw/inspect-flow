"""新增不含全文或 token 的寄送紀錄（PDP-R40）。"""

import sqlalchemy as sa

from alembic import op

revision = "b1209a1e0001"
down_revision = "a1075f0c9d3e"
branch_labels = None
depends_on = None
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """新表預期零筆；既有資料不變。"""
    op.create_table(
        "mail_deliveries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("purpose", sa.String(40), nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
        ),
        sa.Column("recipient", sa.String(254), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column(
            "next_attempt_at", sa.DateTime(timezone=True), nullable=False
        ),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column("lease_owner", sa.Uuid()),
        sa.Column("error_category", sa.String(40)),
        sa.Column("generation", sa.String(64), nullable=False),
        sa.Column("throttle_key", sa.String(150), unique=True),
        sa.Column("global_throttle_key", sa.String(150), unique=True),
        sa.CheckConstraint(
            "status IN ('queued','sending','sent','failed',"
            "'dry-run','cancelled')",
            name=op.f("ck_mail_deliveries_status"),
        ),
        sa.CheckConstraint(
            "attempts >= 0", name=op.f("ck_mail_deliveries_attempts")
        ),
    )
    op.create_index(
        "ix_mail_deliveries_due",
        "mail_deliveries",
        ["status", "next_attempt_at"],
    )


def downgrade() -> None:
    """開發測試才得移除空表；正式回滾依備份還原。"""
    op.drop_index("ix_mail_deliveries_due", table_name="mail_deliveries")
    op.drop_table("mail_deliveries")
