"""R3 文件編號依系統與文件類型分開配號。"""

import sqlalchemy as sa

from alembic import op

revision = "b0907a1e0001"
down_revision = "b1108a1e0001"
branch_labels = None
depends_on = None
MAY_CHANGE_ROWS: list[dict[str, str]] = []


def upgrade() -> None:
    """既有序號保留在空 scope，不改既有編號或歷史報告。"""
    with op.batch_alter_table("report_sequences") as batch:
        batch.add_column(
            sa.Column(
                "scope_key", sa.String(200), nullable=False, server_default=""
            )
        )
        batch.drop_constraint("uq_report_sequences_project_id", type_="unique")
        batch.create_unique_constraint(
            "uq_report_sequences_project_id",
            ["project_id", "scope_key"],
        )


def downgrade() -> None:
    """多 scope 無法無損合併，須先還原備份，不猜測刪除哪筆序號。"""
    connection = op.get_bind()
    if connection.execute(
        sa.text(
            "SELECT project_id FROM report_sequences "
            "GROUP BY project_id HAVING count(*) > 1"
        )
    ).first():
        raise RuntimeError("多組配號已使用，請還原升級前備份。")
    with op.batch_alter_table("report_sequences") as batch:
        batch.drop_constraint("uq_report_sequences_project_id", type_="unique")
        batch.drop_column("scope_key")
        batch.create_unique_constraint(
            "uq_report_sequences_project_id", ["project_id"]
        )
