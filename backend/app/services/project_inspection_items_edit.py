"""專案查核項目修改（PATCH）的比對與套用規則。"""

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.models import (
    InspectionTask,
    ProjectInspectionItem,
    TaskInspectionItem,
)
from app.services.inspection_details import project_inspection_item_detail
from app.services.inspection_planning_item_usage import (
    update_project_item_usage,
)
from app.services.operator import get_current_operator
from app.services.project_inspection_items_points import (
    _replace_project_points,
    _validate_project_points,
)
from app.services.project_templates import lock_project_item_names


def edit_project_inspection_item(
    db: Session,
    *,
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: Any,
):
    """依 KD-55 修改專案項目；無變更時不建立新修訂或稽核。"""
    if body.title is not None:
        lock_project_item_names(db, project_id)
    # 依 IP-R03（#555），先鎖來源項目，再由服務層鎖 Plan／Task；
    # 建立 Task 也遵守此順序，快照不會跨越標準修訂邊界。
    item = db.scalar(
        select(ProjectInspectionItem)
        .where(
            ProjectInspectionItem.id == project_inspection_item_id,
            ProjectInspectionItem.project_id == project_id,
        )
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    if item is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if not item.is_active:
        raise APIError(ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE, 409)
    if body.title is not None:
        title = body.title.strip()
        if not title:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        # #435：舊資料可能已有同名；沒有改變正規化名稱時，
        # 不讓既有重複名稱阻擋說明、標準或點位的更正。
        if title.casefold() != item.title.strip().casefold():
            existing = db.execute(
                select(
                    ProjectInspectionItem.title,
                    ProjectInspectionItem.is_active,
                ).where(
                    ProjectInspectionItem.project_id == project_id,
                    ProjectInspectionItem.id != item.id,
                )
            ).all()
            conflicts = [
                active
                for name, active in existing
                if name.strip().casefold() == title.casefold()
            ]
            if conflicts:
                raise APIError(
                    ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE_NAME
                    if not any(conflicts)
                    else ErrorCode.PROJECT_INSPECTION_ITEM_DUPLICATE_NAME,
                    409,
                    details=[title],
                )
    associations = db.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.project_inspection_item_id == item.id
        )
    ).all()
    if body.inspection_points is not None:
        # reinspect=None 不會啟用結構鎖，先回報完整結構錯誤欄位。
        _validate_project_points(
            db,
            item,
            body.inspection_points,
            has_tasks=bool(associations),
            reinspect=body.reinspect,
        )
    if _project_item_patch_matches_current(db, item, body):
        result = project_inspection_item_detail(db, item)
        result["affected_tasks"] = []
        result["reinspection_selected"] = body.reinspect
        return result
    if associations and body.reinspect is None:
        raise APIError(
            ErrorCode.PROJECT_ITEM_REINSPECTION_CHOICE_REQUIRED, 422
        )

    before_data = {
        "title": item.title,
        "instruction": item.instruction,
        "standard_revision": item.standard_revision,
    }
    operator_id = get_current_operator(db).id
    item.updated_by = operator_id
    task_ids = {association.task_id for association in associations}
    tasks_by_id = (
        {
            task.id: task
            for task in db.scalars(
                select(InspectionTask).where(InspectionTask.id.in_(task_ids))
            ).all()
        }
        if task_ids
        else {}
    )
    if body.title is not None:
        if not body.title.strip():
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        item.title = body.title.strip()
    if body.instruction is not None:
        item.instruction = body.instruction
    if body.inspection_points is not None:
        _replace_project_points(db, item, body.inspection_points)
    item.standard_revision += 1
    old_status = update_project_item_usage(
        db,
        item_id=item.id,
        before_data=before_data,
        reinspection_required=bool(body.reinspect),
        after_data={
            "title": item.title,
            "instruction": item.instruction,
            "standard_revision": item.standard_revision,
        },
    )
    db.flush()
    result = project_inspection_item_detail(db, item)
    affected = []
    for association in associations:
        task = tasks_by_id.get(association.task_id)
        if task is None or task.id not in old_status:
            continue
        prior = old_status[task.id]
        if prior == "CANCELLED":
            action = "apply_current_standard_on_restore"
        elif prior == "DRAFT":
            action = "draft_updated"
        elif prior == "COMPLETED" and task.status == "IN_PROGRESS":
            action = "returned_to_in_progress"
        elif association.needs_reinspection:
            action = "needs_reinspection"
        else:
            action = "updated"
        affected.append(
            {
                "task_id": task.id,
                "prior_status": prior,
                "status": task.status,
                "action": action,
                "needs_reinspection": association.needs_reinspection,
            }
        )
    result["affected_tasks"] = affected
    result["reinspection_selected"] = body.reinspect
    return result


def _project_item_patch_matches_current(
    db: Session, item: ProjectInspectionItem, body: Any
) -> bool:
    """判斷 PATCH 是否只重送目前內容，避免產生空白修訂。"""
    if body.reinspect is not None:
        return False
    if body.title is not None and body.title.strip() != item.title:
        return False
    if body.instruction is not None and body.instruction != item.instruction:
        return False
    if body.inspection_points is None:
        return True

    current_points = project_inspection_item_detail(db, item)[
        "inspection_points"
    ]
    if len(body.inspection_points) != len(current_points):
        return False
    for requested, current in zip(
        body.inspection_points, current_points, strict=True
    ):
        if (
            requested.id != current["id"]
            or requested.sequence != current["sequence"]
            or requested.title != current["title"]
            or requested.instruction != current["instruction"]
        ):
            return False

        text_standard = requested.text_standard
        current_text = current["text_standard"]
        if (text_standard is None) != (current_text is None):
            return False
        if (
            text_standard is not None
            and text_standard.text != current_text["text"]
        ):
            return False

        fields = current["measurement_fields"]
        requested_fields = requested.measurement_fields
        if len(requested_fields) != len(fields):
            return False
        if any(
            field.id != existing["id"]
            or field.name != existing["name"]
            or field.field_type != existing["field_type"]
            or field.unit != existing["unit"]
            for field, existing in zip(requested_fields, fields, strict=True)
        ):
            return False

        numeric = requested.numeric_standard
        current_numeric = current["numeric_standard"]
        if (numeric is None) != (current_numeric is None):
            return False
        if numeric is not None:
            bound_field = next(
                (
                    field.id
                    for field in requested_fields
                    if numeric.measurement_field_client_id
                    in {field.id, field.client_id}
                ),
                None,
            )
            if bound_field != current_numeric["measurement_field_id"]:
                return False
            if numeric.model_dump(exclude={"measurement_field_client_id"}) != {
                key: current_numeric[key]
                for key in (
                    "value",
                    "condition",
                    "unit",
                    "tolerance",
                    "range_form",
                    "lower_bound",
                    "upper_bound",
                )
            }:
                return False

        requested_evidence = requested.evidence_requirements
        current_evidence = current["evidence_requirements"]
        if len(requested_evidence) != len(current_evidence):
            return False
        if any(
            required.min_count != existing["min_count"]
            for required, existing in zip(
                requested_evidence, current_evidence, strict=True
            )
        ):
            return False
    return True
