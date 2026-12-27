"""生命週期共用依賴：由應用掛入全部專案／任務路由。"""

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import AccessLevel, _route_declaration
from app.auth.dependencies import get_db, require_login
from app.models import InspectionTask, Report, User
from app.services.permissions import (
    EffectiveAccess,
    calculate_effective_access,
)
from app.services.project_lifecycle import (
    LifecycleError,
    cancel_pending_removal,
    require_project_writable,
)


def lifecycle_api_error(exc: LifecycleError) -> APIError:
    """在邊界轉換 service 錯誤，保留 409 與必填原因欄位。"""
    return APIError(
        ErrorCode(exc.code),
        exc.status,
        fields=(
            [{"path": "/reason", "code": "field.required"}]
            if exc.code == "project.restore_reason_required"
            else None
        ),
    )


def guard_task_visibility(
    request: Request,
    db: Annotated[Session, Depends(get_db, scope="function")],
    user: Annotated[User, Depends(require_login, scope="function")],
) -> None:
    """SHT-R58：低角色對任務草稿的所有端點都和不存在一樣回404。"""
    raw = request.path_params.get("task_id")
    if raw is None:
        return
    try:
        identity = UUID(str(raw))
    except ValueError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    task = db.get(InspectionTask, identity)
    if task is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if task.status != "DRAFT" or user.is_admin:
        return
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    if "inspection_task.create" not in access.project_permissions:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


def _route_authorized(request: Request, access: EffectiveAccess) -> bool:
    """沿用路由的宣告碼；欠權時交原端點先回403，不做生命週期判斷。"""
    if access.is_admin:
        return True
    dependant = getattr(request.scope.get("route"), "dependant", None)
    dependencies = getattr(dependant, "dependencies", [])
    for dependency in dependencies:
        code = getattr(dependency.call, "__project_permission_code__", None)
        if code is not None and code not in access.project_permissions:
            return False
    declaration = _route_declaration(dependencies)
    if declaration is None:
        return True
    level = declaration.level
    if level is AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED:
        return access.has_all_projects_management
    if level is AccessLevel.TEMPLATE_MANAGEMENT_REQUIRED:
        return access.has_template_management
    if level is AccessLevel.PEOPLE_MANAGEMENT_REQUIRED:
        return access.has_people_management
    if level is AccessLevel.ADMIN_REQUIRED:
        return False
    if (
        level
        in {
            AccessLevel.PROJECT_PERMISSION_OR_ALL_PROJECTS_MANAGEMENT,
            AccessLevel.ALL_PROJECTS_MANAGEMENT_OR_ANY_PROJECT_PERMISSION,
        }
        and access.has_all_projects_management
    ):
        return True
    if declaration.permission_code is not None and (
        declaration.permission_code not in access.project_permissions
    ):
        return False
    return not (
        level is AccessLevel.PROJECT_PERMISSION_AND_TEMPLATE_MANAGEMENT
        and not access.has_template_management
    )


def guard_project_write(
    request: Request,
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = Depends(require_login, scope="function"),  # noqa
) -> None:
    """DOM-R94：所有寫入共用同一鎖；GET／下載維持原授權。

    專案建立與全域範本無專案來源，不在此政策內；生命週期 API 使用
    自己的轉換檢查，不經內容寫入政策，才可恢復封存專案。
    """
    guard_task_visibility(request, db, user)
    if request.method not in {"POST", "PUT", "PATCH", "DELETE"}:
        return
    params = request.path_params
    project_id = None
    # 使用已匹配路由的靜態段，不讓部署子路徑名稱改變寫入政策。
    route_path = str(getattr(request.scope.get("route"), "path", ""))
    # reports:expand 只展開來源，不寫報告；保留端點的 report.generate 驗權。
    # 和 GET 來源相同，結案／封存都可讀，清冊另列 read_only 與理由。
    if route_path == "/api/v1/projects/{project_id}/reports:expand":
        return
    report = any(
        part in {"reports", "report-defaults"} or part.startswith("reports:")
        for part in route_path.split("/")
    )
    try:
        if "project_id" in params:
            project_id = UUID(str(params["project_id"]))
        else:
            for key, model in (
                ("task_id", InspectionTask),
                ("report_id", Report),
            ):
                if key in params:
                    row = db.get(model, UUID(str(params[key])))
                    if row is None:
                        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
                    project_id = row.project_id
                    break
    except ValueError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    if project_id is None:
        return
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if not (
        access.is_admin
        or access.has_all_projects_management
        or "project.read" in access.project_permissions
    ):
        # 沒有內容存取權時由端點維持既有 403／404 與驗證優先序，
        # 不透過生命週期錯誤洩露其他專案資源是否存在。
        return
    # T7FIX：有讀取權仍可能沒有此端點的寫入碼，403必須先於409。
    if not _route_authorized(request, access):
        return
    try:
        require_project_writable(
            db,
            project_id,
            report=report,
            companies=route_path.endswith("/companies"),
        )
    except LifecycleError as exc:
        raise lifecycle_api_error(exc) from exc
    cancel_pending_removal(db, project_id)
