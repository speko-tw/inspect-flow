"""查驗單的草稿、缺失、改善與共用冪等資料（SHT-R54、R65、R73）。"""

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


class ResultDraft(AuditMixin, TimestampedBase):
    """可跨裝置接續的未完成填寫；歷史草稿不占有效草稿名額。"""

    __tablename__ = "result_drafts"
    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    task_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    source_point_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    version: Mapped[int] = mapped_column(
        nullable=False, default=1, server_default="1"
    )
    comment: Mapped[str | None] = mapped_column(String(1000))
    outcome: Mapped[str | None] = mapped_column(String(4))
    severity: Mapped[str | None] = mapped_column(String(8))
    na_kind: Mapped[str | None] = mapped_column(String(16))
    na_reason: Mapped[str | None] = mapped_column(String(500))
    measurements: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default="[]"
    )
    saved_by: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id"), nullable=False
    )
    saved_by_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    voided_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    void_reason: Mapped[str | None] = mapped_column(String(32))
    __table_args__ = (
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        Index(
            "uq_result_drafts_active_point",
            "task_id",
            "source_point_id",
            unique=True,
            sqlite_where=text("voided_at IS NULL"),
            postgresql_where=text("voided_at IS NULL"),
        ),
        CheckConstraint("version >= 1", name="version_positive"),
        CheckConstraint(
            "outcome IS NULL OR outcome IN ('PASS','FAIL','NA')",
            name="outcome_valid",
        ),
        CheckConstraint(
            "severity IS NULL OR (outcome IS NOT NULL AND outcome = 'FAIL' "
            "AND severity IN ('MINOR','MODERATE','SEVERE'))",
            name="severity_valid",
        ),
        CheckConstraint(
            "na_kind IS NULL OR (outcome IS NOT NULL AND outcome = 'NA' "
            "AND na_kind IN ('NONE','CANNOT_MEASURE'))",
            name="na_kind_valid",
        ),
        CheckConstraint(
            "na_reason IS NULL OR (outcome IS NOT NULL AND outcome = 'NA')",
            name="na_reason_valid",
        ),
        CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR "
            "(voided_at IS NOT NULL AND void_reason IS NOT NULL AND "
            "void_reason = 'STANDARD_CHANGED')",
            name="voiding_consistent",
        ),
    )


class ResultDeficiency(AuditMixin, TimestampedBase):
    """保存不符合結果的一處缺失，嚴重度為當時快照且不可空。"""

    __tablename__ = "result_deficiencies"
    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    task_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    result_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("inspection_results.id", ondelete="RESTRICT"),
        nullable=False,
    )
    source_point_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    seq: Mapped[int] = mapped_column(nullable=False)
    place_note: Mapped[str | None] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(1000), nullable=False)
    severity: Mapped[str] = mapped_column(String(8), nullable=False)
    origin: Mapped[str] = mapped_column(String(8), nullable=False)
    created_by_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    __table_args__ = (
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint("result_id", "seq"),
        CheckConstraint("seq >= 1", name="seq_positive"),
        CheckConstraint(
            "length(trim(description)) BETWEEN 1 AND 1000",
            name="description_valid",
        ),
        CheckConstraint(
            "severity IN ('MINOR','MODERATE','SEVERE')",
            name="severity_valid",
        ),
        CheckConstraint("origin IN ('AUTO','MANUAL')", name="origin_valid"),
    )


class DeficiencyFollowUp(AuditMixin, TimestampedBase):
    """缺失處置的追加紀錄，原回應供相同冪等鍵重放。"""

    __tablename__ = "deficiency_follow_ups"
    deficiency_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("result_deficiencies.id", ondelete="RESTRICT"),
        nullable=False,
    )
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    method: Mapped[str | None] = mapped_column(String(16))
    note: Mapped[str] = mapped_column(String(1000), nullable=False)
    upload_key: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    request_fingerprint: Mapped[str] = mapped_column(
        String(64), nullable=False
    )
    response: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_by_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    __table_args__ = (
        UniqueConstraint("deficiency_id", "upload_key"),
        CheckConstraint(
            "state IN ('IMPROVING','IMPROVED')", name="state_valid"
        ),
        CheckConstraint(
            "method IS NULL OR method IN "
            "('RETURN','EXCHANGE','RECHECK','REPAIR','REWORK','RETEST','OTHER')",
            name="method_valid",
        ),
        CheckConstraint(
            "length(trim(note)) BETWEEN 1 AND 1000", name="note_valid"
        ),
    )


class IdempotencyRequest(AuditMixin, TimestampedBase):
    """依專案、操作者與用途隔離的共用冪等回應。"""

    __tablename__ = "idempotency_requests"
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    idempotency_key: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    request_fingerprint: Mapped[str] = mapped_column(
        String(64), nullable=False
    )
    response: Mapped[dict] = mapped_column(JSON, nullable=False)
    resource_group_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    undone_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    __table_args__ = (
        UniqueConstraint(
            "project_id", "created_by", "purpose", "idempotency_key"
        ),
    )
