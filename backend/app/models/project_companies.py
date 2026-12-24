"""專案相關公司的角色關係與集合修訂（DOM-R84）。"""

from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampedBase
from app.models._audit import AuditMixin

# 公司業務角色與人員四角色分立，不從 Project.company_role 猜測關係。
COMPANY_ROLE_KEYS = (
    "owner",
    "contractor",
    "supervisor",
    "designer",
    "project_manager",
)


class ProjectCompanySet(Base):
    """每案公司集合的 CAS 修訂；尚無實體列時讀取為初值零。"""

    __tablename__ = "project_company_sets"

    project_id: Mapped[UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    __table_args__ = (
        CheckConstraint("revision >= 0", name="revision_nonnegative"),
    )


class ProjectCompany(AuditMixin, TimestampedBase):
    """選填公司關係；同案同角色唯一，同公司可有多種角色。"""

    __tablename__ = "project_companies"

    project_id: Mapped[UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    role_key: Mapped[str] = mapped_column(String(32), nullable=False)
    company_id: Mapped[UUID] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    __table_args__ = (
        UniqueConstraint("project_id", "role_key"),
        CheckConstraint(
            "role_key IN ('owner', 'contractor', 'supervisor', "
            "'designer', 'project_manager')",
            name="role_key_valid",
        ),
    )
