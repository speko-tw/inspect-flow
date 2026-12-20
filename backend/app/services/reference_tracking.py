"""跨 ORM 寫入記錄人員與公司的歷史引用狀態。"""

from collections.abc import Mapping

from sqlalchemy import Table, event, inspect
from sqlalchemy.orm import Session

from app.models import AuditLog, Company, InspectionTask, User

_TARGET_MODELS = {"users": User, "companies": Company}
_IGNORED_USER_REFERENCES = {
    "auth_sessions",
    "user_passwords",
    "login_counters",
    "login_failures",
}
_REFERENCE_TARGETS_INFO_KEY = "historical_reference_targets"


def _referenced_ids(
    state,
    attribute_name: str,
    *,
    include_current: bool,
) -> set[object]:
    """取得本次寫入前後的 FK 值，讓移除關係也留下歷史旗標。"""
    attribute = state.attrs.get(attribute_name)
    if attribute is None:
        return set()
    history = attribute.history
    values = set(history.deleted) | set(history.added)
    if include_current:
        value = state.dict.get(attribute_name)
        if value is not None:
            values.add(value)
    values.discard(None)
    return values


def _retain_reference_target(
    session: Session,
    model: type[User] | type[Company],
    target_id: object,
    pending: Mapping[tuple[type, object], object],
) -> None:
    """標記並強引用已解析目標，避免同次交易重複查詢後被回收。"""
    referenced = pending.get((model, target_id))
    if referenced is None:
        referenced = session.get(model, target_id)
    if not isinstance(referenced, (User, Company)):
        return
    referenced.has_ever_been_referenced = True
    retained = session.info.setdefault(_REFERENCE_TARGETS_INFO_KEY, {})
    retained[(model, target_id)] = referenced


def _clear_retained_reference_targets(session: Session, transaction) -> None:
    """只在最外層交易結束時釋放引用目標，保留巢狀回滾重試能力。"""
    if transaction.parent is None:
        session.info.pop(_REFERENCE_TARGETS_INFO_KEY, None)


def _mark_references(session: Session, _flush_context, _instances) -> None:
    """在所有 ORM flush 前維護不可回復的曾引用旗標。"""
    pending: dict[tuple[type, object], object] = {}
    for item in session.new:
        if isinstance(item, (User, Company)) and item.id is not None:
            pending[(type(item), item.id)] = item
    for item in session.new | session.dirty | session.deleted:
        if isinstance(item, AuditLog) and item.entity_type in {
            "user",
            "company",
        }:
            target = User if item.entity_type == "user" else Company
            _retain_reference_target(session, target, item.entity_id, pending)
        if isinstance(item, InspectionTask):
            referenced_id = item.actual_inspector_user_id
            if referenced_id is not None:
                _retain_reference_target(session, User, referenced_id, pending)
        state = inspect(item)
        source_table = state.mapper.local_table
        if not isinstance(source_table, Table):
            continue
        for column in state.mapper.columns:
            target = next(
                (
                    foreign_key.column.table.name
                    for foreign_key in column.foreign_keys
                    if foreign_key.column.table.name in _TARGET_MODELS
                    and foreign_key.column.name == "id"
                ),
                None,
            )
            if target is None:
                continue
            if (
                target == "users"
                and source_table.name in _IGNORED_USER_REFERENCES
            ):
                continue
            # CompanyContact 是可清除的公司個資，不算工程歷史引用。
            if (
                target == "companies"
                and source_table.name == "company_contacts"
            ):
                continue
            history = state.attrs[column.key].history
            include_current = (
                item in session.new
                or item in session.deleted
                or history.has_changes()
            )
            for value in _referenced_ids(
                state, column.key, include_current=include_current
            ):
                model = _TARGET_MODELS[target]
                _retain_reference_target(session, model, value, pending)


event.listen(Session, "before_flush", _mark_references)
event.listen(
    Session, "after_transaction_end", _clear_retained_reference_targets
)
