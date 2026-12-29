"""R3：列出專案報告並讀取單份報告表單與產製狀態。"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictStr,
    field_validator,
    model_validator,
)
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import encode_page_cursor, page_cursor_key
from app.api.time_format import format_utc
from app.api.v1.report_generation import SelectionEntry
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import (
    Project,
    Report,
    ReportGenerationAttempt,
    ReportSelection,
    ReportSeries,
    ReportSnapshot,
    User,
)
from app.services.audit import record_audit_event
from app.services.permissions import calculate_effective_access
from app.services.report_changes import (
    describe_changes,
    failure_reason,
    replacement_text,
)
from app.services.report_company_roles import (
    replace_roles,
    role_form_values,
    validate_roles,
)
from app.services.report_delivery import review_metadata, series_working_states
from app.services.report_issuance import require_report_write_project
from app.services.report_numbering import has_control_text
from app.services.report_selection import (
    StaleInfo,
    detect_stale_previews,
    keep_valid_text_overrides,
    load_source_tree,
    lock_selection_sources,
    save_report_selections,
    save_report_text_overrides,
    validate_report_text_overrides,
)
from app.services.report_snapshot_format import SYSTEM_UPDATED_MESSAGE
from app.services.report_state import (
    ReportStateError,
    _lock_project,
    can_read_preview,
    lock_report_row,
    rename_document,
)
from app.services.storage_guard import deletion_guard

router = APIRouter(tags=["report-records"])
_DB = Depends(get_db, scope="function")
_USER = Depends(
    require_project_permission("report.generate"), scope="function"
)
_READER = Depends(require_project_permission("report.read"), scope="function")


class NumberingBody(BaseModel):
    """R3：系統與文件類型分開配號，空段落略過。"""

    model_config = ConfigDict(extra="forbid")
    prefix: StrictStr = Field(default="", max_length=40)
    floor_range: StrictStr = Field(default="", max_length=40)
    system_code: StrictStr = Field(default="", max_length=40)
    document_type: StrictStr = Field(default="RPT", max_length=20)


class DraftReportBody(BaseModel):
    """RPT-R02：新報告需指定啟用樣板版本，可選自訂文件編號。"""

    model_config = ConfigDict(extra="forbid")
    template_version_id: UUID | None = None
    numbering: NumberingBody | None = None
    selections: list[SelectionEntry] | None = Field(
        default=None, max_length=10000
    )
    document_number: StrictStr | None = Field(default=None, max_length=100)
    task_ids: list[UUID] | None = Field(
        default=None, min_length=1, max_length=200
    )

    optional_pages: list[StrictStr] | None = None

    @field_validator("optional_pages", mode="before")
    @classmethod
    def _optional_pages(cls, value):
        """明確 null 不是省略；服務與 API 共用選配頁白名單。"""
        from app.services.report_optional_pages import validate_optional_pages

        return validate_optional_pages(value)

    @model_validator(mode="after")
    def _one_source_mode(self):
        """整張查驗單與逐項勾選不可同時提供（RPT-R41）。"""
        if self.task_ids is not None and self.selections is not None:
            raise ValueError("task_ids 與 selections 不可同時提供")
        return self


class CompanyRoleBody(BaseModel):
    """RPT-R44：公司角色的單份報告選擇與可清空欄位。"""

    model_config = ConfigDict(extra="forbid")
    role_key: StrictStr
    company_id: UUID | None = None
    field_overrides: dict[str, StrictStr | None] = Field(default_factory=dict)


class ReportFormBody(BaseModel):
    """RPT-R02：只接受報告表單、公司角色與選配頁；查核來源唯讀。"""

    model_config = ConfigDict(extra="forbid")
    name: StrictStr | None = Field(default=None, max_length=200)
    text_fields: dict[str, StrictStr] | None = None
    expected_form_revision: int = Field(ge=1, strict=True)
    # 使用者看過新預設名稱並選「保留目前填寫」：記住，不再重問。
    keep_default_name: bool = False
    company_roles: list[CompanyRoleBody] | None = Field(
        default=None, max_length=2
    )

    optional_pages: list[StrictStr] | None = None

    @field_validator("optional_pages", mode="before")
    @classmethod
    def _optional_pages(cls, value):
        """整包取代且拒絕重複／未知值，錯誤指向 optional_pages。"""
        from app.services.report_optional_pages import validate_optional_pages

        return validate_optional_pages(value)

    @field_validator("name")
    @classmethod
    def _name_has_no_control_text(cls, value: str | None) -> str | None:
        """報告名稱不得含控制字元（含 NUL，PostgreSQL 會回 500）。"""
        if value is not None and has_control_text(value):
            raise ValueError("報告名稱不能含控制字元。")
        return value


class DocumentNumberBody(BaseModel):
    """RPT-R10：初版草稿文件編號修改。"""

    model_config = ConfigDict(extra="forbid")
    document_number: StrictStr = Field(min_length=1, max_length=100)
    expected_form_revision: int | None = Field(default=None, ge=1, strict=True)


class AttemptSummary(BaseModel):
    """最後一次產製結果；失敗時附白話原因，重整後仍在。"""

    status: str
    error_code: str | None
    reason: str | None = None
    advice: str | None = None
    started_at: str | None = None
    finished_at: str | None = None


class ContentCounts(BaseModel):
    """列表「內容」欄：已收錄的查核項目與照片數。"""

    items: int
    photos: int


class ReportSummary(BaseModel):
    """R3 報告清單與草稿建立回應。"""

    id: str
    status: str
    document_number: str
    revision: int
    revision_label: str
    preview_stale: bool
    name: str | None
    last_attempt: AttemptSummary | None
    content: ContentCounts
    updated_at: str | None
    # 預覽過期時，一句話說明是表單、查核資料改過或系統已更新。
    change_summary: str | None = None
    # #1270：預覽由舊格式產生；畫面不得說成有人改過資料。
    system_updated: bool = False
    numbering_changed: bool = False
    stale_reasons: list[str] = []
    warnings: list[dict] = []
    series_id: str
    issued_at: str | None = None
    issued_by_name: str | None = None
    revision_note: str | None = None
    current_revision_label: str | None = None
    has_working_revision: bool = False
    viewer_project_role: str = "viewer"
    letter: str = "A"
    send_no: int = 1
    sent_on: str | None = None
    sent_by_name: str | None = None
    owner_response: dict | None = None
    paper_returned_on: str | None = None
    print_ready: bool = False
    print_ready_on: str | None = None
    print_action: dict | None = None
    event_count: int | None = None
    can_read_history: bool = False
    working: dict | None = None
    numbering: dict | None = None
    lifecycle: str = "WORKING"
    optional_pages: list[str] = []


class ReportListResponse(BaseModel):
    """有界分頁報告清單契約。"""

    items: list[ReportSummary]
    next_cursor: str | None


class ReportDetailResponse(ReportSummary):
    """單份報告表單與預覽下載資訊契約。"""

    name: str | None
    default_name: str
    company_roles: list[dict] = []
    # 範圍改變後的新預設名稱；使用者選過「保留」或已套用就為 None。
    name_proposal: str | None
    text_fields: dict[str, str]
    defaults: dict[str, str]
    form_revision: int
    selections: list[dict[str, str | bool]]
    # 刻意不收、新增與判定改變；已核發版不再對照來源，為 None。
    selection_review: dict | None = None
    downloads: dict[str, str | None]
    coverage: list[dict]
    preview_form: dict | None
    editable_fields: list[dict]
    # 預覽產生時間與當時的內容量；沒有預覽為 None。
    generated_at: str | None
    preview_no: int | None = None
    preview_counts: ContentCounts | None
    # 已存勾選與目前查核資料的落差；blocking 的會擋下產生。
    selection_issues: list[dict]
    # 目前預覽對應的快照識別；核發時用來確認核對的是哪一份。
    snapshot_id: str | None
    snapshot_sha256: str | None
    # 舊預覽之後改了什麼；算不出具體內容時為通則說明。
    changes: list[str]
    attempts: list[dict]
    issued_downloads: dict[str, str | None] = {}
    review_counts: dict[str, int] = {}
    can_issue: bool = False
    can_revise: bool = False
    issue_requires_named_account: bool = False
    can_read_history: bool = False
    managers: list[str] = []
    # 這份報告用哪份樣板的哪一版；已核發者以快照記錄的為準。
    template_name: str | None = None
    template_version: int | None = None
    template_is_builtin: bool = False
    optional_pages_hint: str | None = None


class ReportFormResponse(BaseModel):
    """PATCH 表單後回傳新的表單修訂版。"""

    form_revision: int


class DocumentNumberResponse(BaseModel):
    """PATCH 文件編號後回傳更新值。"""

    document_number: str
    form_revision: int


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


def _lock_record(db: Session, project_id: UUID, report_id: UUID) -> Report:
    """先確認報告屬於本專案，再鎖報告列讀最新狀態（鎖序見該函式）。"""
    _record(db, project_id, report_id)
    report = lock_report_row(db, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return report


def _reject_generating(report: Report, what: str) -> None:
    """產生中不得改動；專用代碼讓畫面說清楚原因與下一步。"""
    if report.status == "GENERATING":
        raise APIError(
            ErrorCode.REPORT_GENERATING,
            409,
            details=[f"報告正在產生中，請等產生完成後再{what}。"],
        )


def _number_length_error(exc: ReportStateError) -> APIError | None:
    """編號超過長度上限：回專用代碼與欄位，畫面可指到編號欄。"""
    if str(exc) != "DOCUMENT_NUMBER_TOO_LONG":
        return None
    return APIError(
        ErrorCode.REPORT_DOCUMENT_NUMBER_TOO_LONG,
        422,
        fields=[
            {
                "path": "/document_number",
                "code": FieldErrorCode.TOO_LONG.value,
            }
        ],
    )


def _default_name(db: Session, project_id: UUID, report_id: UUID) -> str:
    """依報告目前已存的挑選範圍算出預設名稱（與詳情的 default_name 同源）。"""
    from app.services.report_form import form_defaults

    project = db.get(Project, project_id)
    assert project is not None
    selected_ids = {
        row.source_record_id
        for row in db.scalars(
            select(ReportSelection).where(
                ReportSelection.report_id == report_id,
                ReportSelection.selection_type == "inspection_item",
                ReportSelection.selected.is_(True),
            )
        )
    }
    tree = load_source_tree(db, project_id)
    return form_defaults(project, tree.items, selected_ids)["name"]


def _remember_default_name(
    db: Session, project_id: UUID, report: Report
) -> None:
    """改範圍之前，替沒有記錄的舊報告記住「當時的預設名稱」。

    之後預設名稱變了，才分得出是「範圍改了、要不要換新預設」，
    而不是使用者從頭就自己取了名字。已有記錄的不動。
    """
    if report.name_override is not None and report.name_default_ack is None:
        report.name_default_ack = _default_name(db, project_id, report.id)


def _name_proposal(report: Report, default_name: str) -> str | None:
    """範圍改變後的「新預設名稱」提示；使用者決定過的不再重問。"""
    if (
        report.status in {"DRAFT", "PENDING_ISSUE"}
        and report.name_override is not None
        and report.name_default_ack is not None
        and report.name_override != default_name
        and report.name_default_ack != default_name
    ):
        return default_name
    return None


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


def _attempt_summary(attempt: ReportGenerationAttempt | None) -> dict | None:
    if attempt is None:
        return None
    reason = failure_reason(
        attempt.error_code if attempt.status != "SUCCEEDED" else None
    )
    return {
        "status": attempt.status,
        "error_code": attempt.error_code,
        "reason": reason[0] if reason else None,
        "advice": reason[1] if reason else None,
        "started_at": format_utc(attempt.started_at)
        if attempt.started_at
        else None,
        "finished_at": format_utc(attempt.finished_at)
        if attempt.finished_at
        else None,
    }


def _attempt_history(
    db: Session, report_id: UUID, limit: int = 20
) -> list[ReportGenerationAttempt]:
    """最近的產製紀錄，新的在前；失敗原因存在 attempt，重整後仍可見。"""
    return list(
        db.scalars(
            select(ReportGenerationAttempt)
            .where(ReportGenerationAttempt.report_id == report_id)
            .order_by(
                ReportGenerationAttempt.started_at.desc(),
                ReportGenerationAttempt.id.desc(),
            )
            .limit(limit)
        ).all()
    )


def _content_counts(
    db: Session, report_ids: list[UUID]
) -> dict[UUID, dict[str, int]]:
    """一次查出各報告已勾選的項目與照片數，查詢數與報告數無關。"""
    counts = {report_id: {"items": 0, "photos": 0} for report_id in report_ids}
    if not report_ids:
        return counts
    rows = db.execute(
        select(
            ReportSelection.report_id,
            ReportSelection.selection_type,
            func.count(),
        )
        .where(
            ReportSelection.report_id.in_(report_ids),
            ReportSelection.selected.is_(True),
            ReportSelection.selection_type.in_(
                ["inspection_item", "evidence"]
            ),
        )
        .group_by(ReportSelection.report_id, ReportSelection.selection_type)
    ).all()
    for report_id, kind, count in rows:
        counts[report_id][
            "items" if kind == "inspection_item" else "photos"
        ] = count
    return counts


def _change_summary(info: StaleInfo | None) -> str | None:
    if info is None:
        return None
    if info.numbering_changed:
        other = _change_summary(
            StaleInfo(
                info.form_changed,
                info.data_changed,
                info.template_replaced,
                info.system_updated,
            )
        )
        return "版次或送出次數已更新，請重新產生預覽" + (
            f"；{other}" if other else ""
        )
    if info.template_replaced is not None:
        text = replacement_text(info.template_replaced)
        if info.form_changed or info.data_changed:
            text += "；表單或查核資料也有修改"
        return text
    if info.system_updated:
        # 舊格式的雜湊無法比較，這裡不提查核資料；詳情另列實際的異動。
        prefix = "表單內容已修改；" if info.form_changed else ""
        return prefix + SYSTEM_UPDATED_MESSAGE
    if info.form_changed and info.data_changed:
        return "表單內容已修改，查核資料也有修改"
    if info.form_changed:
        return "表單內容已修改"
    if info.data_changed:
        return "產生後查核資料有修改"
    return None


def _summary(
    report: Report,
    attempt: ReportGenerationAttempt | None,
    counts: dict[str, int] | None = None,
    stale: StaleInfo | None = None,
) -> dict:
    return {
        "id": str(report.id),
        "series_id": str(report.series_id),
        "issued_at": format_utc(report.issued_at)
        if report.issued_at
        else None,
        "issued_by_name": report.issued_by_name,
        "revision_note": report.revision_note,
        "status": _status(report),
        "document_number": report.series.document_number,
        "revision": report.revision,
        "optional_pages": report.optional_pages or [],
        "name": report.name_override,
        "revision_label": report.revision_label,
        "preview_stale": report.preview_stale,
        "last_attempt": _attempt_summary(attempt),
        "content": counts or {"items": 0, "photos": 0},
        "updated_at": format_utc(report.updated_at)
        if report.updated_at
        else None,
        "change_summary": _change_summary(stale),
        "system_updated": bool(stale and stale.system_updated),
        "numbering_changed": bool(stale and stale.numbering_changed),
        "stale_reasons": [
            code
            for code, changed in (
                ("numbering_changed", stale and stale.numbering_changed),
                ("system_updated", stale and stale.system_updated),
                ("form_changed", stale and stale.form_changed),
                ("data_changed", stale and stale.data_changed),
                ("template_replaced", stale and stale.template_replaced),
            )
            if changed
        ],
    }


@router.get(
    "/projects/{project_id}/reports", response_model=ReportListResponse
)
def list_project_reports(
    project_id: UUID,
    limit: int = 100,
    cursor: str | None = None,
    print_ready: bool = False,
    db: Session = _DB,
    user: User = _READER,
) -> dict:
    """每系列只回現行正式版，尚無正式版時回最後工作版。"""
    from app.services.report_events import (
        delivery_context,
        delivery_fields,
        effective_role,
    )

    _authorize(db, project_id, user, "report.read")
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    history = (
        access.is_admin or "report.read_history" in access.project_permissions
    )
    manage = access.is_admin or "report.issue" in access.project_permissions
    if not 1 <= limit <= 200:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["limit 須為 1～200。"],
        )
    key = page_cursor_key(cursor)
    visible = (
        [Report.status != "CANCELLED"]
        if history
        else [Report.status == "ISSUED"]
    )
    ranked = (
        select(
            Report.id.label("report_id"),
            func.row_number()
            .over(
                partition_by=Report.series_id,
                order_by=(
                    case((Report.status == "ISSUED", 0), else_=1),
                    Report.revision.desc(),
                ),
            )
            .label("rank"),
        )
        .where(Report.project_id == project_id, *visible)
        .subquery()
    )
    statement = (
        select(Report)
        .options(joinedload(Report.series))
        .join(
            ReportSeries,
            ReportSeries.id == Report.series_id,
        )
        .where(
            Report.id.in_(select(ranked.c.report_id).where(ranked.c.rank == 1))
        )
    )
    if print_ready:
        from app.services.report_print_ready import print_ready_predicate

        statement = statement.where(print_ready_predicate())
    if key:
        statement = statement.where(
            or_(
                ReportSeries.created_at < key[0],
                and_(
                    ReportSeries.created_at == key[0], ReportSeries.id < key[1]
                ),
            )
        )
    rows = list(
        db.scalars(
            statement.order_by(
                ReportSeries.created_at.desc(),
                ReportSeries.id.desc(),
            ).limit(limit + 1)
        )
    )
    reports = rows[:limit]
    ids = [report.id for report in reports]
    attempts = _last_attempts(db, ids)
    counts = _content_counts(db, ids)
    groups, event_groups = delivery_context(
        db, [row.series_id for row in reports]
    )
    working_rows = [
        row
        for group in groups.values()
        for row in group
        if history
        and row.status in {"DRAFT", "PENDING_ISSUE", "GENERATING"}
        and row.id not in ids
    ]
    stale = detect_stale_previews(db, [*reports, *working_rows])
    items = []
    for report in reports:
        item = {
            **_summary(
                report,
                attempts.get(report.id),
                counts[report.id],
                stale.get(report.id),
            ),
            **delivery_fields(
                report,
                groups[report.series_id],
                event_groups[report.series_id],
                viewer_role=effective_role(access),
                can_read_history=history,
                can_manage=manage,
            ),
        }
        working = item.get("working")
        if working:
            info = stale.get(UUID(working["report_id"]))
            working.update(
                numbering_changed=bool(info and info.numbering_changed),
                change_summary=_change_summary(info),
            )
        items.append(item)
    return {
        "items": items,
        "next_cursor": encode_page_cursor(
            reports[-1].series.created_at, reports[-1].series_id
        )
        if len(rows) > limit
        else None,
    }


def _current_only_error(db: Session, report: Report) -> APIError:
    """只指向本已授權專案的現行版，不洩漏草稿內容或狀態。"""
    current_id = db.scalar(
        select(Report.id).where(
            Report.project_id == report.project_id,
            Report.series_id == report.series_id,
            Report.status == "ISSUED",
        )
    )
    return APIError(
        ErrorCode.PERMISSION_DENIED,
        403,
        details={"current_report_id": str(current_id)} if current_id else None,
    )


@router.get(
    "/projects/{project_id}/reports/{report_id}",
    response_model=ReportDetailResponse,
)
def get_project_report(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _READER,
) -> dict:
    """R3 詳情：回傳本報告表單、勾選與可用預覽下載 URL。"""
    _authorize(db, project_id, user, "report.read")
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    history = access.is_admin or (
        "report.read_history" in access.project_permissions
    )
    from app.services.report_generation import recover_expired_attempts

    # 回收會提交交易；須先確認專案歸屬，避免錯專案的 404 仍有副作用。
    scoped = _record(db, project_id, report_id)
    if not history and scoped.status != "ISSUED":
        raise _current_only_error(db, scoped)
    recover_expired_attempts(
        db,
        actor_id=user.id,
        project_id=project_id,
        report_id=report_id,
        skip_archived=True,
    )
    report = _record(db, project_id, report_id)
    # 回收可能提交交易；核發版剛被取代時仍須重新檢查查閱門檻。
    if not history and report.status != "ISSUED":
        raise _current_only_error(db, report)
    project = db.get(Project, project_id)
    assert project is not None
    stale = (
        detect_stale_previews(db, [report]).get(report.id)
        if report.status in {"DRAFT", "PENDING_ISSUE"}
        else None
    )
    selections = db.scalars(
        select(ReportSelection)
        .where(ReportSelection.report_id == report.id)
        .order_by(ReportSelection.selection_type, ReportSelection.id)
    ).all()
    readable_preview = can_read_preview(report)
    base = f"/api/v1/projects/{project_id}/reports/{report.id}"
    snapshot = (
        db.get(ReportSnapshot, report.snapshot_id)
        if (report.snapshot_id is not None)
        else None
    )
    snapshot_report = None
    if snapshot:
        from app.services.report_docx_values import RenderContext, field_value

        model = snapshot.data_snapshot_json
        snapshot_report = dict(model.get("report", {}))
        snapshot_report["text_fields"] = {
            f"header.{path}": field_value(
                path, RenderContext(model), preview=True
            )
            for path in (
                "project.name",
                "project.business_number",
                "company.client",
                "project.location",
                "report.date",
            )
        }
    # RPT-R24：草稿存在與否是草稿資訊，與清單同條件，只給可讀歷史者。
    working_state = (
        series_working_states(db, [report.series_id]).get(
            str(report.series_id), {}
        )
        if history
        else {}
    )
    from app.services.report_events import (
        delivery_fields,
        effective_role,
        preview_numbers,
        series_rows,
    )

    numbers = preview_numbers(db, report.series_id)
    delivery_rows, delivery_events = series_rows(db, report.series_id)
    working_state.update(
        delivery_fields(
            report,
            delivery_rows,
            delivery_events,
            viewer_role=effective_role(access),
            can_read_history=history,
            can_manage=access.is_admin
            or "report.issue" in access.project_permissions,
        )
    )
    if report.status in {"ISSUED", "SUPERSEDED"}:
        from app.services.report_delivery import issued_detail

        return issued_detail(
            db,
            report,
            snapshot,
            snapshot_report,
            {**_summary(report, None), **working_state},
            access,
        )
    selected_ids = {
        row.source_record_id
        for row in selections
        if row.selection_type == "inspection_item" and row.selected
    }
    tree = load_source_tree(db, project_id, report_id=report.id)
    from app.services.report_form import editable_fields, form_defaults

    defaults = form_defaults(project, tree.items, selected_ids)
    default_name = defaults.pop("name")
    attempts = _attempt_history(db, report.id)
    last_attempt = attempts[0] if attempts else None
    counts = _content_counts(db, [report.id])[report.id]
    changes: list[str] = []
    if snapshot is not None and report.preview_stale and readable_preview:
        changes = describe_changes(
            snapshot=snapshot.data_snapshot_json,
            items=tree.items,
            project=project,
            report=report,
            document_number=report.series.document_number,
            form_changed=bool(stale and stale.form_changed),
            template_replaced=stale.template_replaced if stale else None,
            new_sources=tree.review.new_sources,
        )
        if stale and stale.numbering_changed:
            changes.insert(0, "版次或送出次數已更新，請重新產生預覽")
        if (
            not changes
            and bool(stale and stale.data_changed)
            and not (stale and stale.system_updated)
            and not (
                last_attempt is not None and last_attempt.status != "SUCCEEDED"
            )
        ):
            # 比對不出具體差異時不猜測，只如實說明；舊格式的過期原因是
            # 系統更新，沒有比對到異動就不提查核資料。
            changes = ["查核資料有修改。"]
    succeeded = next(
        (a for a in attempts if a.status == "SUCCEEDED" and a.finished_at),
        None,
    )
    return {
        **_summary(report, last_attempt, counts, stale),
        **working_state,
        **review_metadata(db, report, snapshot, access),
        "name": report.name_override,
        "text_fields": keep_valid_text_overrides(report.text_overrides_json),
        # 鍵必須是可編輯欄位目錄的路徑（EDITABLE_TEXT_KEYS），畫面才能把
        # 預設值原樣放進 text_fields 送回；否則會被 422 擋下。
        "defaults": defaults,
        "company_roles": role_form_values(db, report.id),
        "default_name": default_name,
        "name_proposal": _name_proposal(report, default_name),
        "coverage": [
            {
                key: item.get(key)
                for key in (
                    "id",
                    "title",
                    "task_name",
                    "zone_name",
                    "location_text",
                    "completed_at",
                    "eligible",
                    # 畫面據此對二級報告提示目前沿用一級格式（#1264）。
                    "inspection_level",
                )
            }
            for item in tree.items
            if UUID(item["id"]) in selected_ids
        ],
        "selection_issues": [issue.as_dict() for issue in tree.issues],
        "snapshot_id": str(snapshot.id) if snapshot is not None else None,
        "snapshot_sha256": snapshot.snapshot_sha256
        if snapshot is not None
        else None,
        "changes": changes,
        "generated_at": format_utc(succeeded.finished_at)
        if succeeded and succeeded.finished_at
        else None,
        "preview_counts": {
            "items": len(snapshot.data_snapshot_json["inspection_items"]),
            "photos": sum(
                len(item["photos"])
                for item in snapshot.data_snapshot_json["inspection_items"]
            ),
        }
        if snapshot is not None and readable_preview
        else None,
        "attempts": [
            {
                "number": number,
                "preview_no": numbers.get(attempt.snapshot_id)
                if attempt.snapshot_id is not None
                and attempt.status == "SUCCEEDED"
                else None,
                **(_attempt_summary(attempt) or {}),
            }
            for number, attempt in zip(
                range(len(attempts), 0, -1), attempts, strict=True
            )
        ],
        "preview_form": snapshot_report,
        "preview_no": numbers.get(report.snapshot_id)
        if report.snapshot_id
        else None,
        "editable_fields": editable_fields(db, report),
        "form_revision": report.form_revision,
        # RPT-R12：複查與更正會換掉來源的識別。回傳對回目前來源後的
        # 勾選，重開挑選與出新版才會認得哪些是刻意取消的。
        "selections": [
            {
                "selection_type": kind,
                "source_record_id": str(identifier),
                "selected": selected,
            }
            for (kind, identifier), selected in sorted(
                tree.resolution.selected.items() if tree.resolution else ()
            )
        ],
        "selection_review": tree.review.as_dict(),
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
    from app.services.report_form import form_defaults
    from app.services.report_generation import (
        _demo_template,
        ship_builtin_before_use,
    )
    from app.services.report_templates import ReportTemplateError
    from app.storage import LocalStorage, get_storage_settings

    try:
        if (
            body.template_version_id is None
            and not body.selections
            and not body.task_ids
        ):
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        storage = LocalStorage(get_storage_settings().root)
        version_id = body.template_version_id
        project = db.get(Project, project_id)
        assert project is not None
        warnings = []
        if version_id is None:
            from app.services.report_template_defaults import (
                default_template_version,
            )

            version_id, warnings = default_template_version(db, project)
        if version_id is None:
            try:
                version_id = _demo_template(db, storage, user.id).id
            except (OSError, ReportTemplateError) as exc:
                # 內建樣板補建失敗與產製失敗用同一個可重試的回應。
                raise APIError(
                    ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
                    503,
                    details={
                        "code": "STORAGE_UNAVAILABLE"
                        if isinstance(exc, OSError)
                        else "INVALID_TEMPLATE"
                    },
                ) from exc
        else:
            ship_builtin_before_use(
                db, storage, version_id=version_id, actor_id=user.id
            )
        selected_rows = (
            [row.model_dump() for row in body.selections]
            if body.selections is not None
            else None
        )
        if body.task_ids is not None:
            from app.services.report_batch import lock_report_sources
            from app.services.report_source_service import expand_selections

            tree, _tasks = lock_report_sources(
                db, project_id, body.task_ids, version_id
            )
            selected_rows = expand_selections(tree, body.task_ids)
        elif selected_rows is not None:
            from app.services.report_state import _check_template

            _check_template(db, version_id, project_id)
            lock_selection_sources(db, project_id, selected_rows)
        numbering = body.numbering.model_dump() if body.numbering else None
        # 從挑選範圍建立的報告一律用專案的預設編號格式，不因選了哪份
        # 樣板而改變。
        if numbering is None and (
            body.template_version_id is None or selected_rows
        ):
            project = db.get(Project, project_id)
            assert project is not None
            numbering = {
                "prefix": project.project_code,
                "document_type": "RPT",
            }
        report = create_draft(
            db,
            project_id=project_id,
            template_version_id=version_id,
            numbering=numbering,
            actor_id=user.id,
            document_number=body.document_number,
            optional_pages=body.optional_pages,
        )
        if selected_rows is not None:
            save_report_selections(db, report.id, user.id, selected_rows)
            project = db.get(Project, project_id)
            assert project is not None
            tree = load_source_tree(db, project_id, report_id=report.id)
            ids = {
                UUID(str(row["source_record_id"]))
                for row in selected_rows
                if row.get("selection_type") == "inspection_item"
                and row.get("selected")
            }
            defaults = form_defaults(project, tree.items, ids)
            report.name_override = defaults.pop("name")
            report.name_default_ack = report.name_override
            report.text_overrides_json = {}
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
        too_long = _number_length_error(exc)
        if too_long is not None:
            raise too_long from exc
        code = str(exc)
        if code == "DOCUMENT_NUMBER_CONFLICT":
            raise APIError(
                ErrorCode.REPORT_DOCUMENT_NUMBER_CONFLICT,
                409,
                details={"path": "document_number", "code": "conflict"},
            ) from exc
        status_code, path = _state_error_response(code, creating=True)
        if status_code == 422:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                status_code,
                # 選樣板到按下一步之間可能有人換了使用中的版本。
                details=[
                    "選的樣板剛換了使用中的版本，報告還沒建立。"
                    "請確認畫面上的樣板後再按一次。"
                ]
                if code in {"TEMPLATE_NOT_ACTIVE", "TEMPLATE_VERSION_REMOVED"}
                else None,
                fields=[{"path": f"/{path}", "code": code}],
            ) from exc
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            status_code,
            details={"path": path, "code": code},
        ) from exc
    return {
        **_summary(report, None, _content_counts(db, [report.id])[report.id]),
        "warnings": warnings,
    }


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
    """修改本份報告表單，並以 audit-log 單一入口留存差異。"""
    _authorize(db, project_id, user)
    report = _lock_record(db, project_id, report_id)
    _lock_project(db, project_id)
    _reject_generating(report, "修改表單")
    if body.expected_form_revision != report.form_revision:
        raise APIError(
            ErrorCode.REPORT_FORM_CONFLICT,
            409,
            details=["表單已被修改，請重新載入後再儲存。"],
        )
    try:
        text = validate_report_text_overrides(
            body.text_fields
            if body.text_fields is not None
            else keep_valid_text_overrides(report.text_overrides_json)
        )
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
    before_roles = [
        {
            key: row[key]
            for key in ("role_key", "company_id", "field_overrides")
        }
        for row in role_form_values(db, report.id)
    ]
    roles = (
        validate_roles(
            db,
            report,
            user,
            [row.model_dump() for row in body.company_roles],
        )
        if body.company_roles is not None
        else None
    )
    after_roles = (
        [
            {
                **row,
                "company_id": str(row["company_id"])
                if row["company_id"]
                else None,
            }
            for row in roles
        ]
        if roles is not None
        else before_roles
    )
    before = {
        "optional_pages": list(report.optional_pages or []),
        "name": report.name_override,
        "text_fields": report.text_overrides_json or {},
        "company_roles": before_roles,
    }
    name = (
        body.name if "name" in body.model_fields_set else report.name_override
    )
    after = {
        "name": name,
        "text_fields": text,
        "company_roles": after_roles,
        "optional_pages": (
            body.optional_pages
            if body.optional_pages is not None
            else before["optional_pages"]
        ),
    }
    editable = report.status in {"DRAFT", "PENDING_ISSUE"}
    # 選「保留」或自己改了名稱，都算使用者已對目前的預設名稱做過決定。
    if editable and (body.keep_default_name or name != before["name"]):
        report.name_default_ack = _default_name(db, project_id, report.id)
    # 內容沒變（含空表單首次儲存、重送）時稽核會拒絕「未變更」，
    # 直接回目前版次；狀態不可編輯時仍交給 save 回 409。
    if before == after and editable:
        db.commit()
        return {"form_revision": report.form_revision}
    result = save_report_text_overrides(
        db,
        report.id,
        user.id,
        name_override=name,
        text_overrides=text,
    )
    report.optional_pages = list(after["optional_pages"])
    if roles is not None:
        replace_roles(db, report, user, roles)
    # ALG-R09：新增的表單欄只記實際差異；不能把未變更欄也塞入事件。
    audit_keys = {"name", "text_fields"} | {
        key for key in before if before[key] != after[key]
    }
    audit_before = {key: before[key] for key in audit_keys}
    audit_after = {key: after[key] for key in audit_keys}
    if "company_roles" in audit_keys:
        audit_before["company_roles"] = {
            row["role_key"]: row for row in before_roles
        }
        audit_after["company_roles"] = {
            row["role_key"]: row for row in after_roles
        }
    record_audit_event(
        db,
        "report.form_updated",
        entity_id=report.id,
        before=audit_before,
        after=audit_after,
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
    report = _lock_record(db, project_id, report_id)
    _lock_project(db, project_id)
    _reject_generating(report, "修改文件編號")
    if body.expected_form_revision is not None and (
        body.expected_form_revision != report.form_revision
    ):
        raise APIError(
            ErrorCode.REPORT_FORM_CONFLICT,
            409,
            details=["表單已被修改，請重新載入後再儲存。"],
        )
    from app.services.report_numbering import normalize_number

    body.document_number = normalize_number(body.document_number)
    before = {"document_number": report.series.document_number}
    # 編號沒變時稽核會拒絕「未變更」；可改號的狀態下直接回目前值，
    # 其餘狀態仍交給 rename_document 回 409。
    if (
        before["document_number"] == body.document_number
        and report.status in {"DRAFT", "PENDING_ISSUE"}
        and report.revision == 1
    ):
        return {
            "document_number": before["document_number"],
            "form_revision": report.form_revision,
        }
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
        too_long = _number_length_error(exc)
        if too_long is not None:
            raise too_long from exc
        if str(exc) == "DOCUMENT_NUMBER_CONFLICT":
            raise APIError(
                ErrorCode.REPORT_DOCUMENT_NUMBER_CONFLICT,
                409,
                details={"path": "document_number", "code": "conflict"},
            ) from exc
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
    return {
        "document_number": body.document_number,
        "form_revision": report.form_revision,
    }


@router.post("/projects/{project_id}/reports/{report_id}:discard")
def discard_project_report(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """RPT-R21：取消草稿與預覽；序號高水位不回退。"""
    from app.services.report_state import cancel_draft
    from app.storage import LocalStorage, get_storage_settings

    _authorize(db, project_id, user)
    actor_id = user.id
    # #1271：提交與刪預覽檔須與線上備份互斥；備份進行中回可重試的 503，
    # 不動任何檔案。進鎖之前先結束交易：登入檢查與專案守門已經寫過
    # 資料，SQLite 只有一把寫鎖，帶著寫入交易等鎖會讓全系統的寫入
    # 卡住。提交會放掉專案守門的鎖，所以進鎖後要重新檢查專案可寫；
    # 草稿狀態在下面鎖報告列時重讀。
    db.commit()
    with deletion_guard():
        require_report_write_project(db, project_id)
        report = _lock_record(db, project_id, report_id)
        _lock_project(db, project_id)
        _reject_generating(report, "捨棄草稿")
        before = report.status
        try:
            keys = cancel_draft(db, report, actor_id=actor_id)
        except ReportStateError as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 409) from exc
        record_audit_event(
            db,
            "report.draft_discarded",
            entity_id=report.id,
            before={"status": before},
            after={"status": "CANCELLED"},
            project_id=project_id,
        )
        db.commit()
        storage = LocalStorage(get_storage_settings().root)
        for key in keys:
            try:
                storage.delete(UUID(key))
            except (OSError, ValueError):
                # 已取消的產物立即不可下載；殘檔留給完整性盤點處理。
                import logging

                logging.getLogger(__name__).warning("取消報告的預覽清理失敗")
    return {"status": "CANCELLED"}


class NumberingUpdate(NumberingBody):
    """明確要求按組成重新配號，須持有目前表單修訂。"""

    expected_form_revision: int = Field(ge=1, strict=True)


@router.post(
    "/projects/{project_id}/reports/{report_id}/document-number:default",
    response_model=DocumentNumberResponse,
)
def apply_default_document_number(
    project_id: UUID,
    report_id: UUID,
    body: NumberingUpdate,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """重新依組成配號並保留序號高水位，不更動系統預設格式。"""
    from app.services.report_state import allocate_scoped_number

    _authorize(db, project_id, user)
    report = _lock_record(db, project_id, report_id)
    _lock_project(db, project_id)
    _reject_generating(report, "套用編號組成")
    if body.expected_form_revision != report.form_revision:
        raise APIError(
            ErrorCode.REPORT_NUMBERING_CONFLICT,
            409,
            details=["這份報告在你套用前已被修改，請重新載入後再套用。"],
        )
    try:
        number = allocate_scoped_number(
            db,
            project_id,
            user.id,
            body.model_dump(exclude={"expected_form_revision"}),
        )
        return update_project_report_number(
            project_id,
            report_id,
            DocumentNumberBody(
                document_number=number,
                expected_form_revision=report.form_revision,
            ),
            db,
            user,
        )
    except ReportStateError as exc:
        db.rollback()
        too_long = _number_length_error(exc)
        if too_long is not None:
            raise too_long from exc
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc


@router.get("/projects/{project_id}/reports/{report_id}/document-number:check")
def check_document_number(
    project_id: UUID,
    report_id: UUID,
    value: str,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """提供即時重複提示；儲存時仍須持專案鎖重驗，不能當保留號碼。

    ``same_serial_number`` 是代碼、類型、流水號都相同，只有前綴或樓層
    不同的既有編號（RPT-R10）；只供提醒，不影響能否儲存。
    """
    from app.services.report_numbering import number_key, serial_key

    _authorize(db, project_id, user)
    report = _record(db, project_id, report_id)
    number = None
    same_serial = None
    serial = serial_key(value)
    # 與正式儲存共用 Unicode 比較鍵，不讓資料庫 collation 決定全半形。
    for candidate in db.scalars(
        select(ReportSeries.document_number).where(
            ReportSeries.project_id == project_id,
            ReportSeries.id != report.series_id,
            ReportSeries.released_at.is_(None),
        )
    ):
        if number_key(candidate) == number_key(value):
            number = candidate
            break
        if serial is not None and serial_key(candidate) == serial:
            same_serial = candidate
    return {
        "conflict": number is not None,
        "document_number": number,
        # 完全重複時已有明確錯誤，不再疊加提醒。
        "same_serial_number": None if number is not None else same_serial,
    }


class ReportSelectionsBody(BaseModel):
    """R3：以目前表單修訂完整替換收錄範圍。"""

    model_config = ConfigDict(extra="forbid")
    expected_form_revision: int = Field(ge=1, strict=True)
    selections: list[SelectionEntry] = Field(max_length=10000)


@router.put("/projects/{project_id}/reports/{report_id}/selections")
def update_project_report_selections(
    project_id: UUID,
    report_id: UUID,
    body: ReportSelectionsBody,
    db: Session = _DB,
    user: User = _USER,
) -> dict:
    """改範圍只改同份草稿，與表單寫入共用專案鎖及修訂保護。"""
    _authorize(db, project_id, user)
    report = _lock_record(db, project_id, report_id)
    selected_rows = [row.model_dump() for row in body.selections]
    lock_selection_sources(db, project_id, selected_rows)
    _lock_project(db, project_id)
    _reject_generating(report, "修改挑選範圍")
    if body.expected_form_revision != report.form_revision:
        raise APIError(
            ErrorCode.REPORT_SELECTION_CONFLICT,
            409,
            details=["別的分頁或同事剛改過這份報告，請重新載入後再挑選。"],
        )
    _remember_default_name(db, project_id, report)
    result = save_report_selections(
        db,
        report.id,
        user.id,
        [row.model_dump() for row in body.selections],
    )
    db.commit()
    return result
