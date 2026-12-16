"""CMV-R13：保存完成任務的不符合結果複查歷史。"""

from uuid import UUID

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin


class ResultFollowUp(AuditMixin, TimestampedBase):
    """每筆複查只新增，最新紀錄決定該結果的改善狀態。"""

    __tablename__ = "result_follow_ups"

    project_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    task_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    result_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("inspection_results.id", ondelete="RESTRICT"),
        nullable=False,
    )
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    note: Mapped[str] = mapped_column(String(1000), nullable=False)
    created_by_snapshot: Mapped[dict] = mapped_column(
        JSON(none_as_null=True), nullable=False
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "outcome IN ('IMPROVED', 'NOT_IMPROVED')",
            name="outcome_valid",
        ),
        CheckConstraint(
            "length(trim(note)) > 0 AND length(note) <= 1000",
            name="note_valid",
        ),
        Index(
            "ix_result_follow_ups_result_created", "result_id", "created_at"
        ),
        Index("ix_result_follow_ups_task_result", "task_id", "result_id"),
    )
