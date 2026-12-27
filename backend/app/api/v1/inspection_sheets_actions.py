"""查驗單的狀態與動作端點（SHT 端點 18～20、23～26）。

刪除、修改、改派、派出、作廢、恢復與更正基本資料；開始、完成與讀取在
`inspection_planning_tasks`。每個端點的路由層只擋「至少要有的權限碼」，
依狀態而異的權限（例如已完成要經理）由服務層用 `sheet_action_rules`
在鎖內判斷，回 403；沒有人可以做的回 409。
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from fastapi.responses import JSONResponse
from pydantic import Field
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.sheet_transactions import retry_sheet_write
from app.api.v1.inspection_planning_common import _resource_permission
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.schemas.inspection_sheet import (
    AssignBody,
    CancelBody,
    CorrectBasicsBody,
    DispatchBody,
    Sheet,
    SheetPatch,
)
from app.services import inspection_sheets_actions as actions
from app.services.project_lifecycle import LifecycleError
from app.services.sheet_scope import viewer_for_project
from app.services.sheet_serialize import sheets_out

Db = Annotated[Session, Depends(get_db, scope="function")]

router = APIRouter(tags=["inspection-sheets"])


class LegacySheetPatch(SheetPatch):
    """過渡：主線舊畫面（TaskNameForm、TaskLocationForm）改名與改位置不帶
    `expected_row_version`。新契約的 `SheetPatch` 仍必填；這裡放寬成選填，
    沒帶就用鎖內目前的版本。移除條件：舊內業任務頁移除後（T40）改回
    `SheetPatch`；登記於暫存程式移除清單。
    """

    expected_row_version: Annotated[int, Field(ge=1)] | None = None  # type: ignore[assignment]


def _guards(code: str) -> list[Any]:
    return [
        Depends(require_login_access, scope="function"),
        Depends(_resource_permission("task", code), scope="function"),
    ]


def _sheet(db: Session, task) -> dict:
    return sheets_out(db, [task], viewer_for_project(db, task.project_id))[0]


def _run(db: Session, action: Callable[[], Any]) -> Any:
    """死結與忙碌重試；每次重試都從守門與授權重新開始（鎖序第 9 點）。"""
    try:
        return retry_sheet_write(db, action)
    except LifecycleError as error:
        raise APIError(ErrorCode(error.code), error.status) from error


def _refused(db: Session, error: actions.SheetActionError):
    """版本衝突要帶目前內容；其餘走共用錯誤封包。"""
    if error.current_task_id is not None:
        task = db.get(actions.InspectionTask, error.current_task_id)
        current = Sheet.model_validate(_sheet(db, task)).model_dump(
            mode="json"
        )
        return JSONResponse(
            status_code=error.status,
            content={
                "error": {
                    "code": error.code.value,
                    "details": error.details,
                },
                "current": current,
            },
        )
    raise APIError(
        error.code,
        error.status,
        fields=error.fields,
        details=error.details,
    )


def _respond(db: Session, action: Callable[[], Any]):
    try:
        task = _run(db, action)
    except actions.SheetActionError as error:
        return _refused(db, error)
    return _sheet(db, task)


@router.patch(
    "/inspection-tasks/{task_id}",
    response_model=Sheet,
    dependencies=_guards("inspection_task.manage"),
)
def patch_sheet(task_id: UUID, body: LegacySheetPatch, db: Db):
    """修改可改欄位；請帶 `expected_row_version`（SHT-R54）。"""
    return _respond(db, lambda: actions.patch_sheet(db, task_id, body))


@router.post(
    "/inspection-tasks/{task_id}:dispatch",
    response_model=Sheet,
    dependencies=_guards("inspection_task.dispatch"),
)
def dispatch_sheet(task_id: UUID, db: Db, body: DispatchBody | None = None):
    """派出草稿；沒有指派人回 422 `/assignee_id`。"""
    assignee = body.assignee_id if body else None
    return _respond(db, lambda: actions.dispatch_sheet(db, task_id, assignee))


@router.post(
    "/inspection-tasks/{task_id}:assign",
    response_model=Sheet,
    dependencies=_guards("inspection_task.assign"),
)
def assign_sheet(task_id: UUID, body: AssignBody, db: Db):
    """改派；清空指派只限草稿（SHT-R53）。"""
    return _respond(
        db, lambda: actions.assign_sheet(db, task_id, body.assignee_id)
    )


@router.post(
    "/inspection-tasks/{task_id}:cancel",
    response_model=Sheet,
    dependencies=_guards("inspection_task.cancel"),
)
def cancel_sheet(task_id: UUID, body: CancelBody, db: Db):
    """作廢；已完成者需經理，被已核發報告收錄的單不可作廢（R43、R45）。"""
    return _respond(db, lambda: actions.cancel_sheet(db, task_id, body.reason))


@router.post(
    "/inspection-tasks/{task_id}:restore",
    response_model=Sheet,
    dependencies=_guards("inspection_task.cancel"),
)
def restore_sheet(task_id: UUID, db: Db):
    """恢復回作廢前的狀態；作廢前已完成者需經理。"""
    return _respond(db, lambda: actions.restore_sheet(db, task_id))


@router.post(
    "/inspection-tasks/{task_id}:correct-basics",
    response_model=Sheet,
    dependencies=_guards("inspection_task.manage"),
)
def correct_sheet_basics(task_id: UUID, body: CorrectBasicsBody, db: Db):
    """已完成單更正基本資料，原因必填（SHT-R46）。"""
    return _respond(db, lambda: actions.correct_basics(db, task_id, body))


@router.delete(
    "/inspection-tasks/{task_id}",
    status_code=204,
    dependencies=_guards("inspection_task.delete"),
)
def delete_sheet(task_id: UUID, db: Db) -> Response:
    """刪除；有沒有紀錄在鎖內重判，有紀錄回 409 `has_record`（R41）。"""
    try:
        _run(db, lambda: actions.delete_sheet(db, task_id))
    except actions.SheetActionError as error:
        return _refused(db, error)
    return Response(status_code=204)
