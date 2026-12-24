"""報告樣板說明、移除 tombstone 與跨程序讀取租約。"""

import re

import sqlalchemy as sa

from alembic import op

revision = "d8f914a7c201"
down_revision = "c905a1e00001"
branch_labels = None
depends_on = None
MAY_CHANGE_ROWS = [
    {
        "table": "report_templates",
        "reason": "精確辨識舊內建 R2 名稱、轉為繁中並保留改名後穩定旗標",
    },
    {
        "table": "report_template_versions",
        "reason": "舊內建樣板的既有版本標為系統出貨，供升級後換用新版面",
    },
]


def upgrade() -> None:
    """新增可空描述相容舊列，與樣板生命週期欄位及租約表。"""
    op.add_column(
        "report_templates",
        sa.Column(
            "description",
            sa.String(2000),
            server_default="",
            nullable=False,
        ),
    )
    op.add_column(
        "report_templates",
        sa.Column(
            "is_builtin",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    # 空值代表管理者沒有自選版本，內建樣板跟著系統出貨的最新版面。
    op.add_column(
        "report_templates",
        sa.Column("version_chosen_at", sa.DateTime(timezone=True)),
    )
    op.add_column(
        "report_templates",
        sa.Column(
            "metadata_revision",
            sa.Integer(),
            server_default="1",
            nullable=False,
        ),
    )
    op.add_column(
        "report_template_versions",
        sa.Column(
            "is_system",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column(
        "report_template_versions",
        sa.Column(
            "change_note",
            sa.String(500),
            server_default="",
            nullable=False,
        ),
    )
    op.add_column(
        "reports", sa.Column("replaced_template_version", sa.Integer())
    )
    bind = op.get_bind()
    templates = sa.table(
        "report_templates",
        sa.column("id", sa.Uuid()),
        sa.column("project_id", sa.Uuid()),
        sa.column("name", sa.String()),
        sa.column("is_builtin", sa.Boolean()),
    )
    versions = sa.table(
        "report_template_versions",
        sa.column("template_id", sa.Uuid()),
        sa.column("is_system", sa.Boolean()),
    )
    old_name = "InspectFlow R2 demonstration"
    suffix_pattern = re.compile(
        rf"{re.escape(old_name)} \(built-in ([2-9]|[1-9][0-9]+)\)"
    )
    rows = bind.execute(
        sa.select(templates.c.id, templates.c.name).where(
            templates.c.project_id.is_(None)
        )
    ).all()
    legacy = []
    for row in rows:
        match = suffix_pattern.fullmatch(row.name)
        if row.name == old_name:
            legacy.append((row.id, 1))
        elif match is not None:
            legacy.append((row.id, int(match.group(1))))
    legacy_ids = {row_id for row_id, _ in legacy}
    occupied = {row.name for row in rows if row.id not in legacy_ids}
    reserved = {
        (
            "通用自主檢查表"
            if number == 1
            else f"通用自主檢查表（系統內建 {number}）"
        )
        for _, number in legacy
    }
    for row_id, number in sorted(legacy, key=lambda item: item[1]):
        desired = (
            "通用自主檢查表"
            if number == 1
            else f"通用自主檢查表（系統內建 {number}）"
        )
        if desired in occupied:
            suffix = 2
            while (
                f"通用自主檢查表（系統內建 {suffix}）" in occupied
                or f"通用自主檢查表（系統內建 {suffix}）" in reserved
            ):
                suffix += 1
            desired = f"通用自主檢查表（系統內建 {suffix}）"
        bind.execute(
            templates.update()
            .where(templates.c.id == row_id)
            .values(is_builtin=True, name=desired)
        )
        # 本版以前沒有上傳入口，舊內建樣板底下的版本都是系統建立的。
        bind.execute(
            versions.update()
            .where(versions.c.template_id == row_id)
            .values(is_system=True)
        )
        occupied.add(desired)
    op.add_column(
        "report_template_versions",
        sa.Column("removed_at", sa.DateTime(timezone=True)),
    )
    op.add_column(
        "report_template_versions", sa.Column("upload_request_id", sa.Uuid())
    )
    op.add_column(
        "report_template_versions", sa.Column("content_sha256", sa.String(64))
    )
    op.create_index(
        "uq_report_template_versions_upload_request",
        "report_template_versions",
        ["template_id", "upload_request_id"],
        unique=True,
    )
    op.create_table(
        "report_template_leases",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("version_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["version_id"], ["report_template_versions.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_report_template_leases_version_id",
        "report_template_leases",
        ["version_id"],
    )


def downgrade() -> None:
    """開發回退；正式環境依備份還原。"""
    op.drop_column("reports", "replaced_template_version")
    op.drop_index(
        "ix_report_template_leases_version_id",
        table_name="report_template_leases",
    )
    op.drop_table("report_template_leases")
    op.drop_index(
        "uq_report_template_versions_upload_request",
        table_name="report_template_versions",
    )
    op.drop_column("report_template_versions", "change_note")
    op.drop_column("report_template_versions", "is_system")
    op.drop_column("report_template_versions", "upload_request_id")
    op.drop_column("report_template_versions", "content_sha256")
    op.drop_column("report_template_versions", "removed_at")
    op.drop_column("report_templates", "metadata_revision")
    op.drop_column("report_templates", "version_chosen_at")
    op.drop_column("report_templates", "description")
    op.drop_column("report_templates", "is_builtin")
