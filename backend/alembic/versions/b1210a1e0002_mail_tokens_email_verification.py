"""新增郵件 token、限流名額，以及 email 驗證欄位（AUT-R57、DOM-R96）。

Revision ID: b1210a1e0002
Revises: c1226a1b2c3d

既有帳號的 ``email_verified_at`` 一律留空：舊信箱從未驗證過，不能
批次視為已驗證（AUT-R61）。
"""

import sqlalchemy as sa

from alembic import op

revision = "b1210a1e0002"
down_revision = "c1226a1b2c3d"
branch_labels = None
depends_on = None
# 只對 users 加可空欄位，不改動任何既有列的資料。
MAY_CHANGE_ROWS: list[dict[str, str]] = []

_PURPOSES = (
    "reset_password",
    "change_password",
    "verify_email",
    "change_email",
    "invitation",
)


def upgrade() -> None:
    """新表預期零筆；users 只新增空欄位。"""
    # 從舊版本一路升級時，前面的帳號改版遷移已在同一個交易裡更新過
    # users 列；PostgreSQL 的延遲外鍵檢查尚未觸發，直接 ALTER TABLE
    # 會被拒絕（pending trigger events）。先讓延遲檢查立即執行。
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.add_column(
        "users",
        sa.Column("email_verified_at", sa.DateTime(timezone=True)),
    )
    op.add_column("users", sa.Column("pending_email", sa.String(254)))
    op.create_table(
        "mail_tokens",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("purpose", sa.String(30), nullable=False),
        sa.Column("target_email", sa.String(254)),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "purpose IN (" + ",".join(f"'{p}'" for p in _PURPOSES) + ")",
            name=op.f("ck_mail_tokens_purpose"),
        ),
    )
    op.create_index(
        "ix_mail_tokens_user_purpose",
        "mail_tokens",
        ["user_id", "purpose"],
    )
    op.create_table(
        "mail_rate_slots",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("slot_key", sa.String(200), nullable=False, unique=True),
        sa.Column("count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_mail_rate_slots_expires", "mail_rate_slots", ["expires_at"]
    )


def downgrade() -> None:
    """開發測試才得移除；正式回滾依備份還原。"""
    op.drop_index("ix_mail_rate_slots_expires", table_name="mail_rate_slots")
    op.drop_table("mail_rate_slots")
    op.drop_index("ix_mail_tokens_user_purpose", table_name="mail_tokens")
    op.drop_table("mail_tokens")
    op.drop_column("users", "pending_email")
    op.drop_column("users", "email_verified_at")
