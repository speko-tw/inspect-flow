"""RPT-AC01～AC05、AC12：報告來源與三層勾選子 API。"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.db.clock import utc_now
from app.models import Report, User
from app.services.permissions import calculate_effective_access
from app.services.report_selection import (
    detect_stale_preview,
    list_report_sources,
    save_report_selections,
)
from app.services.report_view_model import build_report_view_model

router = APIRouter(tags=["report-selection"])
_db = Depends(get_db, scope="function")
_login = Depends(require_login_access, scope="function")


class SelectionEntry(BaseModel):
    """RPT-R03：用來源列 ID 表示三層勾選的單一節點。"""

    model_config = ConfigDict(extra="forbid")
    selection_type: Literal[
        "inspection_item",
        "inspection_point",
        "result",
        "measurement",
        "evidence",
        "evidence_caption",
    ]
    source_record_id: UUID
    selected: StrictBool


class SelectionUpdate(BaseModel):
    """RPT-R03：完整替換本份報告的勾選集合。"""

    model_config = ConfigDict(extra="forbid")
    selections: list[SelectionEntry]


def _authorize_report(
    db: Session, report_id: UUID, user: User, *, write: bool
) -> Report:
    """RPT-AC01：隔離專案並要求報告模組及專案範圍權限。"""
    report = db.get(Report, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=report.project_id
    )
    project_code = "report.generate" if write else "report.read"
    allowed = access.is_admin or (
        access.is_active
        and report.project_id in access.project_memberships
        and "report.use" in access.module_permissions
        and project_code in access.project_permissions
    )
    if not allowed:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return report


@router.get("/reports/{report_id}/sources")
def report_sources(
    report_id: UUID,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    zone_id: UUID | None = None,
    work_item_id: UUID | None = None,
    plan_id: UUID | None = None,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """RPT-R01：回傳可選查核紀錄及不可選原因。"""
    report = _authorize_report(db, report_id, user, write=False)
    detect_stale_preview(db, report.id)
    result = list_report_sources(
        db,
        report.id,
        completed_from=completed_from,
        completed_to=completed_to,
        zone_id=zone_id,
        work_item_id=work_item_id,
        plan_id=plan_id,
    )
    result["project_id"] = str(report.project_id)
    return result


@router.put("/reports/{report_id}/selections")
def update_report_selections(
    report_id: UUID,
    body: SelectionUpdate,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """RPT-R03：保存已驗證的三層選擇，不修改來源查核資料。"""
    report = _authorize_report(db, report_id, user, write=True)
    selections = [entry.model_dump() for entry in body.selections]
    return save_report_selections(db, report.id, user.id, selections)


@router.get("/reports/{report_id}/view-model")
def report_view_model(
    report_id: UUID,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """RPT-R05、RPT-R12：提供產製唯一輸入並標記來源過期。"""
    report = _authorize_report(db, report_id, user, write=True)
    detect_stale_preview(db, report.id)
    return build_report_view_model(
        db,
        report.id,
        generated_by=user.id,
        generated_at=utc_now(),
    )
