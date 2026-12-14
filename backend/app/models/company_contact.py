"""``CompanyContact`` 公司聯絡窗口（DOM-R85，#1034）。

聯絡窗口只是公司旗下的聯絡資料，不是系統帳號，不授權、也不影響
任何專案成員身分（DOM-R52）。每家公司至多一位主要窗口：部分
唯一索引在資料庫層保證，「有窗口時恰好一位主要」由 Service 層在
整批替換時保證。姓名與手機必填；職稱與 Email 選填，Email 不要求
格式，與 DOM-R80 的公司 Email 一致。
"""

import uuid

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, false, text
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase
from app.models._audit import AuditMixin
from app.models.company import InvalidProfileFieldError

CONTACT_LIMITS = {"name": 128, "title": 128, "phone": 32, "email": 254}
_REQUIRED = frozenset({"name", "phone"})


def normalize_contact_field(name: str, value: object) -> str | None:
    """去除前後空白；必填欄位空白視為缺漏，選填欄位空白轉空值。"""
    if name not in CONTACT_LIMITS or (
        value is not None and not isinstance(value, str)
    ):
        raise InvalidProfileFieldError(name)
    text_value = value.strip() if value is not None else ""
    if not text_value:
        if name in _REQUIRED:
            raise InvalidProfileFieldError(name, "required")
        return None
    if len(text_value) > CONTACT_LIMITS[name]:
        raise InvalidProfileFieldError(name, "too_long")
    return text_value


class CompanyContact(AuditMixin, TimestampedBase):
    """DOM-R85：一位公司聯絡窗口；``position`` 保存畫面順序。"""

    __tablename__ = "company_contacts"

    company_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(
        String(CONTACT_LIMITS["name"]), nullable=False
    )
    title: Mapped[str | None] = mapped_column(String(CONTACT_LIMITS["title"]))
    phone: Mapped[str] = mapped_column(
        String(CONTACT_LIMITS["phone"]), nullable=False
    )
    email: Mapped[str | None] = mapped_column(String(CONTACT_LIMITS["email"]))
    is_primary: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )

    __table_args__ = (
        Index("ix_company_contacts_company_id", "company_id"),
        # DOM-R85：每家公司至多一位主要窗口。
        Index(
            "uq_company_contacts_primary",
            "company_id",
            unique=True,
            postgresql_where=text("is_primary"),
            sqlite_where=text("is_primary = 1"),
        ),
    )

    @validates("name", "title", "phone", "email")
    def _validate(self, key: str, value: object) -> str | None:
        return normalize_contact_field(key, value)
