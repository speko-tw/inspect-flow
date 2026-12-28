"""R4：正式檔先驗證，最後以短交易 CAS 核發與取代。"""

from __future__ import annotations

import hashlib
import logging
from copy import deepcopy
from datetime import date, timedelta
from io import BytesIO
from uuid import UUID, uuid4

from docx import Document
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.db.clock import utc_now
from app.models import (
    Report,
    ReportGenerationAttempt,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportSnapshot,
    ReportTemplateVersion,
    User,
)
from app.services.audit import record_audit_event
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)
from app.services.report_docx import ReportRenderError, render_report_docx
from app.services.report_docx_template import is_builtin_mvp_template
from app.services.report_generation import (
    _classify_failure,
    _failure_response,
    _lock_source_for_completion,
    _photo_details,
    _read_photos,
    _snapshot_hash,
)
from app.services.report_generation_limits import (
    RETRY_AFTER_SECONDS,
    GenerationBusyError,
    generation_slot,
)
from app.services.report_pdf import convert_docx_to_pdf
from app.services.report_photo_assets import (
    schedule_unreferenced_storage_cleanup,
)
from app.services.report_renderer import ReportRendererError
from app.services.report_selection import (
    load_source_tree,
    resolve_report_selection,
)
from app.services.report_selection_resolve import persist_remap
from app.services.report_snapshot_format import (
    SYSTEM_UPDATED_MESSAGE,
    is_current_format,
)
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    _lock_project,
    _lock_series,
    create_revision,
    issue_verified_report,
    supersede_report,
)
from app.services.report_templates import (
    ReportTemplateError,
    acquire_template_lease,
    release_template_lease,
)
from app.services.storage_cleanup import cleanup_new_files
from app.services.storage_guard import storage_busy_error
from app.storage import Storage
from app.storage.lock import StorageLockTimeoutError, shared_deletion_lock

logger = logging.getLogger(__name__)


def require_report_write_project(db: Session, project_id: UUID) -> None:
    """RPT-R25：共用交易鎖守住結案可核發／新版、封存不可寫入。"""
    try:
        require_project_writable(db, project_id, report=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc


def scoped_report(db: Session, project_id: UUID, report_id: UUID) -> Report:
    """先以專案限制查詢，避免用外專案報告 ID 操作。"""
    report = db.scalar(
        select(Report)
        .where(
            Report.id == report_id,
            Report.project_id == project_id,
        )
        .execution_options(populate_existing=True)
    )
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return report


def _conflict() -> APIError:
    return APIError(
        ErrorCode.REPORT_SOURCE_CHANGED,
        409,
        details={"code": "STALE_OR_INVALID_ISSUANCE"},
    )


def _outdated() -> APIError:
    """#1270：舊格式不是資料變動，用專用代碼讓畫面說對原因。"""
    return APIError(
        ErrorCode.REPORT_PREVIEW_OUTDATED,
        409,
        details=[f"{SYSTEM_UPDATED_MESSAGE}。"],
    )


def _read_verified(storage: Storage, key: str, digest: str) -> bytes:
    try:
        with storage.open(UUID(key)) as stream:
            content = stream.read()
        if not content or hashlib.sha256(content).hexdigest() != digest:
            raise ValueError("INVALID_FILES")
    except (OSError, ValueError) as exc:
        raise _conflict() from exc
    return content


def _save_verified(
    storage: Storage, content: bytes, generated: list[UUID]
) -> tuple[str, str, int]:
    key = storage.save(BytesIO(content))
    generated.append(key)
    digest = hashlib.sha256(content).hexdigest()
    _read_verified(storage, str(key), digest)
    return str(key), digest, len(content)


def _terminal_attempt(
    db,
    *,
    report_id,
    snapshot_id,
    actor_id,
    started_at,
    error_code=None,
):
    """核發沿用既有快照；終態 attempt 與核發／失敗事件同交易保存。"""
    now = utc_now()
    attempt = ReportGenerationAttempt(
        report_id=report_id,
        snapshot_id=snapshot_id,
        idempotency_key=str(uuid4()),
        status="FAILED" if error_code else "SUCCEEDED",
        origin_status="PENDING_ISSUE",
        started_at=started_at,
        finished_at=now,
        error_code=error_code,
        lease_expires_at=started_at + timedelta(minutes=10),
        worker_heartbeat_at=now,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(attempt)
    db.flush()
    return attempt


def _record_failed_issuance(
    db,
    *,
    project_id,
    report_id,
    snapshot_id,
    actor_id,
    started_at,
    error_code,
    stale=False,
    photo_ids=(),
):
    """失敗僅標過期及留 attempt，不退回草稿、不動前一核發版。"""
    # 檔案階段已放鎖；RPT-R25 的封存凍結也涵蓋失敗 metadata。
    require_report_write_project(db, project_id)
    # 失敗收尾也要 CAS，避免晚到的失敗把勝出的核發／新預覽標成過期。
    claimed = db.scalar(
        update(Report)
        .where(
            Report.id == report_id,
            Report.project_id == project_id,
            Report.status == "PENDING_ISSUE",
            Report.snapshot_id == snapshot_id,
        )
        .values(updated_at=Report.updated_at)
        .returning(Report.id)
    )
    if claimed is None:
        db.rollback()
        return
    report = scoped_report(db, project_id, report_id)
    if stale:
        report.preview_stale = True
    attempt = _terminal_attempt(
        db,
        report_id=report_id,
        snapshot_id=snapshot_id,
        actor_id=actor_id,
        started_at=started_at,
        error_code=error_code,
    )
    after = {"attempt_id": str(attempt.id), "error_code": error_code}
    if photo_ids:
        after["photo_ids"] = list(photo_ids)
    record_audit_event(
        db,
        "report.generation_failed",
        entity_id=report_id,
        before=None,
        after=after,
        project_id=project_id,
    )
    db.commit()


def _prepare_photos(db, storage, project_id, view_model, generated):
    """先複製／校驗純 bytes，正式提交只寫 metadata，沒有 Storage I/O。"""
    photo_bytes = _read_photos(storage, view_model)
    metadata = {}
    for blob in db.scalars(
        select(ReportPhotoBlob).where(
            ReportPhotoBlob.project_id == project_id,
            ReportPhotoBlob.sha256.in_(photo_bytes),
        )
    ):
        metadata[blob.sha256] = (blob.id, str(blob.storage_key))
    db.commit()
    prepared = {}
    for digest in sorted(photo_bytes):
        content = photo_bytes[digest]
        previous = metadata.get(digest)
        if previous is not None:
            try:
                _read_verified(storage, previous[1], digest)
            except APIError:
                key, _, size = _save_verified(storage, content, generated)
                prepared[digest] = (previous[0], key, size, previous[1])
            else:
                prepared[digest] = (
                    previous[0],
                    previous[1],
                    len(content),
                    previous[1],
                )
        else:
            key, _, size = _save_verified(storage, content, generated)
            prepared[digest] = (None, key, size, None)
    return photo_bytes, prepared


def _attach_photos(db, report, actor_id, view_model, prepared):
    """共同來源鎖持有期間只提交已驗證 blob 與引用列。"""
    blobs = {}
    for digest, (expected_id, key, size, previous_key) in sorted(
        prepared.items()
    ):
        blob = db.scalar(
            select(ReportPhotoBlob)
            .where(
                ReportPhotoBlob.project_id == report.project_id,
                ReportPhotoBlob.sha256 == digest,
            )
            .with_for_update()
        )
        if blob is None:
            if expected_id is not None:
                raise APIError(ErrorCode.REPORT_PHOTO_RETRY, 409)
            blob = ReportPhotoBlob(
                project_id=report.project_id,
                sha256=digest,
                storage_key=UUID(key),
                byte_size=size,
                created_by=actor_id,
                updated_by=actor_id,
            )
            db.add(blob)
            db.flush()
        elif blob.id != expected_id or str(blob.storage_key) != previous_key:
            # 尚未驗證贏家的副本，請使用者直接重試，不把來源標成過期。
            raise APIError(ErrorCode.REPORT_PHOTO_RETRY, 409)
        else:
            blob.storage_key = UUID(key)
            blob.byte_size = size
            blob.updated_by = actor_id
        blobs[digest] = blob
    seen = set()
    for item in view_model["inspection_items"]:
        for photo in item["photos"]:
            evidence_id = UUID(photo["id"])
            if evidence_id in seen:
                continue
            seen.add(evidence_id)
            digest = photo["office_sha256"]
            reference = db.scalar(
                select(ReportPhotoReference)
                .where(
                    ReportPhotoReference.report_id == report.id,
                    ReportPhotoReference.evidence_id == evidence_id,
                )
                .with_for_update()
            )
            if reference is None:
                reference = ReportPhotoReference(
                    report_id=report.id,
                    evidence_id=evidence_id,
                    source_sha256=digest,
                    created_by=actor_id,
                    updated_by=actor_id,
                )
                db.add(reference)
            reference.blob_id = blobs[digest].id
            reference.source_sha256 = digest
            reference.issued = True
            reference.updated_by = actor_id


def issue_report(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    report_id: UUID,
    actor_id: UUID,
    expected_snapshot_id: UUID,
) -> dict:
    """只把完整正式檔發布一次；重送或競態輸者不得改核發成果。"""
    try:
        with generation_slot(actor_id):
            return _issue_in_slot(
                db,
                storage,
                project_id=project_id,
                report_id=report_id,
                actor_id=actor_id,
                expected_snapshot_id=expected_snapshot_id,
            )
    except GenerationBusyError as exc:
        raise APIError(
            ErrorCode.REPORT_GENERATION_BUSY,
            429,
            details={"scope": exc.scope},
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        ) from exc


def _issue_in_slot(
    db, storage, *, project_id, report_id, actor_id, expected_snapshot_id
):
    require_report_write_project(db, project_id)
    report = scoped_report(db, project_id, report_id)
    if report.status in {"ISSUED", "SUPERSEDED"}:
        raise APIError(ErrorCode.REPORT_ALREADY_ISSUED, 409)
    if report.status != "PENDING_ISSUE":
        raise APIError(ErrorCode.REPORT_INVALID_STATE, 409)
    if report.snapshot_id != expected_snapshot_id:
        raise APIError(ErrorCode.REPORT_PREVIEW_CHANGED, 409)
    snapshot = db.get(ReportSnapshot, report.snapshot_id)
    if snapshot is None:
        raise _conflict()
    # 先看格式再看過期旗標：清單可能已因舊格式標過期，原因仍是系統更新。
    # 這裡提早擋下，省去轉檔；鎖內的最後檢查才是準據。
    if not is_current_format(snapshot.data_snapshot_json):
        report.preview_stale = True
        db.commit()
        raise _outdated()
    from app.services.report_events import _locked, check_snapshot_numbering

    _locked(db, project_id, report_id)
    try:
        check_snapshot_numbering(db, report, snapshot)
    except APIError:
        db.commit()
        raise
    if report.preview_stale:
        raise _conflict()
    view_model = deepcopy(snapshot.data_snapshot_json)
    snapshot_id = snapshot.id
    snapshot_hash = snapshot.snapshot_sha256
    form_revision = report.form_revision
    number = report.document_number
    series_id = report.series_id
    source_hash = snapshot.source_revision_hash
    if (
        snapshot.form_revision != form_revision
        or _snapshot_hash(view_model) != snapshot_hash
        or view_model["report"]["document_number"] != number
    ):
        report.preview_stale = True
        db.commit()
        raise _conflict()
    if load_source_tree(db, project_id, report_id=report_id).revision_hash != (
        source_hash
    ):
        report.preview_stale = True
        db.commit()
        raise _conflict()
    version = db.get(ReportTemplateVersion, report.template_version_id)
    if version is None:
        raise _conflict()
    template_key = version.docx_storage_key
    actor = db.get(User, actor_id)
    assert actor is not None
    actor_name = actor.name_zh or "系統管理員"
    # 取得純值後結束讀取交易，檔案階段不持寫鎖。
    db.commit()
    generated: list[UUID] = []
    commit_attempted = False
    template_lease_id: UUID | None = None
    started_at = utc_now()
    view_model["issued_at"] = started_at.isoformat()
    try:
        try:
            template_lease_id = acquire_template_lease(db, version.id)
        except ReportTemplateError as exc:
            if exc.code == "TEMPLATE_VERSION_REMOVED":
                raise _conflict() from exc
            raise
        with storage.open(UUID(template_key)) as source:
            template_docx = source.read()
        from app.services.report_company_roles import (
            logo_sources,
            read_company_logos,
        )

        logos = logo_sources(db, view_model)
        photo_bytes, prepared = _prepare_photos(
            db, storage, project_id, view_model, generated
        )
        photo_bytes.update(read_company_logos(storage, logos))
        docx = render_report_docx(
            view_model,
            photo_bytes=photo_bytes,
            template_docx=template_docx,
            builtin_template=(
                bool(view_model.get("template_version", {}).get("is_builtin"))
                and is_builtin_mvp_template(template_docx)
            ),
            preview=False,
        )
        Document(BytesIO(docx))
        pdf = convert_docx_to_pdf(docx, preview=False)
        if not pdf.startswith(b"%PDF-") or not pdf.rstrip().endswith(b"%%EOF"):
            raise ValueError("INVALID_PDF")
        docx_key, docx_hash, docx_size = _save_verified(
            storage, docx, generated
        )
        pdf_key, pdf_hash, pdf_size = _save_verified(storage, pdf, generated)
        # 雙檔完成後再一起讀回，避免第二檔寫入失敗／損壞被第一檔的
        # 早先驗證遮蔽；進入提交交易後不再做 Storage I/O。
        _read_verified(storage, docx_key, docx_hash)
        _read_verified(storage, pdf_key, pdf_hash)
        files = VerifiedReportFiles(
            docx_key, pdf_key, docx_hash, pdf_hash, docx_size, pdf_size
        )
        # #1271：提交與提交後刪舊預覽必須與線上備份互斥，否則備份在
        # 快照後、複製前被刪檔會缺檔。只包住這最後一段，不含轉檔等
        # 耗時的產製；等不到鎖由下方 `StorageLockTimeoutError` 分支回
        # 可重試的 503，不寫失敗紀錄（預覽未動，可直接再核發）。
        with shared_deletion_lock():
            require_report_write_project(db, project_id)
            # 新版核發也會更新前版；兩列都要先鎖，避免編修前版持報告列
            # 等專案、核發持專案等前版的反向鎖序。多列固定按 UUID 排序。
            _locked(db, project_id, report_id, lock_project=False)
            current = scoped_report(db, project_id, report_id)
            # RPT-R14：等待列鎖期間可能已核發，應先回終態錯誤，
            # 不再取得來源或專案鎖，也不把並行成功誤報為來源變更。
            if current.status in {"ISSUED", "SUPERSEDED"}:
                raise APIError(ErrorCode.REPORT_ALREADY_ISSUED, 409)
            if current.status != "PENDING_ISSUE":
                raise APIError(ErrorCode.REPORT_INVALID_STATE, 409)
            if current.snapshot_id != snapshot_id:
                raise APIError(ErrorCode.REPORT_PREVIEW_CHANGED, 409)
            assert snapshot is not None
            check_snapshot_numbering(db, current, snapshot)
            _lock_source_for_completion(db, project_id)
            _lock_project(db, project_id)
            _lock_series(db, series_id)
            claimed = db.scalar(
                update(Report)
                .where(
                    Report.id == report_id,
                    Report.status == "PENDING_ISSUE",
                    Report.snapshot_id == snapshot_id,
                    Report.form_revision == form_revision,
                    Report.preview_stale.is_(False),
                )
                .values(updated_at=Report.updated_at)
                .returning(Report.id)
            )
            if claimed is None:
                raise _conflict()
            report = scoped_report(db, project_id, report_id)
            snapshot = db.get(
                ReportSnapshot, snapshot_id, populate_existing=True
            )
            if snapshot is not None and not is_current_format(
                snapshot.data_snapshot_json
            ):
                raise _outdated()
            if (
                snapshot is None
                or snapshot.snapshot_sha256 != snapshot_hash
                or _snapshot_hash(snapshot.data_snapshot_json) != snapshot_hash
                or report.document_number != number
                or load_source_tree(
                    db, project_id, report_id=report_id
                ).revision_hash
                != source_hash
            ):
                raise _conflict()
            _attach_photos(db, report, actor_id, view_model, prepared)
            previous = (
                db.get(
                    Report, report.supersedes_report_id, populate_existing=True
                )
                if report.supersedes_report_id
                else None
            )
            old_keys = [
                report.preview_docx_storage_key,
                report.preview_pdf_storage_key,
            ]
            issue_verified_report(
                report,
                snapshot,
                files,
                source_revision_hash=source_hash,
                actor_id=actor_id,
                now=started_at,
            )
            report.issued_by_name = actor_name
            report.updated_by = actor_id
            if previous is not None:
                supersede_report(previous, report)
                previous.updated_by = actor_id
                # 部分唯一索引立即檢查；先釋放前版現行狀態，再 flush 新版。
                db.flush([previous])
                record_audit_event(
                    db,
                    "report.superseded",
                    entity_id=previous.id,
                    before={"status": "ISSUED"},
                    after={"status": "SUPERSEDED"},
                    project_id=project_id,
                )
            report.preview_docx_storage_key = None
            report.preview_pdf_storage_key = None
            report.preview_docx_sha256 = None
            report.preview_pdf_sha256 = None
            report.preview_docx_byte_size = None
            report.preview_pdf_byte_size = None
            db.flush()
            _terminal_attempt(
                db,
                report_id=report_id,
                snapshot_id=snapshot_id,
                actor_id=actor_id,
                started_at=started_at,
            )
            record_audit_event(
                db,
                "report.issued",
                entity_id=report_id,
                before={"status": "PENDING_ISSUE"},
                after={"status": "ISSUED"},
                project_id=project_id,
            )
            from app.services.report_events import append_event, file_names

            append_event(
                db,
                report,
                actor,
                "ISSUED",
                payload={"snapshot_id": str(snapshot_id)},
            )
            for key in old_keys:
                if key:
                    schedule_unreferenced_storage_cleanup(db, storage, key)
            commit_attempted = True
            db.commit()
            return {
                "report_id": report_id,
                "status": "ISSUED",
                "file_names": file_names(report),
            }
    except StorageLockTimeoutError:
        db.rollback()
        raise storage_busy_error() from None
    except (APIError, ReportStateError) as exc:
        db.rollback()
        if (
            isinstance(exc, APIError)
            and exc.code == ErrorCode.PROJECT_ARCHIVED
        ):
            # 封存後不得再補寫失敗 metadata；新檔由 finally 查引用後清理。
            raise
        code = exc.code if isinstance(exc, APIError) else None
        if code == ErrorCode.REPORT_NUMBERING_CHANGED:
            from app.services.report_events import refresh_working

            _current, rows, events = _locked(db, project_id, report_id)
            refresh_working(db, rows, events)
            _current.preview_stale = True
            db.commit()
            raise
        _record_failed_issuance(
            db,
            project_id=project_id,
            report_id=report_id,
            snapshot_id=snapshot_id,
            actor_id=actor_id,
            started_at=started_at,
            error_code=(
                "PHOTO_RETRY"
                if code == ErrorCode.REPORT_PHOTO_RETRY
                else "PREVIEW_OUTDATED"
                if code == ErrorCode.REPORT_PREVIEW_OUTDATED
                else "SOURCE_CHANGED"
            ),
            stale=code
            in {
                None,
                ErrorCode.REPORT_SOURCE_CHANGED,
                ErrorCode.REPORT_PREVIEW_OUTDATED,
            },
        )
        if isinstance(exc, ReportStateError):
            raise _conflict() from exc
        raise
    except Exception as exc:
        db.rollback()
        classified = (
            ReportRendererError(exc.code, exc.photo_ids)
            if isinstance(exc, ReportRenderError)
            else exc
        )
        code, photo_ids = _classify_failure(classified)
        # 收尾可能因專案封存被拒，先保留原始產製失敗原因。
        logger.error("核發失敗 error_type=%s", type(exc).__name__)
        _record_failed_issuance(
            db,
            project_id=project_id,
            report_id=report_id,
            snapshot_id=snapshot_id,
            actor_id=actor_id,
            started_at=started_at,
            error_code=code,
            photo_ids=photo_ids,
        )
        # RPT-R27：核發與產製共用逐張位置說明，讓畫面能指出問題照片。
        failure = _failure_response(
            code, photo_ids, _photo_details(db, project_id, photo_ids)
        )
        raise APIError(
            failure.error_code,
            failure.status_code,
            details=failure.details,
        ) from exc
    finally:
        # 還沒呼叫 commit 就失敗：新檔不可能被引用，直接刪除。
        # 已呼叫 commit：結果可能已生效卻因回覆中斷丟出例外，重新確認
        # DB 引用，查詢失敗則保留交給維運盤點，不能猜測刪除。
        db.rollback()
        if template_lease_id is not None:
            try:
                release_template_lease(db, template_lease_id)
            except Exception:
                db.rollback()
                logger.error("樣板讀取租約清理未完成")
        for key in generated:
            cleanup_new_files(
                db,
                storage,
                [key],
                commit_attempted=commit_attempted,
                lock_rows=[(Report, report_id)],
            )


def revise_report(
    db: Session,
    *,
    project_id: UUID,
    report_id: UUID,
    actor_id: UUID,
    revision_note: str | None,
    previous_sent: bool | None = None,
    previous_sent_provided: bool = False,
    previous_sent_on: date | None = None,
) -> dict:
    """從現行核發版複製勾選；直到新版核發前不動舊版。"""
    require_report_write_project(db, project_id)
    from app.api.errors import FieldErrorCode
    from app.services.report_events import (
        _locked,
        append_event,
        register_event,
    )

    current, _rows, _events = _locked(db, project_id, report_id)
    actor = db.get(User, actor_id)
    assert actor is not None
    if current.status != "ISSUED":
        db.rollback()
        raise APIError(ErrorCode.REPORT_INVALID_STATE, 409)
    if any(
        row.status in {"DRAFT", "GENERATING", "PENDING_ISSUE"} for row in _rows
    ):
        db.rollback()
        raise APIError(ErrorCode.REPORT_REVISION_EXISTS, 409)
    if current.sent_on is None and (
        not previous_sent_provided or previous_sent is None
    ):
        db.rollback()
        raise APIError(
            ErrorCode.REPORT_PREVIOUS_SENT_REQUIRED,
            422,
            fields=[
                {
                    "path": "/previous_sent",
                    "code": FieldErrorCode.REQUIRED.value,
                }
            ],
        )
    if current.sent_on is not None and previous_sent_provided:
        db.rollback()
        raise APIError(
            ErrorCode.REPORT_PREVIOUS_SENT_NOT_APPLICABLE,
            422,
            fields=[
                {
                    "path": "/previous_sent",
                    "code": FieldErrorCode.INVALID.value,
                }
            ],
        )
    try:
        if previous_sent:
            try:
                register_event(
                    db,
                    project_id,
                    report_id,
                    actor,
                    "SENT",
                    occurred_on=previous_sent_on,
                )
            except APIError as exc:
                if exc.code == ErrorCode.REPORT_EVENT_DATE_INVALID:
                    exc.fields = [
                        {
                            "path": "/previous_sent_on",
                            "code": FieldErrorCode.INVALID.value,
                        }
                    ]
                raise
        result = create_revision(db, current, actor_id=actor_id)
    except ReportStateError as exc:
        db.rollback()
        code = (
            ErrorCode.REPORT_REVISION_EXISTS
            if str(exc) == "DRAFT_ALREADY_EXISTS"
            else ErrorCode.REPORT_INVALID_STATE
        )
        raise APIError(code, 409) from exc
    except APIError:
        db.rollback()
        raise
    # 先由同一 resolver 對回自然鍵；無法對回的舊勾選保留給產製守門。
    state = resolve_report_selection(db, result)
    persist_remap(db, state.resolution)
    result.revision_note = (revision_note or "").strip() or None
    append_event(
        db, result, actor, "REVISION_STARTED", note=result.revision_note
    )
    record_audit_event(
        db,
        "report.revision_created",
        entity_id=result.id,
        before=None,
        after={
            "predecessor_id": str(report_id),
            "revision": result.revision,
            "letter": result.revision_label,
            "send_no": result.send_no,
        },
        project_id=project_id,
    )
    response = {
        "report_id": result.id,
        "status": result.status,
        "revision": result.revision,
        "revision_note": result.revision_note,
        "letter": result.revision_label,
        "send_no": result.send_no,
        "selection_issues": [issue.as_dict() for issue in state.issues],
    }
    db.commit()
    return response
