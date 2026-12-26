"""專案分區（IP-R10）的資料模型；名稱於同專案內不重複。"""

import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    text,
    true,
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
    # 新欄位有 server_default：不要在 INSERT 後用 RETURNING 取回，否則
    # 舊結構資料庫（歷史 migration 測試）會因欄位不存在而失敗。
    __mapper_args__ = {"eager_defaults": False}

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
        CheckConstraint("kind IN ('ZONE', 'WHOLE')", name="kind_valid"),
        # SHT-R101：每個專案至多一個內建 WHOLE；由資料庫保證，不靠
        # 服務層先查再寫（併發時查了也會被穿透）。
        Index(
            "uq_project_zones_whole",
            "project_id",
            unique=True,
            sqlite_where=text("kind = 'WHOLE'"),
            postgresql_where=text("kind = 'WHOLE'"),
        ),
        Index(
            "ix_project_zones_project_id_is_active", "project_id", "is_active"
        ),
    )
    # SHT-R100：樓層由使用者填寫，不從名稱推測。
    floor: Mapped[str | None] = mapped_column(
        String(32), server_default=text("NULL")
    )
    # 新欄位一律只設 server_default（可空欄用 NULL）：ORM 對沒有預設的
    # 欄位仍會在 INSERT 帶上 NULL，歷史 migration 測試在舊結構上用 ORM
    # 寫入時就會因為欄位不存在而失敗（比照 Project.archived_at）。
    kind: Mapped[str] = mapped_column(
        String(8), nullable=False, server_default="ZONE"
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=true()
    )

    @validates("name")
    def validate_name(self, key: str, value: str) -> str:
        """拒絕空白或過長分區名稱，並維持同專案名稱鍵一致。"""
        normalized = value.strip()
        if not normalized or len(normalized) > 128:
            raise ValueError("ProjectZone.name must contain 1-128 characters")
        self.name_key = normalized.casefold()
        return normalized
