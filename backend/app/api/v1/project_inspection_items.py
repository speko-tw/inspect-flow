"""Project inspection item operations (TPL T4 and T6 API support)."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import TITLE_MAX
from app.api.pagination import page
from app.api.time_format import format_utc
from app.api.v1.template_library import (
    template_item_detail,
    template_write_call,
)
from app.auth.access import (
    require_login_access,
    require_project_permission,
    require_project_permission_and_template_management,
)
from app.auth.dependencies import get_db
from app.models import (
    Project,
    ProjectInspectionItem,
    User,
)
from app.services.inspection_details import (
    project_inspection_item_list_details,
)
from app.services.permissions import calculate_effective_access
from app.services.project_templates import (
    DuplicateProjectItemError,
    apply_template,
    create_template_from_project_item,
)

router = APIRouter(prefix="/projects", tags=["project-inspection-items"])
# TPL-R09（協調者判斷，待負責人確認）：專案內直接存為範本須同時是該
# 專案的成員（讀得到查核項目）且持有範本管理權；範本管理權本身不讀
# 專案內容（DOM-R60）。
_TEMPLATE_WRITE = Depends(
    require_project_permission_and_template_management(
        "project_inspection_item.read"
    ),
    scope="function",
)


class ApplyTemplateRequest(BaseModel):
    """限制請求只能從單一範本或系統套用，避免來源歧義。"""

    model_config = ConfigDict(extra="forbid")

    template_id: UUID | None = None
    system_id: UUID | None = None

    def selected_source(self) -> tuple[UUID | None, UUID | None]:
        """要求恰好一種來源；同時提供或都缺少時回 422。"""
        if (self.template_id is None) == (self.system_id is None):
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        return self.template_id, self.system_id


class AppliedItemResponse(BaseModel):
    """回傳專案副本與來源資訊，供辨認套用後的項目。"""

    id: UUID
    project_id: UUID
    source_template_name: str
    source_category_name: str | None
    source_system_name: str | None
    applied_at: str


class CreateTemplateFromProjectRequest(BaseModel):
    """指定欲存為範本的專案項目、目標系統及可選名稱。"""

    model_config = ConfigDict(extra="forbid")

    project_inspection_item_id: UUID
    system_id: UUID
    name: str | None = Field(default=None, max_length=TITLE_MAX)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, name: str | None) -> str | None:
        """保留既有欄位規則，並拒絕裁剪後的空白名稱。"""
        if name is None:
            return None
        normalized = name.strip()
        if not normalized:
            raise ValueError("name cannot be blank")
        return normalized


@router.post(
    "/{project_id}/inspection-items:apply-template",
    response_model=list[AppliedItemResponse],
    status_code=201,
    dependencies=[
        # TPL-R09：套用範本須為目標專案工程師以上。
        Depends(
            require_project_permission("template.apply"),
            scope="function",
        ),
    ],
)
def apply_template_to_project(
    project_id: UUID,
    body: ApplyTemplateRequest,
    response: Response,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> list[dict[str, object]]:
    """依 KD-47 複製範本到專案；不存在或名稱重複時拒絕。"""
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    template_id, system_id = body.selected_source()
    try:
        result = apply_template(
            db,
            project_id=project_id,
            template_id=template_id,
            system_id=system_id,
        )
    except DuplicateProjectItemError as exc:
        raise APIError(
            ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE_NAME
            if exc.inactive
            else ErrorCode.PROJECT_INSPECTION_ITEM_DUPLICATE_NAME,
            409,
            details=exc.names,
        ) from exc
    if result is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    # 空系統沒有建立任何資源，所以不回 201；
    # 依 template-system/spec.md 的介面表回 200 與空清單。
    if system_id is not None and not result:
        response.status_code = 200
    return [
        {
            "id": item.id,
            "project_id": item.project_id,
            "source_template_name": item.source_template_name,
            "source_category_name": item.source_category_name,
            "source_system_name": item.source_system_name,
            "applied_at": (
                format_utc(item.applied_at)
                if item.applied_at is not None
                else None
            ),
        }
        for item in result
    ]


@router.post(
    "/{project_id}/templates",
    status_code=201,
    dependencies=[_TEMPLATE_WRITE],
)
def save_project_item_as_template(
    project_id: UUID,
    body: CreateTemplateFromProjectRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict:
    """將專案項目存回範本庫；缺管理權限或來源不存在時拒絕。"""
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    item = template_write_call(
        create_template_from_project_item,
        db,
        project_id,
        body.project_inspection_item_id,
        body.system_id,
        body.name,
    )
    if item is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return template_item_detail(db, item)


@router.get(
    "/{project_id}/inspection-items",
)
def list_project_inspection_items(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    active_only: bool = False,
    db: Session = Depends(get_db, scope="function"),  # noqa
    user: User = Depends(require_login_access, scope="function"),  # noqa
) -> dict:
    """專案成員（查閱人員以上）與 Admin 可讀查核項目；範本管理權
    不讀取專案內容（TPL-R09）。
    """
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if (
        not access.is_admin
        and "project_inspection_item.read" not in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    can_edit_items = (
        access.is_admin
        or "project_inspection_item.edit" in access.project_permissions
    )

    return page(
        db,
        ProjectInspectionItem,
        cursor=cursor,
        limit=limit,
        filters=(ProjectInspectionItem.project_id == project_id,)
        + (
            (ProjectInspectionItem.is_active.is_(True),) if active_only else ()
        ),
        serialize_batch=lambda items: project_inspection_item_list_details(
            db, items, include_task_count=can_edit_items
        ),
    )
