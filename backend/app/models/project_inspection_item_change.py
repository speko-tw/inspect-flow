"""專案查核項目修改歷程的資料模型。"""

import uuid

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin


class ProjectInspectionItemChange(AuditMixin, TimestampedBase):
    """記錄 KD-55 修訂及重查選擇，供取消 Task 恢復時判斷。"""

    __tablename__ = "project_inspection_item_changes"

    project_inspection_item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("project_inspection_items.id", ondelete="RESTRICT"),
        nullable=False,
    )
    before_revision: Mapped[int] = mapped_column(nullable=False)
    after_revision: Mapped[int] = mapped_column(nullable=False)
    reinspection_required: Mapped[bool | None] = mapped_column()
    before_data: Mapped[dict] = mapped_column(JSON, nullable=False)
    after_data: Mapped[dict] = mapped_column(JSON, nullable=False)
    __table_args__ = (
        UniqueConstraint("project_inspection_item_id", "after_revision"),
        CheckConstraint(
            "after_revision > before_revision",
            name="project_item_change_revision_increases",
        ),
    )
