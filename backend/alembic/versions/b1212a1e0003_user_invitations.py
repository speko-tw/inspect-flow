"""新增帳號邀請：待接受狀態與邀請紀錄（DOM-R97、AUT-R62）。

既有帳號一律是 ``ready``，行為不變；邀請表預期零筆。
"""

import sqlalchemy as sa

from alembic import op

revision = "b1212a1e0003"
down_revision = "b1210a1e0002"
branch_labels = None
depends_on = None
# 只對 users 加有預設值的欄位，既有列都取 ready。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """users 加 account_activation；新增邀請表。"""
    # 同 b1210a1e0002：舊遷移在同一交易更新過 users 列時，PostgreSQL
    # 的延遲外鍵檢查要先執行，才能 ALTER TABLE。
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    # 不用 batch_alter_table：SQLite 重建 users 會遺失 lower(email)
    # 的函式型唯一索引；沿用偏好欄位遷移的單欄位寫法。
    op.add_column(
        "users",
        sa.Column(
            "account_activation",
            sa.String(20),
            sa.CheckConstraint(
                "account_activation IN ('pending_invitation', 'ready')",
                name=op.f("ck_users_account_activation"),
            ),
            nullable=False,
            server_default="ready",
        ),
    )
    op.create_table(
        "user_invitations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("target_email", sa.String(254), nullable=False),
        sa.Column(
            "state", sa.String(10), nullable=False, server_default="active"
        ),
        sa.Column("accepted_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "state IN ('active','accepted','revoked')",
            name=op.f("ck_user_invitations_state"),
        ),
    )
    op.create_index(
        "uq_user_invitations_active",
        "user_invitations",
        ["user_id"],
        unique=True,
        sqlite_where=sa.text("state = 'active'"),
        postgresql_where=sa.text("state = 'active'"),
    )


def downgrade() -> None:
    """開發測試才得移除；正式回滾依備份還原。"""
    op.drop_index("uq_user_invitations_active", table_name="user_invitations")
    op.drop_table("user_invitations")
    op.drop_column("users", "account_activation")
