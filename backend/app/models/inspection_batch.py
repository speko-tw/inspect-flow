"""查驗單批次標籤；批次不承載計畫或狀態（SHT-R10）。"""

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin


class InspectionBatch(AuditMixin, TimestampedBase):
    """同專案內以正規化名稱識別的開單批次標籤。"""

    __tablename__ = "inspection_batches"

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    name_key: Mapped[str] = mapped_column(String(256), nullable=False)
    __table_args__ = (
        UniqueConstraint("project_id", "id", name="uq_batch_project_id"),
        UniqueConstraint(
            "project_id", "name_key", name="uq_batch_project_name_key"
        ),
        CheckConstraint(
            "length(trim(name)) BETWEEN 1 AND 64", name="batch_name_valid"
        ),
    )

    @validates("name")
    def validate_name(self, key: str, value: str) -> str:
        """維持顯示名稱與同名判定使用相同正規化。"""
        value = value.strip()
        if not value or len(value) > 64:
            raise ValueError("批次名稱需為 1～64 字")
        self.name_key = value.casefold()
        return value
