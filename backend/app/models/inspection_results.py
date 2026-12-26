"""CMV-R05、R22：結果保留作答依據、實測原文與寫入當下身分。"""

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase, UTCDateTime
from app.models._audit import AuditMixin


class InspectionResult(AuditMixin, TimestampedBase):
    """依 CMV-R05 保存項次結果；作廢列保留，不能占用有效結果名額。"""

    __tablename__ = "inspection_results"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    task_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    task_inspection_item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, nullable=False
    )
    source_point_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    snapshot_revision: Mapped[int] = mapped_column(nullable=False)
    outcome: Mapped[str] = mapped_column(String(4), nullable=False)
    severity: Mapped[str | None] = mapped_column(String(8))
    comment: Mapped[str | None] = mapped_column(String(1000))
    na_reason: Mapped[str | None] = mapped_column(String(500))
    revision: Mapped[int] = mapped_column(
        nullable=False, default=1, server_default="1"
    )
    # KD-51、CMV-R22：沿用照片的四欄快照結構，不能依賴日後的 User 資料。
    # 顯示四欄另加內部 user_id，讓更正者不取代填寫者；舊資料不猜身分。
    filled_by_snapshot: Mapped[dict] = mapped_column(
        JSON(none_as_null=True), nullable=False
    )
    judged_by_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    na_kind: Mapped[str | None] = mapped_column(String(16))
    voided_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    void_reason: Mapped[str | None] = mapped_column(String(32))

    __table_args__ = (
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["task_inspection_item_id", "snapshot_revision"],
            [
                "task_requirement_snapshots.task_inspection_item_id",
                "task_requirement_snapshots.revision",
            ],
            name="fk_inspection_results_item_snapshot",
            ondelete="RESTRICT",
        ),
        Index(
            "uq_inspection_results_active_point",
            "task_id",
            "source_point_id",
            unique=True,
            sqlite_where=text("voided_at IS NULL"),
            postgresql_where=text("voided_at IS NULL"),
        ),
        Index("ix_inspection_results_project_id", "project_id"),
        Index(
            "ix_inspection_results_item_revision",
            "task_inspection_item_id",
            "snapshot_revision",
        ),
        CheckConstraint(
            "outcome IN ('PASS', 'FAIL', 'NA')", name="outcome_valid"
        ),
        # CMV-R02：明列 IS NOT NULL，避免 CHECK 的 NULL 語意放過缺少嚴重度。
        CheckConstraint(
            "(outcome = 'FAIL' AND severity IS NOT NULL AND "
            "severity IN ('MINOR', 'MODERATE', 'SEVERE')) OR "
            "(outcome <> 'FAIL' AND severity IS NULL)",
            name="severity_valid",
        ),
        CheckConstraint(
            "comment IS NULL OR length(comment) <= 1000",
            name="comment_length",
        ),
        CheckConstraint(
            "outcome <> 'FAIL' OR "
            "(comment IS NOT NULL AND length(trim(comment)) > 0)",
            name="failure_comment_required",
        ),
        CheckConstraint(
            "(outcome = 'NA' AND na_kind IS NOT NULL AND "
            "na_kind IN ('NONE','CANNOT_MEASURE') AND "
            "(na_kind <> 'CANNOT_MEASURE' OR (na_reason IS NOT NULL AND "
            "length(trim(na_reason)) > 0))) OR "
            "(outcome <> 'NA' AND na_reason IS NULL AND na_kind IS NULL)",
            name="na_reason_valid",
        ),
        CheckConstraint("revision >= 1", name="revision_positive"),
        CheckConstraint(
            "snapshot_revision >= 1", name="snapshot_revision_positive"
        ),
        CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR "
            "(voided_at IS NOT NULL AND void_reason IS NOT NULL AND "
            "void_reason = 'STANDARD_CHANGED')",
            name="voiding_consistent",
        ),
    )


class ResultMeasurement(AuditMixin, TimestampedBase):
    """CMV-R03：以字串保存實測精度；單位從作答時的快照複製。"""

    __tablename__ = "result_measurements"

    result_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("inspection_results.id", ondelete="RESTRICT"),
        nullable=False,
    )
    source_field_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    value: Mapped[str] = mapped_column(String(500), nullable=False)
    unit: Mapped[str | None] = mapped_column(String)
    __table_args__ = (
        UniqueConstraint("result_id", "source_field_id"),
        CheckConstraint(
            "length(value) <= 500 AND length(trim(value)) > 0",
            name="value_length",
        ),
    )
