"""工項類別管理端點（DOM-R86），限 Admin。"""

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import page, write_call
from app.api.v1._management_errors import management_api_error
from app.auth.access import require_admin
from app.auth.dependencies import get_db
from app.models.company import InvalidProfileFieldError
from app.models.work_category import WorkCategory
from app.services import UNSET
from app.services.work_categories import (
    WorkCategoryInUseError,
    create_work_category,
    delete_work_category,
    update_work_category,
)

router = APIRouter(
    prefix="/work-categories",
    tags=["work-categories"],
    dependencies=[Depends(require_admin, scope="function")],
)

_DEFAULT_PAGE_SIZE = 50
_MAX_PAGE_SIZE = 100
_TEXT_MAX = 4096


class WorkCategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    code: str
    name_en: str | None
    sort_order: int | None


class WorkCategoryListResponse(BaseModel):
    items: list[WorkCategoryResponse]
    next_cursor: str | None


class CreateWorkCategoryRequest(BaseModel):
    """名稱與代碼必填；英文名稱與排序選填。欄位驗證在服務層。"""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=_TEXT_MAX)
    code: str | None = Field(default=None, max_length=_TEXT_MAX)
    name_en: str | None = Field(default=None, max_length=_TEXT_MAX)
    sort_order: int | None = None


class UpdateWorkCategoryRequest(CreateWorkCategoryRequest):
    """省略的欄位保留原值；選填欄位傳 null 或空白代表清空。"""


def _get(db: Session, category_id: UUID) -> WorkCategory:
    category = db.get(WorkCategory, category_id)
    if category is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return category


def _field_error(exc: InvalidProfileFieldError) -> APIError:
    return APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        422,
        fields=[{"path": f"/{exc.field}", "code": f"field.{exc.code}"}],
    )


@router.get("", response_model=WorkCategoryListResponse)
def list_work_categories(
    cursor: str | None = None,
    limit: int = Query(default=_DEFAULT_PAGE_SIZE, ge=1, le=_MAX_PAGE_SIZE),
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict:
    """DOM-R86：cursor 分頁列出；畫面再依排序與代碼排列。"""
    return page(
        db,
        WorkCategory,
        cursor=cursor,
        limit=limit,
        serialize=lambda row: WorkCategoryResponse.model_validate(row),
    )


@router.get("/{category_id}", response_model=WorkCategoryResponse)
def get_work_category(
    category_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> WorkCategory:
    return _get(db, category_id)


@router.post("", response_model=WorkCategoryResponse, status_code=201)
def add_work_category(
    body: CreateWorkCategoryRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> WorkCategory:
    """名稱、代碼各自不分大小寫唯一，重複回 409。"""
    try:
        return write_call(
            lambda: create_work_category(
                db,
                name=body.name,  # type: ignore[arg-type]
                code=body.code,  # type: ignore[arg-type]
                name_en=body.name_en,
                sort_order=body.sort_order,
            ),
            error_mapper=management_api_error,
        )
    except InvalidProfileFieldError as exc:
        raise _field_error(exc) from exc


@router.patch("/{category_id}", response_model=WorkCategoryResponse)
def patch_work_category(
    category_id: UUID,
    body: UpdateWorkCategoryRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> WorkCategory:
    category = _get(db, category_id)
    given = body.model_dump(exclude_unset=True)
    try:
        return write_call(
            lambda: update_work_category(
                db,
                category,
                name=given.get("name", UNSET),
                code=given.get("code", UNSET),
                name_en=given.get("name_en", UNSET),
                sort_order=given.get("sort_order", UNSET),
            ),
            error_mapper=management_api_error,
        )
    except InvalidProfileFieldError as exc:
        raise _field_error(exc) from exc


@router.delete("/{category_id}", status_code=204)
def remove_work_category(
    category_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """仍被公司使用的工項類別不得刪除，回 409。"""
    category = _get(db, category_id)
    try:
        delete_work_category(db, category)
    except WorkCategoryInUseError as exc:
        raise APIError(ErrorCode.WORK_CATEGORY_IN_USE, 409) from exc
