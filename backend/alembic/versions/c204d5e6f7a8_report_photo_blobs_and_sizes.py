"""建立專案範圍的報告照片 blob 與報告產物大小欄位。

Revision ID: c204d5e6f7a8
Revises: 2f1088c7d4a1
Create Date: 2026-12-15
"""

from __future__ import annotations

import re
from collections import defaultdict
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy import CheckConstraint

from alembic import op

revision = "c204d5e6f7a8"
down_revision = "2f1088c7d4a1"
branch_labels = None
depends_on = None

MAY_CHANGE_ROWS = [
    {
        "table": "reports",
        "reason": (
            "保守列入；僅新增 nullable 欄位，未回填既有列"
        ),
    },
    {
        "table": "report_photo_references",
        "reason": "將既有引用列連結到新建立的照片 blob",
    },
    {
        "table": "report_photo_blobs",
        "reason": "依既有已核發照片引用建立去重後的 blob 列",
    },
]

_SHA256 = re.compile(r"[0-9a-fA-F]{64}\Z")


def _uuid(value: object) -> UUID:
    return UUID(str(value))


def upgrade() -> None:
    op.create_table(
        "report_photo_blobs",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("storage_key", sa.Uuid(), nullable=False),
        sa.Column("byte_size", sa.BigInteger(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(sha256) = 64",
            name=op.f("ck_report_photo_blobs_sha256_length"),
        ),
        sa.CheckConstraint(
            "byte_size IS NULL OR byte_size >= 0",
            name=op.f("ck_report_photo_blobs_byte_size_nonnegative"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_report_photo_blobs_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_report_photo_blobs_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_report_photo_blobs_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_photo_blobs")),
        sa.UniqueConstraint(
            "project_id",
            "sha256",
            name=op.f("uq_report_photo_blobs_project_id"),
        ),
        sa.UniqueConstraint(
            "storage_key",
            name=op.f("uq_report_photo_blobs_storage_key"),
        ),
    )

    for name in (
        "preview_docx_byte_size",
        "preview_pdf_byte_size",
        "issued_docx_byte_size",
        "issued_pdf_byte_size",
    ):
        op.add_column(
            "reports",
            sa.Column(
                name,
                sa.BigInteger(),
                CheckConstraint(
                    f"{name} IS NULL OR {name} >= 0",
                    name=op.f(f"ck_reports_{name}_nonnegative"),
                ),
                nullable=True,
            ),
        )

    with op.batch_alter_table("report_photo_references") as batch:
        batch.drop_constraint(
            op.f("uq_report_photo_references_report_storage_key"),
            type_="unique",
        )
        batch.drop_constraint(
            op.f("ck_report_photo_references_issued_copy_required"),
            type_="check",
        )
        batch.add_column(sa.Column("blob_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key(
            op.f("fk_report_photo_references_blob_id_report_photo_blobs"),
            "report_photo_blobs",
            ["blob_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch.create_check_constraint(
            op.f("ck_report_photo_references_issued_copy_required"),
            "NOT issued OR (source_sha256 IS NOT NULL AND "
            "(blob_id IS NOT NULL OR report_storage_key IS NOT NULL))",
        )

    connection = op.get_bind()
    references = sa.table(
        "report_photo_references",
        sa.column("id", sa.Uuid()),
        sa.column("report_id", sa.Uuid()),
        sa.column("source_sha256", sa.String(64)),
        sa.column("report_storage_key", sa.String(500)),
        sa.column("issued", sa.Boolean()),
        sa.column("created_by", sa.Uuid()),
        sa.column("updated_by", sa.Uuid()),
        sa.column("blob_id", sa.Uuid()),
    )
    reports = sa.table(
        "reports",
        sa.column("id", sa.Uuid()),
        sa.column("project_id", sa.Uuid()),
    )
    blobs = sa.table(
        "report_photo_blobs",
        sa.column("id", sa.Uuid()),
        sa.column("project_id", sa.Uuid()),
        sa.column("sha256", sa.String(64)),
        sa.column("storage_key", sa.Uuid()),
        sa.column("byte_size", sa.BigInteger()),
        sa.column("created_by", sa.Uuid()),
        sa.column("updated_by", sa.Uuid()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    joined = references.join(reports, references.c.report_id == reports.c.id)
    rows = connection.execute(
        sa.select(
            references.c.id,
            references.c.source_sha256,
            references.c.report_storage_key,
            references.c.created_by,
            references.c.updated_by,
            reports.c.project_id,
        )
        .select_from(joined)
        .where(
            references.c.issued.is_(True),
            references.c.source_sha256.is_not(None),
            references.c.report_storage_key.is_not(None),
        )
        .order_by(references.c.id)
    )
    groups: dict[tuple[UUID, str], list[sa.Row]] = defaultdict(list)
    for row in rows:
        digest = str(row.source_sha256)
        if not _SHA256.fullmatch(digest):
            continue
        try:
            UUID(str(row.report_storage_key))
            project_id = _uuid(row.project_id)
        except (ValueError, TypeError, AttributeError):
            continue
        groups[(project_id, digest.lower())].append(row)

    for (project_id, digest), group in groups.items():
        eligible = [
            row
            for row in group
            if _SHA256.fullmatch(str(row.source_sha256))
            and UUID(str(row.report_storage_key))
        ]
        if not eligible:
            continue
        canonical_key = min(
            (UUID(str(row.report_storage_key)) for row in eligible),
            key=str,
        )
        blob_id = uuid4()
        first = eligible[0]
        connection.execute(
            blobs.insert().values(
                id=blob_id,
                project_id=project_id,
                sha256=digest,
                storage_key=canonical_key,
                byte_size=None,
                created_by=_uuid(first.created_by),
                updated_by=_uuid(first.updated_by),
                created_at=sa.func.current_timestamp(),
                updated_at=sa.func.current_timestamp(),
            )
        )
        connection.execute(
            references.update()
            .where(references.c.id.in_([row.id for row in eligible]))
            .values(blob_id=blob_id)
        )


def downgrade() -> None:
    connection = op.get_bind()
    references = sa.table(
        "report_photo_references",
        sa.column("id", sa.Uuid()),
        sa.column("report_storage_key", sa.String(500)),
        sa.column("blob_id", sa.Uuid()),
    )
    blobs = sa.table(
        "report_photo_blobs",
        sa.column("id", sa.Uuid()),
        sa.column("storage_key", sa.Uuid()),
    )
    effective_keys = connection.execute(
        sa.select(
            references.c.report_storage_key, blobs.c.storage_key
        ).select_from(
            references.outerjoin(blobs, references.c.blob_id == blobs.c.id)
        )
    )
    key_counts: dict[str, int] = defaultdict(int)
    for legacy_key, blob_key in effective_keys:
        raw_key = legacy_key if legacy_key is not None else blob_key
        if raw_key is None:
            continue
        try:
            normalized_key = str(UUID(str(raw_key)))
        except (ValueError, TypeError, AttributeError):
            normalized_key = str(raw_key)
        key_counts[normalized_key] += 1
    shared_keys = any(count > 1 for count in key_counts.values())
    unreferenced_blobs = connection.scalar(
        sa.select(sa.func.count())
        .select_from(blobs)
        .where(
            ~sa.exists(sa.select(1).where(references.c.blob_id == blobs.c.id))
        )
    )
    if shared_keys or unreferenced_blobs:
        raise RuntimeError(
            "cannot downgrade shared or unreferenced report photo blobs "
            "without restoring one physical UUID copy per reference"
        )

    missing_keys = connection.execute(
        sa.select(references.c.id, blobs.c.storage_key)
        .select_from(
            references.join(blobs, references.c.blob_id == blobs.c.id)
        )
        .where(
            references.c.blob_id.is_not(None),
            references.c.report_storage_key.is_(None),
        )
    )
    for reference_id, storage_key in missing_keys:
        connection.execute(
            references.update()
            .where(references.c.id == reference_id)
            .values(report_storage_key=str(storage_key))
        )

    with op.batch_alter_table("report_photo_references") as batch:
        batch.drop_constraint(
            op.f("ck_report_photo_references_issued_copy_required"),
            type_="check",
        )
        batch.drop_constraint(
            op.f("fk_report_photo_references_blob_id_report_photo_blobs"),
            type_="foreignkey",
        )
        batch.drop_column("blob_id")
        batch.create_check_constraint(
            op.f("ck_report_photo_references_issued_copy_required"),
            "NOT issued OR (source_sha256 IS NOT NULL "
            "AND report_storage_key IS NOT NULL)",
        )
        batch.create_unique_constraint(
            op.f("uq_report_photo_references_report_storage_key"),
            ["report_storage_key"],
        )

    for name in (
        "preview_docx_byte_size",
        "preview_pdf_byte_size",
        "issued_docx_byte_size",
        "issued_pdf_byte_size",
    ):
        op.drop_column("reports", name)
    op.drop_table("report_photo_blobs")
