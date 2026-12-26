"""新增公開問題回報專用暫存與收據（#964）。"""

import sqlalchemy as sa

from alembic import op

revision = "b1226a964001"
down_revision = "b0801c4a7e11"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """新表初始皆空；首次使用建立單列 gate 保證跨程序容量上限。"""

    def common():
        return [
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column(
                "created_at", sa.DateTime(timezone=True), nullable=False
            ),
            sa.Column(
                "updated_at", sa.DateTime(timezone=True), nullable=False
            ),
        ]

    op.create_table(
        "support_gate",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("serial", sa.Integer(), nullable=False),
    )
    op.create_table(
        "support_receipts",
        *common(),
        sa.Column("number", sa.String(32), nullable=False, unique=True),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("retry_hash", sa.String(64), nullable=False),
        sa.Column("recent_hashes", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_support_receipts_fingerprint", "support_receipts", ["fingerprint"]
    )
    op.create_table(
        "support_contents",
        *common(),
        sa.Column(
            "delivery_id",
            sa.Uuid(),
            sa.ForeignKey("mail_deliveries.id"),
            nullable=False,
            unique=True,
        ),
        sa.Column("number", sa.String(32), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("reply_to", sa.String(254), nullable=False),
        sa.Column("subject", sa.String(300), nullable=False),
        sa.Column("image_key", sa.Uuid(), nullable=False),
        sa.Column("image_bytes", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    """移除專用暫存，保留既有寄送紀錄。"""
    op.drop_table("support_contents")
    op.drop_index("ix_support_receipts_fingerprint", "support_receipts")
    op.drop_table("support_receipts")
    op.drop_table("support_gate")
