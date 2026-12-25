"""生命週期共用依賴：由應用掛入全部專案／任務路由。"""

from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.dependencies import get_db, require_login
from app.models import InspectionPlan, InspectionTask, Report, User
from app.services.permissions import calculate_effective_access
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


def guard_project_write(
    request: Request,
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = Depends(require_login, scope="function"),  # noqa
) -> None:
    """DOM-R94：所有寫入共用同一鎖；GET／下載維持原授權。

    專案建立與全域範本無專案來源，不在此政策內；生命週期 API 使用
    自己的轉換檢查，不經內容寫入政策，才可恢復封存專案。
    """
    if request.method not in {"POST", "PUT", "PATCH", "DELETE"}:
        return
    params = request.path_params
    project_id = None
    # 使用已匹配路由的靜態段，不讓部署子路徑名稱改變寫入政策。
    route_path = str(getattr(request.scope.get("route"), "path", ""))
    report = any(
        part == "reports" or part.startswith("reports:")
        for part in route_path.split("/")
    )
    try:
        if "project_id" in params:
            project_id = UUID(str(params["project_id"]))
        else:
            for key, model in (
                ("task_id", InspectionTask),
                ("plan_id", InspectionPlan),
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
