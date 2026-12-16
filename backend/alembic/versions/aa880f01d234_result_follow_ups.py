"""CMV-R13：新增改善複查歷史並連結兩步上傳的照片。"""

import sqlalchemy as sa

from alembic import op

revision = "aa880f01d234"
down_revision = "c879a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """新增複查歷史與可選的照片目標，不改既有任務狀態。"""
    op.create_table(
        "result_follow_ups",
        sa.Column("id", sa.Uuid(), nullable=False, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False
        ),
        sa.Column(
            "updated_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False
        ),
        sa.Column(
            "created_by_snapshot",
            sa.JSON(none_as_null=True),
            nullable=False,
        ),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column(
            "result_id",
            sa.Uuid(),
            sa.ForeignKey("inspection_results.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("note", sa.String(1000), nullable=False),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(
            "outcome IN ('IMPROVED', 'NOT_IMPROVED')",
            name="outcome_valid",
        ),
        sa.CheckConstraint(
            "length(trim(note)) > 0 AND length(note) <= 1000",
            name="note_valid",
        ),
    )
    op.create_index(
        "ix_result_follow_ups_result_created",
        "result_follow_ups",
        ["result_id", "created_at"],
    )
    op.create_index(
        "ix_result_follow_ups_task_result",
        "result_follow_ups",
        ["task_id", "result_id"],
    )
    with op.batch_alter_table("evidence") as batch:
        batch.add_column(sa.Column("result_id", sa.Uuid()))
        batch.add_column(sa.Column("follow_up_id", sa.Uuid()))
        batch.create_foreign_key(
            "fk_evidence_result_id_inspection_results",
            "inspection_results",
            ["result_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch.create_foreign_key(
            "fk_evidence_follow_up_id_result_follow_ups",
            "result_follow_ups",
            ["follow_up_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch.create_check_constraint(
            "follow_up_requires_result",
            "follow_up_id IS NULL OR result_id IS NOT NULL",
        )
    op.create_index("ix_evidence_result_id", "evidence", ["result_id"])
    op.create_index("ix_evidence_follow_up_id", "evidence", ["follow_up_id"])


def downgrade() -> None:
    """只移除本次新增的欄位與複查歷史表。"""
    with op.batch_alter_table("evidence") as batch:
        batch.drop_index("ix_evidence_follow_up_id")
        batch.drop_index("ix_evidence_result_id")
        batch.drop_constraint("follow_up_requires_result", type_="check")
        batch.drop_constraint(
            "fk_evidence_follow_up_id_result_follow_ups", type_="foreignkey"
        )
        batch.drop_constraint(
            "fk_evidence_result_id_inspection_results", type_="foreignkey"
        )
        batch.drop_column("follow_up_id")
        batch.drop_column("result_id")
    op.drop_index(
        "ix_result_follow_ups_task_result", table_name="result_follow_ups"
    )
    op.drop_index(
        "ix_result_follow_ups_result_created", table_name="result_follow_ups"
    )
    op.drop_table("result_follow_ups")
