"""專案範圍公司設定與候選；角色依 #922 協調者整理（可推翻）。"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.pagination import ilike_contains, page_by_text_key
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import Company, User
from app.services.project_companies import (
    candidate_scope,
    get_company_set,
    replace_company_set,
    require_company_access,
)

router = APIRouter(
    prefix="/projects/{project_id}/companies", tags=["projects"]
)
_READ = Depends(require_project_permission("project.read"), scope="function")
_WRITE = Depends(
    require_project_permission("project.update"), scope="function"
)
CompanyRoleKey = Literal[
    "owner", "contractor", "supervisor", "designer", "project_manager"
]


class CompanyRelationInput(BaseModel):
    """公司角色選填值，不接受公司主檔或人員授權欄位。"""

    model_config = ConfigDict(extra="forbid")
    role_key: CompanyRoleKey
    company_id: UUID


class CompanySetInput(BaseModel):
    """完整替換集合；空陣列清空，修訂必須為非負整數。"""

    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0, strict=True)
    items: list[CompanyRelationInput] = Field(max_length=5)


class CompanyRelationResponse(CompanyRelationInput):
    """既有關係保留停用／退場狀態，不暴露聯絡窗口。"""

    company_name: str
    company_is_active: bool
    company_deleted_at: datetime | None


class CompanySetResponse(BaseModel):
    """公司集合與可重現的修訂；候選另走工程師權限端點。"""

    items: list[CompanyRelationResponse]
    revision: int


class CandidateResponse(BaseModel):
    """候選僅回識別、名稱、啟用狀態。"""

    id: UUID
    name: str
    is_active: bool


class CandidatePage(BaseModel):
    """依名稱與識別穩定分頁，支援 Admin 搜尋啟用公司。"""

    items: list[CandidateResponse]
    next_cursor: str | None


@router.get("", response_model=CompanySetResponse)
def read_companies(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _READ,
) -> dict:
    """查閱人員以上與 Admin 可讀；跨專案管理權不授予讀取。"""
    require_company_access(db, project_id, caller)
    return get_company_set(db, project_id)


@router.get("/candidates", response_model=CandidatePage)
def candidates(
    project_id: UUID,
    q: str = Query(default="", max_length=128),
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _WRITE,
) -> dict:
    """工程師以上才能選公司；不借用人員管理權或跨案管理權。"""
    require_company_access(db, project_id, caller, write=True)
    filters = candidate_scope(project_id, caller)
    if q.strip():
        filters.append(ilike_contains(Company.name, q.strip()))
    return page_by_text_key(
        db,
        Company,
        sort_key=Company.name,
        key_name="name",
        cursor=cursor,
        limit=limit,
        filters=filters,
        serialize=lambda row: CandidateResponse(
            id=row.id, name=row.name, is_active=row.is_active
        ),
    )


@router.put("", response_model=CompanySetResponse)
def save_companies(
    project_id: UUID,
    body: CompanySetInput,
    db: Session = Depends(get_db, scope="function"),  # noqa
    caller: User = _WRITE,
) -> dict:
    """結案仍可調整公司；封存的共用寫入守門由 PR #1239 整合。"""
    return replace_company_set(
        db,
        project_id,
        caller,
        expected_revision=body.expected_revision,
        items=[(row.role_key, row.company_id) for row in body.items],
    )
