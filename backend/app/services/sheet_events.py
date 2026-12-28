"""單頁「紀錄」分頁：這張單的操作紀錄摘要（SHT 端點 45、SHT-R52）。

只讀 `audit_logs.task_id` 等於這張單的事件，且 `summary` 只放事件表
標明的白名單欄位，不回原始 `before`／`after`（裡面可能有帳號、
舊版本的完整內容）。舊事件沒有 `task_id`，不回填也不出現（SHT-AC58）。
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.api.time_format import normalize_utc_text
from app.models import (
    AuditLog,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.sheet_queries import decode_cursor, encode_cursor

# 結果覆寫事件只列「有變動」的前一版欄位（SHT-R71）。
_OVERWRITE_FIELDS = (
    "outcome",
    "severity",
    "measurements",
    "comment",
    "na_kind",
    "na_reason",
)


def _name(users: dict[uuid.UUID, str], value: Any) -> str | None:
    try:
        return users.get(uuid.UUID(str(value))) if value else None
    except ValueError:
        return None


def _system_name(value: Any) -> Any:
    return value.get("name") if isinstance(value, dict) else value


def _pick(source: dict | None, *keys: str) -> dict[str, Any]:
    source = source or {}
    return {key: source[key] for key in keys if key in source}


def _overwritten(before: dict, after: dict, ctx: _Context) -> dict:
    old = before.get("result") or {}
    new = after.get("result") or {}
    point_id = before.get("point_id") or after.get("point_id")
    summary: dict[str, Any] = {
        "point_id": point_id,
        "point_title": ctx.title(point_id),
        "previous": {
            key: old[key]
            for key in _OVERWRITE_FIELDS
            if key in old and old.get(key) != new.get(key)
        },
    }
    filled_by = old.get("filled_by")
    if isinstance(filled_by, dict):
        summary["previous_by"] = filled_by.get("name_zh")
    if old.get("updated_at"):
        summary["previous_at"] = normalize_utc_text(old["updated_at"])
    return summary


def _changed(before: dict, after: dict) -> dict[str, dict]:
    """修改事件：每個有變動欄位的前後值（欄位名是白名單，不含 reason）。"""
    return {
        key: {"from": before.get(key), "to": value}
        for key, value in after.items()
        if key != "reason"
    }


def _uuid(value: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value)) if value else None
    except ValueError:
        return None


class _Context:
    """一頁事件共用的名字對照（批次載入，不逐筆查）。"""

    def __init__(
        self,
        users: dict[uuid.UUID, str],
        titles: dict[uuid.UUID, str],
    ) -> None:
        self.users = users
        self.titles = titles

    def title(self, point_id: Any) -> str | None:
        key = _uuid(point_id)
        return self.titles.get(key) if key else None


def _with_point(summary: dict, ctx: _Context) -> dict:
    summary["point_title"] = ctx.title(summary.get("point_id"))
    return summary


_SUMMARIES: dict[str, Callable[[dict, dict, _Context], dict]] = {
    "inspection_task.created": lambda b, a, c: {
        **_pick(a, "inspection_type", "status"),
        "system": _system_name(a.get("system")),
    },
    "inspection_task.dispatched": lambda b, a, c: {
        "assignee": _name(c.users, a.get("assignee_id")),
        "dispatched_by": _name(c.users, a.get("dispatched_by")),
    },
    "inspection_task.assigned": lambda b, a, c: {
        "from": _name(c.users, b.get("assignee_id")),
        "to": _name(c.users, a.get("assignee_id")),
    },
    "inspection_task.cancelled": lambda b, a, c: {
        "from_status": b.get("status"),
        "reason": a.get("cancellation_reason"),
    },
    "inspection_task.restored": lambda b, a, c: {
        "from_status": b.get("status"),
        "status": a.get("status"),
    },
    "inspection_task.deleted": lambda b, a, c: _pick(b, "status", "via"),
    "inspection_task.renamed": lambda b, a, c: {
        "from": b.get("name"),
        "to": a.get("name"),
    },
    "inspection_task.location_updated": lambda b, a, c: {
        "from": b.get("location_text"),
        "to": a.get("location_text"),
    },
    "inspection_task.corrected": lambda b, a, c: _pick(
        a, "target_type", "reason"
    ),
    "inspection_task.updated": lambda b, a, c: {"changed": _changed(b, a)},
    "inspection_task.basics_corrected": lambda b, a, c: {
        "changed": _changed(b, a),
        "reason": a.get("reason"),
    },
    "inspection_task.bulk_na": lambda b, a, c: {
        "point_count": len(a.get("point_ids") or []),
        # 批次不適用會清掉尚未送出的草稿，件數留在這裡（SHT-R61）。
        "discarded_draft_count": a.get("discarded_draft_count", 0),
    },
    "inspection_task.checklist_applied": lambda b, a, c: {
        **_pick(a, "apply_to_open_sheets", "reinspect"),
        "changed_point_count": len(a.get("changes") or {}),
    },
    "inspection_result.overwritten": lambda b, a, c: _overwritten(b, a, c),
    "inspection_result.deficiency_registered": lambda b, a, c: _with_point(
        _pick(
            a,
            "point_id",
            "deficiency_id",
            "place_note",
            "description",
            "severity",
        ),
        c,
    ),
    "inspection_result.follow_up_registered": lambda b, a, c: _with_point(
        _pick(
            a, "point_id", "deficiency_id", "state", "method", "photo_count"
        ),
        c,
    ),
}


def _point_ids(rows: Sequence[AuditLog]) -> set[uuid.UUID]:
    found: set[uuid.UUID] = set()
    for row in rows:
        for side in (row.before, row.after):
            if isinstance(side, dict) and side.get("point_id"):
                value = _uuid(side["point_id"])
                if value:
                    found.add(value)
    return found


def _user_ids(rows: Sequence[AuditLog]) -> set[uuid.UUID]:
    found: set[uuid.UUID] = set()
    for row in rows:
        for side in (row.before, row.after):
            if not isinstance(side, dict):
                continue
            for key in ("assignee_id", "dispatched_by"):
                value = _uuid(side.get(key))
                if value:
                    found.add(value)
    return found


def sheet_events(
    db: Session,
    task_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
) -> dict:
    """新的在前（`occurred_at desc, id desc`）；固定查詢數。"""
    fingerprint = f"events:{task_id}"
    key = decode_cursor(cursor, fingerprint)
    statement = select(AuditLog).where(AuditLog.task_id == task_id)
    if key is not None:
        try:
            stamp = datetime.fromisoformat(key[0])
            last_id = uuid.UUID(key[1])
        except (ValueError, IndexError, TypeError):
            from app.api.errors import APIError, ErrorCode

            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from None
        statement = statement.where(
            or_(
                AuditLog.created_at < stamp,
                and_(AuditLog.created_at == stamp, AuditLog.id < last_id),
            )
        )
    rows = list(
        db.scalars(
            statement.order_by(
                AuditLog.created_at.desc(), AuditLog.id.desc()
            ).limit(limit + 1)
        )
    )
    next_cursor = None
    if len(rows) > limit:
        rows = rows[:limit]
        last = rows[-1]
        next_cursor = encode_cursor(
            fingerprint, [last.created_at.isoformat(), str(last.id)]
        )
    user_ids = _user_ids(rows)
    users = (
        {
            user.id: (user.name_zh or user.username)
            for user in db.scalars(select(User).where(User.id.in_(user_ids)))
        }
        if user_ids
        else {}
    )
    point_ids = _point_ids(rows)
    titles: dict[uuid.UUID, str] = {}
    if point_ids:
        titles = dict(
            db.execute(
                select(
                    TaskSnapshotPoint.source_point_id, TaskSnapshotPoint.title
                )
                .join(
                    TaskRequirementSnapshot,
                    TaskRequirementSnapshot.id
                    == TaskSnapshotPoint.snapshot_id,
                )
                .join(
                    TaskInspectionItem,
                    TaskInspectionItem.id
                    == TaskRequirementSnapshot.task_inspection_item_id,
                )
                .where(
                    TaskInspectionItem.task_id == task_id,
                    TaskRequirementSnapshot.is_current.is_(True),
                    TaskSnapshotPoint.source_point_id.in_(point_ids),
                )
            ).all()
        )
    context = _Context(users, titles)
    items = []
    for row in rows:
        build = _SUMMARIES.get(row.event_type)
        before = row.before if isinstance(row.before, dict) else {}
        after = row.after if isinstance(row.after, dict) else {}
        items.append(
            {
                "id": row.id,
                "event_type": row.event_type,
                "occurred_at": row.created_at,
                "actor": {"id": row.created_by, "name_zh": row.actor_snapshot},
                "summary": build(before, after, context) if build else {},
            }
        )
    return {"items": items, "next_cursor": next_cursor}


__all__ = ["sheet_events"]
