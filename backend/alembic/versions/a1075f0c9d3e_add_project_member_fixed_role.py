"""新增專案成員的單一固定角色欄（DOM-R19、#1075）。

只加欄與約束，不碰舊制多角色資料（``roles``、``project_member_roles``、
模組權限等表），因為舊資料到固定角色的對應屬 #1083 的轉換與演練；
轉換前 ``role`` 為空的成員不持有任何專案權限，不由本 migration 猜測。
"""

from collections.abc import Iterator
from contextlib import contextmanager

import sqlalchemy as sa

from alembic import op

revision: str = "a1075f0c9d3e"
down_revision: str | None = "d51f2a7b9c04"
branch_labels = None
depends_on = None

# 只加可空欄位與約束，不改動任何既有列。
MAY_CHANGE_ROWS: list[dict[str, str]] = []


@contextmanager
def _sqlite_batch_rebuild() -> Iterator[None]:
    """SQLite 重建被參照的 project_members 時暫時關閉外鍵。

    外鍵開啟時 DROP 舊表會連鎖刪掉 ``project_member_roles``（ON DELETE
    CASCADE），舊制角色資料就永久消失，而它正是 #1083 轉換的來源。做法
    比照 d51f2a7b9c04：在 autocommit 區塊內關閉外鍵、重建、再開啟並檢查。
    """
    if op.get_bind().dialect.name != "sqlite":
        yield
        return
    with op.get_context().autocommit_block():
        op.execute("PRAGMA foreign_keys=OFF")
        try:
            yield
        finally:
            op.execute("PRAGMA foreign_keys=ON")
        bind = op.get_bind()
        if bind.exec_driver_sql("PRAGMA foreign_keys").scalar() != 1:
            raise RuntimeError("SQLite foreign keys were not restored")
        if bind.exec_driver_sql("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("SQLite foreign key check failed")


def upgrade() -> None:
    """原地加可空角色欄與值域約束，保留既有成員列與舊制角色指派。"""
    with _sqlite_batch_rebuild():
        with op.batch_alter_table("project_members") as batch:
            batch.add_column(sa.Column("role", sa.String(16), nullable=True))
            batch.create_check_constraint(
                "role",
                "role IS NULL OR role IN "
                "('viewer', 'inspector', 'engineer', 'manager')",
            )


def downgrade() -> None:
    """移除固定角色欄；舊制角色資料本來就沒被動過。"""
    with _sqlite_batch_rebuild():
        with op.batch_alter_table("project_members") as batch:
            batch.drop_constraint(
                op.f("ck_project_members_role"), type_="check"
            )
            batch.drop_column("role")
