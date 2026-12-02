"""RPT-R20：新增報告資料表，保留所有既有查核資料。"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a898d1e2f3a4"
down_revision: str | Sequence[str] | None = "c879a1b2c3d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """新增結構；循環外鍵待兩端資料表就緒才建立。"""
    op.create_table(
        "report_series",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("document_number", sa.String(length=100), nullable=False),
        sa.Column("released_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(document_number)) > 0 AND "
            "length(document_number) <= 100",
            name=op.f("ck_report_series_number_length"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_series_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_report_series_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_series_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_series")),
        sa.UniqueConstraint(
            "id", "project_id", name=op.f("uq_report_series_id")
        ),
    )
    with op.batch_alter_table("report_series", schema=None) as batch_op:
        batch_op.create_index(
            "uq_report_series_reserved_number",
            ["project_id", "document_number"],
            unique=True,
            sqlite_where=sa.text("released_at IS NULL"),
            postgresql_where=sa.text("released_at IS NULL"),
        )

    op.create_table(
        "report_sequences",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("last_sequence", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "last_sequence >= 0",
            name=op.f("ck_report_sequences_sequence_nonnegative"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_sequences_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            ondelete="RESTRICT",
            name=op.f("fk_report_sequences_project_id_projects"),
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_sequences_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_sequences")),
        sa.UniqueConstraint(
            "project_id", name=op.f("uq_report_sequences_project_id")
        ),
    )
    op.create_table(
        "report_templates",
        sa.Column("project_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("active_version_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["active_version_id", "id"],
            [
                "report_template_versions.id",
                "report_template_versions.template_id",
            ],
            name="fk_report_templates_owned_active_version",
            use_alter=True,
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_templates_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_report_templates_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_templates_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_templates")),
        sa.UniqueConstraint(
            "project_id", "name", name=op.f("uq_report_templates_project_id")
        ),
    )
    with op.batch_alter_table("report_templates", schema=None) as batch_op:
        batch_op.create_index(
            "uq_report_templates_global_name",
            ["name"],
            unique=True,
            sqlite_where=sa.text("project_id IS NULL"),
            postgresql_where=sa.text("project_id IS NULL"),
        )

    op.create_table(
        "report_template_versions",
        sa.Column("template_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("docx_storage_key", sa.String(length=500), nullable=False),
        sa.Column("mapping_json", sa.JSON(none_as_null=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "version >= 1",
            name=op.f("ck_report_template_versions_version_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_template_versions_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["template_id"],
            ["report_templates.id"],
            name=op.f(
                "fk_report_template_versions_template_id_report_templates"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_template_versions_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_report_template_versions")
        ),
        sa.UniqueConstraint(
            "docx_storage_key",
            name=op.f("uq_report_template_versions_docx_storage_key"),
        ),
        sa.UniqueConstraint(
            "id", "template_id", name=op.f("uq_report_template_versions_id")
        ),
        sa.UniqueConstraint(
            "template_id",
            "version",
            name=op.f("uq_report_template_versions_template_id"),
        ),
    )
    op.create_table(
        "reports",
        sa.Column("series_id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            server_default="DRAFT",
            nullable=False,
        ),
        sa.Column("template_version_id", sa.Uuid(), nullable=False),
        sa.Column("snapshot_id", sa.Uuid(), nullable=True),
        sa.Column(
            "form_revision", sa.Integer(), server_default="1", nullable=False
        ),
        sa.Column("name_override", sa.String(length=200), nullable=True),
        sa.Column(
            "text_overrides_json",
            sa.JSON(none_as_null=True),
            nullable=False,
        ),
        sa.Column(
            "preview_stale",
            sa.Boolean(),
            server_default=sa.text("(true)"),
            nullable=False,
        ),
        sa.Column(
            "preview_docx_storage_key", sa.String(length=500), nullable=True
        ),
        sa.Column(
            "preview_pdf_storage_key", sa.String(length=500), nullable=True
        ),
        sa.Column(
            "issued_docx_storage_key", sa.String(length=500), nullable=True
        ),
        sa.Column(
            "issued_pdf_storage_key", sa.String(length=500), nullable=True
        ),
        sa.Column("preview_docx_sha256", sa.String(length=64), nullable=True),
        sa.Column("preview_pdf_sha256", sa.String(length=64), nullable=True),
        sa.Column("issued_docx_sha256", sa.String(length=64), nullable=True),
        sa.Column("issued_pdf_sha256", sa.String(length=64), nullable=True),
        sa.Column("issued_by", sa.Uuid(), nullable=True),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("supersedes_report_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(status IN ('ISSUED', 'SUPERSEDED') AND issued_at IS NOT "
            "NULL AND issued_by IS NOT NULL AND snapshot_id IS NOT NULL "
            "AND issued_docx_storage_key IS NOT NULL AND "
            "issued_pdf_storage_key IS NOT NULL AND issued_docx_sha256 "
            "IS NOT NULL AND issued_pdf_sha256 IS NOT NULL) OR (status "
            "NOT IN ('ISSUED', 'SUPERSEDED') AND issued_at IS NULL AND "
            "issued_by IS NULL AND issued_docx_storage_key IS NULL AND "
            "issued_pdf_storage_key IS NULL AND issued_docx_sha256 IS "
            "NULL AND issued_pdf_sha256 IS NULL)",
            name=op.f("ck_reports_issuance_consistent"),
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'GENERATING', 'PENDING_ISSUE', "
            "'ISSUED', 'SUPERSEDED', 'CANCELLED')",
            name=op.f("ck_reports_status_valid"),
        ),
        sa.CheckConstraint(
            "form_revision >= 1",
            name=op.f("ck_reports_form_revision_positive"),
        ),
        sa.CheckConstraint(
            "revision >= 1", name=op.f("ck_reports_revision_positive")
        ),
        sa.ForeignKeyConstraint(
            ["snapshot_id", "id"],
            ["report_snapshots.id", "report_snapshots.report_id"],
            name="fk_reports_owned_snapshot",
            use_alter=True,
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_reports_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["issued_by"],
            ["users.id"],
            name=op.f("fk_reports_issued_by_users"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_reports_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["series_id", "project_id"],
            ["report_series.id", "report_series.project_id"],
            name=op.f("fk_reports_series_id_report_series"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["supersedes_report_id", "series_id"],
            ["reports.id", "reports.series_id"],
            name="fk_reports_predecessor_series",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["template_version_id"],
            ["report_template_versions.id"],
            name=op.f(
                "fk_reports_template_version_id_report_template_versions"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_reports_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reports")),
        sa.UniqueConstraint("id", "series_id", name=op.f("uq_reports_id")),
        sa.UniqueConstraint(
            "issued_docx_storage_key",
            name=op.f("uq_reports_issued_docx_storage_key"),
        ),
        sa.UniqueConstraint(
            "issued_pdf_storage_key",
            name=op.f("uq_reports_issued_pdf_storage_key"),
        ),
        sa.UniqueConstraint(
            "preview_docx_storage_key",
            name=op.f("uq_reports_preview_docx_storage_key"),
        ),
        sa.UniqueConstraint(
            "preview_pdf_storage_key",
            name=op.f("uq_reports_preview_pdf_storage_key"),
        ),
        sa.UniqueConstraint(
            "series_id", "revision", name=op.f("uq_reports_series_id")
        ),
    )
    with op.batch_alter_table("reports", schema=None) as batch_op:
        batch_op.create_index(
            "ix_reports_project_id", ["project_id"], unique=False
        )
        batch_op.create_index(
            "uq_reports_current_issued",
            ["series_id"],
            unique=True,
            sqlite_where=sa.text("status = 'ISSUED'"),
            postgresql_where=sa.text("status = 'ISSUED'"),
        )

    op.create_table(
        "report_company_role_mappings",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("role_key", sa.String(length=100), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=True),
        sa.Column(
            "field_overrides_json", sa.JSON(none_as_null=True), nullable=False
        ),
        sa.Column("source_revision", sa.String(length=100), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["company_id"],
            ["companies.id"],
            name=op.f("fk_report_company_role_mappings_company_id_companies"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_company_role_mappings_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["reports.id"],
            name=op.f("fk_report_company_role_mappings_report_id_reports"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_company_role_mappings_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_report_company_role_mappings")
        ),
        sa.UniqueConstraint(
            "report_id",
            "role_key",
            name=op.f("uq_report_company_role_mappings_report_id"),
        ),
    )
    op.create_table(
        "report_selections",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("source_record_id", sa.Uuid(), nullable=False),
        sa.Column("selection_type", sa.String(length=32), nullable=False),
        sa.Column("selected", sa.Boolean(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "display_order >= 0",
            name=op.f("ck_report_selections_display_order_nonnegative"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_selections_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["reports.id"],
            name=op.f("fk_report_selections_report_id_reports"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_selections_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_selections")),
        sa.UniqueConstraint(
            "report_id",
            "source_record_id",
            "selection_type",
            name=op.f("uq_report_selections_report_id"),
        ),
    )
    op.create_table(
        "report_snapshots",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("form_revision", sa.Integer(), nullable=False),
        sa.Column(
            "source_revision_hash", sa.String(length=64), nullable=False
        ),
        sa.Column(
            "data_snapshot_json", sa.JSON(none_as_null=True), nullable=False
        ),
        sa.Column("snapshot_sha256", sa.String(length=64), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "form_revision >= 1",
            name=op.f("ck_report_snapshots_form_revision_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_snapshots_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["reports.id"],
            name=op.f("fk_report_snapshots_report_id_reports"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_snapshots_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_snapshots")),
        sa.UniqueConstraint(
            "id", "report_id", name=op.f("uq_report_snapshots_id")
        ),
        sa.UniqueConstraint(
            "report_id",
            "form_revision",
            "snapshot_sha256",
            name=op.f("uq_report_snapshots_report_id"),
        ),
    )
    op.create_table(
        "report_generation_attempts",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=100), nullable=False),
        sa.Column("snapshot_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=12), nullable=False),
        sa.Column("origin_status", sa.String(length=20), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_code", sa.String(length=100), nullable=True),
        sa.Column(
            "lease_expires_at", sa.DateTime(timezone=True), nullable=False
        ),
        sa.Column(
            "worker_heartbeat_at", sa.DateTime(timezone=True), nullable=False
        ),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(status = 'RUNNING' AND finished_at IS NULL) OR (status <> "
            "'RUNNING' AND finished_at IS NOT NULL)",
            name=op.f("ck_report_generation_attempts_completion_consistent"),
        ),
        sa.CheckConstraint(
            "status <> 'SUCCEEDED' OR snapshot_id IS NOT NULL",
            name=op.f(
                "ck_report_generation_attempts_successful_snapshot_required"
            ),
        ),
        sa.CheckConstraint(
            "origin_status IN ('DRAFT', 'PENDING_ISSUE')",
            name=op.f("ck_report_generation_attempts_origin_status_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')",
            name=op.f("ck_report_generation_attempts_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_generation_attempts_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["reports.id"],
            name=op.f("fk_report_generation_attempts_report_id_reports"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["snapshot_id", "report_id"],
            ["report_snapshots.id", "report_snapshots.report_id"],
            name=op.f(
                "fk_report_generation_attempts_snapshot_id_report_snapshots"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_generation_attempts_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_report_generation_attempts")
        ),
        sa.UniqueConstraint(
            "report_id",
            "idempotency_key",
            name=op.f("uq_report_generation_attempts_report_id"),
        ),
    )
    with op.batch_alter_table(
        "report_generation_attempts", schema=None
    ) as batch_op:
        batch_op.create_index(
            "uq_report_attempt_running",
            ["report_id"],
            unique=True,
            sqlite_where=sa.text("status = 'RUNNING'"),
            postgresql_where=sa.text("status = 'RUNNING'"),
        )

    op.create_table(
        "report_photo_references",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("evidence_id", sa.Uuid(), nullable=False),
        sa.Column("source_sha256", sa.String(length=64), nullable=True),
        sa.Column("report_storage_key", sa.String(length=500), nullable=True),
        sa.Column(
            "issued",
            sa.Boolean(),
            server_default=sa.text("(false)"),
            nullable=False,
        ),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "NOT issued OR (source_sha256 IS NOT NULL AND "
            "report_storage_key IS NOT NULL)",
            name=op.f("ck_report_photo_references_issued_copy_required"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_photo_references_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["evidence_id"],
            ["evidence.id"],
            name=op.f("fk_report_photo_references_evidence_id_evidence"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["reports.id"],
            name=op.f("fk_report_photo_references_report_id_reports"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_photo_references_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_photo_references")),
        sa.UniqueConstraint(
            "report_id",
            "evidence_id",
            name=op.f("uq_report_photo_references_report_id"),
        ),
        sa.UniqueConstraint(
            "report_storage_key",
            name=op.f("uq_report_photo_references_report_storage_key"),
        ),
    )

    # 新表在 SQLite 可直接帶前向外鍵，避免不必要的空表重建；
    # PostgreSQL 的循環外鍵則在兩端資料表建立後補上。
    if op.get_bind().dialect.name != "sqlite":
        op.create_foreign_key(
            "fk_reports_owned_snapshot",
            "reports",
            "report_snapshots",
            ["snapshot_id", "id"],
            ["id", "report_id"],
        )
        op.create_foreign_key(
            "fk_report_templates_owned_active_version",
            "report_templates",
            "report_template_versions",
            ["active_version_id", "id"],
            ["id", "template_id"],
        )


def downgrade() -> None:
    """只移除報告資料；先解循環，不觸碰來源 Project／Evidence。"""
    reports = sa.table(
        "reports",
        *[
            sa.column(name)
            for name in (
                "snapshot_id",
                "supersedes_report_id",
                "status",
                "issued_at",
                "issued_by",
                "issued_docx_storage_key",
                "issued_pdf_storage_key",
                "issued_docx_sha256",
                "issued_pdf_sha256",
            )
        ],
    )
    templates = sa.table("report_templates", sa.column("active_version_id"))
    op.drop_table("report_sequences")
    # downgrade 將移除所有報告資料，解循環時也須滿足核發一致性 CHECK。
    op.execute(
        reports.update().values(
            snapshot_id=None,
            supersedes_report_id=None,
            status="CANCELLED",
            issued_at=None,
            issued_by=None,
            issued_docx_storage_key=None,
            issued_pdf_storage_key=None,
            issued_docx_sha256=None,
            issued_pdf_sha256=None,
        )
    )
    op.execute(templates.update().values(active_version_id=None))
    # SQLite 重建父表前先清除本 migration 自己的子資料，避免 RESTRICT。
    for name in (
        "report_photo_references",
        "report_generation_attempts",
        "report_selections",
        "report_company_role_mappings",
        "report_snapshots",
        "reports",
        "report_template_versions",
    ):
        op.execute(sa.table(name).delete())
    with op.batch_alter_table("reports") as batch_op:
        batch_op.drop_constraint(
            "fk_reports_owned_snapshot", type_="foreignkey"
        )
    with op.batch_alter_table("report_templates") as batch_op:
        batch_op.drop_constraint(
            "fk_report_templates_owned_active_version", type_="foreignkey"
        )
    op.drop_table("report_photo_references")
    with op.batch_alter_table(
        "report_generation_attempts", schema=None
    ) as batch_op:
        batch_op.drop_index(
            "uq_report_attempt_running",
            sqlite_where=sa.text("status = 'RUNNING'"),
            postgresql_where=sa.text("status = 'RUNNING'"),
        )

    op.drop_table("report_generation_attempts")
    op.drop_table("report_snapshots")
    op.drop_table("report_selections")
    op.drop_table("report_company_role_mappings")
    with op.batch_alter_table("reports", schema=None) as batch_op:
        batch_op.drop_index(
            "uq_reports_current_issued",
            sqlite_where=sa.text("status = 'ISSUED'"),
            postgresql_where=sa.text("status = 'ISSUED'"),
        )
        batch_op.drop_index("ix_reports_project_id")

    op.drop_table("reports")
    op.drop_table("report_template_versions")
    with op.batch_alter_table("report_templates", schema=None) as batch_op:
        batch_op.drop_index(
            "uq_report_templates_global_name",
            sqlite_where=sa.text("project_id IS NULL"),
            postgresql_where=sa.text("project_id IS NULL"),
        )

    op.drop_table("report_templates")
    with op.batch_alter_table("report_series", schema=None) as batch_op:
        batch_op.drop_index(
            "uq_report_series_reserved_number",
            sqlite_where=sa.text("released_at IS NULL"),
            postgresql_where=sa.text("released_at IS NULL"),
        )

    op.drop_table("report_series")
