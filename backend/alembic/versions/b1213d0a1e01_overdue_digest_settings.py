"""逾期彙整信：全站開關單例、個人偏好與每日防重寄柵欄（#1213）。"""

import uuid
from datetime import UTC, datetime

import sqlalchemy as sa

from alembic import op

revision = "b1213d0a1e01"
down_revision = "b1209a1e0001"
branch_labels = None
depends_on = None
# 只新增表；既有資料表筆數不變。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def _base_columns() -> list[sa.Column]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def upgrade() -> None:
    """建立三張表；單例設定預設開啟，其餘新表預期零筆。"""
    op.create_table(
        "mail_notification_settings",
        *_base_columns(),
        sa.Column(
            "singleton",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "overdue_email_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column("updated_by", sa.Uuid()),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_mail_notification_settings")
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_mail_notification_settings_updated_by_users"),
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint(
            "singleton", name=op.f("uq_mail_notification_settings_singleton")
        ),
        sa.CheckConstraint(
            "singleton IS TRUE",
            name=op.f("ck_mail_notification_settings_singleton"),
        ),
    )
    singleton = sa.table(
        "mail_notification_settings",
        sa.column("id", sa.Uuid()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
        sa.column("singleton", sa.Boolean()),
        sa.column("overdue_email_enabled", sa.Boolean()),
    )
    now = datetime.now(UTC)
    op.bulk_insert(
        singleton,
        [
            {
                "id": uuid.uuid4(),
                "created_at": now,
                "updated_at": now,
                "singleton": True,
                "overdue_email_enabled": True,
            }
        ],
    )
    op.create_table(
        "user_mail_preferences",
        *_base_columns(),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "overdue_email_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_mail_preferences")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_user_mail_preferences_user_id_users"),
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint(
            "user_id", name=op.f("uq_user_mail_preferences_user_id")
        ),
    )
    op.create_table(
        "mail_generation_fences",
        *_base_columns(),
        sa.Column("generation", sa.String(64), nullable=False),
        sa.Column("fence_date", sa.Date(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mail_generation_fences")),
        sa.UniqueConstraint(
            "generation", name=op.f("uq_mail_generation_fences_generation")
        ),
    )


def downgrade() -> None:
    """開發測試才得移除；正式回滾依備份還原。"""
    op.drop_table("mail_generation_fences")
    op.drop_table("user_mail_preferences")
    op.drop_table("mail_notification_settings")
