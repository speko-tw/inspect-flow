"""專案查核項目的建立、刪除與停用／啟用規則。"""

from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import TITLE_MAX
from app.db.base import uuid7
from app.db.clock import utc_now
from app.models import (
    Project,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    TaskInspectionItem,
)
from app.services.audit import (
    record_audit_event,
)
from app.services.inspection_details import project_inspection_item_detail
from app.services.planning_common import _require_permission
from app.services.project_inspection_items_points import (
    _replace_project_points,
    _validate_project_points,
)
from app.services.project_templates import lock_project_item_names


def create_project_inspection_item(
    db: Session, *, project_id: UUID, body: Any
) -> dict[str, Any]:
    """IP-R34：直接建立完整結構；名稱、配號及稽核與套用保持序列化。"""
    actor_id = _require_permission(
        db, project_id, "project_inspection_item.edit"
    )
    title = body.title.strip()
    if not title or len(title) > TITLE_MAX:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    lock_project_item_names(db, project_id)
    project = db.scalar(
        select(Project).where(Project.id == project_id).with_for_update()
    )
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    existing = db.execute(
        select(
            ProjectInspectionItem.title,
            ProjectInspectionItem.is_active,
            ProjectInspectionItem.sequence,
        ).where(ProjectInspectionItem.project_id == project_id)
    ).all()
    conflicts = [
        active
        for name, active, _ in existing
        if name.strip().casefold() == title.casefold()
    ]
    if conflicts:
        raise APIError(
            ErrorCode.PROJECT_INSPECTION_ITEM_DUPLICATE_NAME
            if any(conflicts)
            else ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE_NAME,
            409,
            details=[title],
        )
    item = ProjectInspectionItem(
        id=uuid7(),
        project_id=project_id,
        sequence=max((sequence for _, _, sequence in existing), default=0) + 1,
        title=title,
        instruction=body.instruction,
        source_template_name=None,
        source_category_name=None,
        source_system_name=None,
        applied_at=None,
        is_active=True,
        standard_revision=1,
        created_by=actor_id,
        updated_by=actor_id,
    )
    # 在任何新增前驗證結構與伺服器識別，失敗不留下半套項目。
    _validate_project_points(
        db,
        item,
        body.inspection_points,
        has_tasks=False,
        reinspect=None,
        creating=True,
    )
    db.add(item)
    db.flush()
    _replace_project_points(db, item, body.inspection_points)
    db.flush()
    record_audit_event(
        db,
        "project_inspection_item.created",
        entity_id=item.id,
        project_id=project_id,
        before=None,
        after={"project_id": str(project_id), "title": item.title},
    )
    return project_inspection_item_detail(db, item)


def delete_project_inspection_item(
    db: Session,
    *,
    project_id: UUID,
    project_inspection_item_id: UUID,
) -> None:
    """#435：僅刪除未被任何 Task 引用的項目，並原子保存操作紀錄。"""
    _require_permission(db, project_id, "project_inspection_item.edit")
    # FOR UPDATE 與建立／取代 Task 明細的來源共享鎖互斥；持鎖後才查引用，
    # 避免檢查通過與刪除之間被新增 Task。取消、草稿與舊快照都不得繞過。
    item = db.scalar(
        select(ProjectInspectionItem)
        .where(
            ProjectInspectionItem.id == project_inspection_item_id,
            ProjectInspectionItem.project_id == project_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if item is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    count = (
        db.scalar(
            select(
                func.count(func.distinct(TaskInspectionItem.task_id))
            ).where(TaskInspectionItem.project_inspection_item_id == item.id)
        )
        or 0
    )
    if count:
        raise APIError(
            ErrorCode.PROJECT_INSPECTION_ITEM_IN_USE,
            409,
            details=[str(count)],
        )
    before = {"project_id": str(project_id), "title": item.title}
    # 這些修訂只服務取消 Task 恢復；沒有引用才可同交易清除（#435）。
    db.execute(
        delete(ProjectInspectionItemChange).where(
            ProjectInspectionItemChange.project_inspection_item_id == item.id
        )
    )
    db.delete(item)
    db.flush()
    record_audit_event(
        db,
        "project_inspection_item.deleted",
        entity_id=project_inspection_item_id,
        project_id=project_id,
        before=before,
        after=None,
    )


def set_project_inspection_item_active(
    db: Session,
    *,
    project_id: UUID,
    project_inspection_item_id: UUID,
    active: bool,
) -> dict[str, Any]:
    """依 IP-R23 切換選用狀態；與項目編輯、Task 選用共用來源鎖。"""
    operator_id = _require_permission(
        db, project_id, "project_inspection_item.edit"
    )
    item = db.scalar(
        select(ProjectInspectionItem)
        .where(
            ProjectInspectionItem.project_id == project_id,
            ProjectInspectionItem.id == project_inspection_item_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if item is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if item.is_active == active:
        return project_inspection_item_detail(db, item)
    before = {
        "title": item.title,
        "is_active": item.is_active,
    }
    item.is_active = active
    item.updated_by = operator_id
    item.updated_at = utc_now()
    db.flush()
    record_audit_event(
        db,
        "project_inspection_item.reactivated"
        if active
        else "project_inspection_item.deactivated",
        entity_id=item.id,
        project_id=project_id,
        before=before,
        after={**before, "is_active": active},
    )
    return project_inspection_item_detail(db, item)
