"""Task API：建立、查詢、指派、狀態轉換與查核項目修改。"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Query
from pydantic import (
    Field,
)
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    LOCATION_TEXT_MAX,
    LONG_TEXT_MAX,
    PLANNING_NAME_MAX,
)
from app.api.pagination import page
from app.api.sheet_transactions import retry_sheet_write
from app.api.v1.completion_validation import CompleteBody
from app.api.v1.inspection_planning_common import (
    StrictBody,
    _call,
    _db_dependency,
    _login_dependency,
    _project_exists,
    _resource_permission,
    _task_read_permission,
    router,
)
from app.api.v1.inspection_planning_task_views import (
    _one_task,
    _person,
)
from app.auth.access import (
    require_admin_or_any_project_permission,
    require_login_access,
)
from app.auth.dependencies import require_login
from app.models import (
    InspectionTask,
    User,
)
from app.schemas.inspection_sheet import (
    FieldSheetDetail,
    FieldSheetPage,
    FieldSheetQuery,
    Sheet,
    SheetDetail,
)
from app.services.inspection_planning_task_queries import (
    get_field_inspection_task,
    get_inspection_task,
)
from app.services.inspection_planning_tasks import (
    assign_inspection_task,
    cancel_inspection_task,
    complete_inspection_task,
    delete_draft_inspection_task,
    dispatch_inspection_task,
    rename_inspection_task,
    restore_inspection_task,
    start_inspection_task,
    update_task_location,
)
from app.services.permissions import (
    calculate_effective_access,
    project_member_ids_with_permission,
)
from app.services.sheet_queries import field_sheets
from app.services.sheet_scope import (
    viewer_for_all_projects,
    viewer_for_project,
)
from app.services.sheet_serialize import (
    field_detail_out,
    field_rows_out,
    sheet_detail_out,
    sheets_out,
)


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


# 舊現場頁固定用的頁大小；只用來辨識它的未完成清單呼叫（T40 移除）。
LEGACY_FIELD_PAGE_SIZE = 10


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


def _sheet(db: Session, task: InspectionTask) -> dict:
    """動作後回契約的 `Sheet`（與 :start、:complete 同一個序列化）。"""
    return sheets_out(db, [task], viewer_for_project(db, task.project_id))[0]


@router.post(
    "/inspection-tasks/{task_id}:dispatch",
    response_model=Sheet,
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
    return _sheet(db, _call(dispatch_inspection_task, db, task))


_inspect_any_task = require_admin_or_any_project_permission(
    "inspection_task.inspect"
)


@router.get(
    "/field/inspection-tasks",
    response_model=FieldSheetPage,
    dependencies=[Depends(_inspect_any_task, scope="function")],
)
def field_inspection_tasks(
    query: Annotated[FieldSheetQuery, Query()],
    db: Session = _db_dependency,
):
    """SHT-R88：我的查驗單，跨專案、已完成不限天數，附樓層與張數。"""
    scope = viewer_for_all_projects(db)
    # 指定專案時，非 Admin 必須在該專案有查核權限，否則 403（FUI-R05）。
    if query.project_id is not None and not scope.can_inspect(
        query.project_id
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    view = query.view.value if query.view else None
    # 舊現場頁過渡（T40 移除）：`status` 對應 `view`；沒帶任何新參數且
    # `limit=10`（舊頁的頁大小）時只回未完成的單，因為舊頁拒絕已完成列。
    if query.status is not None:
        view = {
            "PENDING": "WAITING",
            "IN_PROGRESS": "INCOMPLETE",
            "COMPLETED": "DONE",
        }[query.status]
    elif (
        view is None
        and query.floor is None
        and query.q is None
        and query.project_id is None
        and query.cursor is None
        and query.limit == LEGACY_FIELD_PAGE_SIZE
    ):
        view = "OPEN"
    tasks, next_cursor, header = field_sheets(
        db,
        scope,
        assigned_to_me=query.assigned_to_me,
        project_id=query.project_id,
        q=query.q or None,
        floor=query.floor or None,
        view=view,
        limit=query.limit,
        cursor=query.cursor,
        completed_within_days=query.completed_within_days,
    )
    total_count = header.pop("total_count", None)
    return {
        "items": field_rows_out(db, tasks, scope),
        "next_cursor": next_cursor,
        "header": header,
        "total_count": total_count,
    }


@router.get(
    "/field/inspection-tasks/{task_id}",
    response_model=FieldSheetDetail,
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
    return field_detail_out(db, task, viewer_for_all_projects(db))


@router.post(
    "/inspection-tasks/{task_id}:assign",
    response_model=Sheet,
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
    return _sheet(
        db,
        _call(assign_inspection_task, db, task, assignee_id=body.assignee_id),
    )


@router.post(
    "/inspection-tasks/{task_id}:start",
    response_model=Sheet,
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
    started = _call(start_inspection_task, db, task)
    return sheets_out(
        db, [started], viewer_for_project(db, started.project_id)
    )[0]


@router.post(
    "/inspection-tasks/{task_id}:complete",
    response_model=Sheet,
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
    """SHT-R50：完成與缺失建立同交易，鎖衝突重試時重新授權與取鎖。"""
    values = body.model_dump() if body is not None else {}

    def finish():
        task = _one_task(db, task_id)
        done = _call(complete_inspection_task, db, task, **values)
        return sheets_out(db, [done], viewer_for_project(db, done.project_id))[
            0
        ]

    return retry_sheet_write(db, finish)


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
            _resource_permission("task", "inspection_task.delete"),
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
    response_model=Sheet,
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
    return _sheet(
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
    response_model=Sheet,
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
    return _sheet(db, _call(restore_inspection_task, db, task))


@router.patch(
    "/inspection-tasks/{task_id}",
    response_model=Sheet,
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
        return _sheet(
            db,
            _call(rename_inspection_task, db, task, name=body.name or ""),
        )
    if not {"zone_id", "location_text"} <= provided:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return _sheet(
        db,
        _call(
            update_task_location,
            db,
            task,
            zone_id=body.zone_id,
            location_text=body.location_text,
        ),
    )


@router.get(
    "/inspection-tasks/{task_id}",
    response_model=SheetDetail,
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(_task_read_permission(), scope="function"),
    ],
)
def get_task(task_id: UUID, db: Session = _db_dependency):
    """單頁：`Sheet` 加快照、結果與暫存（SHT 端點 17）。"""
    task = _call(get_inspection_task, db, task_id=task_id)
    return sheet_detail_out(db, task, viewer_for_project(db, task.project_id))
