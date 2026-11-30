"""CMV-R11：新增更正歷史，不回填既有結果或改變任務狀態。"""

import sqlalchemy as sa

from alembic import op

revision = "c879a1b2c3d4"
down_revision = "c878a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """只新增更正歷史表，冪等鍵以任務為範圍。"""
    op.create_table(
        "task_corrections",
        sa.Column("id", sa.Uuid(), nullable=False, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False
        ),
        sa.Column(
            "updated_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False
        ),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("target_type", sa.String(24), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("before", sa.JSON(), nullable=False),
        sa.Column("after", sa.JSON(), nullable=False),
        sa.Column("reason", sa.String(200)),
        sa.Column("corrected_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("is_original_inspector", sa.Boolean(), nullable=False),
        sa.Column("upload_key", sa.Uuid()),
        sa.Column("request_fingerprint", sa.String(64)),
        sa.Column("response", sa.JSON(none_as_null=True)),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint("task_id", "upload_key"),
        sa.CheckConstraint(
            "target_type IN ('RESULT', 'PHOTO_CAPTION', "
            "'PHOTO_FIELD_VERSION')",
            name="target_type_valid",
        ),
        sa.CheckConstraint(
            "target_type <> 'PHOTO_FIELD_VERSION' OR reason IS NOT NULL",
            name="replacement_reason_required",
        ),
        sa.CheckConstraint(
            "reason IS NULL OR (length(trim(reason)) > 0 "
            "AND length(reason) <= 200)",
            name="reason_length",
        ),
    )
    op.create_index(
        "ix_task_corrections_task_created",
        "task_corrections",
        ["task_id", "created_at"],
    )


def downgrade() -> None:
    """只移除本次新增的歷史表。"""
    op.drop_table("task_corrections")
