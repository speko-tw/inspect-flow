"""主線舊畫面仍讀的欄位（過渡；做法同 #1347 的 `LegacyRecordedBy`）。

舊現場頁（`field/api.ts`）逐欄驗證 `location`、`item_summary`、`items`，
舊進度頁與任務頁讀 `item_summary`、`items[].needs_reinspection` 與
`current_snapshot.title`。新契約把這些欄位拿掉時，舊畫面整頁拒絕或壞掉，
所以由這個模組在新回應上補齊。

移除條件：舊現場頁、舊進度頁與任務頁移除後（T40），整個檔案連同契約的
`Legacy*` 型別、`Sheet`／`FieldSheet` 上的過渡欄位與相關測試一起刪除；
登記於暫存程式移除清單。
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import InspectionTask

if TYPE_CHECKING:
    from app.services.sheet_serialize import SheetContext


def office_fields(context: SheetContext, task: InspectionTask) -> dict:
    """舊內業頁的欄位（清單列、動作回應與單頁共用；`items` 是精簡版）。"""
    item = context.items.get(task.id)
    snapshot = context.snapshots.get(item.id) if item else None
    items: list[dict[str, Any]] = []
    if item is not None:
        items.append(
            {
                "id": item.project_inspection_item_id,
                "status": item.item_status,
                # 該旗標已不對外輸出（恆為 false），舊頁照讀。
                "needs_reinspection": False,
                "snapshots": [],
                "current_snapshot": (
                    {
                        "revision": snapshot.revision,
                        "source_standard_revision": (
                            snapshot.source_standard_revision
                        ),
                        "title": snapshot.title,
                        "instruction": snapshot.instruction,
                        "source_template_name": None,
                        "is_current": True,
                        "inspection_points": [],
                    }
                    if snapshot
                    else None
                ),
            }
        )
    from app.services.sheet_serialize import _snapshot_person

    defects = context.defects.get(task.id, 0)
    return {
        "item_summary": {
            "first_title": snapshot.title if snapshot else None,
            "count": len(items),
        },
        "items": items,
        "inspection_level": task.inspection_level,
        "assignee_id": task.assignee_id,
        "zone_id": task.zone_id,
        "cancellation_reason": task.cancellation_reason,
        "cancelled_from": task.cancelled_from_status,
        "started_by": task.started_by,
        "completed_by": task.completed_by,
        "completed_by_user": _snapshot_person(
            task.completed_by_snapshot, task.completed_by, context.users
        ),
        "has_defects": defects > 0,
        "defect_count": defects,
        "improved_count": context.improved.get(task.id, 0),
        "updated_at": task.updated_at,
    }


def full_items(
    db: Session, tasks: Sequence[InspectionTask]
) -> dict[UUID, Any]:
    """單頁用的完整快照（含逐項標準與歷史版本），沿用舊序列化。"""
    from app.api.v1.inspection_planning_task_views import _task_summaries

    return {
        row["id"]: row["items"] for row in _task_summaries(db, list(tasks))
    }


def field_row_fields(context: SheetContext, task: InspectionTask) -> dict:
    """舊現場頁的清單列欄位。"""
    item = context.items.get(task.id)
    snapshot = context.snapshots.get(item.id) if item else None
    zone = context.zones.get(task.zone_id) if task.zone_id else None
    return {
        "location": {
            "zone_name": zone.name if zone else None,
            "location_text": task.location_text,
        },
        "item_summary": {
            "first_title": snapshot.title if snapshot else None,
            "item_count": 1 if item else 0,
        },
        "has_defects": context.defects.get(task.id, 0) > 0,
    }


def field_detail_fields(
    db: Session, task: InspectionTask, viewer_id: UUID
) -> dict:
    """舊現場頁的單頁欄位：逐項標準、取消原因與完成者。"""
    from app.api.v1.inspection_planning_task_views import _field_task_summary

    old = _field_task_summary(db, task, detail=True, viewer_id=viewer_id)
    completed_by = old.get("completed_by")
    return {
        "items": old["items"],
        "cancellation_reason": old.get("cancellation_reason"),
        "completed_by": completed_by,
    }
