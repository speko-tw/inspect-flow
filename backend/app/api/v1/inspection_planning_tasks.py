"""Task API：建立、查詢、指派、狀態轉換與查核項目修改。"""

from __future__ import annotations

import base64
import binascii
import json
from datetime import timedelta
from typing import Any, Literal
from uuid import UUID

from fastapi import Depends, Query
from pydantic import (
    Field,
)
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    ITEM_IDS_MAX,
    LOCATION_TEXT_MAX,
    LONG_TEXT_MAX,
    PLANNING_NAME_MAX,
)
from app.api.pagination import encode_page_cursor, page, page_cursor_key
from app.api.time_format import format_utc
from app.api.v1.completion_validation import CompleteBody
from app.api.v1.inspection_planning_common import (
    StrictBody,
    _call,
    _db_dependency,
    _login_dependency,
    _planning_error_response,
    _project_exists,
    _resource_permission,
    _task_read_permission,
    router,
)
from app.api.v1.inspection_planning_plans import _one_plan
from app.api.v1.inspection_planning_task_views import (
    _field_task_summary,
    _impact_summaries,
    _one_task,
    _person,
    _task_summaries,
    _task_summary,
)
from app.auth.access import (
    require_admin_or_any_project_permission,
    require_login_access,
    require_project_permission,
)
from app.auth.dependencies import require_login
from app.db.clock import utc_now
from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    User,
)
from app.services.batch_load import load_by_id
from app.services.inspection_planning import (
    PlanningError,
    assign_inspection_task,
    cancel_inspection_task,
    complete_inspection_task,
    create_inspection_task,
    delete_draft_inspection_task,
    dispatch_inspection_task,
    field_inspection_task_filters,
    get_field_inspection_task,
    get_inspection_plan,
    get_inspection_task,
    inspection_task_list_filters,
    inspection_task_visibility_filters,
    rename_inspection_task,
    restore_inspection_task,
    start_inspection_task,
    update_draft_task_items,
    update_task_location,
)
from app.services.permissions import (
    calculate_effective_access,
    project_member_ids_with_permission,
)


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
    if (
        not access.is_admin
        and not {
            "inspection_task.create",
            "inspection_task.assign",
        }
        & access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    _project_exists(db, project_id)
    # IP-R12：候選為專案查核人員、工程師與經理（逐層包含）。
    candidate_ids = project_member_ids_with_permission(
        db,
        project_id=project_id,
        permission_code="inspection_task.inspect",
        active_only=True,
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
