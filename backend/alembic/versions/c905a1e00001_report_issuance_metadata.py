"""R4 接續 b1223a0922001，保存核發姓名快照與新版修訂說明。"""

import sqlalchemy as sa

from alembic import op

revision = "c905a1e00001"
down_revision = "b1223a0922001"
branch_labels = None
depends_on = None
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """僅新增 nullable 欄位，不猜測歷史核發人姓名。"""
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.add_column("reports", sa.Column("issued_by_name", sa.String(200)))
    op.add_column("reports", sa.Column("revision_note", sa.String(2000)))


def downgrade() -> None:
    """開發回退；正式環境依備份還原。"""
    op.drop_column("reports", "revision_note")
    op.drop_column("reports", "issued_by_name")
