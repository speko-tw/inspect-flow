"""RPT-R01、RPT-R41：查驗單報告來源、整張展開與批次草稿 API。"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import Project, User
from app.services.permissions import calculate_effective_access
from app.services.report_batch import (
    batch_preview,
    create_report_batch,
    expansion_warnings,
    selected_sources,
)
from app.services.report_source_service import expand_selections, source_items

router = APIRouter(tags=["report-preview"])
_db = Depends(get_db, scope="function")
_login = Depends(
    require_project_permission("report.generate"), scope="function"
)


class ExpandSourcesBody(BaseModel):
    """RPT-R41：整張展開最多接受 200 張查驗單。"""

    model_config = ConfigDict(extra="forbid")
    task_ids: list[UUID] = Field(min_length=1, max_length=200)


class BatchCreateBody(BaseModel):
    """RPT-R41：依系統與類型分組建立草稿或預覽分組。"""

    model_config = ConfigDict(extra="forbid")
    task_ids: list[UUID] = Field(min_length=1, max_length=200)
    group_by: list[Literal["system", "type"]] = Field(
        default_factory=list, max_length=2
    )
    template_version_id: UUID | None = None
    dry_run: StrictBool = False

    @field_validator("group_by")
    @classmethod
    def _valid_group_by(cls, value: list[str]) -> list[str]:
        if value not in ([], ["system", "type"]):
            raise ValueError("group_by 須為空陣列或 [system, type]")
        return value


def _authorize_project_preview(
    db: Session, project_id: UUID, user: User
) -> None:
    """RPT-R24：來源、展開與批次建立使用 report.generate。"""
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    allowed = access.is_admin or (
        access.is_active
        and project_id in access.project_memberships
        and "report.generate" in access.project_permissions
    )
    if not allowed:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)


def _parse_calendar_day(value: str | None) -> date | None:
    """RPT-R01：日期篩選只接受台北日曆日 YYYY-MM-DD。"""
    if value is None:
        return None
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    if parsed.isoformat() != value:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return parsed


@router.get("/projects/{project_id}/report-preview/sources")
def report_preview_sources(
    project_id: UUID,
    inspection_type: Literal["INTAKE", "BUILD", "TEST"] | None = None,
    system_name: str | None = None,
    zone_id: UUID | None = None,
    checklist_id: UUID | None = None,
    batch_id: UUID | None = None,
    inspection_date_from: str | None = None,
    inspection_date_to: str | None = None,
    in_report: Literal["NONE", "ANY"] | None = None,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """列出專案內可選與不可選的查驗單，不建立報告資料。"""
    _authorize_project_preview(db, project_id, user)
    date_from = _parse_calendar_day(inspection_date_from)
    date_to = _parse_calendar_day(inspection_date_to)
    if date_from is not None and date_to is not None and date_from > date_to:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return {
        "items": source_items(
            db,
            project_id,
            inspection_type=inspection_type,
            system_name=system_name,
            zone_id=zone_id,
            checklist_id=checklist_id,
            batch_id=batch_id,
            inspection_date_from=date_from,
            inspection_date_to=date_to,
            in_report=in_report,
        )
    }


@router.post("/projects/{project_id}/reports:expand")
def expand_report_sources(
    project_id: UUID,
    body: ExpandSourcesBody,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """以唯讀方式展開整張查驗單並回傳提醒。"""
    _authorize_project_preview(db, project_id, user)
    tree, tasks = selected_sources(db, project_id, body.task_ids)
    return {
        "selections": expand_selections(tree, body.task_ids),
        "warnings": expansion_warnings(db, tree, tasks),
    }


@router.post("/projects/{project_id}/reports:batch-create")
def batch_create_reports(
    project_id: UUID,
    body: BatchCreateBody,
    response: Response,
    idempotency_key: Annotated[
        UUID | None, Header(alias="Idempotency-Key")
    ] = None,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """依查驗單系統與類型分組預覽或原子建立草稿。"""
    _authorize_project_preview(db, project_id, user)
    if body.dry_run:
        _tree, _tasks, groups = batch_preview(
            db, project_id, body.task_ids, body.group_by
        )
        return {
            "groups": [
                {
                    **group,
                    "task_ids": [
                        str(task_id) for task_id in group["task_ids"]
                    ],
                    "report_id": None,
                    "document_number": None,
                }
                for group in groups
            ]
        }
    if idempotency_key is None:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    try:
        result, replay = create_report_batch(
            db,
            project_id=project_id,
            actor_id=user.id,
            task_ids=body.task_ids,
            group_by=body.group_by,
            template_version_id=body.template_version_id,
            idempotency_key=idempotency_key,
        )
        db.commit()
    except Exception:
        db.rollback()
        raise
    if replay:
        response.status_code = 200
        response.headers["Idempotent-Replay"] = "true"
    else:
        response.status_code = 201
    return result
