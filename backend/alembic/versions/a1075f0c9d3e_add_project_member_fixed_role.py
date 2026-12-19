"""新增專案成員的單一固定角色欄（DOM-R19、#1075）。

只加欄與約束，不碰舊制多角色資料（``roles``、``project_member_roles``、
模組權限等表），因為舊資料到固定角色的對應屬 #1083 的轉換與演練；
轉換前 ``role`` 為空的成員不持有任何專案權限，不由本 migration 猜測。
"""

import sqlalchemy as sa

from alembic import op

revision: str = "a1075f0c9d3e"
down_revision: str | None = "d51f2a7b9c04"
branch_labels = None
depends_on = None

# 只加可空欄位與約束，不改動任何既有列。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """原地加可空角色欄與值域約束，保留既有成員列。"""
    with op.batch_alter_table("project_members") as batch:
        batch.add_column(sa.Column("role", sa.String(16), nullable=True))
        batch.create_check_constraint(
            "role",
            "role IS NULL OR role IN "
            "('viewer', 'inspector', 'engineer', 'manager')",
        )


def downgrade() -> None:
    """移除固定角色欄；舊制角色資料本來就沒被動過。"""
    with op.batch_alter_table("project_members") as batch:
        batch.drop_constraint(op.f("ck_project_members_role"), type_="check")
        batch.drop_column("role")
