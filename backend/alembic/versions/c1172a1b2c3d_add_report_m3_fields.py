"""報告線 M3：增加報告欄位與只追加的登記事件（RPT-R43）。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c1172a1b2c3d"
down_revision: str | Sequence[str] | None = "b1226a964001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAY_CHANGE_ROWS: list[dict[str, str]] = []


def _add_column(
    table: str,
    column: sa.Column,
    checks: tuple[tuple[str, str], ...] = (),
) -> None:
    """SQLite 將 CHECK 內嵌於 ADD COLUMN；PostgreSQL 另加約束。"""
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and (checks or column.foreign_keys):
        spec = str(
            sa.schema.CreateColumn(column).compile(dialect=bind.dialect)
        )
        references = []
        for foreign_key in column.foreign_keys:
            target_table, target_column = foreign_key.target_fullname.split(
                "."
            )
            clause = f"REFERENCES {target_table} ({target_column})"
            if foreign_key.ondelete:
                clause += f" ON DELETE {foreign_key.ondelete}"
            references.append(clause)
        inline = " ".join(
            f"CONSTRAINT {name} CHECK ({expression})"
            for name, expression in checks
        )
        constraints = " ".join(references + [inline])
        op.execute(
            sa.text(f"ALTER TABLE {table} ADD COLUMN {spec} {constraints}")
        )
        return
    op.add_column(table, column)
    for name, expression in checks:
        op.create_check_constraint(name, table, sa.text(expression))


def upgrade() -> None:
    """依 RPT-R43 只加欄與新表，不重建或清除報告資料。"""
    _add_column(
        "reports",
        sa.Column(
            "letter_index", sa.Integer(), nullable=False, server_default="1"
        ),
        (("ck_reports_letter_index_positive", "letter_index >= 1"),),
    )
    _add_column(
        "reports",
        sa.Column("send_no", sa.Integer(), nullable=False, server_default="1"),
        (("ck_reports_send_no_positive", "send_no >= 1"),),
    )
    _add_column(
        "reports",
        sa.Column("sent_on", sa.Date(), server_default=sa.text("NULL")),
    )
    _add_column(
        "reports",
        sa.Column(
            "sent_by",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            server_default=sa.text("NULL"),
        ),
    )
    _add_column(
        "reports",
        sa.Column(
            "sent_by_name", sa.String(200), server_default=sa.text("NULL")
        ),
    )
    sent_consistent = (
        "(sent_on IS NULL) = (sent_by IS NULL) "
        "AND (sent_on IS NULL) = (sent_by_name IS NULL) "
        "AND (sent_on IS NULL OR status IN ('ISSUED', 'SUPERSEDED'))"
    )
    _add_column(
        "reports",
        sa.Column(
            "optional_pages", sa.JSON(), nullable=False, server_default="[]"
        ),
        (("ck_reports_sent_consistent", sent_consistent),),
    )
    _add_column(
        "projects",
        sa.Column(
            "default_report_template_id",
            sa.Uuid(),
            sa.ForeignKey("report_templates.id", ondelete="RESTRICT"),
            server_default=sa.text("NULL"),
        ),
    )
    _add_column(
        "projects",
        sa.Column(
            "report_number_start", sa.Integer(), server_default=sa.text("NULL")
        ),
        (
            (
                "ck_projects_report_number_start_positive",
                "report_number_start IS NULL OR report_number_start >= 1",
            ),
        ),
    )

    op.create_index(
        "ix_reports_series_letter", "reports", ["series_id", "letter_index"]
    )
    op.create_table(
        "report_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("series_id", sa.Uuid(), nullable=False),
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("audience", sa.String(8), nullable=False),
        sa.Column("occurred_on", sa.Date(), nullable=False),
        sa.Column("note", sa.String(2000), nullable=True),
        sa.Column("slot", sa.String(16), nullable=True),
        sa.Column("slot_no", sa.Integer(), nullable=True),
        sa.Column("void_of_event_id", sa.Uuid(), nullable=True),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("actor_name", sa.String(200), nullable=False),
        sa.Column(
            "payload_json", sa.JSON(), nullable=False, server_default="{}"
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_report_events"),
        sa.UniqueConstraint("id", "series_id", name="uq_report_events_id"),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name="fk_report_events_project_id_projects",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["series_id", "project_id"],
            ["report_series.id", "report_series.project_id"],
            name="fk_report_events_series_id_report_series",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["report_id", "series_id"],
            ["reports.id", "reports.series_id"],
            name="fk_report_events_report_id_reports",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["void_of_event_id"],
            ["report_events.id"],
            name="fk_report_events_void_of_event_id_report_events",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["actor_id"],
            ["users.id"],
            name="fk_report_events_actor_id_users",
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(
            "kind IN ('CREATED', 'REVISION_STARTED', 'REVISION_CANCELLED', "
            "'ISSUED', 'SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY', 'EVENT_VOIDED')",
            name="ck_report_events_kind_valid",
        ),
        sa.CheckConstraint(
            "audience IN ('EXTERNAL', 'INTERNAL') AND ("
            "(kind IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED') AND audience = 'EXTERNAL') OR "
            "(kind IN ('CREATED', 'REVISION_STARTED', 'REVISION_CANCELLED', "
            "'ISSUED', 'PRINT_READY') AND audience = 'INTERNAL') OR "
            "kind = 'EVENT_VOIDED')",
            name="ck_report_events_audience_valid",
        ),
        sa.CheckConstraint(
            "kind NOT IN ('OWNER_REJECTED', 'EVENT_VOIDED') OR "
            "note IS NOT NULL",
            name="ck_report_events_note_required",
        ),
        sa.CheckConstraint(
            "(kind IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY') AND slot IS NOT NULL AND ("
            "(kind = 'SENT' AND slot = 'SENT') OR "
            "(kind IN ('OWNER_ACCEPTED', 'OWNER_REJECTED') "
            "AND slot = 'RESPONSE') OR "
            "(kind = 'PAPER_RETURNED' AND slot = 'PAPER_RETURN') OR "
            "(kind = 'PRINT_READY' AND slot = 'PRINT')) OR "
            "(kind NOT IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY') AND slot IS NULL))",
            name="ck_report_events_slot_matches_kind",
        ),
        sa.CheckConstraint(
            "(slot IS NULL AND slot_no IS NULL) OR "
            "(slot IS NOT NULL AND slot_no IS NOT NULL AND slot_no >= 1)",
            name="ck_report_events_slot_number_consistent",
        ),
        sa.CheckConstraint(
            "(kind = 'EVENT_VOIDED') = (void_of_event_id IS NOT NULL)",
            name="ck_report_events_void_target_consistent",
        ),
    )

    op.create_index(
        "uq_report_events_slot",
        "report_events",
        ["report_id", "slot", "slot_no"],
        unique=True,
        sqlite_where=sa.text("slot IS NOT NULL"),
        postgresql_where=sa.text("slot IS NOT NULL"),
    )
    op.create_index(
        "uq_report_events_void",
        "report_events",
        ["void_of_event_id"],
        unique=True,
        sqlite_where=sa.text("void_of_event_id IS NOT NULL"),
        postgresql_where=sa.text("void_of_event_id IS NOT NULL"),
    )
    op.create_index(
        "ix_report_events_series",
        "report_events",
        ["series_id", "created_at", "id"],
    )


def downgrade() -> None:
    """M3 不支援降版；SQLite 無法移除欄位且不可重建保留表。"""
    raise RuntimeError("M3 不支援降版；請還原升級前備份")
