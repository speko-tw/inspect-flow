"""查重複、批次派出及整批復原端點（SHT-R24～26）。"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db, require_login
from app.models import Project, User
from app.services import inspection_sheets_open as service
from app.services.permissions import calculate_effective_access
from app.services.planning_common import PlanningError
from app.services.project_lifecycle import LifecycleError

Db = Annotated[Session, Depends(get_db, scope="function")]


def project_scope(
    project_id: UUID,
    db: Db,
    user: Annotated[User, Depends(require_login, scope="function")],
):
    """不存在或非成員一律404，避免由權限差異洩露專案。"""
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if db.get(Project, project_id) is None or (
        not access.is_admin and project_id not in access.project_memberships
    ):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


router = APIRouter(
    tags=["inspection-sheets"],
    dependencies=[Depends(project_scope, scope="function")],
)


class StrictBody(BaseModel):
    """拒絕未知欄位，避免默默忽略錯誤操作。"""

    model_config = ConfigDict(extra="forbid")


class DuplicateItem(StrictBody):
    """一個待比對的名稱與位置。"""

    name: str = Field(min_length=1, max_length=128)
    zone_id: UUID | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value):
        """長度限制套在 trim 後的名稱（R26）。"""
        return value.strip() if isinstance(value, str) else value


class DuplicateBody(StrictBody):
    """一次比對一至五十個分項。"""

    items: list[DuplicateItem] = Field(min_length=1, max_length=50)


class DispatchBody(StrictBody):
    """同一位指派人與完整草稿集合。"""

    task_ids: list[UUID] = Field(min_length=1, max_length=50)
    assignee_id: UUID


class UndoBody(StrictBody):
    """建立群組識別，與批次標籤識別不同。"""

    creation_group_id: UUID


def call_operation(db: Session, operation, *args, **kwargs):
    """忙碌與死結最多重試兩次；每次回到服務層守門及授權。"""
    for attempt in range(3):
        try:
            return operation(db, *args, **kwargs)
        except LifecycleError as error:
            raise APIError(ErrorCode(error.code), error.status) from error
        except PlanningError as error:
            if error.code == "authorization.forbidden":
                raise APIError(ErrorCode.PERMISSION_DENIED, 403) from error
            if error.code.endswith(".not_found"):
                raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from error
            if error.code.startswith("field."):
                raise APIError(
                    ErrorCode.REQUEST_VALIDATION_FAILED,
                    422,
                    fields=error.fields,
                ) from error
            status = (
                409
                if error.code
                in {
                    "inspection_task.invalid_transition",
                    "inspection_task.undo_blocked",
                    "inspection_task.open_request_undone",
                    "inspection_batch.name_conflict",
                    "inspection_batch.in_use",
                }
                else 422
            )
            raise APIError(
                ErrorCode(error.code),
                status,
                fields=error.fields,
                details=getattr(error, "details", None),
            ) from error
        except (IntegrityError, OperationalError) as error:
            original = error.orig
            state = getattr(original, "sqlstate", None)
            if state in {
                "40001",
                "40P01",
                "55P03",
            } or "database is locked" in str(original):
                db.rollback()
                if attempt < 2:
                    continue
                raise APIError(ErrorCode.SERVER_BUSY, 503) from error
            if isinstance(error, IntegrityError):
                if (
                    state == "23505"
                    or "UNIQUE constraint failed: inspection_batches."
                    in str(original)
                ):
                    raise APIError(
                        ErrorCode.INSPECTION_BATCH_NAME_CONFLICT, 409
                    ) from error
                if state == "23503" or "FOREIGN KEY constraint failed" in str(
                    original
                ):
                    # 刪除與開單並行時由 RESTRICT 保護；先刪成功則開單回422。
                    code = (
                        ErrorCode.INSPECTION_BATCH_IN_USE
                        if operation is service.delete_batch
                        else ErrorCode.REQUEST_VALIDATION_FAILED
                    )
                    raise APIError(
                        code, 409 if operation is service.delete_batch else 422
                    ) from error
            raise
    raise AssertionError("unreachable")


@router.post(
    "/projects/{project_id}/inspection-tasks:check-duplicates",
    dependencies=[
        Depends(
            require_project_permission("inspection_task.create"),
            scope="function",
        )
    ],
)
def duplicates(project_id: UUID, body: DuplicateBody, db: Db):
    """回傳未完成的同名同位置單，提醒不擋後續建立。"""
    return {
        "items": call_operation(
            db,
            service.check_duplicates,
            project_id,
            [item.model_dump() for item in body.items],
        )
    }


@router.post(
    "/projects/{project_id}/inspection-tasks:dispatch-batch",
    dependencies=[
        Depends(
            require_project_permission("inspection_task.dispatch"),
            scope="function",
        )
    ],
)
def dispatch(project_id: UUID, body: DispatchBody, db: Db):
    """所有單都是本專案草稿且指派有效時才一起派出。"""
    return {
        "items": call_operation(
            db,
            service.dispatch_tasks,
            project_id,
            body.task_ids,
            body.assignee_id,
        )
    }


@router.post(
    "/projects/{project_id}/inspection-tasks:undo-batch",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.delete"),
            scope="function",
        )
    ],
)
def undo(project_id: UUID, body: UndoBody, db: Db):
    """在鎖內核對完整建立群組，全部刪除或全部保留。"""
    call_operation(
        db, service.undo_creation_group, project_id, body.creation_group_id
    )
