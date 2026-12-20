"""R3：列出專案報告並讀取單份報告表單與產製狀態。"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, StrictStr
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import (
    Project,
    Report,
    ReportGenerationAttempt,
    ReportSelection,
    ReportSeries,
    User,
)
from app.services.audit import record_audit_event
from app.services.permissions import calculate_effective_access
from app.services.report_selection import (
    detect_stale_preview,
    detect_stale_previews,
    save_report_text_overrides,
    validate_report_text_overrides,
)
from app.services.report_state import (
    ReportStateError,
    can_read_preview,
    rename_document,
)

router = APIRouter(tags=["report-records"])
_DB = Depends(get_db, scope="function")
_USER = Depends(
    require_project_permission("report.generate"), scope="function"
)
_HISTORY_USER = Depends(
    require_project_permission("report.read_history"), scope="function"
)


class DraftReportBody(BaseModel):
    """RPT-R02：新報告需指定啟用樣板版本，可選自訂文件編號。"""

    model_config = ConfigDict(extra="forbid")
    template_version_id: UUID
    document_number: StrictStr | None = Field(default=None, max_length=100)


class ReportFormBody(BaseModel):
    """RPT-R02：只接受報告名稱與允許的純文字覆寫。"""

    model_config = ConfigDict(extra="forbid")
    name: StrictStr | None = Field(default=None, max_length=200)
    text_fields: dict[str, StrictStr]


class DocumentNumberBody(BaseModel):
    """RPT-R10：初版草稿文件編號修改。"""

    model_config = ConfigDict(extra="forbid")
    document_number: StrictStr = Field(min_length=1, max_length=100)


class AttemptSummary(BaseModel):
    """最後一次產製結果。"""

    status: str
    error_code: str | None


class ReportSummary(BaseModel):
    """R3 報告清單與草稿建立回應。"""

    id: str
    status: str
    document_number: str
    revision: int
    revision_label: str
    preview_stale: bool
    last_attempt: AttemptSummary | None


class ReportListResponse(BaseModel):
    """有界分頁報告清單契約。"""

    items: list[ReportSummary]
    limit: int
    offset: int


class ReportDetailResponse(ReportSummary):
    """單份報告表單與預覽下載資訊契約。"""

    name: str | None
    text_fields: dict[str, str]
    defaults: dict[str, str]
    form_revision: int
    selections: list[dict[str, str | bool]]
    downloads: dict[str, str | None]


class ReportFormResponse(BaseModel):
    """PATCH 表單後回傳新的表單修訂版。"""

    form_revision: int


class DocumentNumberResponse(BaseModel):
    """PATCH 文件編號後回傳更新值。"""

    document_number: str


def _authorize(
    db: Session,
    project_id: UUID,
    user: User,
    code: str = "report.generate",
) -> None:
    """RPT-R22／R24：專案存在，並依固定角色持有 ``code``。

    產製與編輯限專案工程師以上（``report.generate``）；草稿與歷史版本
    讀取限專案查核人員以上（``report.read_history``）。
    """
    project = db.get(Project, project_id)
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if access.is_admin:
        return
    if (
        not access.is_active
        or project_id not in access.project_memberships
        or code not in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)


def _record(db: Session, project_id: UUID, report_id: UUID) -> Report:
    report = db.scalar(
        select(Report).where(
            Report.id == report_id, Report.project_id == project_id
        )
    )
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return report


def _status(report: Report) -> str:
    has_preview = bool(
        report.preview_docx_storage_key or report.preview_pdf_storage_key
    )
    if (
        report.status in {"DRAFT", "PENDING_ISSUE"}
        and report.preview_stale
        and has_preview
    ):
        return "EXPIRED"
    return report.status


def _last_attempt(
    db: Session, report_id: UUID
) -> ReportGenerationAttempt | None:
    return db.scalar(
        select(ReportGenerationAttempt)
        .where(ReportGenerationAttempt.report_id == report_id)
        .order_by(
            ReportGenerationAttempt.started_at.desc(),
            ReportGenerationAttempt.id.desc(),
        )
        .limit(1)
    )


def _last_attempts(
    db: Session, report_ids: list[UUID]
) -> dict[UUID, ReportGenerationAttempt]:
    if not report_ids:
        return {}
    ranked = (
        select(
            ReportGenerationAttempt.id.label("id"),
            func.row_number()
            .over(
                partition_by=ReportGenerationAttempt.report_id,
                order_by=(
                    ReportGenerationAttempt.started_at.desc(),
                    ReportGenerationAttempt.id.desc(),
                ),
            )
            .label("rank"),
        )
        .where(ReportGenerationAttempt.report_id.in_(report_ids))
        .subquery()
    )
    return {
        attempt.report_id: attempt
        for attempt in db.scalars(
            select(ReportGenerationAttempt)
            .join(ranked, ranked.c.id == ReportGenerationAttempt.id)
            .where(ranked.c.rank == 1)
        ).all()
    }


def _summary(report: Report, attempt: ReportGenerationAttempt | None) -> dict:
    return {
        "id": str(report.id),
        "status": _status(report),
        "document_number": report.series.document_number,
        "revision": report.revision,
        "revision_label": report.revision_label,
        "preview_stale": report.preview_stale,
        "last_attempt": None
        if attempt is None
        else {"status": attempt.status, "error_code": attempt.error_code},
    }


@router.get(
    "/projects/{project_id}/reports", response_model=ReportListResponse
)
def list_project_reports(
    project_id: UUID,
    limit: int = 100,
    offset: int = 0,
    db: Session = _DB,
    user: User = _HISTORY_USER,
) -> dict:
    """R3 清單：回傳同專案報告與最後 attempt 狀態。"""
    _authorize(db, project_id, user, "report.read_history")
    if limit < 1 or limit > 200 or offset < 0:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["limit 須為 1～200，offset 不可小於 0。"],
        )
    reports = db.scalars(
        select(Report)
        .options(joinedload(Report.series))
        .join(ReportSeries, ReportSeries.id == Report.series_id)
        .where(Report.project_id == project_id)
        .order_by(Report.updated_at.desc(), Report.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    detect_stale_previews(db, reports)
    attempts = _last_attempts(db, [report.id for report in reports])
    return {
        "items": [
            _summary(report, attempts.get(report.id)) for report in reports
        ],
        "limit": limit,
        "offset": offset,
    }


@router.get(
    "/projects/{project_id}/reports/{report_id}",
    response_model=ReportDetailResponse,
)
def get_project_report(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _HISTORY_USER,
) -> dict:
    """R3 詳情：回傳本報告表單、勾選與可用預覽下載 URL。"""
    _authorize(db, project_id, user, "report.read_history")
    report = _record(db, project_id, report_id)
    project = db.get(Project, project_id)
    assert project is not None
    if report.status in {"DRAFT", "PENDING_ISSUE"}:
        detect_stale_preview(db, report.id)
    selections = db.scalars(
        select(ReportSelection)
        .where(ReportSelection.report_id == report.id)
        .order_by(ReportSelection.selection_type, ReportSelection.id)
    ).all()
    readable_preview = can_read_preview(report)
    base = f"/api/v1/projects/{project_id}/reports/{report.id}"
    return {
        **_summary(report, _last_attempts(db, [report.id]).get(report.id)),
        "name": report.name_override,
        "text_fields": report.text_overrides_json or {},
        # 鍵必須是可編輯欄位目錄的路徑（EDITABLE_TEXT_KEYS），畫面才能把
        # 預設值原樣放進 text_fields 送回；否則會被 422 擋下。
        "defaults": {
            "header.project.name": project.name,
            "header.project.business_number": project.project_code,
            "header.company.client": project.client_name,
            "header.project.location": project.site_location,
        },
        "form_revision": report.form_revision,
        "selections": [
            {
                "selection_type": row.selection_type,
                "source_record_id": str(row.source_record_id),
                "selected": row.selected,
            }
            for row in selections
        ],
        "downloads": {
            extension: f"{base}/preview.{extension}"
            if readable_preview and storage_key
            else None
            for extension, storage_key in (
                ("docx", report.preview_docx_storage_key),
                ("pdf", report.preview_pdf_storage_key),
            )
        },
    }


@router.post(
    "/projects/{project_id}/reports",
    status_code=201,
    response_model=ReportSummary,
)
def create_project_report(
    project_id: UUID,
    body: DraftReportBody,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """建立草稿並保留系統預設或使用者指定的文件編號。"""
    from app.services.report_state import ReportStateError, create_draft

    _authorize(db, project_id, user)
    try:
        report = create_draft(
            db,
            project_id=project_id,
            template_version_id=body.template_version_id,
            actor_id=user.id,
            document_number=body.document_number,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        error = str(exc.orig).casefold()
        if "uq_report_series_reserved_number" in error or (
            "report_series.project_id" in error
            and "report_series.document_number" in error
        ):
            raise APIError(
                ErrorCode.REPORT_DOCUMENT_NUMBER_CONFLICT,
                409,
                details={"path": "document_number", "code": "conflict"},
            ) from exc
        raise
    except ReportStateError as exc:
        db.rollback()
        code = str(exc)
        status_code, path = _state_error_response(code, creating=True)
        if status_code == 422:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                status_code,
                fields=[{"path": f"/{path}", "code": code}],
            ) from exc
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            status_code,
            details={"path": path, "code": code},
        ) from exc
    return _summary(report, None)


def _state_error_response(
    code: str, *, creating: bool = False
) -> tuple[int, str]:
    if code in {"INVALID_DOCUMENT_NUMBER", "NUMBER_SEQUENCE_EXHAUSTED"}:
        return 422, "document_number"
    if code in {"NUMBER_LOCKED", "INVALID_STATE", "DRAFT_ALREADY_EXISTS"}:
        return 409, "template_version_id" if creating else "document_number"
    if code == "PROJECT_NOT_FOUND":
        return 404, "project_id"
    return 422, "template_version_id" if creating else "document_number"


@router.patch(
    "/projects/{project_id}/reports/{report_id}/form",
    response_model=ReportFormResponse,
)
def update_project_report_form(
    project_id: UUID,
    report_id: UUID,
    body: ReportFormBody,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """修改本報告文字欄，並以 audit-log 單一入口留存差異。"""
    _authorize(db, project_id, user)
    report = _record(db, project_id, report_id)
    try:
        text = validate_report_text_overrides(body.text_fields)
    except APIError as exc:
        if (
            exc.status_code == 422
            and exc.code == ErrorCode.REQUEST_VALIDATION_FAILED
        ):
            exc.fields = [
                {
                    "path": "/text_fields",
                    "code": FieldErrorCode.INVALID.value,
                }
            ]
        raise
    before = {
        "name": report.name_override,
        "text_fields": report.text_overrides_json or {},
    }
    after = {"name": body.name, "text_fields": text}
    # 內容沒變（含空表單首次儲存、重送）時稽核會拒絕「未變更」，
    # 直接回目前版次；狀態不可編輯時仍交給 save 回 409。
    if before == after and report.status in {"DRAFT", "PENDING_ISSUE"}:
        return {"form_revision": report.form_revision}
    result = save_report_text_overrides(
        db,
        report.id,
        user.id,
        name_override=body.name,
        text_overrides=text,
    )
    record_audit_event(
        db,
        "report.form_updated",
        entity_id=report.id,
        before=before,
        after=after,
        project_id=project_id,
    )
    db.commit()
    return result


@router.patch(
    "/projects/{project_id}/reports/{report_id}/document-number",
    response_model=DocumentNumberResponse,
)
def update_project_report_number(
    project_id: UUID,
    report_id: UUID,
    body: DocumentNumberBody,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """修改初版文件編號；唯一衝突回傳欄位 409。"""
    _authorize(db, project_id, user)
    report = _record(db, project_id, report_id)
    before = {"document_number": report.series.document_number}
    # 編號沒變時稽核會拒絕「未變更」；可改號的狀態下直接回目前值，
    # 其餘狀態仍交給 rename_document 回 409。
    if (
        before["document_number"] == body.document_number
        and report.status in {"DRAFT", "PENDING_ISSUE"}
        and report.revision == 1
    ):
        return {"document_number": before["document_number"]}
    try:
        rename_document(db, report, body.document_number, actor_id=user.id)
        record_audit_event(
            db,
            "report.document_number_updated",
            entity_id=report.id,
            before=before,
            after={"document_number": body.document_number},
            project_id=project_id,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        error = str(exc.orig).casefold()
        if "uq_report_series_reserved_number" in error or (
            "report_series.project_id" in error
            and "report_series.document_number" in error
        ):
            raise APIError(
                ErrorCode.REPORT_DOCUMENT_NUMBER_CONFLICT,
                409,
                details={"path": "document_number", "code": "conflict"},
            ) from exc
        raise
    except ReportStateError as exc:
        db.rollback()
        status_code, path = _state_error_response(str(exc))
        if status_code == 422:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                status_code,
                fields=[{"path": f"/{path}", "code": str(exc)}],
            ) from exc
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            status_code,
            details={"path": path, "code": str(exc)},
        ) from exc
    return {"document_number": body.document_number}
