"""DOM-R86：工項類別的新增、修改與刪除（Admin 維護）。

和 ``Company`` 一樣，寫入都走這裡才會填建立與修改紀錄並寫稽核。
唯一性衝突由資料庫的 ``lower()`` 函式索引保證，``flush`` 讓衝突在
呼叫內浮現。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CompanyWorkCategory
from app.models.company import InvalidProfileFieldError
from app.models.work_category import (
    WorkCategory,
    normalize_work_category_field,
)
from app.services import UNSET, _Unset
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator

_FIELDS = ("name", "code", "name_en", "sort_order")


class WorkCategoryInUseError(Exception):
    """工項類別仍被公司使用，不得刪除。"""


def _snapshot(category: WorkCategory) -> dict[str, object]:
    return {field: getattr(category, field) for field in _FIELDS}


def create_work_category(
    session: Session,
    *,
    name: str,
    code: str,
    name_en: str | None = None,
    sort_order: int | None = None,
) -> WorkCategory:
    """新增工項類別；欄位不合法拋 ``InvalidProfileFieldError``。"""
    values = {
        "name": name,
        "code": code,
        "name_en": name_en,
        "sort_order": sort_order,
    }
    clean = {k: normalize_work_category_field(k, v) for k, v in values.items()}
    operator = get_current_operator(session).id
    category = WorkCategory(**clean, created_by=operator, updated_by=operator)
    session.add(category)
    session.flush()
    record_audit_event(
        session,
        "work_category.created",
        entity_id=category.id,
        before=None,
        after=_snapshot(category),
    )
    return category


def update_work_category(
    session: Session,
    category: WorkCategory,
    *,
    name: str | _Unset = UNSET,
    code: str | _Unset = UNSET,
    name_en: str | None | _Unset = UNSET,
    sort_order: int | None | _Unset = UNSET,
) -> WorkCategory:
    """只更新有傳入的欄位；沒有實際變動就不寫稽核。"""
    given = {
        "name": name,
        "code": code,
        "name_en": name_en,
        "sort_order": sort_order,
    }
    clean = {
        k: normalize_work_category_field(k, v)
        for k, v in given.items()
        if v is not UNSET
    }
    changed = {k: v for k, v in clean.items() if getattr(category, k) != v}
    if not changed:
        return category
    before = {k: getattr(category, k) for k in changed}
    for field, value in changed.items():
        setattr(category, field, value)
    category.updated_by = get_current_operator(session).id
    session.flush()
    record_audit_event(
        session,
        "work_category.updated",
        entity_id=category.id,
        before=before,
        after=changed,
    )
    return category


def delete_work_category(session: Session, category: WorkCategory) -> None:
    """刪除未被任何公司使用的工項類別，否則拋 ``WorkCategoryInUseError``。"""
    used = session.scalar(
        select(CompanyWorkCategory.company_id)
        .where(CompanyWorkCategory.work_category_id == category.id)
        .limit(1)
    )
    if used is not None:
        raise WorkCategoryInUseError
    before = _snapshot(category)
    session.delete(category)
    session.flush()
    record_audit_event(
        session,
        "work_category.deleted",
        entity_id=category.id,
        before=before,
        after=None,
    )


__all__ = [
    "InvalidProfileFieldError",
    "WorkCategoryInUseError",
    "create_work_category",
    "delete_work_category",
    "update_work_category",
]
