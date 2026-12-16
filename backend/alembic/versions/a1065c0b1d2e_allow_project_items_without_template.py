"""IP-R34：專案自建項目與任務快照得沒有套用來源。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a1065c0b1d2e"
down_revision: str | None = "c204d5e6f7a8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAY_CHANGE_ROWS: list[dict[str, str]] = []


def _set_nullable(nullable: bool) -> None:
    """SQLite 重建保留外鍵參照；PostgreSQL 沿 batch API 直接 ALTER。"""
    sqlite = op.get_bind().dialect.name == "sqlite"
    # SQLite DROP 舊表會觸發引用它的外鍵；依既有 batch migration 慣例
    # 在重建期間停用外鍵，保留所有父子列，完成後還原連線設定。
    if sqlite:
        op.execute("PRAGMA foreign_keys=OFF")
    try:
        with op.batch_alter_table("project_inspection_items") as batch:
            batch.alter_column(
                "source_template_name",
                existing_type=sa.String(),
                nullable=nullable,
                existing_nullable=not nullable,
            )
            batch.alter_column(
                "applied_at",
                existing_type=sa.DateTime(timezone=True),
                nullable=nullable,
                existing_nullable=not nullable,
            )
        with op.batch_alter_table("task_requirement_snapshots") as batch:
            batch.alter_column(
                "source_template_name",
                existing_type=sa.String(),
                nullable=nullable,
                existing_nullable=not nullable,
            )
    finally:
        if sqlite:
            op.execute("PRAGMA foreign_keys=ON")


def upgrade() -> None:
    """只放寬空值，不重填或改寫既有來源與時間。"""
    _set_nullable(True)


def downgrade() -> None:
    """無法表示自建來源時先拒絕，不偽造名稱或套用時間。"""
    connection = op.get_bind()
    items = connection.scalar(
        sa.text(
            "SELECT COUNT(*) FROM project_inspection_items "
            "WHERE source_template_name IS NULL OR applied_at IS NULL"
        )
    )
    snapshots = connection.scalar(
        sa.text(
            "SELECT COUNT(*) FROM task_requirement_snapshots "
            "WHERE source_template_name IS NULL"
        )
    )
    if items or snapshots:
        raise RuntimeError(
            "仍有空來源的自建項目或任務快照，不能降回來源必填版本；"
            "如需回滾，請恢復升級前備份。"
        )
    _set_nullable(False)
