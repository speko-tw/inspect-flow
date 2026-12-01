"""CMV-R22：完成當下身分快照，不回填歷史資料。"""

import sqlalchemy as sa

from alembic import op

revision = "c878a1b2c3d4"
down_revision = "c876a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """原地增欄，避免重建 Task 造成外鍵連動。"""
    op.add_column(
        "inspection_tasks",
        sa.Column("completed_by_snapshot", sa.JSON(), nullable=True),
    )


def downgrade() -> None:
    """只移除本次新增欄位。"""
    op.drop_column("inspection_tasks", "completed_by_snapshot")
