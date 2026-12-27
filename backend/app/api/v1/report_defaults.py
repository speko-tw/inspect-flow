"""RPT-R37：專案報告設定僅接受部分更新及可用樣板。"""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import Project, User
from app.services.permissions import calculate_effective_access
from app.services.report_defaults import read_defaults, write_defaults

router = APIRouter(tags=["report-defaults"])
_DB = Depends(get_db, scope="function")
_READER = Depends(
    require_project_permission("report.generate"), scope="function"
)
_WRITER = Depends(require_project_permission("report.issue"), scope="function")


class DefaultsBody(BaseModel):
    """只允許兩個可寫欄位；高水位由資料庫推導。"""

    model_config = ConfigDict(extra="forbid")
    default_template_id: UUID | None = None
    report_number_start: int | None = Field(
        default=None, ge=1, le=2147483647, strict=True
    )

    @field_validator("report_number_start", mode="before")
    @classmethod
    def _non_null_start(cls, value):
        """省略表示不修改，明確 null 無法代表合法起始號。"""
        if value is None:
            raise ValueError("起始號不可為空")
        return value


@router.get("/projects/{project_id}/report-defaults")
def get_report_defaults(
    project_id: UUID, db: Session = _DB, actor: User = _READER
) -> dict:
    """只在具有設定權時提供配號高水位。"""
    project = db.get(Project, project_id)
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=actor.id, project_id=project_id
    )
    return read_defaults(
        db,
        project,
        can_manage=access.is_admin
        or "report.issue" in access.project_permissions,
    )


@router.patch("/projects/{project_id}/report-defaults")
def patch_report_defaults(
    project_id: UUID,
    body: DefaultsBody,
    db: Session = _DB,
    actor: User = _WRITER,
) -> dict:
    """未送的欄位不驗證也不重寫，稽核與修改同交易。"""
    try:
        project = write_defaults(
            db, project_id, actor, body.model_dump(exclude_unset=True)
        )
        result = read_defaults(db, project, can_manage=True)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise
