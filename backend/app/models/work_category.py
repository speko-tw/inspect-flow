"""``WorkCategory`` 與公司工項類別連結（DOM-R86、DOM-R87，#1034）。

工項類別是 Admin 維護的獨立清單，與範本庫的工程類別
（``TemplateCategory``，TPL-R03）分開，兩者互不引用。名稱與代碼
各自不分大小寫唯一（以 ``lower()`` 函式索引保證，欄位保留輸入
原樣）；代碼為 2～8 碼英數字。公司與工項類別是多對多，連結表
刪除公司時連帶清除，刪除仍被公司使用的工項類別則被資料庫拒絕。
"""

import re
import uuid

from sqlalchemy import ForeignKey, Index, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.db.base import Base, TimestampedBase
from app.models._audit import AuditMixin
from app.models.company import InvalidProfileFieldError

WORK_CATEGORY_LIMITS = {"name": 64, "name_en": 128, "code": 8}
CODE_MIN_LENGTH = 2
_CODE_PATTERN = re.compile(r"[A-Za-z0-9]+")
SORT_ORDER_MAX = 9999


def normalize_work_category_field(
    name: str, value: object
) -> str | int | None:
    """去除前後空白後驗證；選填欄位空白轉空值，必填欄位空白視為缺漏。"""
    if name == "sort_order":
        if value is None:
            return None
        if (
            isinstance(value, bool)
            or not isinstance(value, int)
            or not 0 <= value <= SORT_ORDER_MAX
        ):
            raise InvalidProfileFieldError(name, "out_of_range")
        return value
    if name not in WORK_CATEGORY_LIMITS or (
        value is not None and not isinstance(value, str)
    ):
        raise InvalidProfileFieldError(name)
    text = value.strip() if value is not None else ""
    if not text:
        if name == "name_en":
            return None
        raise InvalidProfileFieldError(name, "required")
    if len(text) > WORK_CATEGORY_LIMITS[name]:
        raise InvalidProfileFieldError(name, "too_long")
    if name == "code":
        if not _CODE_PATTERN.fullmatch(text) or not text.isascii():
            raise InvalidProfileFieldError(name, "invalid")
        if len(text) < CODE_MIN_LENGTH:
            raise InvalidProfileFieldError(name, "too_short")
    return text


class WorkCategory(AuditMixin, TimestampedBase):
    """DOM-R86：廠商的工項類別（例如水電、空調），由 Admin 維護。"""

    __tablename__ = "work_categories"

    name: Mapped[str] = mapped_column(
        String(WORK_CATEGORY_LIMITS["name"]), nullable=False
    )
    code: Mapped[str] = mapped_column(
        String(WORK_CATEGORY_LIMITS["code"]), nullable=False
    )
    name_en: Mapped[str | None] = mapped_column(
        String(WORK_CATEGORY_LIMITS["name_en"])
    )
    sort_order: Mapped[int | None] = mapped_column(Integer)

    __table_args__ = (
        Index("ix_work_categories_name_lower", func.lower(name), unique=True),
        Index("ix_work_categories_code_lower", func.lower(code), unique=True),
    )

    @validates("name", "code", "name_en", "sort_order")
    def _validate(self, key: str, value: object) -> str | int | None:
        return normalize_work_category_field(key, value)


class CompanyWorkCategory(Base):
    """DOM-R87：公司與工項類別的多對多連結（複合主鍵，無額外欄位）。"""

    __tablename__ = "company_work_categories"

    company_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True
    )
    # 不連帶刪除：仍被公司使用的工項類別不得被刪除（DOM-R86）。
    work_category_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("work_categories.id", ondelete="RESTRICT"),
        primary_key=True,
    )
