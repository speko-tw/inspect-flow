"""SHT-R48：檢查表編輯、逐單預覽與明確選擇後的原子套用。"""

import hashlib
import json
from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.db.clock import utc_now
from app.models import (
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ResultDraft,
)
from app.services.audit import record_audit_event
from app.services.inspection_details import project_inspection_item_detail
from app.services.lock_rows import lock_rows
from app.services.planning_common import _require_permission
from app.services.project_inspection_items_apply import (
    apply_sheet_changes,
    normalized_point,
    sheet_changes,
)
from app.services.project_inspection_items_points import (
    _replace_project_points,
    _validate_project_points,
)
from app.services.project_inspection_items_read import checklist_detail
from app.services.project_lifecycle import require_project_writable
from app.services.project_templates import lock_project_item_names


def _source(
    db: Session,
    project_id: UUID,
    item_id: UUID,
    *,
    lock: bool,
) -> ProjectInspectionItem:
    if lock:
        rows = lock_rows(db, ProjectInspectionItem, [item_id])
        item = rows[0] if rows else None
    else:
        item = db.get(ProjectInspectionItem, item_id)
    if item is None or item.project_id != project_id:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if not item.is_active:
        raise APIError(ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE, 409)
    return item


def _proposed(db: Session, item: ProjectInspectionItem, body: Any) -> dict:
    current = project_inspection_item_detail(db, item)
    if body.inspection_points is not None:
        _validate_project_points(db, item, body.inspection_points)
        current["inspection_points"] = [
            point.model_dump() for point in body.inspection_points
        ]
    for key in ("title", "instruction"):
        if key in body.model_fields_set:
            value = getattr(body, key)
            if value is None or key == "title" and not value.strip():
                raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
            current[key] = value.strip() if key == "title" else value
    if "inspection_type" in body.model_fields_set:
        current["inspection_type"] = body.inspection_type
    if "default_system" in body.model_fields_set:
        current["default_system"] = (
            body.default_system.model_dump() if body.default_system else None
        )
    return current


def preview_checklist_apply(
    db: Session,
    *,
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: Any,
) -> dict:
    """只讀取快照；預覽不寫稽核、不更動 revision 或產生來源 id。"""
    _require_permission(db, project_id, "project_inspection_item.edit")
    item = _source(db, project_id, project_inspection_item_id, lock=False)
    preview, _ = sheet_changes(db, item, _proposed(db, item, body), lock=False)
    preview["preview_token"] = _preview_token(db, item, preview)
    return preview


def _preview_token(
    db: Session,
    item: ProjectInspectionItem,
    preview: dict[str, Any],
) -> str:
    """以來源與受影響單的持久版本產生穩定摘要，不含提案本身。"""
    details = project_inspection_item_detail(db, item)
    sheet_versions = []
    for sheet in preview["open_sheets"]:
        task_id = sheet["id"]
        task = db.get(InspectionTask, task_id)
        assert task is not None
        results = db.execute(
            select(
                InspectionResult.id,
                InspectionResult.source_point_id,
                InspectionResult.revision,
                InspectionResult.updated_at,
                InspectionResult.voided_at,
            )
            .where(InspectionResult.task_id == task_id)
            .order_by(InspectionResult.id)
        ).all()
        drafts = db.execute(
            select(
                ResultDraft.id,
                ResultDraft.source_point_id,
                ResultDraft.version,
                ResultDraft.updated_at,
                ResultDraft.voided_at,
            )
            .where(ResultDraft.task_id == task_id)
            .order_by(ResultDraft.id)
        ).all()
        sheet_versions.append(
            {
                "id": str(task.id),
                "row_version": task.row_version,
                "results": [tuple(row) for row in results],
                "drafts": [tuple(row) for row in drafts],
            }
        )
    payload = {
        "checklist": {
            "updated_at": item.updated_at,
            "content": {
                "title": details["title"],
                "instruction": details["instruction"],
                "inspection_type": details["inspection_type"],
                "default_system": details["default_system"],
                "inspection_points": [
                    normalized_point(point)
                    for point in details["inspection_points"]
                ],
            },
        },
        "sheets": sheet_versions,
    }
    serialized = json.dumps(
        payload, default=str, sort_keys=True, separators=(",", ":")
    ).encode()
    return hashlib.sha256(serialized).hexdigest()


def _same_content(before: dict, after: dict) -> bool:
    keys = ("title", "instruction", "inspection_type", "default_system")
    return all(before[key] == after[key] for key in keys) and [
        normalized_point(p) for p in before["inspection_points"]
    ] == [normalized_point(p) for p in after["inspection_points"]]


def edit_project_inspection_item(
    db: Session,
    *,
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: Any,
) -> dict[str, Any]:
    """來源→單→子列，同交易完成；已完成及作廢單永遠保留原快照。"""
    require_project_writable(db, project_id)
    operator_id = _require_permission(
        db, project_id, "project_inspection_item.edit"
    )
    if not body.preview_token:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/preview_token", "code": "field.required"}],
        )
    if body.title is not None:
        lock_project_item_names(db, project_id)
    item = _source(db, project_id, project_inspection_item_id, lock=True)
    proposed = _proposed(db, item, body)
    before = project_inspection_item_detail(db, item)
    if proposed["title"].casefold() != item.title.casefold():
        names = db.execute(
            select(
                ProjectInspectionItem.title, ProjectInspectionItem.is_active
            ).where(
                ProjectInspectionItem.project_id == project_id,
                ProjectInspectionItem.id != item.id,
            )
        ).all()
        conflicts = [
            active
            for name, active in names
            if name.strip().casefold() == proposed["title"].casefold()
        ]
        if conflicts:
            raise APIError(
                ErrorCode.PROJECT_INSPECTION_ITEM_DUPLICATE_NAME
                if any(conflicts)
                else ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE_NAME,
                409,
                details=[proposed["title"]],
            )
    preview, affected = sheet_changes(db, item, proposed, lock=True)
    preview["preview_token"] = _preview_token(db, item, preview)
    if body.preview_token != preview["preview_token"]:
        raise APIError(
            ErrorCode.PROJECT_ITEM_PREVIEW_STALE,
            409,
            details=jsonable_encoder(preview),
        )
    if affected and body.apply_to_open_sheets is None:
        raise APIError(
            ErrorCode.PROJECT_ITEM_APPLY_CHOICE_REQUIRED,
            409,
            details={"open_sheet_count": len(preview["open_sheets"])},
        )
    if (
        body.apply_to_open_sheets
        and body.reinspect is None
        and any(
            change["change"] == "STANDARD"
            and (change["has_result"] or change["draft_count"])
            for _, _, _, changes in affected
            for change in changes
        )
    ):
        raise APIError(
            ErrorCode.PROJECT_ITEM_REINSPECTION_CHOICE_REQUIRED, 409
        )
    changed = not _same_content(before, proposed)
    if changed:
        item.title = proposed["title"]
        item.instruction = proposed["instruction"]
        item.inspection_type = proposed["inspection_type"]
        system = proposed["default_system"]
        item.default_system_name = system["name"] if system else None
        item.default_system_code = system["code"] if system else None
        item.updated_by = operator_id
        item.updated_at = utc_now()
        if body.inspection_points is not None:
            _replace_project_points(db, item, body.inspection_points)
        item.standard_revision += 1
        # 保留來源修訂紀錄；重填選擇只記在每張實際套用的單，
        # 不再用來源層的布林值觸發已完成或作廢單的舊重查流程。
        db.add(
            ProjectInspectionItemChange(
                project_inspection_item_id=item.id,
                before_revision=item.standard_revision - 1,
                after_revision=item.standard_revision,
                reinspection_required=None,
                before_data={
                    key: before[key]
                    for key in ("title", "instruction", "standard_revision")
                },
                after_data={
                    key: getattr(item, key)
                    for key in ("title", "instruction", "standard_revision")
                },
                created_by=operator_id,
                updated_by=operator_id,
            )
        )
        db.flush()
        audit_before: dict[str, Any] = {"reinspection_required": None}
        audit_after: dict[str, Any] = {
            "reinspection_required": bool(body.reinspect)
        }
        for key in ("title", "instruction"):
            if before[key] != getattr(item, key):
                audit_before[key] = before[key]
                audit_after[key] = getattr(item, key)
        record_audit_event(
            db,
            "project_inspection_item.updated",
            entity_id=item.id,
            project_id=project_id,
            before=audit_before,
            after=audit_after,
        )
    if body.apply_to_open_sheets:
        # 新項目的 id 已由來源寫入建立；重讀比較才能記錄正確來源身分。
        _, affected = sheet_changes(
            db, item, project_inspection_item_detail(db, item), lock=False
        )
        apply_sheet_changes(
            db,
            item,
            affected,
            operator_id=operator_id,
            reinspect=body.reinspect,
        )
    db.flush()
    return checklist_detail(db, item)
