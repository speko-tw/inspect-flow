"""SHT-R48：檢查表編輯、逐單預覽與明確選擇後的原子套用。"""

import hashlib
import json
from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.db.clock import utc_now
from app.models import (
    Evidence,
    EvidencePointLink,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ResultDraft,
    User,
)
from app.services.audit import record_audit_event
from app.services.batch_load import load_by_id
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
    return item


def _require_active(item: ProjectInspectionItem) -> None:
    if not item.is_active:
        raise APIError(ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE, 409)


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
    require_project_writable(db, project_id)
    item = _source(db, project_id, project_inspection_item_id, lock=False)
    current = project_inspection_item_detail(db, item)
    _require_content_version(db, item, body.content_version, current)
    _require_active(item)
    proposed = _proposed(db, item, body)
    preview, _ = sheet_changes(db, item, proposed, lock=False)
    preview["preview_token"] = _preview_token(db, item, preview, proposed)
    return preview


def _record_versions(
    db: Session, model: Any, version: Any, task_ids: list[UUID]
) -> dict[UUID, list[tuple]]:
    """保留歷史作廢狀態與 id 排序，避免摘要逐單載入紀錄。"""
    grouped: dict[UUID, list[tuple]] = {}
    for start in range(0, len(task_ids), 500):
        rows = db.execute(
            select(
                model.task_id,
                model.id,
                model.source_point_id,
                version,
                model.updated_at,
                model.voided_at,
            )
            .where(model.task_id.in_(task_ids[start : start + 500]))
            .order_by(model.id)
        )
        for task_id, *values in rows:
            grouped.setdefault(task_id, []).append(tuple(values))
    return grouped


def _photo_link_versions(
    db: Session, sheets: list[dict[str, Any]]
) -> dict[UUID, list[tuple]]:
    """只摘要各單受影響項目的有效連結，維持原本的連結排序。"""
    affected = {
        sheet["id"]: {
            point["point_id"]
            for point in sheet["points"]
            if point["change"] != "ADDED"
        }
        for sheet in sheets
    }
    task_ids = [identity for identity, points in affected.items() if points]
    grouped: dict[UUID, list[tuple]] = {}
    for start in range(0, len(task_ids), 500):
        rows = db.execute(
            select(
                Evidence.task_id,
                EvidencePointLink.id,
                EvidencePointLink.evidence_id,
                EvidencePointLink.source_point_id,
            )
            .join(Evidence, Evidence.id == EvidencePointLink.evidence_id)
            .where(
                Evidence.task_id.in_(task_ids[start : start + 500]),
                Evidence.deleted_at.is_(None),
                Evidence.voided_at.is_(None),
                EvidencePointLink.voided_at.is_(None),
            )
            .order_by(
                EvidencePointLink.source_point_id,
                EvidencePointLink.evidence_id,
                EvidencePointLink.id,
            )
        )
        for task_id, *values in rows:
            if values[-1] in affected[task_id]:
                grouped.setdefault(task_id, []).append(tuple(values))
    return grouped


def _preview_token(
    db: Session,
    item: ProjectInspectionItem,
    preview: dict[str, Any],
    proposed: dict[str, Any],
) -> str:
    """綁定正規化提案與受影響單目前的有效紀錄。"""
    details = project_inspection_item_detail(db, item)
    sheets = preview["open_sheets"]
    task_ids = [sheet["id"] for sheet in sheets]
    tasks = load_by_id(db, InspectionTask, task_ids)
    results = _record_versions(
        db, InspectionResult, InspectionResult.revision, task_ids
    )
    drafts = _record_versions(db, ResultDraft, ResultDraft.version, task_ids)
    photo_links = _photo_link_versions(db, sheets)
    sheet_versions = []
    for sheet in sheets:
        task_id = sheet["id"]
        task = tasks[task_id]
        sheet_versions.append(
            {
                "id": str(task.id),
                "row_version": task.row_version,
                "results": results.get(task_id, []),
                "drafts": drafts.get(task_id, []),
                "photo_links": photo_links.get(task_id, []),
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
        "proposal": {
            "title": proposed["title"],
            "instruction": proposed["instruction"],
            "inspection_type": proposed["inspection_type"],
            "default_system": proposed["default_system"],
            "inspection_points": [
                normalized_point(point)
                for point in proposed["inspection_points"]
            ],
        },
        "sheets": sheet_versions,
    }
    serialized = json.dumps(
        payload, default=str, sort_keys=True, separators=(",", ":")
    ).encode()
    return hashlib.sha256(serialized).hexdigest()


def _require_content_version(
    db: Session,
    item: ProjectInspectionItem,
    submitted: str,
    current: dict[str, Any],
) -> None:
    """拒絕以舊表單覆寫別人已儲存的檢查表內容。"""
    if submitted == current["content_version"]:
        return
    editor = db.get(User, item.updated_by) if item.updated_by else None
    updated_by = (
        {"id": str(editor.id), "name_zh": editor.name_zh}
        if editor is not None and editor.name_zh is not None
        else None
    )
    raise APIError(
        ErrorCode.PROJECT_ITEM_CHANGED,
        409,
        details={
            "content_version": current["content_version"],
            "updated_by": updated_by,
            "updated_at": format_utc(item.updated_at),
        },
    )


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
    operator_id = _require_permission(
        db, project_id, "project_inspection_item.edit"
    )
    require_project_writable(db, project_id)
    if body.title is not None:
        lock_project_item_names(db, project_id)
    item = _source(db, project_id, project_inspection_item_id, lock=True)
    current = project_inspection_item_detail(db, item)
    _require_content_version(db, item, body.content_version, current)
    _require_active(item)
    if not body.preview_token:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/preview_token", "code": "field.required"}],
        )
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
    preview["preview_token"] = _preview_token(db, item, preview, proposed)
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
