"""DOM-AC106：可逆生命週期與只含計數的操作影響摘要。"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.api.project_lifecycle import lifecycle_api_error
from app.auth.access import (
    require_project_permission_or_all_projects_management,
)
from app.auth.dependencies import get_db
from app.models import InspectionTask, Project
from app.services.project_lifecycle import LifecycleError, transition_project
from app.services.project_member_counts import count_active_project_members

router = APIRouter(
    prefix="/projects/{project_id}/lifecycle",
    tags=["project-lifecycle"],
    dependencies=[
        Depends(
            require_project_permission_or_all_projects_management(
                "project_member.manage"
            ),
            scope="function",
        )
    ],
)


class LifecycleRequest(BaseModel):
    """攜帶讀取版本，避免重複與並行操作覆蓋他人決定。"""

    model_config = ConfigDict(extra="forbid")
    state: Literal["ACTIVE", "CLOSED", "ARCHIVED"]
    expected_revision: int = Field(ge=0)
    reason: str | None = Field(default=None, max_length=1000)


def _summary(db: Session, project_id: UUID) -> dict:
    project = db.get(Project, project_id)
    if project is None:
        raise lifecycle_api_error(
            LifecycleError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        )
    return {
        "state": project.lifecycle_state,
        "revision": project.lifecycle_revision,
        "archived_at": project.archived_at,
        "unfinished_task_count": db.scalar(
            select(func.count(InspectionTask.id)).where(
                InspectionTask.project_id == project_id,
                InspectionTask.status.in_(("DRAFT", "PENDING", "IN_PROGRESS")),
            )
        )
        or 0,
        # 與專案概況「啟用成員」同一口徑（DOM-R77），確認框不另造數字。
        "member_count": count_active_project_members(db, {project_id})[
            project_id
        ],
    }


class LifecycleResponse(BaseModel):
    """管理者只讀計數摘要，不因此取得查核內容。"""

    state: str
    revision: int
    archived_at: datetime | None
    unfinished_task_count: int
    member_count: int


@router.get("", response_model=LifecycleResponse)
def read_lifecycle(
    project_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict:
    """確認前取得現況與影響，尚未修改任何資料。"""
    return _summary(db, project_id)


@router.post("", response_model=LifecycleResponse)
def change_lifecycle(
    project_id: UUID,
    body: LifecycleRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> dict:
    """同交易驗證權限、鎖定與版本並寫入生命週期稽核。"""
    try:
        transition_project(db, project_id, **body.model_dump())
    except LifecycleError as exc:
        raise lifecycle_api_error(exc) from exc
    return _summary(db, project_id)
