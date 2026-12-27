"""規劃 API 共用的 router、相依、請求基底、錯誤轉換與權限輔助函式。"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
)
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    PLANNING_NAME_MAX,
)
from app.auth.access import (
    require_login_access,
)
from app.auth.dependencies import get_db, require_login
from app.models import (
    InspectionTask,
    Project,
    ProjectZone,
    User,
)
from app.services.access_summary import has_project_office_access
from app.services.permissions import (
    calculate_effective_access,
)
from app.services.planning_common import (
    PlanningError,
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
    """承載分區名稱，由服務層驗證領域限制。"""

    # 與 ``app.template_structure.NameBody`` 同名，OpenAPI 的 schema 名稱
    # 由模組路徑區分；沿用拆檔前的路徑，名稱才不會變（零行為變更）。
    __module__ = "app.api.v1.inspection_planning"

    name: str = Field(max_length=PLANNING_NAME_MAX)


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
    if error_code.startswith("field."):
        return ErrorCode.REQUEST_VALIDATION_FAILED, 422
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
        "protected",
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


def _resource_permission_hint(permission: str):
    """只宣告逐筆服務授權的門檻，保留照片作者等既有條件判斷。"""

    def declared() -> None:
        """真正授權在端點的既有服務執行，此處不提供任何放行權。"""

    declared.__project_permission_code__ = permission  # type: ignore[attr-defined]
    return declared


def _resource_permission(
    resource_type: str, permission: str, *, hide_nonmember: bool = True
):
    def check(
        request: Request,
        db: Session = Depends(get_db, scope="function"),  # noqa
        user: User = Depends(require_login, scope="function"),  # noqa
    ) -> User:
        model = InspectionTask
        parameter = "task_id"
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
        if resource.status == "DRAFT" and (
            "inspection_task.create" not in access.project_permissions
        ):
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        if resource.project_id not in access.project_memberships:
            raise APIError(
                ErrorCode.RESOURCE_NOT_FOUND
                if hide_nonmember
                else ErrorCode.PERMISSION_DENIED,
                404 if hide_nonmember else 403,
            )
        if permission not in access.project_permissions:
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    # 只供生命週期守門判斷先後順序，實際授權仍由同一個check執行。
    check.__project_permission_code__ = permission  # type: ignore[attr-defined]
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
        if (
            not user.is_admin
            and not {
                "inspection_task.read",
                "inspection_task.inspect",
            }
            & permissions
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


def _project_exists(db: Session, project_id: UUID) -> None:
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
