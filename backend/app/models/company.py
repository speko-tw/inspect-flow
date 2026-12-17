"""``Company`` model (DOM-R15, DOM-R32, DOM-R48, DOM-R49, DOM-Q7,
DOM-R85).

Company shares the same common structure as ``User``/``Project``
(UUID primary key, created/updated timestamps and audit columns,
see ``AuditMixin``), plus the base business columns (DOM-R48):
``name`` and an ``is_active`` flag that defaults to enabled (DOM-Q7,
issue #127). A company has no code, kind or parent: branches
and subsidiaries with their own registration are independent
companies with no hierarchy between them.

``name`` (DOM-R49) is at most 128 characters with no format rule.
It is stored with surrounding whitespace removed (the ``@validates``
method below trims every assignment) and may not be empty after
trimming. Its uniqueness is case-insensitive and covers deactivated
companies too, while the column keeps the original casing: a
``lower(name)`` functional unique index (``ix_companies_name_lower``
below) enforces this at the database level, the same way
``ix_users_email_lower`` (``app/models/user.py``) and
``ix_roles_name_lower`` (``app/models/role.py``) do, without a
second, easy-to-desync normalized column.

The length rule (DOM-R31) lives in exactly one place --
``_check_name`` below -- and is enforced through two independent
layers (``@validates`` plus the ``BoundedString`` column type from
``app/models/_bounded_string.py``, see that module's docstring for
why) so no write path can skip it. ``_check_name`` also rejects a
value that is not already trimmed or is empty, which only a Core
statement (``@validates`` never sees those) can hand it. ``None`` is
passed through unchecked at bind time (``BoundedString`` never
checks it), but ``@validates`` calls ``validate_nullable`` first:
``name`` is ``NOT NULL``, so ``None`` is rejected with the same
``ValueError`` an invalid value gets.

Out of scope: raw SQL issued through ``text()`` bypasses the ORM
column type entirely and is not covered by DOM-R31 here.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Index,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
    func,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.db.base import TimestampedBase, UTCDateTime
from app.models._audit import AuditMixin
from app.models._bounded_string import BoundedString, validate_nullable

_NAME_MAX_LENGTH = 128


def _check_name(value: str) -> None:
    if value != value.strip() or not value:
        raise ValueError(
            "Company.name must not be empty and must not have leading "
            f"or trailing whitespace; got {value!r}"
        )
    if len(value) > _NAME_MAX_LENGTH:
        raise ValueError(
            f"Company.name must be at most {_NAME_MAX_LENGTH} "
            f"characters; got {len(value)}"
        )


# DOM-R80、R31：SQLite 不強制 VARCHAR 長度，所有 ORM 寫入共用驗證。
PROFILE_LIMITS = {
    "tax_id": 8,
    "report_name": 256,
    "report_name_en": 256,
    "address": 512,
    "phone": 64,
    "fax": 64,
    "email": 254,
    "website": 512,
}


# DOM-R48、R80：廠商基本資料（#1034）。全部選填；必填與否只在公司被
# 加入專案作為廠商時檢查（DOM-R85），不在資料層強制。
VENDOR_LIMITS = {
    "vendor_code": 32,
    "erp_vendor_code": 32,
    "remarks": 2000,
}


class InvalidProfileFieldError(ValueError):
    """攜帶可定位欄位，供 Service 與 API 保留同一驗證語意。"""

    def __init__(self, field: str, code: str = "invalid") -> None:
        super().__init__(field)
        self.field = field
        self.code = code


def normalize_profile_field(name: str, value: str | None) -> str | None:
    """先正規化再驗證；選填空白轉 null，統編不設唯一限制。"""
    limits = PROFILE_LIMITS | VENDOR_LIMITS
    if name not in limits or (
        value is not None and not isinstance(value, str)
    ):
        raise InvalidProfileFieldError(name)
    value = value.strip() or None if value is not None else None
    if value is not None and len(value) > limits[name]:
        raise InvalidProfileFieldError(name, "too_long")
    # 8 位 ASCII 數字是協調者判斷，與是否選填的負責人裁定分開。
    if (
        name == "tax_id"
        and value is not None
        and (len(value) != 8 or not value.isascii() or not value.isdecimal())
    ):
        raise InvalidProfileFieldError(name)
    return value


def _profile_type(name: str) -> BoundedString:
    def check(value: str) -> None:
        if value != normalize_profile_field(name, value):
            raise InvalidProfileFieldError(name)

    return BoundedString((PROFILE_LIMITS | VENDOR_LIMITS)[name], check)


class Company(AuditMixin, TimestampedBase):
    """DOM-R48、R80：公司基本欄位與選填報告資料，圖片經 Storage 保存。"""

    __tablename__ = "companies"

    name: Mapped[str] = mapped_column(
        BoundedString(_NAME_MAX_LENGTH, _check_name), nullable=False
    )
    # ``server_default`` (issue #127/DOM-Q7) makes an unspecified
    # value default to enabled at the database level too -- not
    # only for inserts that go through this ORM model -- matching
    # the migration's own ``server_default``.
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )

    # DOM-R75：永久退場公司仍供工程歷史及報告快照追溯。
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    has_ever_been_referenced: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # DOM-R80：報告資料皆可留空，Logo 位元組放在共用儲存區。
    report_name: Mapped[str | None] = mapped_column(
        _profile_type("report_name")
    )
    address: Mapped[str | None] = mapped_column(_profile_type("address"))
    phone: Mapped[str | None] = mapped_column(_profile_type("phone"))
    fax: Mapped[str | None] = mapped_column(_profile_type("fax"))
    email: Mapped[str | None] = mapped_column(_profile_type("email"))
    website: Mapped[str | None] = mapped_column(_profile_type("website"))
    report_name_en: Mapped[str | None] = mapped_column(
        _profile_type("report_name_en")
    )
    tax_id: Mapped[str | None] = mapped_column(_profile_type("tax_id"))
    logo_key: Mapped[UUID | None] = mapped_column(Uuid)
    logo_digest: Mapped[str | None] = mapped_column(String(64))

    # DOM-R48：廠商代碼由使用者填寫，不分大小寫全系統唯一；ERP 廠商
    # 代號與備註皆為選填（#1034）。
    vendor_code: Mapped[str | None] = mapped_column(
        _profile_type("vendor_code")
    )
    erp_vendor_code: Mapped[str | None] = mapped_column(
        _profile_type("erp_vendor_code")
    )
    remarks: Mapped[str | None] = mapped_column(_profile_type("remarks"))
    work_scope: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        CheckConstraint(
            "deleted_at IS NULL OR NOT is_active",
            name="deleted_company_inactive",
        ),
        # DOM-R49: case-insensitive uniqueness on ``name``, without
        # normalizing the stored value -- see this module's
        # docstring.
        Index("ix_companies_name_lower", func.lower(name), unique=True),
        # DOM-R48：廠商代碼同樣不分大小寫唯一；空值不互相衝突。
        Index(
            "ix_companies_vendor_code_lower",
            func.lower(vendor_code),
            unique=True,
        ),
    )

    @validates(*PROFILE_LIMITS, *VENDOR_LIMITS, "work_scope")
    def _validate_profile(self, key: str, value: str | None) -> str | None:
        if key == "work_scope":
            if value is not None and not isinstance(value, str):
                raise InvalidProfileFieldError(key)
            return value.strip() or None if value is not None else None
        return normalize_profile_field(key, value)

    @validates("name")
    def _validate_name(self, key: str, value: str | None) -> str | None:
        value = validate_nullable(self, key, value, "Company.name")
        if value is None:
            return value
        value = value.strip()
        _check_name(value)
        return value


class CompanyIdentifierReservation(TimestampedBase):
    """DOM-AC104：跨使用中與退場公司保留識別值，避免並行重用。"""

    __tablename__ = "company_identifier_reservations"

    company_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    vendor_code: Mapped[str | None] = mapped_column(String(32))
    retired_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )

    __table_args__ = (
        UniqueConstraint(
            "company_id", name="uq_company_identifier_reservations_company"
        ),
        Index(
            "ix_company_reservation_name_lower",
            func.lower(name),
            unique=True,
        ),
        Index(
            "ix_company_reservation_vendor_lower",
            func.lower(vendor_code),
            unique=True,
            postgresql_where=vendor_code.is_not(None),
            sqlite_where=vendor_code.is_not(None),
        ),
    )


# 舊名稱只供本票既有程式與測試遷移期間相容；資料表採完整 reservation 語意。
