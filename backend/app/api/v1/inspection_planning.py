"""提供 Plan、Task、分區及專案項目 API，統一權限與錯誤契約。

涵蓋 IP-R01～IP-R14（含 IP-R11 dispatched_at）、
IP-R18／IP-R19 的專案進度查詢與詳情。
"""

from __future__ import annotations

import base64
import binascii
import json
import re
from collections.abc import Sequence
from datetime import date, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
)
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    ITEM_IDS_MAX,
    LOCATION_TEXT_MAX,
    LONG_TEXT_MAX,
    MEASUREMENT_FIELDS_MAX,
    PLANNING_NAME_MAX,
    POINTS_MAX,
    TITLE_MAX,
)
from app.api.pagination import encode_page_cursor, page, page_cursor_key
from app.api.time_format import format_utc
from app.api.v1.completion_validation import CompleteBody
from app.api.v1.template_library import (
    MeasurementFieldBody,
    NumericStandardBody,
    PointBody,
)
from app.auth.access import (
    require_admin_or_any_project_permission,
    require_login_access,
    require_project_permission,
)
from app.auth.dependencies import get_db, require_login
from app.db.clock import utc_now
from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
    User,
)
from app.permission_codes import permission_code_module
from app.services.access_summary import has_project_office_access
from app.services.batch_load import load_by_id, load_grouped
from app.services.inspection_planning import (
    PlanningError,
    archive_inspection_plan,
    assign_inspection_task,
    cancel_inspection_task,
    complete_inspection_task,
    create_inspection_plan,
    create_inspection_task,
    create_project_inspection_item,
    create_project_zone,
    delete_draft_inspection_task,
    delete_project_inspection_item,
    delete_project_zone,
    dispatch_inspection_task,
    edit_project_inspection_item,
    field_inspection_task_filters,
    get_field_inspection_task,
    get_inspection_plan,
    get_inspection_task,
    inspection_task_list_filters,
    inspection_task_visibility_filters,
    project_permissions_for,
    rename_inspection_plan,
    rename_inspection_task,
    rename_project_zone,
    restore_inspection_task,
    set_project_inspection_item_active,
    start_inspection_task,
    update_draft_task_items,
    update_plan_completion_date,
    update_task_location,
)
from app.services.permissions import (
    calculate_effective_access,
    project_member_ids_with_permission,
)

router = APIRouter(
    tags=["inspection-planning"],
)
_db_dependency: Any = Depends(get_db, scope="function")
_login_dependency: Any = Depends(require_login_access, scope="function")


class StrictBody(BaseModel):
    """拒絕多餘欄位，避免客戶端誤以為可直接修改狀態。"""

    model_config = ConfigDict(extra="forbid")


class NameBody(StrictBody):
    """承載 Plan 或分區名稱，由服務層驗證領域限制。"""

    name: str = Field(max_length=PLANNING_NAME_MAX)


def _plan_date_input(value: Any) -> Any:
    """IP-R32：只接受日期字串，拒絕數值時間戳及含時刻的輸入。"""
    if value is not None and (
        not isinstance(value, str)
        or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) is None
    ):
        raise ValueError("expected YYYY-MM-DD or null")
    return value


PlanDate = Annotated[date | None, BeforeValidator(_plan_date_input)]


class PlanCreateBody(NameBody):
    """依 IP-R31 接受人工選填的預定查完日。"""

    planned_completion_date: PlanDate = None


class PlanPatchBody(StrictBody):
    """省略日期表示保留，明確 null 表示清空。"""

    name: str | None = Field(default=None, max_length=PLANNING_NAME_MAX)
    planned_completion_date: PlanDate = None


class TaskCreateBody(StrictBody):
    """承載建立 Task 的來源項目、地點與建議指派。"""

    name: str = Field(max_length=PLANNING_NAME_MAX)
    item_ids: list[UUID] = Field(max_length=ITEM_IDS_MAX)
    zone_id: UUID | None = None
    location_text: str | None = Field(
        default=None, max_length=LOCATION_TEXT_MAX
    )
    suggested_assignee_id: UUID | None = None


class AssignBody(StrictBody):
    """承載可清除的建議指派人；不限制實際查核者。"""

    assignee_id: UUID | None


class CancelBody(StrictBody):
    """承載 KD-56 取消 Task 所需的原因。"""

    reason: str = Field(default="", max_length=LONG_TEXT_MAX)


class TaskPatchBody(StrictBody):
    """承載 IP-R10 地點修改或 IP-R17 任務名稱修改。"""

    name: str | None = Field(default=None, max_length=PLANNING_NAME_MAX)
    zone_id: UUID | None = None
    location_text: str | None = Field(
        default=None, max_length=LOCATION_TEXT_MAX
    )


class TaskItemsBody(StrictBody):
    """承載 IP-R20 的草稿任務新查核項目集合。

    空陣列與重複項目不在此擋下，交給服務層依序檢查：先看 Plan 與 Task
    狀態（409），再回 ``inspection_task.items_required`` 等項目錯誤，
    與建立任務的錯誤碼一致。
    """

    item_ids: list[UUID] = Field(max_length=ITEM_IDS_MAX)


class ProjectNumericStandardBody(NumericStandardBody):
    """以 client_id 綁定同項次實測欄位，讓新欄位尚無 id 時也可建立對應。"""

    measurement_field_client_id: UUID


class ProjectMeasurementFieldBody(MeasurementFieldBody):
    """保留欄位身分，供 IP-R13 判別新增與更正。"""

    id: UUID | None = None
    client_id: UUID


class ProjectPointBody(PointBody):
    """保留項次身分，供 IP-R13 限制不重查時的結構變動。"""

    id: UUID | None = None
    numeric_standard: ProjectNumericStandardBody | None = None
    measurement_fields: list[ProjectMeasurementFieldBody] = Field(
        default_factory=list, max_length=MEASUREMENT_FIELDS_MAX
    )


class ProjectCreateMeasurementFieldBody(ProjectMeasurementFieldBody):
    """IP-R34：新項目尚無欄位身分，id 只能省略或為 null。"""

    id: None = None


class ProjectCreatePointBody(ProjectPointBody):
    """IP-R34：新項目尚無項次身分；非空 id 由請求模型回欄位錯誤。"""

    id: None = None
    measurement_fields: list[ProjectCreateMeasurementFieldBody] = Field(
        default_factory=list, max_length=MEASUREMENT_FIELDS_MAX
    )


class ProjectItemPatchBody(StrictBody):
    """承載完整結構及 KD-55 的重新查核選擇。"""

    title: str | None = Field(default=None, min_length=1, max_length=TITLE_MAX)
    instruction: str | None = Field(default=None, max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectPointBody] | None = Field(
        default=None, max_length=POINTS_MAX
    )
    reinspect: bool | None = None


class ProjectItemCreateBody(StrictBody):
    """IP-R34：只收自建內容，來源、配號、修訂與重查選擇不由用戶端指定。"""

    title: str = Field(min_length=1, max_length=TITLE_MAX)
    instruction: str = Field(default="", max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectCreatePointBody] = Field(
        default_factory=list, max_length=POINTS_MAX
    )

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, title: str) -> str:
        """空白名稱須回 title 欄位錯誤，不能儲存看似空白的項目。"""
        if not title.strip():
            raise ValueError("title cannot be blank")
        return title.strip()


def _call(function, *args, **kwargs):
    try:
        return function(*args, **kwargs)
    except PlanningError as exc:
        response = _planning_error_response(exc.code)
        if response is None:
            raise
        raise APIError(response[0], response[1]) from exc


def _planning_error_response(
    error_code: str,
) -> tuple[ErrorCode, int] | None:
    namespace, separator, detail = error_code.partition(".")
    if not separator:
        return None
    if detail == "not_found":
        return ErrorCode.RESOURCE_NOT_FOUND, 404
    if namespace == "authorization" and detail == "forbidden":
        return ErrorCode.PERMISSION_DENIED, 403
    if namespace == "project_inspection_item":
        if detail == "revision_not_increased":
            return ErrorCode.REQUEST_VALIDATION_FAILED, 422
    try:
        code = ErrorCode(error_code)
    except ValueError:
        return None
    if detail == "not_found":
        status_code = 404
    elif detail in {
        "archived",
        "invalid_transition",
        "location_locked",
        "name_conflict",
        "in_use",
    }:
        status_code = 409
    else:
        status_code = 422
    return code, status_code


def _is_project_member(
    db: Session, *, user_id: UUID, project_id: UUID
) -> bool:
    """透過 DOM-R69 單一入口檢查成員身分，包含沒有角色的成員。"""
    access = calculate_effective_access(
        db, user_id=user_id, project_id=project_id
    )
    return project_id in access.project_memberships


def _resource_permission(resource_type: str, permission: str):
    def check(
        request: Request,
        db: Session = Depends(get_db, scope="function"),  # noqa
        user: User = Depends(require_login, scope="function"),  # noqa
    ) -> User:
        model = InspectionPlan if resource_type == "plan" else InspectionTask
        parameter = "plan_id" if resource_type == "plan" else "task_id"
        resource_id = request.path_params.get(parameter)
        try:
            parsed_id = UUID(str(resource_id))
        except ValueError as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        resource = db.get(model, parsed_id)
        if resource is None:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        if user.is_admin:
            return user
        access = calculate_effective_access(
            db, user_id=user.id, project_id=resource.project_id
        )
        if resource.project_id not in access.project_memberships:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        module = permission_code_module(permission)
        module_use = f"{module}.use" if module is not None else None
        if (
            permission not in access.project_permissions
            or module_use not in access.module_permissions
        ):
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    return check


def _task_read_permission():
    def check(
        task_id: UUID,
        db: Session = Depends(get_db, scope="function"),  # noqa
        user: User = Depends(require_login, scope="function"),  # noqa
    ) -> User:
        task = db.get(InspectionTask, task_id)
        if task is None:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        access = calculate_effective_access(
            db, user_id=user.id, project_id=task.project_id
        )
        permissions = access.project_permissions
        module = permission_code_module("inspection_task.read")
        module_use = f"{module}.use" if module is not None else None
        if not user.is_admin and (
            not {
                "inspection_task.read",
                "inspection_task.inspect",
            }
            & permissions
            or module_use not in access.module_permissions
        ):
            if task.project_id not in access.project_memberships:
                raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        if (
            not user.is_admin
            and task.status == "DRAFT"
            and not has_project_office_access(
                db, user_id=user.id, project_id=task.project_id
            )
        ):
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        return user

    return check


def _zone(db: Session, zone_id: UUID | None) -> dict[str, Any] | None:
    if zone_id is None:
        return None
    zone = db.get(ProjectZone, zone_id)
    return {"id": zone.id, "name": zone.name} if zone else None


def _task_summary(db: Session, task: InspectionTask) -> dict[str, Any]:
    return _task_summaries(db, [task])[0]


def _task_summaries(
    db: Session, tasks: Sequence[InspectionTask]
) -> list[dict[str, Any]]:
    """Serialize tasks with a fixed number of batched queries (#462)."""
    associations = load_grouped(
        db,
        TaskInspectionItem.task_id,
        [task.id for task in tasks],
        TaskInspectionItem.created_at,
        TaskInspectionItem.id,
    )
    snapshots = load_grouped(
        db,
        TaskRequirementSnapshot.task_inspection_item_id,
        [row.id for rows in associations.values() for row in rows],
        TaskRequirementSnapshot.revision,
        TaskRequirementSnapshot.id,
    )
    rendered = _render_snapshots(
        db, [row for rows in snapshots.values() for row in rows]
    )
    users_by_id = load_by_id(
        db,
        User,
        [
            user_id
            for task in tasks
            for user_id in (
                task.assignee_id,
                task.completed_by if not task.completed_by_snapshot else None,
            )
            if user_id is not None
        ],
    )
    plans = load_by_id(db, InspectionPlan, [task.plan_id for task in tasks])
    zones = load_by_id(
        db,
        ProjectZone,
        [task.zone_id for task in tasks if task.zone_id is not None],
    )
    from app.services.completion_validation import defect_counts
    from app.services.result_follow_ups import follow_up_counts

    defects = defect_counts(db, [task.id for task in tasks])
    improved = follow_up_counts(db, [task.id for task in tasks])
    result = []
    for task in tasks:
        details = []
        for association in associations.get(task.id, ()):
            rows = snapshots.get(association.id, ())
            current = next((row for row in rows if row.is_current), None)
            details.append(
                {
                    "id": association.project_inspection_item_id,
                    "status": association.item_status,
                    "needs_reinspection": association.needs_reinspection,
                    "snapshots": [rendered[row.id] for row in rows],
                    "current_snapshot": rendered[current.id]
                    if current
                    else None,
                }
            )
        assignee = users_by_id.get(task.assignee_id)
        plan = plans[task.plan_id]
        zone = zones.get(task.zone_id)
        result.append(
            {
                "id": task.id,
                "project_id": task.project_id,
                "plan_id": task.plan_id,
                "plan": {
                    "id": plan.id,
                    "name": plan.name,
                    "archived": plan.is_archived,
                },
                "item_summary": {
                    "first_title": (
                        details[0]["current_snapshot"]["title"]
                        if details and details[0]["current_snapshot"]
                        else None
                    ),
                    "count": len(details),
                },
                "name": task.name,
                "status": task.status,
                "inspection_level": task.inspection_level,
                "zone_id": task.zone_id,
                "zone": {"id": zone.id, "name": zone.name} if zone else None,
                "location_text": task.location_text,
                "assignee_id": task.assignee_id,
                "assignee": (
                    {**_person(assignee), "is_active": assignee.is_active}
                    if assignee
                    else None
                ),
                "started_by": task.started_by,
                "completed_by": task.completed_by,
                "completed_by_user": (
                    {
                        "id": task.completed_by,
                        "name_zh": task.completed_by_snapshot["name_zh"],
                    }
                    if task.completed_by and task.completed_by_snapshot
                    else (
                        {
                            "id": users_by_id[task.completed_by].id,
                            "name_zh": users_by_id[task.completed_by].name_zh,
                        }
                        if task.completed_by in users_by_id
                        else None
                    )
                ),
                "has_defects": defects.get(task.id, 0) > 0,
                "defect_count": defects.get(task.id, 0),
                "improved_count": improved.get(task.id, 0),
                "cancellation_reason": task.cancellation_reason,
                "cancelled_from": task.cancelled_from_status,
                "dispatched_at": (
                    format_utc(task.dispatched_at)
                    if task.dispatched_at is not None
                    else None
                ),
                "items": details,
                "created_at": format_utc(task.created_at),
                "updated_at": format_utc(task.updated_at),
            }
        )
    return result


def _field_task_summary(
    db: Session,
    task: InspectionTask,
    *,
    detail: bool,
    viewer_id: UUID | None = None,
) -> dict[str, Any]:
    project = db.get(Project, task.project_id)
    assignee = db.get(User, task.assignee_id) if task.assignee_id else None
    # IP-R12：清單已排除封存計畫；詳情需讀封存狀態以中性呈現歷史任務。
    plan = db.get(InspectionPlan, task.plan_id) if detail else None
    result: dict[str, Any] = {
        "id": task.id,
        "project_id": task.project_id,
        "project_name": project.name if project else None,
        "plan_archived": bool(plan and plan.is_archived),
        "name": task.name,
        "status": task.status,
        "dispatched_at": (
            format_utc(task.dispatched_at)
            if task.dispatched_at is not None
            else None
        ),
        "location": {
            "zone_name": (_zone(db, task.zone_id) or {}).get("name"),
            "location_text": task.location_text,
        },
        "suggested_assignee": (
            {"name_zh": assignee.name_zh, "is_active": assignee.is_active}
            if assignee
            else None
        ),
    }
    if not detail:
        return result
    # IP-R12：現場保留 is_active 與封存狀態，才能區分待改派與歷史紀錄。
    # 顯示名稱足以辨認建議人；省略帳號與 id，避免推測他人身分。
    # is_me 讓使用者辨認自己，而不必用可能重複的名稱比較。
    if assignee is not None and result["suggested_assignee"] is not None:
        result["suggested_assignee"]["is_me"] = assignee.id == viewer_id
    starter = db.get(User, task.started_by) if task.started_by else None
    started_name = (
        task.started_by_snapshot.get("name_zh")
        if task.started_by_snapshot
        else starter.name_zh
        if starter
        else None
    )
    result["started_by"] = (
        {
            "name_zh": started_name,
            "is_me": task.started_by == viewer_id,
            "name_source": (
                task.started_by_snapshot.get("source")
                if task.started_by_snapshot
                else None
            ),
        }
        if task.started_by and started_name is not None
        else None
    )
    # CMV-R22：完成者使用完成當下快照；不能由作答者或改名後資料推測。
    completer = db.get(User, task.completed_by) if task.completed_by else None
    name = (
        task.completed_by_snapshot.get("name_zh")
        if task.completed_by_snapshot
        else completer.name_zh
        if completer
        else None
    )
    completed = task.status == "COMPLETED"
    result["completed_by"] = (
        {
            "name_zh": name,
            "is_me": task.completed_by == viewer_id,
            "name_source": (
                task.completed_by_snapshot.get("name_source")
                if task.completed_by_snapshot
                else None
            ),
        }
        if completed and task.completed_by
        else None
    )
    result["proxy_entry"] = completed and task.proxy_entry
    result["actual_inspector"] = (
        (task.actual_inspector if task.proxy_entry else name)
        if completed
        else None
    )
    result["cancellation_reason"] = (
        task.cancellation_reason if task.status == "CANCELLED" else None
    )
    summary = _task_summary(db, task)
    result["has_defects"] = summary["has_defects"]
    result["defect_count"] = summary["defect_count"]
    result["items"] = []
    for item in summary["items"]:
        current = item["current_snapshot"]
        if current is None:
            continue
        points = []
        for point in current["inspection_points"]:
            numeric = point["numeric_standard"]
            points.append(
                {
                    "sequence": point["sequence"],
                    "title": point["title"],
                    "instruction": point["instruction"],
                    "text_standard": point["text_standard"],
                    "numeric_standard": numeric,
                    "measurement_fields": [
                        {
                            key: field[key]
                            for key in (
                                "id",
                                "name",
                                "field_type",
                                "unit",
                            )
                        }
                        for field in point["measurement_fields"]
                    ],
                    "evidence_requirements": point["evidence_requirements"],
                }
            )
        result["items"].append(
            {
                "title": current["title"],
                "instruction": current["instruction"],
                "inspection_points": points,
            }
        )
    return result


def _person(user: User) -> dict[str, Any]:
    return {"id": user.id, "username": user.username, "name_zh": user.name_zh}


def _render_snapshots(
    db: Session, snapshots: Sequence[TaskRequirementSnapshot]
) -> dict[UUID, dict[str, Any]]:
    """Render snapshots keyed by id, loading child rows in batches."""
    points = load_grouped(
        db,
        TaskSnapshotPoint.snapshot_id,
        [snapshot.id for snapshot in snapshots],
        TaskSnapshotPoint.sequence,
        TaskSnapshotPoint.id,
    )
    point_ids = [row.id for rows in points.values() for row in rows]
    texts = load_grouped(db, TaskSnapshotTextStandard.point_id, point_ids)
    numerics = load_grouped(
        db, TaskSnapshotNumericStandard.point_id, point_ids
    )
    fields = load_grouped(
        db,
        TaskSnapshotMeasurementField.point_id,
        point_ids,
        TaskSnapshotMeasurementField.sort_order,
        TaskSnapshotMeasurementField.id,
    )
    evidences = load_grouped(
        db,
        TaskSnapshotEvidenceRequirement.point_id,
        point_ids,
        TaskSnapshotEvidenceRequirement.id,
    )
    result: dict[UUID, dict[str, Any]] = {}
    for snapshot in snapshots:
        rendered = []
        for point in points.get(snapshot.id, ()):
            text = next(iter(texts.get(point.id, ())), None)
            numeric = next(iter(numerics.get(point.id, ())), None)
            rendered.append(
                {
                    "sequence": point.sequence,
                    "title": point.title,
                    "instruction": point.instruction,
                    "text_standard": {"text": text.text} if text else None,
                    "numeric_standard": {
                        "value": numeric.value,
                        "condition": numeric.condition,
                        "unit": numeric.unit,
                        "tolerance": numeric.tolerance,
                        "range_form": numeric.range_form,
                        "lower_bound": numeric.lower_bound,
                        "upper_bound": numeric.upper_bound,
                        "measurement_field_id": (
                            numeric.source_measurement_field_id
                        ),
                    }
                    if numeric
                    else None,
                    "measurement_fields": [
                        {
                            "id": f.source_field_id,
                            "name": f.name,
                            "field_type": f.field_type,
                            "unit": f.unit,
                        }
                        for f in fields.get(point.id, ())
                    ],
                    "evidence_requirements": [
                        {
                            "evidence_type": e.evidence_type,
                            "required": e.required,
                            "min_count": e.min_count,
                            "max_count": e.max_count,
                        }
                        for e in evidences.get(point.id, ())
                    ],
                }
            )
        result[snapshot.id] = {
            "revision": snapshot.revision,
            "source_standard_revision": snapshot.source_standard_revision,
            "title": snapshot.title,
            "instruction": snapshot.instruction,
            "source_template_name": snapshot.source_template_name,
            "is_current": snapshot.is_current,
            "superseded_reason": snapshot.superseded_reason,
            "superseded_at": format_utc(snapshot.superseded_at)
            if snapshot.superseded_at
            else None,
            "inspection_points": rendered,
        }
    return result


def _plan_summary(
    db: Session, plan: InspectionPlan, *, with_tasks: bool = False
) -> dict[str, Any]:
    result = {
        "id": plan.id,
        "project_id": plan.project_id,
        "name": plan.name,
        "status": "ARCHIVED" if plan.is_archived else plan.status,
        "archived": plan.is_archived,
        "planned_completion_date": plan.planned_completion_date,
        "created_at": format_utc(plan.created_at),
        "updated_at": format_utc(plan.updated_at),
    }
    if with_tasks:
        tasks = list(
            db.scalars(
                select(InspectionTask)
                .where(
                    InspectionTask.plan_id == plan.id,
                    *inspection_task_visibility_filters(
                        db, project_id=plan.project_id
                    ),
                )
                .order_by(InspectionTask.created_at, InspectionTask.id)
            ).all()
        )
        result["tasks"] = _task_summaries(db, tasks)
    return result


def _one_plan(db: Session, plan_id: UUID) -> InspectionPlan:
    plan = db.get(InspectionPlan, plan_id)
    if plan is None:
        _call(get_inspection_plan, db, plan_id=plan_id)
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return plan


def _one_task(db: Session, task_id: UUID) -> InspectionTask:
    task = db.get(InspectionTask, task_id)
    if task is None:
        _call(get_inspection_task, db, task_id=task_id)
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return task


@router.get(
    "/projects/{project_id}/inspection-plans",
    dependencies=[
        Depends(
            require_project_permission("inspection_plan.read"),
            scope="function",
        ),
    ],
)
def plans(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
):
    """列出專案 Plan；缺 inspection_plan.read 時拒絕。"""
    return page(
        db,
        InspectionPlan,
        cursor=cursor,
        limit=limit,
        filters=(InspectionPlan.project_id == project_id,),
        serialize=lambda row: _plan_summary(db, row),
    )


@router.post(
    "/projects/{project_id}/inspection-plans",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("inspection_plan.create"),
            scope="function",
        ),
    ],
)
def create_plan(
    project_id: UUID, body: PlanCreateBody, db: Session = _db_dependency
):
    """建立 DRAFT Plan；缺建立權限或名稱無效時拒絕。"""
    row = _call(
        create_inspection_plan,
        db,
        project_id=project_id,
        name=body.name,
        planned_completion_date=body.planned_completion_date,
    )
    return _plan_summary(db, row)


@router.get("/projects/{project_id}/zones")
def zones(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
    _user: User = _login_dependency,
):
    """依 IP-R10 列出分區；無 Plan 或分區讀取權限時拒絕。"""
    # inspection_plan.read 也可取顯示 Plan 所需的分區名稱。
    permissions = project_permissions_for(db, project_id)
    if (
        not _user.is_admin
        and not {"project_zone.read", "inspection_plan.read"} & permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    _project_exists(db, project_id)
    return page(
        db,
        ProjectZone,
        cursor=cursor,
        limit=limit,
        filters=(ProjectZone.project_id == project_id,),
        serialize=lambda z: {
            "id": z.id,
            "project_id": z.project_id,
            "name": z.name,
        },
    )


_manage_project_zone = require_project_permission("project_zone.manage")


@router.post(
    "/projects/{project_id}/zones",
    status_code=201,
    dependencies=[Depends(_manage_project_zone, scope="function")],
)
def add_zone(project_id: UUID, body: NameBody, db: Session = _db_dependency):
    """建立專案分區；缺管理權限或名稱衝突時拒絕。"""
    return _zone_response(
        _call(create_project_zone, db, project_id=project_id, name=body.name),
        include_project=True,
    )


@router.patch(
    "/projects/{project_id}/zones/{zone_id}",
    dependencies=[
        Depends(
            require_project_permission(
                "project_zone.manage", uuid_path_params=("zone_id",)
            ),
            scope="function",
        )
    ],
)
def patch_zone(
    project_id: UUID,
    zone_id: UUID,
    body: NameBody,
    db: Session = _db_dependency,
):
    """更名專案分區；跨專案或不存在的 id 回 404。"""
    zone = db.scalar(
        select(ProjectZone).where(
            ProjectZone.id == zone_id, ProjectZone.project_id == project_id
        )
    )
    if zone is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return _zone_response(
        _call(rename_project_zone, db, zone, name=body.name),
        include_project=True,
    )


def _zone_response(zone: ProjectZone, *, include_project: bool = False):
    result = {"id": zone.id, "name": zone.name}
    if include_project:
        result["project_id"] = zone.project_id
    return result


@router.delete(
    "/projects/{project_id}/zones/{zone_id}",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission(
                "project_zone.manage", uuid_path_params=("zone_id",)
            ),
            scope="function",
        )
    ],
)
def remove_zone(project_id: UUID, zone_id: UUID, db: Session = _db_dependency):
    """刪除未使用分區；依 IP-R10 拒絕仍被 Task 引用者。"""
    zone = db.scalar(
        select(ProjectZone).where(
            ProjectZone.id == zone_id, ProjectZone.project_id == project_id
        )
    )
    if zone is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    _call(delete_project_zone, db, zone)


@router.get(
    "/inspection-plans/{plan_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.read"),
            scope="function",
        ),
    ],
)
def get_plan(plan_id: UUID, db: Session = _db_dependency):
    """讀取 Plan 與所屬 Task；不存在或無讀取權限時拒絕。"""
    row = _call(get_inspection_plan, db, plan_id=plan_id)
    return _plan_summary(db, row, with_tasks=True)


@router.patch(
    "/inspection-plans/{plan_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.manage"),
            scope="function",
        ),
    ],
)
def patch_plan(
    plan_id: UUID, body: PlanPatchBody, db: Session = _db_dependency
):
    """依 IP-R31 修改名稱及日期；封存、空更新與 null 名稱拒絕。"""
    if not body.model_fields_set or (
        "name" in body.model_fields_set and body.name is None
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    row = _one_plan(db, plan_id)
    if body.name is not None:
        row = _call(rename_inspection_plan, db, row, name=body.name)
    if "planned_completion_date" in body.model_fields_set:
        row = _call(
            update_plan_completion_date,
            db,
            row,
            value=body.planned_completion_date,
        )
    return _plan_summary(db, row)


@router.post(
    "/inspection-plans/{plan_id}/tasks",
    status_code=201,
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_task.create"),
            scope="function",
        ),
    ],
)
def add_task(
    plan_id: UUID, body: TaskCreateBody, db: Session = _db_dependency
):
    """依 IP-R02 建立多項目 DRAFT Task；無效來源或地點時拒絕。"""
    plan = _one_plan(db, plan_id)
    task = _call(
        create_inspection_task,
        db,
        plan=plan,
        project_inspection_item_ids=body.item_ids,
        name=body.name,
        zone_id=body.zone_id,
        location_text=body.location_text,
        assignee_id=body.suggested_assignee_id,
    )
    return _task_summary(db, task)


@router.get(
    "/inspection-plans/{plan_id}/tasks",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.read"),
            scope="function",
        ),
    ],
)
def plan_tasks(
    plan_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
):
    """列出 Plan Task；依 IP-R09 隱藏現場不可見的草稿。"""
    plan = _call(get_inspection_plan, db, plan_id=plan_id)
    return page(
        db,
        InspectionTask,
        cursor=cursor,
        limit=limit,
        filters=(
            InspectionTask.plan_id == plan.id,
            *inspection_task_visibility_filters(
                db, project_id=plan.project_id
            ),
        ),
        serialize_batch=lambda rows: _task_summaries(db, rows),
    )


@router.get(
    "/projects/{project_id}/inspection-tasks",
    dependencies=[Depends(require_login_access, scope="function")],
)
def project_tasks(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    status: Literal[
        "DRAFT", "PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"
    ]
    | None = None,
    needs_reinspection: Literal["true"] | None = None,
    db: Session = _db_dependency,
):
    """依 IP-R18 以資料庫篩選專案 Task 並按派出時間倒序分頁。"""
    filters = list(
        _call(inspection_task_list_filters, db, project_id=project_id)
    )
    _project_exists(db, project_id)
    if status is not None:
        filters.append(InspectionTask.status == status)
    if needs_reinspection:
        # IP-R30 的待重查數排除封存計畫，且只計至少一項待重查的任務。
        filters.extend(
            (
                InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
                InspectionTask.plan_id.in_(
                    select(InspectionPlan.id).where(
                        InspectionPlan.is_archived.is_(False)
                    )
                ),
                InspectionTask.id.in_(
                    select(TaskInspectionItem.task_id).where(
                        TaskInspectionItem.needs_reinspection.is_(True)
                    )
                ),
            )
        )

    sort_time = func.coalesce(
        InspectionTask.dispatched_at, InspectionTask.created_at
    )
    key = _project_task_cursor_key(cursor, status, bool(needs_reinspection))
    statement = select(InspectionTask).where(*filters)
    if key is not None:
        timestamp, identifier = key
        statement = statement.where(
            or_(
                sort_time < timestamp,
                and_(sort_time == timestamp, InspectionTask.id < identifier),
            )
        )
    rows = db.scalars(
        statement.order_by(sort_time.desc(), InspectionTask.id.desc()).limit(
            limit + 1
        )
    ).all()
    items = rows[:limit]
    next_cursor = None
    if len(rows) > limit:
        last = items[-1]
        next_cursor = _encode_project_task_cursor(
            last.dispatched_at or last.created_at,
            last.id,
            status,
            bool(needs_reinspection),
        )
    return {
        "items": _task_summaries(db, items),
        "next_cursor": next_cursor,
    }


def _encode_project_task_cursor(
    timestamp: Any,
    identifier: UUID,
    status: str | None,
    needs_reinspection: bool,
) -> str:
    """依 IP-R18 將排序鍵及篩選一併綁定，避免跨篩選沿用 cursor。"""
    payload = {
        "key": encode_page_cursor(timestamp, identifier),
        "status": status,
        "needs_reinspection": needs_reinspection,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _project_task_cursor_key(
    cursor: str | None,
    status: str | None,
    needs_reinspection: bool,
) -> tuple[Any, UUID] | None:
    if cursor is None:
        return None
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        payload = json.loads(raw.decode("utf-8"))
        if (
            not isinstance(payload, dict)
            or set(payload) != {"key", "status", "needs_reinspection"}
            or payload["status"] != status
            or payload["needs_reinspection"] is not needs_reinspection
        ):
            raise ValueError("cursor filter mismatch")
        key = page_cursor_key(payload["key"])
        if (
            key is None
            or _encode_project_task_cursor(*key, status, needs_reinspection)
            != cursor
        ):
            raise ValueError("invalid cursor")
        return key
    except (
        ValueError,
        TypeError,
        AttributeError,
        UnicodeDecodeError,
        binascii.Error,
        json.JSONDecodeError,
    ) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc


@router.get(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}/tasks",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def item_tasks(
    project_id: UUID,
    project_inspection_item_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
):
    """列出使用指定項目的 Task；無編輯權限或項目不存在時拒絕。"""
    _project_exists(db, project_id)
    item = db.scalar(
        select(ProjectInspectionItem).where(
            ProjectInspectionItem.id == project_inspection_item_id,
            ProjectInspectionItem.project_id == project_id,
        )
    )
    if item is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    task_ids = select(TaskInspectionItem.task_id).where(
        TaskInspectionItem.project_inspection_item_id == item.id
    )
    return page(
        db,
        InspectionTask,
        cursor=cursor,
        limit=limit,
        filters=(
            InspectionTask.project_id == project_id,
            InspectionTask.id.in_(task_ids),
        ),
        serialize_batch=lambda rows: _impact_summaries(
            db, rows, project_inspection_item_id
        ),
    )


def _impact_summaries(
    db: Session, tasks: Sequence[InspectionTask], source_item_id: UUID
):
    from app.models import Evidence, InspectionResult

    # CMV-R15／FEV-R20：以受影響項目批次查有效照片或結果，
    # 不誤算同 Task 的其他項目，亦不隨 Task 數增加查詢。
    with_photos = (
        set(
            db.scalars(
                select(TaskInspectionItem.task_id)
                .join(
                    Evidence,
                    Evidence.task_inspection_item_id == TaskInspectionItem.id,
                )
                .where(
                    TaskInspectionItem.task_id.in_(
                        [task.id for task in tasks]
                    ),
                    TaskInspectionItem.project_inspection_item_id
                    == source_item_id,
                    Evidence.deleted_at.is_(None),
                    Evidence.voided_at.is_(None),
                )
                .distinct()
            )
        )
        if tasks
        else set()
    )
    with_results = (
        set(
            db.scalars(
                select(TaskInspectionItem.task_id)
                .join(
                    InspectionResult,
                    InspectionResult.task_inspection_item_id
                    == TaskInspectionItem.id,
                )
                .where(
                    TaskInspectionItem.task_id.in_(
                        [task.id for task in tasks]
                    ),
                    TaskInspectionItem.project_inspection_item_id
                    == source_item_id,
                    InspectionResult.voided_at.is_(None),
                )
                .distinct()
            )
        )
        if tasks
        else set()
    )
    plans = load_by_id(db, InspectionPlan, [task.plan_id for task in tasks])
    summaries = _task_summaries(db, tasks)
    for task, summary in zip(tasks, summaries, strict=True):
        plan = plans.get(task.plan_id)
        summary.update(
            {
                "plan_name": plan.name if plan else None,
                "plan_archived": bool(plan and plan.is_archived),
                "has_result": task.id in with_photos | with_results,
            }
        )
    return summaries


@router.get("/projects/{project_id}/inspection-task-assignees")
def assignees(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
    _user: User = _login_dependency,
):
    """列出有查核權限的專案成員；無建立或指派權限時拒絕。"""
    access = calculate_effective_access(
        db, user_id=_user.id, project_id=project_id
    )
    if not access.is_admin and (
        "inspection.use" not in access.module_permissions
        or not {
            "inspection_task.create",
            "inspection_task.assign",
        }
        & access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    _project_exists(db, project_id)
    candidate_ids = project_member_ids_with_permission(
        db,
        project_id=project_id,
        permission_code="inspection_task.inspect",
        active_only=True,
        module_permission_code="inspection.use",
    )
    return page(
        db,
        User,
        cursor=cursor,
        limit=limit,
        filters=(User.id.in_(candidate_ids),),
        serialize=_person,
    )


@router.post(
    "/inspection-tasks/{task_id}:dispatch",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.dispatch"),
            scope="function",
        ),
    ],
)
def dispatch(task_id: UUID, db: Session = _db_dependency):
    """依 IP-R09 派出 DRAFT Task；封存或狀態不符時拒絕。"""
    task = _one_task(db, task_id)
    return _task_summary(db, _call(dispatch_inspection_task, db, task))


_inspect_any_task = require_admin_or_any_project_permission(
    "inspection_task.inspect"
)


@router.get(
    "/field/inspection-tasks",
    dependencies=[Depends(_inspect_any_task, scope="function")],
)
def field_inspection_tasks(
    assigned_to_me: bool = True,
    project_id: UUID | None = None,
    status: Literal["PENDING", "IN_PROGRESS", "COMPLETED"] | None = None,
    completed_within_days: int = Query(default=14, ge=1, le=90),
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = _db_dependency,
    user: User = Depends(require_login, scope="function"),  # noqa
):
    """依 FUI-R05 列出有權限的未完成或近期已完成 Task。"""
    try:
        filters = field_inspection_task_filters(
            db,
            user_id=user.id,
            is_admin=user.is_admin,
            assigned_to_me=assigned_to_me,
            project_id=project_id,
            status=status,
        )
    except PlanningError as exc:
        response = _planning_error_response(exc.code)
        if response is None:
            raise
        raise APIError(response[0], response[1]) from exc
    key = page_cursor_key(cursor)
    statement = select(InspectionTask).where(*filters)
    completed = status == "COMPLETED"
    total_count = None
    if completed:
        completed_cutoff = utc_now() - timedelta(days=completed_within_days)
        statement = statement.where(
            InspectionTask.completed_at >= completed_cutoff
        )
        total_count = db.scalar(
            select(func.count())
            .select_from(InspectionTask)
            .where(*filters, InspectionTask.completed_at >= completed_cutoff)
        )
    if key is not None:
        sort_time = (
            InspectionTask.completed_at
            if completed
            else InspectionTask.dispatched_at
        )
        statement = statement.where(
            or_(
                sort_time < key[0],
                and_(sort_time == key[0], InspectionTask.id < key[1]),
            )
        )
    sort_time = (
        InspectionTask.completed_at
        if completed
        else InspectionTask.dispatched_at
    )
    ordering = (sort_time.desc(), InspectionTask.id.desc())
    if not completed:
        ordering = (
            InspectionTask.dispatched_at.desc().nulls_last(),
            InspectionTask.id.desc(),
        )
    page_rows = db.scalars(
        statement.order_by(*ordering).limit(limit + 1)
    ).all()
    items = page_rows[:limit]
    # 整頁期間保留引用列，避免序列化時逐筆重查資料庫（#462）。
    _projects = db.scalars(
        select(Project).where(
            Project.id.in_({task.project_id for task in items})
        )
    ).all()
    _assignees = db.scalars(
        select(User).where(
            User.id.in_(
                {
                    task.assignee_id
                    for task in items
                    if task.assignee_id is not None
                }
            )
        )
    ).all()
    _zones = db.scalars(
        select(ProjectZone).where(
            ProjectZone.id.in_(
                {task.zone_id for task in items if task.zone_id is not None}
            )
        )
    ).all()
    summaries: dict[UUID, tuple[str, int]] = {}
    if items:
        rows = db.execute(
            select(
                TaskInspectionItem.task_id,
                TaskInspectionItem.id,
                TaskRequirementSnapshot.title,
            )
            .join(
                TaskRequirementSnapshot,
                and_(
                    TaskRequirementSnapshot.task_inspection_item_id
                    == TaskInspectionItem.id,
                    TaskRequirementSnapshot.is_current.is_(True),
                ),
                isouter=True,
            )
            .where(
                TaskInspectionItem.task_id.in_([task.id for task in items]),
            )
            .order_by(
                TaskInspectionItem.task_id,
                TaskInspectionItem.created_at,
                TaskInspectionItem.id,
            )
        ).all()
        for task_id, _, title in rows:
            first, count = summaries.get(task_id, (title, 0))
            summaries[task_id] = (first, count + 1)
    next_cursor = None
    if len(page_rows) > limit:
        last = items[-1]
        cursor_time = last.completed_at if completed else last.dispatched_at
        if cursor_time is None:
            raise APIError(ErrorCode.SERVER_INTERNAL_ERROR, 500)
        next_cursor = encode_page_cursor(cursor_time, last.id)
    from app.services.completion_validation import defect_counts
    from app.services.result_follow_ups import follow_up_counts

    defects = defect_counts(db, [task.id for task in items])
    improved = follow_up_counts(db, [task.id for task in items])
    result = {
        "items": [
            {
                **_field_task_summary(db, task, detail=False),
                "has_defects": defects.get(task.id, 0) > 0,
                "defect_count": defects.get(task.id, 0),
                "improved_count": improved.get(task.id, 0),
                # FUI-R05：只有完成清單包含完成時間，未完成回應維持既有欄位。
                **(
                    {"completed_at": format_utc(task.completed_at)}
                    if completed and task.completed_at is not None
                    else {}
                ),
                "item_summary": {
                    "first_title": summaries.get(task.id, (None, 0))[0],
                    "item_count": summaries.get(task.id, (None, 0))[1],
                },
            }
            for task in items
        ],
        "next_cursor": next_cursor,
    }
    if completed:
        result["total_count"] = total_count or 0
    return result


@router.get(
    "/field/inspection-tasks/{task_id}",
    dependencies=[Depends(require_login_access, scope="function")],
)
def field_inspection_task(
    task_id: UUID,
    db: Session = _db_dependency,
    user: User = Depends(require_login, scope="function"),  # noqa
):
    """讀取現場 Task；依 IP-R09 隱藏草稿與無權限資源。"""
    task = _call(
        get_field_inspection_task,
        db,
        task_id=task_id,
        user_id=user.id,
    )
    return _field_task_summary(db, task, detail=True, viewer_id=user.id)


@router.post(
    "/inspection-tasks/{task_id}:assign",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.assign"),
            scope="function",
        ),
    ],
)
def assign(task_id: UUID, body: AssignBody, db: Session = _db_dependency):
    """修改建議指派人；封存 Plan 或無效候選人時拒絕。"""
    task = _one_task(db, task_id)
    return _task_summary(
        db,
        _call(assign_inspection_task, db, task, assignee_id=body.assignee_id),
    )


@router.post(
    "/inspection-tasks/{task_id}:start",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.inspect"),
            scope="function",
        ),
    ],
)
def start(task_id: UUID, db: Session = _db_dependency):
    """開始待辦 Task；無查核權限或狀態不符時拒絕。"""
    task = _one_task(db, task_id)
    return _task_summary(db, _call(start_inspection_task, db, task))


@router.post(
    "/inspection-tasks/{task_id}:complete",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.inspect"),
            scope="function",
        ),
    ],
)
def complete(
    task_id: UUID,
    body: CompleteBody | None = None,
    db: Session = _db_dependency,
):
    """完成 Task；依 IP-R06 拒絕仍待重新查核者。"""
    task = _one_task(db, task_id)
    values = body.model_dump() if body is not None else {}
    return _task_summary(
        db, _call(complete_inspection_task, db, task, **values)
    )


@router.get(
    "/inspection-tasks/{task_id}/inspector-candidates",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.inspect"),
            scope="function",
        ),
    ],
)
def inspector_candidates(
    task_id: UUID,
    db: Session = _db_dependency,
    # 路由只能有一個存取宣告，這裡改用未標記的 require_login 取得使用者。
    user: User = Depends(require_login, scope="function"),  # noqa: B008
):
    """CMV-R22：列出現場代登可選的實際檢查人（只有成員鍵與姓名）。"""
    from app.services.completion_validation import list_inspector_candidates

    task = _one_task(db, task_id)
    # FUI-R06：草稿任務不對現場人員公開，與完成預檢一致。
    if task.status == "DRAFT" and not user.is_admin:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return {"items": list_inspector_candidates(db, task)}


@router.delete(
    "/inspection-tasks/{task_id}",
    status_code=204,
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.delete_draft"),
            scope="function",
        ),
    ],
)
def delete_task(task_id: UUID, db: Session = _db_dependency):
    """硬刪除 DRAFT Task；已派出或封存時拒絕。"""
    task = _one_task(db, task_id)
    _call(delete_draft_inspection_task, db, task)


@router.post(
    "/inspection-tasks/{task_id}:cancel",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.cancel"),
            scope="function",
        ),
    ],
)
def cancel(
    task_id: UUID,
    body: CancelBody | None = None,
    db: Session = _db_dependency,
):
    """依 IP-R07 取消已派出且未完成的 Task；缺原因或狀態不符時拒絕。"""
    task = _one_task(db, task_id)
    reason = body.reason if body is not None else ""
    return _task_summary(
        db,
        _call(
            cancel_inspection_task,
            db,
            task,
            reason=reason,
        ),
    )


@router.post(
    "/inspection-tasks/{task_id}:restore",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.cancel"),
            scope="function",
        ),
    ],
)
def restore(task_id: UUID, db: Session = _db_dependency):
    """依 IP-R07 恢復取消的 Task；封存或非取消狀態時拒絕。"""
    task = _one_task(db, task_id)
    return _task_summary(db, _call(restore_inspection_task, db, task))


@router.patch(
    "/inspection-tasks/{task_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.manage"),
            scope="function",
        ),
    ],
)
def patch_task(
    task_id: UUID, body: TaskPatchBody, db: Session = _db_dependency
):
    """依 IP-R10 修改地點或依 IP-R17 修改名稱。"""
    task = _one_task(db, task_id)
    provided = body.model_fields_set
    if "name" in provided:
        if provided & {"zone_id", "location_text"}:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        return _task_summary(
            db,
            _call(rename_inspection_task, db, task, name=body.name or ""),
        )
    if not {"zone_id", "location_text"} <= provided:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return _task_summary(
        db,
        _call(
            update_task_location,
            db,
            task,
            zone_id=body.zone_id,
            location_text=body.location_text,
        ),
    )


@router.put(
    "/inspection-tasks/{task_id}/items",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("task", "inspection_task.manage"),
            scope="function",
        ),
    ],
)
def put_task_items(
    task_id: UUID, body: TaskItemsBody, db: Session = _db_dependency
):
    """依 IP-R20 重建 DRAFT Task 的項目與需求快照。"""
    task = _one_task(db, task_id)
    updated = _call(
        update_draft_task_items,
        db,
        task,
        item_ids=body.item_ids,
    )
    return _task_summary(db, updated)


@router.get(
    "/inspection-tasks/{task_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(_task_read_permission(), scope="function"),
    ],
)
def get_task(task_id: UUID, db: Session = _db_dependency):
    """依 IP-R19 回傳實際開始者與完成者的歷史姓名快照。"""
    task = _call(get_inspection_task, db, task_id=task_id)
    result = _task_summary(db, task)
    people = load_by_id(db, User, [task.started_by] if task.started_by else [])
    for field, person_id in (("started_by_user", task.started_by),):
        person = people.get(person_id)
        result[field] = (
            {"id": person.id, "name_zh": person.name_zh} if person else None
        )
    if task.started_by and task.started_by_snapshot:
        result["started_by_user"] = {
            "id": task.started_by,
            "name_zh": task.started_by_snapshot["name_zh"],
            "name_source": task.started_by_snapshot["source"],
        }
    if task.completed_by and task.completed_by_snapshot:
        result["completed_by_user"] = {
            "id": task.completed_by,
            "name_zh": task.completed_by_snapshot["name_zh"],
            "name_source": task.completed_by_snapshot.get("name_source"),
        }
    return result


@router.post(
    "/inspection-plans/{plan_id}:archive",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.archive"),
            scope="function",
        ),
    ],
)
def archive(plan_id: UUID, db: Session = _db_dependency):
    """依 KD-56 封存 Plan；無封存權限或 Plan 不存在時拒絕。"""
    plan = _one_plan(db, plan_id)
    return _plan_summary(
        db, _call(archive_inspection_plan, db, plan, archived=True)
    )


@router.post(
    "/inspection-plans/{plan_id}:unarchive",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.unarchive"),
            scope="function",
        ),
    ],
)
def unarchive(plan_id: UUID, db: Session = _db_dependency):
    """依 KD-56 取消封存；無取消封存權限時拒絕。"""
    plan = _one_plan(db, plan_id)
    return _plan_summary(
        db, _call(archive_inspection_plan, db, plan, archived=False)
    )


def _project_exists(db: Session, project_id: UUID) -> None:
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


@router.post(
    "/projects/{project_id}/inspection-items",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit", param_name="project_id"
            ),
            scope="function",
        )
    ],
)
def create_project_item(
    project_id: UUID,
    body: ProjectItemCreateBody,
    db: Session = _db_dependency,
):
    """IP-R34：不要求範本權限，直接建立專案自有查核項目。"""
    return _call(
        create_project_inspection_item, db, project_id=project_id, body=body
    )


@router.patch(
    "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def patch_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: ProjectItemPatchBody,
    db: Session = _db_dependency,
):
    """依 KD-55 修改專案項目；實際讀寫由服務層處理。"""
    return _call(
        edit_project_inspection_item,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        body=body,
    )


@router.delete(
    "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def delete_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> None:
    """#435：刪除沒有任務明細引用的專案查核項目。"""
    _call(
        delete_project_inspection_item,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
    )


@router.post(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}:deactivate",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def deactivate_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> dict:
    """依 IP-R23 停用項目，保留既有任務與查核紀錄。"""
    return _call(
        set_project_inspection_item_active,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        active=False,
    )


@router.post(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}:activate",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def activate_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> dict:
    """依 IP-R23 恢復項目，重新開放選用與編輯。"""
    return _call(
        set_project_inspection_item_active,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        active=True,
    )
