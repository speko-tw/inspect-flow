"""Preserve the actor identity on each follow-up registration."""

import sqlalchemy as sa

from alembic import op

revision = "bb991f01d234"
down_revision = "aa880f01d234"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """CMV-R22：新增改善登記快照並為既有資料回填可得身分。"""
    op.add_column(
        "result_follow_ups",
        sa.Column("created_by_snapshot", sa.JSON(none_as_null=True)),
    )
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT f.id, u.name_zh, c.name AS company_name, "
            "u.department, u.is_external_collaborator "
            "FROM result_follow_ups AS f "
            "JOIN users AS u ON u.id = f.created_by "
            "LEFT JOIN companies AS c ON c.id = u.company_id"
        )
    ).mappings()
    update = sa.text(
        "UPDATE result_follow_ups SET created_by_snapshot = :snapshot "
        "WHERE id = :id"
    )
    for row in rows:
        bind.execute(
            update,
            {
                "id": row["id"],
                "snapshot": {
                    "name_zh": row["name_zh"],
                    "company_name": row["company_name"],
                    "department": row["department"],
                    "is_external_collaborator": row[
                        "is_external_collaborator"
                    ],
                },
            },
        )
    with op.batch_alter_table("result_follow_ups") as batch:
        batch.alter_column(
            "created_by_snapshot",
            existing_type=sa.JSON(none_as_null=True),
            nullable=False,
        )


def downgrade() -> None:
    """移除改善登記寫入者快照欄位。"""
    op.drop_column("result_follow_ups", "created_by_snapshot")
