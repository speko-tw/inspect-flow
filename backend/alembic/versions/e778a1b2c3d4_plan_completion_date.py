"""新增選填的預定查完日（DOM-R83）。"""

import sqlalchemy as sa

from alembic import op

revision: str = "e778a1b2c3d4"
down_revision: str | None = "c873a1b2c3d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """原地加可空日期，避免重建 Plan 影響任務與快照。"""
    op.add_column(
        "inspection_plans",
        sa.Column("planned_completion_date", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    """只移除本次日期欄，保留原有計畫與任務。"""
    op.drop_column("inspection_plans", "planned_completion_date")
