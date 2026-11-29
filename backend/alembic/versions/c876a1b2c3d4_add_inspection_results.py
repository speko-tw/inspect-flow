"""CMV-R05、R21、R22：新增結果資料與代登欄位，保留既有任務。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c876a1b2c3d4"
down_revision: str | Sequence[str] | None = "f834a1b2c3d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """CMV-R21：只加結構，不補結果、不改寫 Task 與 Plan 狀態。"""
    op.create_table(
        "inspection_results",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("task_inspection_item_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("snapshot_revision", sa.Integer(), nullable=False),
        sa.Column("outcome", sa.String(length=4), nullable=False),
        sa.Column("severity", sa.String(length=8), nullable=True),
        sa.Column("comment", sa.String(length=1000), nullable=True),
        sa.Column("na_reason", sa.String(length=500), nullable=True),
        sa.Column(
            "revision", sa.Integer(), server_default="1", nullable=False
        ),
        sa.Column(
            "recorded_by_snapshot", sa.JSON(none_as_null=True), nullable=False
        ),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(outcome = 'FAIL' AND severity IS NOT NULL AND severity IN "
            "('MINOR', 'MODERATE', 'SEVERE')) OR (outcome <> 'FAIL' AND "
            "severity IS NULL)",
            name=op.f("ck_inspection_results_severity_valid"),
        ),
        sa.CheckConstraint(
            "(outcome = 'NA' AND na_reason IS NOT NULL AND "
            "length(na_reason) <= 500 AND length(trim(na_reason)) > 0) OR "
            "(outcome <> 'NA' AND na_reason IS NULL)",
            name=op.f("ck_inspection_results_na_reason_valid"),
        ),
        sa.CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR (voided_at IS "
            "NOT NULL AND void_reason IS NOT NULL AND void_reason = "
            "'STANDARD_CHANGED')",
            name=op.f("ck_inspection_results_voiding_consistent"),
        ),
        sa.CheckConstraint(
            "outcome <> 'FAIL' OR (comment IS NOT NULL AND "
            "length(trim(comment)) > 0)",
            name=op.f("ck_inspection_results_failure_comment_required"),
        ),
        sa.CheckConstraint(
            "outcome IN ('PASS', 'FAIL', 'NA')",
            name=op.f("ck_inspection_results_outcome_valid"),
        ),
        sa.CheckConstraint(
            "comment IS NULL OR length(comment) <= 1000",
            name=op.f("ck_inspection_results_comment_length"),
        ),
        sa.CheckConstraint(
            "revision >= 1",
            name=op.f("ck_inspection_results_revision_positive"),
        ),
        sa.CheckConstraint(
            "snapshot_revision >= 1",
            name=op.f("ck_inspection_results_snapshot_revision_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_inspection_results_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_inspection_results_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_inspection_item_id", "snapshot_revision"],
            [
                "task_requirement_snapshots.task_inspection_item_id",
                "task_requirement_snapshots.revision",
            ],
            name="fk_inspection_results_item_snapshot",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_inspection_results_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inspection_results")),
    )
    with op.batch_alter_table("inspection_results", schema=None) as batch_op:
        batch_op.create_index(
            "ix_inspection_results_item_revision",
            ["task_inspection_item_id", "snapshot_revision"],
            unique=False,
        )
        batch_op.create_index(
            "ix_inspection_results_project_id", ["project_id"], unique=False
        )
        batch_op.create_index(
            "uq_inspection_results_active_point",
            ["task_id", "source_point_id"],
            unique=True,
            sqlite_where=sa.text("voided_at IS NULL"),
            postgresql_where=sa.text("voided_at IS NULL"),
        )

    op.create_table(
        "result_measurements",
        sa.Column("result_id", sa.Uuid(), nullable=False),
        sa.Column("source_field_id", sa.Uuid(), nullable=False),
        sa.Column("value", sa.String(length=500), nullable=False),
        sa.Column("unit", sa.String(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(value) <= 500 AND length(trim(value)) > 0",
            name=op.f("ck_result_measurements_value_length"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_result_measurements_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["result_id"],
            ["inspection_results.id"],
            name=op.f("fk_result_measurements_result_id_inspection_results"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_result_measurements_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_result_measurements")),
        sa.UniqueConstraint(
            "result_id",
            "source_field_id",
            name=op.f("uq_result_measurements_result_id"),
        ),
    )
    # CMV-R21：原地加欄位，避免 batch 重建讓既有欄位 CHECK 變成表級。
    op.add_column(
        "inspection_tasks",
        sa.Column(
            "proxy_entry", sa.Boolean(), server_default="0", nullable=False
        ),
    )
    op.add_column(
        "inspection_tasks",
        sa.Column("actual_inspector", sa.String(length=100), nullable=True),
    )


def downgrade() -> None:
    """先移除結果，再原地移除欄位，避免 SQLite 重建 Task 觸發 cascade。"""
    op.drop_table("result_measurements")
    op.drop_table("inspection_results")
    op.drop_column("inspection_tasks", "actual_inspector")
    op.drop_column("inspection_tasks", "proxy_entry")
