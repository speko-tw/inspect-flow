"""CMV-R22：完成資料新增代登實際檢查人的身分鍵，不回填歷史資料。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a927b1c2d3e4"
down_revision: str | Sequence[str] | None = "a898d1e2f3a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """原地增欄，避免重建 Task；成員鍵刻意不加外部鍵。

    成員被移出專案後，歷史完成紀錄仍須保留當時的身分鍵，
    不能因外部鍵的刪除規則而阻擋移出成員或把鍵清掉。
    """
    op.add_column(
        "inspection_tasks",
        sa.Column(
            "actual_inspector_identity_type",
            sa.String(length=16),
            nullable=True,
        ),
    )
    op.add_column(
        "inspection_tasks",
        sa.Column(
            "actual_inspector_project_member_id", sa.Uuid(), nullable=True
        ),
    )
    # 成員移出再加入會換新的 ProjectMember id；使用者鍵讓同一個人
    # 重新加入後仍能判回本人（CMV-R11）。外部人員沒有這個鍵。
    op.add_column(
        "inspection_tasks",
        sa.Column("actual_inspector_user_id", sa.Uuid(), nullable=True),
    )


def downgrade() -> None:
    """只移除本次新增欄位。"""
    op.drop_column("inspection_tasks", "actual_inspector_user_id")
    op.drop_column("inspection_tasks", "actual_inspector_project_member_id")
    op.drop_column("inspection_tasks", "actual_inspector_identity_type")
