"""CMV-R11：完成後更正的獨立歷史，保留更正當下身分。"""

from uuid import UUID

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin


class TaskCorrection(AuditMixin, TimestampedBase):
    """CMV-R11、R22：歷史只增不改；照片只記雜湊與大小，不記儲存鍵。"""

    __tablename__ = "task_corrections"

    project_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    task_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    target_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    before: Mapped[dict] = mapped_column(JSON, nullable=False)
    after: Mapped[dict] = mapped_column(JSON, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(200))
    corrected_by_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    is_original_inspector: Mapped[bool] = mapped_column(nullable=False)
    # FEV-R07：取代請求的重放屬原更正，不新增歷史或稽核事件。
    upload_key: Mapped[UUID | None] = mapped_column(Uuid)
    request_fingerprint: Mapped[str | None] = mapped_column(String(64))
    response: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))

    __table_args__ = (
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint("task_id", "upload_key"),
        Index("ix_task_corrections_task_created", "task_id", "created_at"),
        CheckConstraint(
            "target_type IN ('RESULT', 'PHOTO_CAPTION', "
            "'PHOTO_FIELD_VERSION', 'TASK_META')",
            name="target_type_valid",
        ),
        CheckConstraint(
            "target_type NOT IN ('PHOTO_FIELD_VERSION','TASK_META') OR "
            "reason IS NOT NULL",
            name="replacement_reason_required",
        ),
        CheckConstraint(
            "reason IS NULL OR (length(trim(reason)) > 0 "
            "AND length(reason) <= 200)",
            name="reason_length",
        ),
    )
