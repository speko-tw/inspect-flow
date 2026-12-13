"""DOM-R48、R85～R87：公司的廠商基本資料、聯絡窗口與工項類別。

所有寫入都在呼叫端的交易內完成，並以 ``flush`` 讓唯一性衝突在
同一個呼叫內浮現（由 API 層轉成欄位錯誤）。必填檢查不在這裡強制
寫入：DOM-R48 規定只有公司被加入專案作為廠商時才檢查，因此本模組
只提供可重用的 :func:`check_vendor_requirements`，第二階段的
「加入專案廠商」入口呼叫它即可。
"""

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Company, CompanyContact, CompanyWorkCategory
from app.models.company import (
    VENDOR_LIMITS,
    InvalidProfileFieldError,
    normalize_profile_field,
)
from app.models.company_contact import normalize_contact_field
from app.models.work_category import WorkCategory
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator

# 加入專案作為廠商時必填的欄位（DOM-R48）；值是 API 欄位路徑。
VENDOR_REQUIRED_FIELDS = (
    "/report_name",
    "/vendor_code",
    "/work_category_ids",
    "/contacts",
)


class VendorRequirementsError(Exception):
    """公司尚未補齊作為廠商所需的資料；``missing`` 是欄位路徑。"""

    def __init__(self, missing: list[str]) -> None:
        super().__init__(", ".join(missing))
        self.missing = missing


@dataclass(frozen=True)
class ContactInput:
    """整批替換聯絡窗口時的一筆輸入；沒有 ``id`` 代表新增。"""

    name: str | None
    phone: str | None
    title: str | None = None
    email: str | None = None
    is_primary: bool = False
    id: UUID | None = None


def update_vendor_profile(
    session: Session, company: Company, values: dict[str, str | None]
) -> Company:
    """更新廠商代碼、ERP 廠商代號與備註；先驗證全部欄位再寫入。"""
    clean = {
        name: normalize_profile_field(name, value)
        for name, value in values.items()
        if name in VENDOR_LIMITS
    }
    changed = {
        name: value
        for name, value in clean.items()
        if getattr(company, name) != value
    }
    if not changed:
        return company
    before = {name: getattr(company, name) for name in changed}
    for name, value in changed.items():
        setattr(company, name, value)
    company.updated_by = get_current_operator(session).id
    record_audit_event(
        session,
        "company.vendor_profile_updated",
        entity_id=company.id,
        before=before,
        after=changed,
    )
    # 立即 flush，廠商代碼重複才會在這個呼叫內被資料庫擋下。
    session.flush()
    return company


def list_company_work_categories(
    session: Session, company: Company
) -> list[WorkCategory]:
    """公司目前的工項類別，依排序、代碼排列。"""
    return list(
        session.scalars(
            select(WorkCategory)
            .join(
                CompanyWorkCategory,
                CompanyWorkCategory.work_category_id == WorkCategory.id,
            )
            .where(CompanyWorkCategory.company_id == company.id)
            .order_by(
                WorkCategory.sort_order.is_(None),
                WorkCategory.sort_order,
                WorkCategory.code,
            )
        )
    )


def set_company_work_categories(
    session: Session, company: Company, category_ids: Sequence[UUID]
) -> list[WorkCategory]:
    """以完整集合取代公司的工項類別；未知或重複的 id 視為欄位錯誤。"""
    unique_ids = list(dict.fromkeys(category_ids))
    if len(unique_ids) != len(category_ids):
        raise InvalidProfileFieldError("work_category_ids", "duplicate")
    found = {
        category.id: category
        for category in session.scalars(
            select(WorkCategory).where(WorkCategory.id.in_(unique_ids))
        )
    }
    if found.keys() != set(unique_ids):
        raise InvalidProfileFieldError("work_category_ids")
    current = list_company_work_categories(session, company)
    if {item.id for item in current} == set(unique_ids):
        return current
    for link in session.scalars(
        select(CompanyWorkCategory).where(
            CompanyWorkCategory.company_id == company.id
        )
    ):
        if link.work_category_id not in found:
            session.delete(link)
    existing = {item.id for item in current}
    for category_id in unique_ids:
        if category_id not in existing:
            session.add(
                CompanyWorkCategory(
                    company_id=company.id, work_category_id=category_id
                )
            )
    company.updated_by = get_current_operator(session).id
    record_audit_event(
        session,
        "company.work_categories_updated",
        entity_id=company.id,
        before={"work_category_codes": [item.code for item in current]},
        after={"work_category_codes": [item.code for item in found.values()]},
    )
    session.flush()
    session.expire(company)
    return list_company_work_categories(session, company)


def list_contacts(session: Session, company: Company) -> list[CompanyContact]:
    """公司的聯絡窗口，依畫面順序排列。"""
    return list(
        session.scalars(
            select(CompanyContact)
            .where(CompanyContact.company_id == company.id)
            .order_by(CompanyContact.position, CompanyContact.id)
        )
    )


def mask_phone(value: str) -> str:
    """稽核用遮罩：只留最後三碼，其餘以 ``*`` 取代。"""
    return "*" * max(len(value) - 3, 0) + value[-3:]


def mask_email(value: str) -> str:
    """稽核用遮罩：只留第一個字元與網域。"""
    local, at, domain = value.partition("@")
    return f"{local[:1]}***{at}{domain}"


@dataclass(frozen=True)
class _Row:
    """驗證與去空白後的一位窗口，姓名與手機必為非空字串。"""

    name: str
    title: str | None
    phone: str
    email: str | None
    is_primary: bool = False
    id: UUID | None = None


def _masked(row: _Row) -> tuple[str, str | None]:
    return mask_phone(row.phone), mask_email(row.email) if row.email else None


def _audit_line(
    row: _Row, *, order: int, primary: bool, marker: str = ""
) -> str:
    """一位窗口的稽核文字；手機與 Email 是個資，只記遮罩後的值。"""
    # 窗口順序是保存的資料（畫面依序顯示），只換順序也要留下紀錄。
    parts = [
        f"第{order}位",
        row.name,
        row.title or "",
        "手機 " + mask_phone(row.phone),
    ]
    if row.email:
        parts.append("Email " + mask_email(row.email))
    if primary:
        parts.append("主要窗口")
    if marker:
        parts.append(marker)
    return "｜".join(parts)


def _clean_rows(
    items: Sequence[ContactInput], known_ids: set[UUID]
) -> list[_Row]:
    """逐列驗證；錯誤以 ``contacts/<索引>/<欄位>`` 指到出錯那一列。"""
    rows: list[_Row] = []
    for index, item in enumerate(items):
        try:
            name = normalize_contact_field("name", item.name)
            phone = normalize_contact_field("phone", item.phone)
            title = normalize_contact_field("title", item.title)
            email = normalize_contact_field("email", item.email)
        except InvalidProfileFieldError as exc:
            raise InvalidProfileFieldError(
                f"contacts/{index}/{exc.field}", exc.code
            ) from exc
        if item.id is not None and item.id not in known_ids:
            raise InvalidProfileFieldError(f"contacts/{index}/id")
        assert name is not None and phone is not None
        rows.append(_Row(name, title, phone, email, item.is_primary, item.id))
    return rows


def replace_contacts(
    session: Session, company: Company, items: Sequence[ContactInput]
) -> list[CompanyContact]:
    """以完整清單取代公司的聯絡窗口（DOM-R85）。

    有窗口時必須恰好一位主要窗口；只有一位時自動為主要窗口。任何
    欄位錯誤以 ``contacts/<索引>/<欄位>`` 指到出錯的那一列。
    """
    existing = {
        contact.id: contact for contact in list_contacts(session, company)
    }
    rows = _clean_rows(items, set(existing))
    ids = [row.id for row in rows if row.id is not None]
    if len(set(ids)) != len(ids):
        raise InvalidProfileFieldError("contacts", "duplicate")
    primaries = {index for index, row in enumerate(rows) if row.is_primary}
    if len(rows) == 1:
        primaries = {0}
    if rows and len(primaries) != 1:
        raise InvalidProfileFieldError(
            "contacts", "required" if not primaries else "invalid"
        )

    # 先取快照：後面的批次更新與寫入會改動這些物件。
    old = {
        contact_id: _Row(
            contact.name,
            contact.title,
            contact.phone,
            contact.email,
            contact.is_primary,
            contact_id,
        )
        for contact_id, contact in existing.items()
    }
    positions = {
        contact_id: contact.position
        for contact_id, contact in existing.items()
    }
    # 沒有出現在新清單的舊窗口標「已移除」；不帶 id 重送相同內容（刪舊建
    # 新）時，前後文字因此可以區別，且不含個資。
    before = [
        _audit_line(
            row,
            order=index,
            primary=row.is_primary,
            marker="" if contact_id in ids else "已移除",
        )
        for index, (contact_id, row) in enumerate(old.items(), start=1)
    ]
    # 有無變動以原始快照（含 id、順序與完整欄位）判斷，不看遮罩後的文字：
    # 遮罩會讓兩位只差中間碼的窗口看起來一模一樣。
    old_order = {contact_id: n for n, contact_id in enumerate(old, start=1)}
    raw_before = [
        (row.id, row.name, row.title, row.phone, row.email, row.is_primary)
        for row in old.values()
    ]
    raw_after = [
        (row.id, row.name, row.title, row.phone, row.email, n in primaries)
        for n, row in enumerate(rows)
    ]
    operator = get_current_operator(session).id
    for contact_id, contact in existing.items():
        if contact_id not in ids:
            session.delete(contact)
    session.flush()
    # 先清掉主要旗標，再依輸入設定，避免換主要窗口時撞到唯一索引。
    session.execute(
        update(CompanyContact)
        .where(CompanyContact.company_id == company.id)
        .values(is_primary=False)
    )
    after: list[str] = []
    saved: list[CompanyContact] = []
    for position, row in enumerate(rows):
        primary = position in primaries
        marker = ""
        if row.id is None:
            contact = CompanyContact(
                company_id=company.id,
                name=row.name,
                title=row.title,
                phone=row.phone,
                email=row.email,
                is_primary=primary,
                position=position,
                created_by=operator,
                updated_by=operator,
            )
            session.add(contact)
            marker = "新窗口"
        else:
            contact = existing[row.id]
            previous = old[row.id]
            hidden_changed = (previous.phone, previous.email) != (
                row.phone,
                row.email,
            )
            if hidden_changed and _masked(previous) == _masked(row):
                # 遮罩後看不出差異時，仍要讓稽核留下「有變更」的痕跡。
                marker = "聯絡方式已變更"
            if old_order[row.id] != position + 1:
                # 只標新舊位置，不帶任何個資；遮罩後文字相同的窗口互換
                # 時，這是前後紀錄唯一的差異。
                moved = f"窗口順序已調整（原第{old_order[row.id]}位）"
                marker = f"{marker}｜{moved}" if marker else moved
            if (
                (previous.name, previous.title, previous.is_primary)
                != (row.name, row.title, primary)
                or hidden_changed
                or positions[row.id] != position
            ):
                contact.updated_by = operator
            contact.name = row.name
            contact.title = row.title
            contact.phone = row.phone
            contact.email = row.email
            contact.is_primary = primary
            contact.position = position
        saved.append(contact)
        after.append(
            _audit_line(
                row, order=position + 1, primary=primary, marker=marker
            )
        )
    session.flush()
    if raw_before != raw_after:
        if sorted(before) == sorted(after):
            # 保險：任何遮罩碰撞都不能讓稽核因「前後相同」而拋錯，原始資料
            # 既然有變，一律補上可區別的標記。
            after = [f"{line}｜窗口資料已調整" for line in after]
        company.updated_by = operator
        record_audit_event(
            session,
            "company.contacts_updated",
            entity_id=company.id,
            before={"contacts": before},
            after={"contacts": after},
        )
        session.flush()
    return saved


def check_vendor_requirements(session: Session, company: Company) -> list[str]:
    """回傳公司作為廠商時尚缺的欄位路徑；空清單代表可加入專案。

    DOM-R48：簡稱、全名、廠商代碼、至少一個工項類別、至少一位聯絡
    窗口（姓名與手機必填、恰好一位主要）。第二階段加入專案廠商的
    入口須呼叫本函式，有缺漏時拒絕（:class:`VendorRequirementsError`）。
    """
    missing: list[str] = []
    if not company.report_name:
        missing.append("/report_name")
    if not company.vendor_code:
        missing.append("/vendor_code")
    if not list_company_work_categories(session, company):
        missing.append("/work_category_ids")
    contacts = list_contacts(session, company)
    if not contacts or sum(1 for c in contacts if c.is_primary) != 1:
        missing.append("/contacts")
    return missing


def require_vendor_ready(session: Session, company: Company) -> None:
    """有缺漏就拋出 :class:`VendorRequirementsError`，供加入專案使用。"""
    missing = check_vendor_requirements(session, company)
    if missing:
        raise VendorRequirementsError(missing)


def find_tax_id_duplicates(
    session: Session, company: Company
) -> list[Company]:
    """同統一編號的其他公司；只供提示，不阻擋儲存（DOM-R80）。"""
    if not company.tax_id:
        return []
    return list(
        session.scalars(
            select(Company)
            .where(Company.tax_id == company.tax_id, Company.id != company.id)
            .order_by(Company.name)
        )
    )
