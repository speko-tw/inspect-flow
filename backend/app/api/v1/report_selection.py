"""RPT-AC01～AC05、AC12：報告來源與三層勾選子 API。"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictStr,
)
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.db.clock import utc_now
from app.models import Report, User
from app.services.permissions import calculate_effective_access
from app.services.report_selection import (
    detect_stale_preview,
    is_read_only_text_path,
    keep_valid_text_overrides,
    list_report_sources,
    save_report_selections,
    validate_report_text_overrides,
)
from app.services.report_state import lock_report_row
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


class ReportTextUpdate(BaseModel):
    """RPT-AC05：報告表單僅接受本報告的純文字覆寫。"""

    model_config = ConfigDict(extra="forbid")
    name_override: StrictStr | None = Field(default=None, max_length=200)
    text_overrides: dict[str, StrictStr] | None = None


class SelectionUpdate(BaseModel):
    """RPT-R03：完整替換本份報告的勾選集合。"""

    model_config = ConfigDict(extra="forbid")
    selections: list[SelectionEntry]


def _authorize_report(
    db: Session, report_id: UUID, user: User, *, write: bool
) -> Report:
    """RPT-AC01：隔離專案並依固定角色授權（B4）。

    寫入（選取、文字、檢視模型）限專案工程師以上；讀取來源限專案
    查核人員以上。
    """
    report = db.get(Report, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=report.project_id
    )
    project_code = "report.generate" if write else "report.read_history"
    allowed = access.is_admin or (
        access.is_active
        and report.project_id in access.project_memberships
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
    # 與表單、範圍入口同一個鎖序：先鎖報告列，再讀狀態與改勾選列。
    lock_report_row(db, report.id)
    selections = [entry.model_dump() for entry in body.selections]
    return save_report_selections(db, report.id, user.id, selections)


@router.patch("/reports/{report_id}/text")
def update_report_text(
    report_id: UUID,
    body: dict[str, object],
    db: Session = _db,
    user: User = _login,
) -> dict:
    """RPT-AC05：更新本報告文字，查核來源欄位保持唯讀。"""
    report = _authorize_report(db, report_id, user, write=True)
    if not body:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["至少提供一個報告名稱或文字覆寫欄位。"],
        )
    for key in body:
        if is_read_only_text_path(key):
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                details=["查核結果、實測值與照片不可透過報告文字欄位修改。"],
            )
    if set(body) - {"name_override", "text_overrides"}:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["只接受報告名稱與文字覆寫欄位。"],
        )
    raw_text = body.get("text_overrides")
    if raw_text is not None:
        validate_report_text_overrides(raw_text)
    try:
        update = ReportTextUpdate.model_validate(body)
    except ValueError as exc:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["報告名稱與文字覆寫值必須是字串，名稱最多 200 字。"],
        ) from exc
    name = (
        update.name_override
        if "name_override" in body
        else report.name_override
    )
    text = keep_valid_text_overrides(report.text_overrides_json)
    if "text_overrides" in body:
        text.update(update.text_overrides or {})
    from app.api.v1.report_records import (
        ReportFormBody,
        update_project_report_form,
    )

    return update_project_report_form(
        report.project_id,
        report.id,
        ReportFormBody(
            expected_form_revision=report.form_revision,
            name=name,
            text_fields=text,
        ),
        db,
        user,
    )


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
