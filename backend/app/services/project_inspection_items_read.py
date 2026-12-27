"""SHT-R58：檢查表清單、引用說明與依角色遮蔽使用資訊。"""

import base64
import binascii
import json
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.models import (
    Evidence,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectZone,
    ResultDeficiency,
    ResultDraft,
    TaskCorrection,
    TaskInspectionItem,
    TemplateCategory,
    TemplateEvidenceRequirement,
    TemplateInspectionPoint,
    TemplateItem,
    TemplateMeasurementField,
    TemplateNumericStandard,
    TemplateSystem,
    TemplateTextStandard,
)
from app.services.inspection_details import (
    inspection_points_by_item,
    project_inspection_item_detail,
    project_inspection_item_details,
)


def referenced_tasks(db: Session, item_id: UUID) -> list[InspectionTask]:
    """引用含草稿與作廢單，不能藉停用或取消繞過刪除保護。"""
    return list(
        db.scalars(
            select(InspectionTask)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.task_id == InspectionTask.id,
            )
            .where(TaskInspectionItem.project_inspection_item_id == item_id)
        )
    )


def tasks_with_records(db: Session, task_ids: list[UUID]) -> set[UUID]:
    """歷史結果、草稿、照片、缺失與更正都算紀錄，與有效進度分開。"""
    result: set[UUID] = set()
    if task_ids:
        for model in (
            InspectionResult,
            ResultDraft,
            Evidence,
            ResultDeficiency,
            TaskCorrection,
        ):
            result.update(
                db.scalars(
                    select(model.task_id).where(model.task_id.in_(task_ids))
                )
            )
    return result


def usage_counts(db: Session, item_id: UUID) -> dict[str, int]:
    """刪除擋下說明必須計入所有狀態與歷史紀錄。"""
    tasks = referenced_tasks(db, item_id)
    return {
        "sheet_count": len(tasks),
        "draft_count": sum(task.status == "DRAFT" for task in tasks),
        "with_record_count": len(
            tasks_with_records(db, [task.id for task in tasks])
        ),
    }


def _page(
    rows: list[dict], *, scope: list, cursor: str | None, limit: int, key
) -> dict:
    """以完整排序鍵續接，並把篩選與授權範圍綁進游標。"""
    after = None
    if cursor is not None:
        try:
            decoded = json.loads(
                base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
            )
            if decoded["scope"] != scope:
                raise ValueError("cursor scope changed")
            after = decoded["key"]
            if not isinstance(after, list):
                raise ValueError("invalid cursor key")
        except (ValueError, TypeError, KeyError, binascii.Error) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    rows.sort(key=key)
    try:
        available = [row for row in rows if after is None or key(row) > after]
    except TypeError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    selected = available[:limit]
    next_cursor = None
    if len(available) > limit:
        next_cursor = (
            base64.urlsafe_b64encode(
                json.dumps(
                    {
                        "scope": scope,
                        "key": key(selected[-1]),
                    },
                    separators=(",", ":"),
                ).encode()
            )
            .decode()
            .rstrip("=")
        )
    return {"items": selected, "next_cursor": next_cursor}


def checklist_list(
    db: Session,
    *,
    project_id: UUID,
    can_edit: bool,
    is_active: bool | None,
    inspection_type: str | None,
    q: str | None,
    include: str | None,
    sort: str,
    cursor: str | None,
    limit: int,
) -> dict:
    """工程師以上可看使用統計；其他角色排序也不得依草稿使用資訊。"""
    items = db.scalars(
        select(ProjectInspectionItem).where(
            ProjectInspectionItem.project_id == project_id
        )
    ).all()
    items = [
        item
        for item in items
        if (
            (is_active is None or item.is_active == is_active)
            and (
                inspection_type is None
                or item.inspection_type in {None, inspection_type}
            )
            and (not q or q.strip().casefold() in item.title.casefold())
        )
    ]
    # 先用摘要排序分頁，只讀取本頁子結構，避免把整個專案的實測欄載入。
    rows: list[dict[str, Any]] = [
        {"id": item.id, "title": item.title} for item in items
    ]
    usage: dict[UUID, list[InspectionTask]] = {}
    tasks = []
    if can_edit:
        pairs = db.execute(
            select(
                TaskInspectionItem.project_inspection_item_id, InspectionTask
            )
            .join(
                InspectionTask, TaskInspectionItem.task_id == InspectionTask.id
            )
            .where(InspectionTask.project_id == project_id)
            .order_by(
                InspectionTask.created_at.desc(), InspectionTask.id.desc()
            )
        )
        for item_id, task in pairs:
            usage.setdefault(item_id, []).append(task)
            tasks.append(task)
    for row in rows:
        used = usage.get(row["id"], [])
        last = used[0] if used else None
        row.update(
            {
                "used_sheet_count": len(used) if can_edit else None,
                "open_sheet_count": sum(
                    t.status in {"DRAFT", "PENDING", "IN_PROGRESS"}
                    for t in used
                )
                if can_edit
                else None,
                "last_used_at": format_utc(last.created_at) if last else None,
                "last_system": {
                    "name": last.system_name,
                    "code": last.system_code,
                }
                if last
                else None,
                "task_count": len(used) if can_edit else None,
            }
        )
    result = _page(
        rows,
        scope=[
            str(project_id),
            can_edit,
            is_active,
            inspection_type,
            q,
            include,
            sort,
        ],
        cursor=cursor,
        limit=limit,
        key=lambda row: (
            [
                row["last_used_at"] is None,
                # 查閱游標不包含草稿使用時間；可編輯者才依最近時間降冪。
                -next(t.created_at.timestamp() for t in usage[row["id"]])
                if usage.get(row["id"])
                else 0,
                row["title"].casefold(),
                str(row["id"]),
            ]
            if sort == "RECENT" and can_edit
            else [row["title"].casefold(), str(row["id"])]
        ),
    )
    sources = {item.id: item for item in items}
    summaries = {row["id"]: row for row in result["items"]}
    rendered = project_inspection_item_details(
        db, [sources[row["id"]] for row in result["items"]]
    )
    for row in rendered:
        row.update(summaries[row["id"]])
        row["point_count"] = len(row["inspection_points"])
        if include != "points":
            row["inspection_points"] = None
    result["items"] = rendered
    result["recent"] = (
        {"inspection_type": tasks[0].inspection_type}
        if (can_edit and tasks)
        else None
    )
    return result


def checklist_tasks(
    db: Session,
    *,
    item_id: UUID,
    project_id: UUID,
    can_edit: bool,
    cursor: str | None,
    limit: int,
) -> dict:
    """查閱與查核人員不會因刪除擋下說明取得草稿單。"""
    item = db.get(ProjectInspectionItem, item_id)
    if item is None or item.project_id != project_id:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    tasks = [
        t
        for t in referenced_tasks(db, item_id)
        if can_edit or t.status != "DRAFT"
    ]
    records = tasks_with_records(db, [t.id for t in tasks])
    zones = {
        z.id: z.name
        for z in db.scalars(
            select(ProjectZone).where(
                ProjectZone.id.in_([t.zone_id for t in tasks if t.zone_id])
            )
        )
    }
    return _page(
        [
            {
                "id": task.id,
                "name": task.name,
                "status": task.status,
                "has_record": task.id in records,
                "zone_name": (
                    zones.get(task.zone_id)
                    if task.zone_id is not None
                    else None
                ),
            }
            for task in tasks
        ],
        scope=[str(project_id), str(item_id), can_edit],
        cursor=cursor,
        limit=limit,
        key=lambda row: [str(row["id"])],
    )


def checklist_templates(
    db: Session,
    *,
    project_id: UUID,
    inspection_type: str | None,
    include: str | None,
    cursor: str | None,
    limit: int,
) -> dict:
    """沿用範本清單分頁，附預設類型、系統及項目數。"""
    counts = dict(
        db.execute(
            select(
                TemplateInspectionPoint.template_item_id,
                func.count(TemplateInspectionPoint.id),
            ).group_by(TemplateInspectionPoint.template_item_id)
        ).all()
    )
    rows = []
    for item, system, category in db.execute(
        select(TemplateItem, TemplateSystem, TemplateCategory)
        .join(TemplateSystem, TemplateSystem.id == TemplateItem.system_id)
        .join(
            TemplateCategory, TemplateCategory.id == TemplateSystem.category_id
        )
    ):
        if inspection_type and item.inspection_type not in {
            None,
            inspection_type,
        }:
            continue
        rows.append(
            {
                "id": item.id,
                "name": item.title,
                "category_name": category.name,
                "instruction": item.instruction
                if include == "points"
                else None,
                "inspection_type": item.inspection_type,
                "system": {"name": system.name, "code": system.code},
                "point_count": counts.get(item.id, 0),
                "inspection_points": None,
            }
        )
    result = _page(
        rows,
        scope=[str(project_id), inspection_type, include],
        cursor=cursor,
        limit=limit,
        key=lambda row: [row["name"].casefold(), str(row["id"])],
    )
    if include == "points":
        points = inspection_points_by_item(
            db,
            [row["id"] for row in result["items"]],
            point_item_column=TemplateInspectionPoint.template_item_id,
            point_order_by=(
                TemplateInspectionPoint.sequence,
                TemplateInspectionPoint.id,
            ),
            measurement_field_model=TemplateMeasurementField,
            text_standard_model=TemplateTextStandard,
            numeric_standard_model=TemplateNumericStandard,
            evidence_requirement_model=TemplateEvidenceRequirement,
        )
        for row in result["items"]:
            row["inspection_points"] = points.get(row["id"], [])
    return result


def checklist_detail(db: Session, item: ProjectInspectionItem) -> dict:
    """寫入端點回完整檢查表；這些端點已要求工程師以上。"""
    result = project_inspection_item_detail(db, item)
    tasks = sorted(
        referenced_tasks(db, item.id),
        key=lambda task: (task.created_at, task.id),
        reverse=True,
    )
    last = tasks[0] if tasks else None
    result.update(
        {
            "point_count": len(result["inspection_points"]),
            "last_used_at": format_utc(last.created_at) if last else None,
            "last_system": {"code": last.system_code, "name": last.system_name}
            if last
            else None,
            "used_sheet_count": len(tasks),
            "open_sheet_count": sum(
                task.status in {"DRAFT", "PENDING", "IN_PROGRESS"}
                for task in tasks
            ),
        }
    )
    return result
