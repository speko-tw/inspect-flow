"""專案分區（IP-R10）的資料模型；名稱於同專案內不重複。"""

import uuid

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin
from app.models._bounded_string import BoundedString


def _check_zone_name(value: str) -> None:
    if len(value) > 128:
        raise ValueError("ProjectZone.name must be at most 128 characters")


class ProjectZone(AuditMixin, TimestampedBase):
    """依 IP-R10 表示專案分區，名稱於同專案內不重複。"""

    __tablename__ = "project_zones"

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(
        BoundedString(128, _check_zone_name), nullable=False
    )
    name_key: Mapped[str] = mapped_column(String(512), nullable=False)
    __table_args__ = (
        UniqueConstraint(
            "project_id", "id", name="uq_project_zones_project_id_id"
        ),
        UniqueConstraint(
            "project_id", "name_key", name="uq_project_zones_project_name"
        ),
        CheckConstraint("name <> ''", name="project_zone_name_nonempty"),
    )

    @validates("name")
    def validate_name(self, key: str, value: str) -> str:
        """拒絕空白或過長分區名稱，並維持同專案名稱鍵一致。"""
        normalized = value.strip()
        if not normalized or len(normalized) > 128:
            raise ValueError("ProjectZone.name must contain 1-128 characters")
        self.name_key = normalized.casefold()
        return normalized
