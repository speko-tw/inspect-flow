"""RPT-R22：提供不建立 Report 的專案查核項目預覽。"""

from __future__ import annotations

from datetime import UTC, date, datetime, time
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import InspectionTask, Project, User
from app.services.permissions import calculate_effective_access
from app.services.report_selection import load_source_tree

router = APIRouter(tags=["report-preview"])
_TAIPEI = ZoneInfo("Asia/Taipei")
_db = Depends(get_db, scope="function")
_login = Depends(require_login_access, scope="function")


def _authorize_project_preview(
    db: Session, project_id: UUID, user: User
) -> None:
    """RPT-R22：沿用查核結果讀取的專案與模組授權條件。"""
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    allowed = access.is_admin or (
        access.is_active
        and project_id in access.project_memberships
        and "inspection_result.read" in access.project_permissions
        and "inspection.use" in access.module_permissions
    )
    if not allowed:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)


def _date_boundary(value: str | None, *, end: bool) -> datetime | None:
    """展開台灣日期邊界，同時保留舊 aware timestamp 的瞬間語意。"""
    if value is None:
        return None
    try:
        if len(value) == 10:
            parsed_date = date.fromisoformat(value)
            if parsed_date.isoformat() != value:
                raise ValueError("日期格式錯誤")
            local_time = time.max if end else time.min
            return datetime.combine(
                parsed_date, local_time, _TAIPEI
            ).astimezone(UTC)
        parsed_datetime = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (OverflowError, ValueError) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    if parsed_datetime.tzinfo is None or parsed_datetime.utcoffset() is None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return parsed_datetime


def _visible_sources(
    db: Session, project_id: UUID, user: User, items: list[dict]
) -> list[dict]:
    """套用查核結果 API 對草稿任務的既有讀取限制。"""
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if access.is_admin or "inspection_task.read" in access.project_permissions:
        return items
    task_ids = {UUID(item["task_id"]) for item in items}
    if not task_ids:
        return items
    draft_ids = set(
        db.scalars(
            select(InspectionTask.id).where(
                InspectionTask.project_id == project_id,
                InspectionTask.id.in_(task_ids),
                InspectionTask.status == "DRAFT",
            )
        ).all()
    )
    return [item for item in items if UUID(item["task_id"]) not in draft_ids]


def _serialize_item(item: dict) -> dict:
    """RPT-R22：只回傳挑選／摘要所需資料，不透出 Storage 位址。"""
    points = [
        {
            "id": point["id"],
            "sequence": point["sequence"],
            "title": point["title"],
            "instruction": point["instruction"],
            # R2 產製要逐層明列 result／measurement 的勾選（RPT-R03），
            # 前端只能從這份唯讀來源取得 id；只給 id，不給 storage 位址。
            "result_id": (
                point["result"]["id"] if point["result"] is not None else None
            ),
            "measurement_ids": [
                measurement["id"]
                for measurement in (
                    point["result"]["measurements"]
                    if point["result"] is not None
                    else []
                )
            ],
            "judgment": (
                point["result"]["outcome"]
                if point["result"] is not None
                else None
            ),
            "severity": (
                point["result"]["severity"]
                if point["result"] is not None
                else None
            ),
        }
        for point in item["points"]
    ]
    photos = [
        {
            "id": photo["id"],
            "overview": photo["is_overview"],
            "point_ids": photo["point_ids"],
            "caption": photo["caption"],
            "thumbnail_url": (
                f"/api/v1/inspection-tasks/{item['task_id']}/photos/"
                f"{photo['id']}/image?variant=office&max_edge=320"
            ),
            "image_url": (
                f"/api/v1/inspection-tasks/{item['task_id']}/photos/"
                f"{photo['id']}/image?variant=office"
            ),
        }
        for photo in item["photos"]
    ]
    return {
        "id": item["id"],
        "task_id": item["task_id"],
        "task_name": item["task_name"],
        "plan_id": item["plan_id"],
        "plan_name": item["plan_name"],
        "zone_id": item["zone_id"],
        "zone_name": item["zone_name"],
        "project_item_id": item["project_item_id"],
        "title": item["title"],
        "inspection_level": item["inspection_level"],
        "completed_at": item["completed_at"],
        "eligible": item["eligible"],
        "ineligible_reason": item["ineligible_reason"],
        "points": points,
        "photos": photos,
    }


@router.get("/projects/{project_id}/report-preview/sources")
def report_preview_sources(
    project_id: UUID,
    completed_from: str | None = None,
    completed_to: str | None = None,
    zone_id: UUID | None = None,
    work_item_id: UUID | None = None,
    plan_id: UUID | None = None,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """列出可暫存挑選的項目；此讀取不建立或更新報告資料。"""
    _authorize_project_preview(db, project_id, user)
    completed_from_utc = _date_boundary(completed_from, end=False)
    completed_to_utc = _date_boundary(completed_to, end=True)
    if (
        completed_from_utc is not None
        and completed_to_utc is not None
        and completed_from_utc > completed_to_utc
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    tree = load_source_tree(
        db,
        project_id,
        completed_from=completed_from_utc,
        completed_to=completed_to_utc,
        zone_id=zone_id,
        work_item_id=work_item_id,
        plan_id=plan_id,
    )
    sources = _visible_sources(db, project_id, user, tree.items)
    return {"items": [_serialize_item(item) for item in sources]}
