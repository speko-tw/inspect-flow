"""查核計畫（Plan）的資料模型，守住 IP-R03 的資料約束。"""

import uuid
from datetime import date

from sqlalchemy import (
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin
from app.models._bounded_string import BoundedString


def _check_plan_name(value: str) -> None:
    if len(value) > 128:
        raise ValueError("InspectionPlan.name must be at most 128 characters")


class InspectionPlan(AuditMixin, TimestampedBase):
    """表示依 KD-56 由 Task 衍生有效狀態的查核計畫。"""

    __tablename__ = "inspection_plans"
    # 舊版 migration 的 ORM 寫入不應要求尚未存在的選填日期欄。
    __mapper_args__ = {"eager_defaults": False}

    # DOM-R83：只保存人工設定的日期；既有計畫不推算或回填。
    planned_completion_date: Mapped[date | None] = mapped_column(
        Date, server_default=text("NULL")
    )

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(
        BoundedString(128, _check_plan_name), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="DRAFT", server_default="DRAFT"
    )
    is_archived: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default="0"
    )
    __table_args__ = (
        UniqueConstraint("id", "project_id"),
        Index(
            "ix_inspection_plans_project_created_id",
            "project_id",
            "created_at",
            "id",
        ),
        CheckConstraint(
            "status IN ('DRAFT', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')",
            name="inspection_plan_status_valid",
        ),
        CheckConstraint(
            "length(trim(name)) BETWEEN 1 AND 128",
            name="inspection_plan_name_valid",
        ),
    )

    @validates("name")
    def validate_name(self, key: str, value: str) -> str:
        """拒絕空白或過長 Plan 名稱，避免繞過 API 驗證。"""
        normalized = value.strip()
        if not normalized or len(normalized) > 128:
            raise ValueError(
                "InspectionPlan.name must contain 1-128 characters"
            )
        return normalized
