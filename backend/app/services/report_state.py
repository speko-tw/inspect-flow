"""RPT-R10～R21：系列與版次政策，以及不依賴檔案系統的狀態轉移。

不 commit；交易由呼叫端管理。T2 必須先驗證 Storage、來源 CAS 與照片副本，
再提交核發。此模組的檔案參數只接收驗證完成的結果，不能代替實際 pipeline。
"""

import re
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    Project,
    Report,
    ReportCompanyRoleMapping,
    ReportGenerationAttempt,
    ReportPhotoReference,
    ReportSelection,
    ReportSequence,
    ReportSeries,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
)
from app.services.report_numbering import (
    has_control_text,
    has_invisible_text,
    normalize_number,
    number_key,
)


class ReportStateError(ValueError):
    """表示狀態或系列政策不允許此操作，交由 T2 轉換 API 錯誤。"""


_MAX_REPORT_SEQUENCE = 2**31 - 1
_REPORT_SEQUENCE_PATTERN = re.compile(r"RPT-(\d+)")


def _parse_report_sequence(number: str) -> int | None:
    """只將可存入 SQL Integer 的 RPT 數字標籤納入配號高水位。"""
    match = _REPORT_SEQUENCE_PATTERN.fullmatch(number)
    if match is None:
        return None
    sequence = int(match.group(1))
    return sequence if sequence <= _MAX_REPORT_SEQUENCE else None


@dataclass(frozen=True)
class VerifiedReportFiles:
    """T2 完成雙檔可讀性及 SHA-256 驗證後提供的結果。"""

    docx_key: str
    pdf_key: str
    docx_sha256: str
    pdf_sha256: str
    docx_byte_size: int
    pdf_byte_size: int

    def validate(self) -> None:
        """拒絕缺檔、共用鍵及非 SHA-256 值；不執行 Storage I/O。"""
        if (
            not self.docx_key.strip()
            or not self.pdf_key.strip()
            or self.docx_key == self.pdf_key
            or len(self.docx_key) > 500
            or len(self.pdf_key) > 500
            or not re.fullmatch(r"[0-9a-f]{64}", self.docx_sha256)
            or not re.fullmatch(r"[0-9a-f]{64}", self.pdf_sha256)
            or not isinstance(self.docx_byte_size, int)
            or isinstance(self.docx_byte_size, bool)
            or self.docx_byte_size <= 0
            or not isinstance(self.pdf_byte_size, int)
            or isinstance(self.pdf_byte_size, bool)
            or self.pdf_byte_size <= 0
        ):
            raise ReportStateError("INVALID_FILES")


def _require(report: Report, *states: str) -> None:
    if report.status not in states:
        raise ReportStateError("INVALID_STATE")


def _running(report: Report, attempt: ReportGenerationAttempt) -> None:
    _require(report, "GENERATING")
    if (
        attempt.report_id != report.id
        or attempt.status != "RUNNING"
        or attempt.origin_status not in {"DRAFT", "PENDING_ISSUE"}
    ):
        raise ReportStateError("INVALID_ATTEMPT")


def start_preview(report: Report, attempt: ReportGenerationAttempt) -> None:
    """RPT-R11：待核發可直接重產，不改表單修訂或版次。"""
    _require(report, "DRAFT", "PENDING_ISSUE")
    if (
        attempt.report_id != report.id
        or attempt.origin_status != report.status
        or attempt.status != "RUNNING"
    ):
        raise ReportStateError("INVALID_ATTEMPT")
    report.status = "GENERATING"
    report.preview_stale = True


def complete_preview(
    report: Report,
    attempt: ReportGenerationAttempt,
    snapshot: ReportSnapshot,
    files: VerifiedReportFiles,
    *,
    source_revision_hash: str,
    now: datetime,
) -> tuple[str, ...]:
    """RPT-R12：提交新預覽並回傳被替換、待服務層檢查的舊鍵。"""
    _running(report, attempt)
    files.validate()
    if (
        snapshot.id != attempt.snapshot_id
        or snapshot.report_id != report.id
        or snapshot.form_revision != report.form_revision
        or snapshot.source_revision_hash != source_revision_hash
    ):
        raise ReportStateError("STALE_PREVIEW")
    old_keys = tuple(
        dict.fromkeys(
            key
            for key in (
                report.preview_docx_storage_key,
                report.preview_pdf_storage_key,
            )
            if key is not None and key not in {files.docx_key, files.pdf_key}
        )
    )
    report.snapshot_id = snapshot.id
    report.preview_docx_storage_key = files.docx_key
    report.preview_pdf_storage_key = files.pdf_key
    report.preview_docx_sha256 = files.docx_sha256
    report.preview_pdf_sha256 = files.pdf_sha256
    report.status = "PENDING_ISSUE"
    report.preview_stale = False
    report.replaced_template_version = None
    attempt.status = "SUCCEEDED"
    attempt.finished_at = now
    report.preview_docx_byte_size = files.docx_byte_size
    report.preview_pdf_byte_size = files.pdf_byte_size
    return old_keys


def fail_preview(
    report: Report,
    attempt: ReportGenerationAttempt,
    *,
    error_code: str,
    now: datetime,
    cancelled: bool = False,
) -> None:
    """RPT-R11：失敗或取消工作回起始狀態，舊預覽保留但不可核發。"""
    _running(report, attempt)
    report.status = attempt.origin_status
    report.preview_stale = True
    attempt.status = "CANCELLED" if cancelled else "FAILED"
    attempt.error_code = error_code
    attempt.finished_at = now


def expire_preview(
    report: Report, attempt: ReportGenerationAttempt, *, now: datetime
) -> None:
    """RPT-AC23：只回收已過 lease 的執行，晚到 worker 不能再成功提交。"""
    _running(report, attempt)
    if now < attempt.lease_expires_at:
        raise ReportStateError("LEASE_NOT_EXPIRED")
    fail_preview(report, attempt, error_code="LEASE_EXPIRED", now=now)


def edit_form(report: Report) -> None:
    """RPT-R12：表單或勾選更新需增加修訂，已核發／取消列不可編輯。"""
    _require(report, "DRAFT", "PENDING_ISSUE")
    report.form_revision += 1
    report.status = "DRAFT"
    report.preview_stale = True


def can_read_preview(report: Report) -> bool:
    """RPT-R12：DRAFT 或待核發只可讀取仍保留的預覽檔。"""
    return report.status in {"DRAFT", "PENDING_ISSUE"} and bool(
        report.preview_docx_storage_key or report.preview_pdf_storage_key
    )


def mark_source_changed(report: Report) -> None:
    """RPT-R16：來源異動不改已核發歷史；待核發仍可直接重產。"""
    if report.status in {"DRAFT", "PENDING_ISSUE", "GENERATING"}:
        report.preview_stale = True


def issue_verified_report(
    report: Report,
    snapshot: ReportSnapshot,
    files: VerifiedReportFiles,
    *,
    source_revision_hash: str,
    actor_id: UUID,
    now: datetime,
) -> None:
    """RPT-R14：T2 持共同鎖/CAS 且驗證雙檔後才可提交此狀態。"""
    _require(report, "PENDING_ISSUE")
    files.validate()
    if (
        report.preview_stale
        or snapshot.id != report.snapshot_id
        or snapshot.report_id != report.id
        or snapshot.form_revision != report.form_revision
        or snapshot.source_revision_hash != source_revision_hash
        or {files.docx_key, files.pdf_key}
        & {report.preview_docx_storage_key, report.preview_pdf_storage_key}
    ):
        raise ReportStateError("STALE_OR_INVALID_ISSUANCE")
    report.issued_docx_storage_key = files.docx_key
    report.issued_pdf_storage_key = files.pdf_key
    report.issued_docx_sha256 = files.docx_sha256
    report.issued_pdf_sha256 = files.pdf_sha256
    report.issued_docx_byte_size = files.docx_byte_size
    report.issued_pdf_byte_size = files.pdf_byte_size
    report.issued_by = actor_id
    report.issued_at = now
    report.status = "ISSUED"


def supersede_report(previous: Report, replacement: Report) -> None:
    """RPT-R15：僅成功核發的同系列新版可取代；T2 於同交易呼叫。"""
    _require(previous, "ISSUED")
    _require(replacement, "ISSUED")
    if (
        previous.series_id != replacement.series_id
        or previous.project_id != replacement.project_id
        or replacement.supersedes_report_id != previous.id
        or replacement.revision <= previous.revision
    ):
        raise ReportStateError("INVALID_PREDECESSOR")
    previous.status = "SUPERSEDED"


def _lock_series(session: Session, series_id: UUID) -> ReportSeries:
    # RPT-AC09/24：無資料變更的 UPDATE 同時取得 SQLite 寫鎖與 PG 列鎖；
    # 不僅依賴 SQLite 會忽略的 SELECT FOR UPDATE。
    result = session.scalar(
        update(ReportSeries)
        .where(ReportSeries.id == series_id)
        .values(updated_at=ReportSeries.updated_at)
        .returning(ReportSeries.id)
    )
    if result is None:
        raise ReportStateError("SERIES_NOT_FOUND")
    series = session.get(ReportSeries, series_id, populate_existing=True)
    assert series is not None
    if series.released_at is not None:
        raise ReportStateError("SERIES_RELEASED")
    return series


def lock_template_row(
    session: Session, template_id: UUID, *, shared: bool = False
) -> ReportTemplate | None:
    """先鎖樣板列、再讀使用中版本與移除狀態；不存在回 None。

    啟用、移除、上傳、取得讀檔租約與建立報告都要先過這道鎖。正式部署
    的 SQLite 會忽略 ``FOR UPDATE``，若先讀再寫，檢查與寫入之間別人可以
    改完並提交，曾造成使用中的版本被移除。

    鎖序（所有路徑一致）：樣板列 → 報告列 → 樣板版本列 → 專案列。
    PostgreSQL 用列鎖，``shared`` 讓多份報告可同時讀同一份樣板；SQLite
    沿用 ``_lock_project`` 的作法，以不改內容的 UPDATE 取得寫鎖。
    """
    statement = (
        select(ReportTemplate)
        .where(ReportTemplate.id == template_id)
        .execution_options(populate_existing=True)
    )
    if session.get_bind().dialect.name == "postgresql":
        return session.scalar(statement.with_for_update(read=shared))
    session.execute(
        update(ReportTemplate)
        .where(ReportTemplate.id == template_id)
        .values(updated_at=ReportTemplate.updated_at)
        .execution_options(synchronize_session=False)
    )
    return session.scalar(statement)


def _check_template(
    session: Session,
    version_id: UUID,
    project_id: UUID,
    *,
    require_active: bool = True,
) -> ReportTemplateVersion:
    # 先鎖父樣板，再鎖版次，與移除作業保持相同順序。
    template_id = session.scalar(
        select(ReportTemplateVersion.template_id).where(
            ReportTemplateVersion.id == version_id
        )
    )
    template = (
        lock_template_row(session, template_id, shared=True)
        if template_id is not None
        else None
    )
    version = (
        session.scalar(
            select(ReportTemplateVersion)
            .where(ReportTemplateVersion.id == version_id)
            .with_for_update(read=True)
            .execution_options(populate_existing=True)
        )
        if template is not None
        else None
    )
    if (
        template is None
        or version is None
        or template.project_id not in {None, project_id}
        or version.removed_at is not None
        or (
            (require_active or template.project_id is not None)
            and template.active_version_id != version_id
        )
    ):
        raise ReportStateError(
            "TEMPLATE_VERSION_REMOVED"
            if version is not None and version.removed_at is not None
            else "TEMPLATE_NOT_ACTIVE"
        )
    return version


def create_draft(
    session: Session,
    *,
    project_id: UUID,
    template_version_id: UUID,
    actor_id: UUID,
    document_number: str | None = None,
    numbering: dict[str, str] | None = None,
    optional_pages: list[str] | None = None,
) -> Report:
    """RPT-R10：保留新系列編號；預設序號含釋放歷史，不因取消倒退。"""
    from app.services.report_optional_pages import (
        default_optional_pages,
        validate_optional_pages,
    )

    if optional_pages is not None:
        optional_pages = validate_optional_pages(optional_pages)
    # 樣板鎖在專案鎖之前：移除樣板版本會等報告列，報告列的持有者又會
    # 等專案列；若先鎖專案再等樣板，三方會互相等待。
    _check_template(session, template_version_id, project_id)
    _lock_project(session, project_id)
    scope_key = ""
    parts = None
    if numbering is not None:
        parts = [
            normalize_number(numbering.get(key, ""))
            for key in (
                "prefix",
                "floor_range",
                "system_code",
                "document_type",
            )
        ]
        import json

        scope_key = json.dumps(
            [number_key(parts[2]), number_key(parts[3])],
            ensure_ascii=False,
            separators=(",", ":"),
        )
    if parts is not None:
        _validate_number("-".join([part for part in parts if part] + ["001"]))
        if document_number is None:
            assert numbering is not None
            document_number = allocate_scoped_number(
                session, project_id, actor_id, numbering
            )
    sequence_state = session.scalar(
        select(ReportSequence)
        .where(
            ReportSequence.project_id == project_id,
            ReportSequence.scope_key == scope_key,
        )
        .execution_options(populate_existing=True)
    )
    if sequence_state is None:
        sequence_state = ReportSequence(
            project_id=project_id,
            scope_key=scope_key,
            last_sequence=0,
            created_by=actor_id,
            updated_by=actor_id,
        )
        session.add(sequence_state)
        session.flush()
    if document_number is None:
        existing_numbers = session.scalars(
            select(ReportSeries.document_number).where(
                ReportSeries.project_id == project_id
            )
        )
        visible_sequences = (
            _parse_report_sequence(number) for number in existing_numbers
        )
        visible_high_water = max(
            (value for value in visible_sequences if value is not None),
            default=0,
        )
        last_sequence = max(
            sequence_state.last_sequence,
            visible_high_water if parts is None else 0,
        )
        if last_sequence >= _MAX_REPORT_SEQUENCE:
            raise ReportStateError("NUMBER_SEQUENCE_EXHAUSTED")
        from app.models import Project

        project = session.get(Project, project_id)
        assert project is not None
        sequence = max(last_sequence + 1, project.report_number_start or 1)
        document_number = (
            "-".join([part for part in parts if part] + [f"{sequence:03d}"])
            if parts is not None
            else f"RPT-{sequence:06d}"
        )
        sequence_state.last_sequence = sequence
    document_number = normalize_number(document_number)
    _validate_number(document_number)
    _check_number_available(session, project_id, document_number)
    sequence = _parse_report_sequence(document_number)
    if sequence is not None:
        sequence_state.last_sequence = max(
            sequence_state.last_sequence, sequence
        )
        sequence_state.updated_by = actor_id
    series = ReportSeries(
        project_id=project_id,
        document_number=document_number,
        created_by=actor_id,
        updated_by=actor_id,
    )
    session.add(series)
    session.flush()
    report = Report(
        series=series,
        project_id=project_id,
        revision=1,
        optional_pages=(
            default_optional_pages(session, project_id)
            if optional_pages is None
            else list(optional_pages)
        ),
        template_version_id=template_version_id,
        preview_stale=False,
        created_by=actor_id,
        updated_by=actor_id,
    )
    session.add(report)
    session.flush()
    from app.models import User
    from app.services.report_events import append_event

    actor = session.get(User, actor_id)
    assert actor is not None
    append_event(session, report, actor, "CREATED")
    from app.services.report_company_roles import prefill_roles

    prefill_roles(session, report, actor)
    return report


def _lock_project(session: Session, project_id: UUID) -> None:
    """RPT-R10：序列更新與建立草稿使用同一專案交易鎖。"""
    locked = session.scalar(
        update(Project)
        .where(Project.id == project_id)
        .values(updated_at=Project.updated_at)
        .returning(Project.id)
    )
    if locked is None:
        raise ReportStateError("PROJECT_NOT_FOUND")


def lock_report_row(session: Session, report_id: UUID) -> Report | None:
    """先鎖報告列、再讀狀態；回傳最新的列，不存在回 None。

    為什麼：重新產生（持報告列鎖）與儲存表單、改挑選範圍、改編號、
    捨棄草稿同時發生時，後者若不先鎖就讀狀態，會拿到「尚未提交的產生中」
    之前的舊狀態，之後把報告改回草稿，產製紀錄卻停在進行中，報告永遠
    卡住。先鎖就會等產生那一方提交，再讀到產生中並明確拒絕。

    鎖序（所有路徑一致，才不會死結）：
    生命週期鎖（應用層守門）→ 報告列 → 來源 Plan／Task／分區（共享）→
    專案列 → 序列／勾選列。重新產生沿用同一順序；改挑選範圍以前先改勾選
    列再更新報告列，與重新產生相反，現在先鎖報告列即與之一致。

    PostgreSQL 用 ``FOR UPDATE``；SQLite 沒有列鎖，沿用既有作法，以不改
    內容的 UPDATE 先取得寫鎖，行為與以前（接著鎖專案）相同。
    """
    if session.get_bind().dialect.name == "postgresql":
        statement = select(Report).where(Report.id == report_id)
        return session.scalars(
            statement.with_for_update().execution_options(
                populate_existing=True
            )
        ).one_or_none()
    session.execute(
        update(Report)
        .where(Report.id == report_id)
        .values(updated_at=Report.updated_at)
        .execution_options(synchronize_session=False)
    )
    return session.scalars(
        select(Report)
        .where(Report.id == report_id)
        .execution_options(populate_existing=True)
    ).one_or_none()


def lock_report_template_then_report(
    session: Session, report_id: UUID, project_id: UUID
) -> tuple[Report | None, ReportTemplate | None]:
    """沿樣板→報告順序鎖住既有報告所引用的樣板。"""
    version_id = session.scalar(
        select(Report.template_version_id).where(
            Report.id == report_id,
            Report.project_id == project_id,
        )
    )
    if version_id is None:
        return None, None
    template_id = session.scalar(
        select(ReportTemplateVersion.template_id).where(
            ReportTemplateVersion.id == version_id
        )
    )
    template = (
        lock_template_row(session, template_id, shared=True)
        if template_id is not None
        else None
    )
    if template is None:
        raise ReportStateError("TEMPLATE_NOT_ACTIVE")
    report = lock_report_row(session, report_id)
    if report is None or report.project_id != project_id:
        return None, None
    session.refresh(report)
    # 等鎖期間原本的版本可能剛被移除，報告改接同一份樣板的使用中版本；
    # 樣板沒換，持有的鎖仍然有效，直接用新的版本繼續。
    if report.template_version_id != version_id and (
        session.scalar(
            select(ReportTemplateVersion.template_id).where(
                ReportTemplateVersion.id == report.template_version_id
            )
        )
        != template.id
    ):
        raise ReportStateError("TEMPLATE_NOT_ACTIVE")
    return report, template


def _validate_number(number: str) -> None:
    if len(number) > 100:
        raise ReportStateError("DOCUMENT_NUMBER_TOO_LONG")
    if (
        not number.strip()
        or has_control_text(number)
        or has_invisible_text(number)
    ):
        raise ReportStateError("INVALID_DOCUMENT_NUMBER")


def _check_number_available(
    session: Session,
    project_id: UUID,
    number: str,
    *,
    exclude: UUID | None = None,
) -> None:
    # 所有配號入口先持有專案鎖；NFKC/casefold 在 Python 做，讓 SQLite
    # 與 PostgreSQL 對全形字與非 ASCII 大小寫採相同規則。
    reserved = session.execute(
        select(ReportSeries.id, ReportSeries.document_number).where(
            ReportSeries.project_id == project_id,
            ReportSeries.released_at.is_(None),
        )
    )
    if any(
        identifier != exclude and number_key(value) == number_key(number)
        for identifier, value in reserved
    ):
        raise ReportStateError("DOCUMENT_NUMBER_CONFLICT")


def rename_document(
    session: Session, report: Report, number: str, *, actor_id: UUID
) -> None:
    """RPT-R10：僅未核發的初版能改號，系列歷史不得變動。"""
    _lock_project(session, report.project_id)
    series = _lock_series(session, report.series_id)
    session.refresh(report)
    _require(report, "DRAFT", "PENDING_ISSUE")
    if report.revision != 1:
        raise ReportStateError("NUMBER_LOCKED")
    number = normalize_number(number)
    _validate_number(number)
    _check_number_available(
        session, report.project_id, number, exclude=report.series_id
    )
    sequence = _parse_report_sequence(number)
    sequence_state = session.scalar(
        select(ReportSequence)
        .where(
            ReportSequence.project_id == report.project_id,
            ReportSequence.scope_key == "",
        )
        .execution_options(populate_existing=True)
    )
    if sequence_state is None:
        sequence_state = ReportSequence(
            project_id=report.project_id,
            last_sequence=0,
            created_by=actor_id,
            updated_by=actor_id,
        )
        session.add(sequence_state)
        session.flush()
    if sequence is not None and sequence > sequence_state.last_sequence:
        sequence_state.last_sequence = sequence
        sequence_state.updated_by = actor_id
    edit_form(report)
    series.document_number = number
    series.updated_by = actor_id
    report.updated_by = actor_id
    session.flush()


def create_revision(
    session: Session, current: Report, *, actor_id: UUID
) -> Report:
    """RPT-AC24：取消版次不重用，新版不改編號、不提前取代舊核發版。"""
    locked_current, template = lock_report_template_then_report(
        session, current.id, current.project_id
    )
    if locked_current is None or template is None:
        raise ReportStateError("REPORT_NOT_FOUND")
    current = locked_current
    _lock_series(session, current.series_id)
    _require(current, "ISSUED")
    siblings = list(
        session.scalars(
            select(Report).where(Report.series_id == current.series_id)
        )
    )
    if any(
        r.status in {"DRAFT", "GENERATING", "PENDING_ISSUE"} for r in siblings
    ):
        raise ReportStateError("DRAFT_ALREADY_EXISTS")
    active_version = (
        session.scalar(
            select(ReportTemplateVersion)
            .where(ReportTemplateVersion.id == template.active_version_id)
            .with_for_update(read=True)
            .execution_options(populate_existing=True)
        )
        if template.active_version_id is not None
        else None
    )
    if (
        active_version is None
        or active_version.removed_at is not None
        or template is None
        or template.project_id not in {None, current.project_id}
    ):
        raise ReportStateError("TEMPLATE_NOT_ACTIVE")
    report = Report(
        series_id=current.series_id,
        project_id=current.project_id,
        revision=max(r.revision for r in siblings) + 1,
        template_version_id=active_version.id,
        optional_pages=list(current.optional_pages or []),
        name_override=current.name_override,
        text_overrides_json=deepcopy(current.text_overrides_json),
        supersedes_report_id=current.id,
        preview_stale=False,
        created_by=actor_id,
        updated_by=actor_id,
    )
    session.add(report)
    session.flush()
    session.add_all(
        [
            ReportSelection(
                report_id=report.id,
                source_record_id=selection.source_record_id,
                selection_type=selection.selection_type,
                selected=selection.selected,
                display_order=selection.display_order,
                # RPT-R12：新版沿用使用者確認來源的時間，避免吞掉新增項次。
                created_at=selection.created_at,
                created_by=actor_id,
                updated_by=actor_id,
            )
            for selection in session.scalars(
                select(ReportSelection).where(
                    ReportSelection.report_id == current.id
                )
            )
        ]
    )
    session.add_all(
        [
            ReportCompanyRoleMapping(
                report_id=report.id,
                role_key=mapping.role_key,
                company_id=mapping.company_id,
                field_overrides_json=deepcopy(mapping.field_overrides_json),
                source_revision=mapping.source_revision,
                created_by=actor_id,
                updated_by=actor_id,
            )
            for mapping in session.scalars(
                select(ReportCompanyRoleMapping).where(
                    ReportCompanyRoleMapping.report_id == current.id
                )
            )
        ]
    )
    session.flush()
    from app.services.report_events import derive_numbering, series_rows

    rows, events = series_rows(session, report.series_id)
    report.letter_index, report.send_no = derive_numbering(
        report, rows, events
    )
    session.flush()
    return report


def cancel_draft(
    session: Session, report: Report, *, actor_id: UUID
) -> tuple[str, ...]:
    """RPT-R21：原子釋放編號／草稿照片引用；回傳待 T2 清理的預覽鍵。"""
    series = _lock_series(session, report.series_id)
    session.refresh(report)
    _require(report, "DRAFT", "PENDING_ISSUE")
    issued_count = session.scalar(
        select(func.count())
        .select_from(Report)
        .where(
            Report.series_id == series.id,
            Report.status.in_(["ISSUED", "SUPERSEDED"]),
        )
    )
    if not issued_count:
        series.released_at = utc_now()
        series.updated_by = actor_id
    keys = tuple(
        k
        for k in (
            report.preview_docx_storage_key,
            report.preview_pdf_storage_key,
        )
        if k is not None
    )
    report.status = "CANCELLED"
    report.preview_stale = True
    report.preview_docx_storage_key = None
    report.preview_pdf_storage_key = None
    report.preview_docx_sha256 = None
    report.preview_pdf_sha256 = None
    report.preview_docx_byte_size = None
    report.preview_pdf_byte_size = None
    report.snapshot_id = None
    report.updated_by = actor_id
    session.execute(
        delete(ReportPhotoReference).where(
            ReportPhotoReference.report_id == report.id,
            ReportPhotoReference.issued.is_(False),
        )
    )
    from app.models import User
    from app.services.report_events import append_event

    actor = session.get(User, actor_id)
    assert actor is not None
    append_event(session, report, actor, "REVISION_CANCELLED")
    session.flush()
    return keys


def allocate_scoped_number(
    session: Session,
    project_id: UUID,
    actor_id: UUID,
    numbering: dict[str, str],
) -> str:
    """R3：在專案鎖內取下一個系統／類型序號，略過已占用號碼。"""
    import json

    _lock_project(session, project_id)
    parts = [
        normalize_number(numbering.get(key, ""))
        for key in ("prefix", "floor_range", "system_code", "document_type")
    ]
    _validate_number("-".join([part for part in parts if part] + ["001"]))
    scope = json.dumps(
        [number_key(parts[2]), number_key(parts[3])],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    state = session.scalar(
        select(ReportSequence).where(
            ReportSequence.project_id == project_id,
            ReportSequence.scope_key == scope,
        )
    )
    if state is None:
        state = ReportSequence(
            project_id=project_id,
            scope_key=scope,
            last_sequence=0,
            created_by=actor_id,
            updated_by=actor_id,
        )
        session.add(state)
        session.flush()
    # 舊草稿可能先手填過新格式；釋放歷史也算高水位，不能自動配回去。
    # RPT-R10：流水號只分「系統代碼＋文件類型」，手填在別的樓層或舊前綴
    # 的號碼也要算，否則換樓層會重號。任一段空白時分不出哪段是樓層、
    # 哪段是代碼，才比對完全相同的前段。
    scoped = bool(parts[2] and parts[3])
    prefix = "-".join(
        part for part in (parts[2:] if scoped else parts) if part
    )
    pattern = re.compile(
        (r"(?:.*-)?" if scoped else "")
        + re.escape(number_key(prefix) + ("-" if prefix else ""))
        + r"([0-9]+)"
    )
    for previous in session.scalars(
        select(ReportSeries.document_number).where(
            ReportSeries.project_id == project_id,
        )
    ):
        match = pattern.fullmatch(number_key(previous))
        if match:
            sequence = int(match.group(1))
            if sequence <= _MAX_REPORT_SEQUENCE:
                state.last_sequence = max(state.last_sequence, sequence)
    from app.models import Project

    project = session.get(Project, project_id)
    assert project is not None
    state.last_sequence = max(
        state.last_sequence, (project.report_number_start or 1) - 1
    )
    while state.last_sequence < _MAX_REPORT_SEQUENCE:
        state.last_sequence += 1
        state.updated_by = actor_id
        number = "-".join(
            [p for p in parts if p] + [f"{state.last_sequence:03d}"]
        )
        _validate_number(number)
        try:
            _check_number_available(session, project_id, number)
        except ReportStateError:
            continue
        session.flush()
        return number
    raise ReportStateError("NUMBER_SEQUENCE_EXHAUSTED")
