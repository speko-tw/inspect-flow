"""R2：建立新草稿並以固定快照產出預覽 DOCX 與 PDF。"""

from __future__ import annotations

import hashlib
import json
import logging
import zlib
from dataclasses import dataclass
from datetime import timedelta
from functools import lru_cache
from io import BytesIO
from uuid import UUID, uuid4
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.db.clock import utc_now
from app.models import (
    Project,
    Report,
    ReportGenerationAttempt,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
)
from app.services.audit import (
    AuditEventKind,
    record_audit_event,
    register_audit_event,
)
from app.services.report_docx_template import build_mvp_template
from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf
from app.services.report_photo_assets import (
    schedule_unreferenced_storage_cleanup,
)
from app.services.report_renderer import ReportRendererError, render_report
from app.services.report_selection import save_report_selections
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    complete_preview,
    create_draft,
    fail_preview,
    start_preview,
)
from app.services.report_templates import (
    ReportTemplateError,
    activate_template_version,
    create_template_version,
    read_global_template_docx,
)
from app.services.report_view_model import build_report_view_model
from app.storage import Storage

logger = logging.getLogger(__name__)

_DEMO_TEMPLATE_NAME = "InspectFlow R2 demonstration"
_DEMO_TEMPLATE_ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)
_CLEANUP_KEY = "report_generation_storage_cleanup"
_SAFE_ERROR_CODES = frozenset(
    {
        "PHOTO_UNAVAILABLE",
        "REQUIRED_FIELD_EMPTY",
        "INVALID_TEMPLATE",
        "TEMPLATE_MAPPING_MISMATCH",
        "PDF_CONVERSION_UNAVAILABLE",
        "PDF_CONVERSION_FAILED",
        "STORAGE_UNAVAILABLE",
        "GENERATION_FAILED",
    }
)


def _canonicalize_demo_template(content: bytes) -> bytes:
    """穩定 ZIP metadata，讓生成樣板的內容身份跨請求與程序一致。"""
    source = ZipFile(BytesIO(content))
    output = BytesIO()
    with source, ZipFile(output, "w", compression=ZIP_DEFLATED) as target:
        for entry in source.infolist():
            stable_entry = ZipInfo(
                entry.filename, date_time=_DEMO_TEMPLATE_ZIP_TIMESTAMP
            )
            stable_entry.compress_type = entry.compress_type
            stable_entry.create_system = entry.create_system
            stable_entry.external_attr = entry.external_attr
            stable_entry.internal_attr = entry.internal_attr
            stable_entry.comment = entry.comment
            target.writestr(stable_entry, source.read(entry.filename))
    return output.getvalue()


@lru_cache(maxsize=1)
def _demo_template_content() -> bytes:
    """首次需要時由合成欄位 builder 產生並快取內建樣板。"""
    # RPT-R07：樣板以程式生成，讓審查保留可讀文字 diff 與可重現來源；
    # 不提交 DOCX binary，也不包含真實公司、人員、業主或客戶資料。
    return _canonicalize_demo_template(build_mvp_template())


class ReportGenerationError(RuntimeError):
    """可安全寫入失敗 attempt 的產製錯誤代碼。"""

    def __init__(self, code: str, photo_ids: tuple[str, ...] = ()) -> None:
        self.code = code if code in _SAFE_ERROR_CODES else "GENERATION_FAILED"
        self.photo_ids = photo_ids
        super().__init__(self.code)


@dataclass(frozen=True)
class GenerationFailure:
    """讓 API 在提交失敗 attempt 後回傳標準錯誤封包。"""

    status_code: int
    error_code: ErrorCode
    details: dict[str, object]


register_audit_event(
    "report.generation_failed",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("attempt_id", "error_code", "photo_ids"),
    optional_fields=("photo_ids",),
    project_scoped=True,
)


def _cleanup_after_rollback(session: Session, transaction) -> None:
    """移除交易回滾時已寫入但未提交的報告產物。"""
    if transaction.parent is not None:
        return
    pending = session.info.pop(_CLEANUP_KEY, [])
    for storage, key in pending:
        try:
            storage.delete(key)
        except OSError:
            logger.warning("報告產物回滾清理失敗", exc_info=True)


def _forget_cleanup_after_commit(session: Session) -> None:
    if not session.in_nested_transaction():
        session.info.pop(_CLEANUP_KEY, None)


event.listen(Session, "after_soft_rollback", _cleanup_after_rollback)
event.listen(Session, "after_commit", _forget_cleanup_after_commit)


def _queue_cleanup(db: Session, storage: Storage, key: UUID) -> None:
    db.info.setdefault(_CLEANUP_KEY, []).append((storage, key))


def _forget_key(db: Session, storage: Storage, key: UUID) -> None:
    pending = db.info.get(_CLEANUP_KEY, [])
    db.info[_CLEANUP_KEY] = [
        entry for entry in pending if entry != (storage, key)
    ]


def _delete_artifacts(db: Session, storage: Storage, keys: list[UUID]) -> None:
    for key in keys:
        try:
            storage.delete(key)
        except OSError:
            # RPT-R23：清理失敗不得遮蔽產製錯誤，UUID 留供完整性盤點。
            logger.exception("報告產物清理失敗，殘檔 UUID=%s", key)
        else:
            _forget_key(db, storage, key)


def _demo_template(
    db: Session, storage: Storage, actor_id: UUID
) -> ReportTemplateVersion:
    """只重用 active bytes 與生成樣板內容身份相同的版本。"""
    content = _demo_template_content()
    content_sha256 = hashlib.sha256(content).hexdigest()

    for _ in range(8):
        templates = db.scalars(
            select(ReportTemplate)
            .where(
                ReportTemplate.project_id.is_(None),
                ReportTemplate.name.like(f"{_DEMO_TEMPLATE_NAME}%"),
            )
            .order_by(ReportTemplate.name, ReportTemplate.id)
        ).all()
        for template in templates:
            if template.active_version_id is None:
                continue
            version = db.get(ReportTemplateVersion, template.active_version_id)
            if version is None or version.template_id != template.id:
                continue
            try:
                active_content = read_global_template_docx(
                    db,
                    storage,
                    template_id=template.id,
                    version_id=version.id,
                )
            except ReportTemplateError:
                continue
            try:
                active_identity = hashlib.sha256(
                    _canonicalize_demo_template(active_content)
                ).hexdigest()
            except (BadZipFile, EOFError, RuntimeError, zlib.error):
                continue
            if active_identity == content_sha256:
                return version

        names = {template.name for template in templates}
        suffix = 0
        while True:
            suffix += 1
            name = (
                _DEMO_TEMPLATE_NAME
                if suffix == 1
                else f"{_DEMO_TEMPLATE_NAME} (built-in {suffix})"
            )
            if name not in names:
                break
        try:
            template, version = create_template_version(
                db,
                storage,
                name=name,
                content=content,
                actor_id=actor_id,
            )
        except ReportTemplateError as exc:
            if exc.code == "TEMPLATE_NAME_CONFLICT":
                continue
            raise
        activate_template_version(
            db,
            template_id=template.id,
            version_id=version.id,
            actor_id=actor_id,
        )
        return version
    raise ReportTemplateError("TEMPLATE_NAME_CONFLICT")


def _read_photos(storage: Storage, view_model: dict) -> dict[str, bytes]:
    """只載入同份 View Model 已選取且 hash 對得上的 OFFICE 照片。"""
    photo_bytes: dict[str, bytes] = {}
    invalid: list[str] = []
    for item in view_model["inspection_items"]:
        for photo in item["photos"]:
            digest = photo.get("office_sha256")
            storage_key = photo.get("office_storage_key")
            photo_id = str(photo.get("id", ""))
            if not isinstance(digest, str) or len(digest) != 64:
                invalid.append(photo_id)
                continue
            try:
                key = UUID(str(storage_key))
                with storage.open(key) as source:
                    content = source.read()
            except (ValueError, OSError):
                invalid.append(photo_id)
                continue
            if hashlib.sha256(content).hexdigest() != digest:
                invalid.append(photo_id)
                continue
            photo_bytes[digest] = content
    if invalid:
        raise ReportGenerationError(
            "PHOTO_UNAVAILABLE", tuple(dict.fromkeys(invalid))
        )
    return photo_bytes


def _snapshot_hash(view_model: dict) -> str:
    encoded = json.dumps(
        view_model,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _record_failure(
    db: Session,
    report: Report,
    attempt: ReportGenerationAttempt,
    *,
    actor_id: UUID,
    error_code: str,
    photo_ids: tuple[str, ...],
    now,
) -> None:
    safe_code = (
        error_code if error_code in _SAFE_ERROR_CODES else "GENERATION_FAILED"
    )
    fail_preview(
        report,
        attempt,
        error_code=safe_code,
        now=now,
    )
    after: dict[str, object] = {
        "attempt_id": str(attempt.id),
        "error_code": safe_code,
    }
    if photo_ids:
        after["photo_ids"] = list(dict.fromkeys(photo_ids))
    record_audit_event(
        db,
        "report.generation_failed",
        entity_id=report.id,
        before=None,
        after=after,
        project_id=report.project_id,
    )


def _failure_response(
    error_code: str, photo_ids: tuple[str, ...]
) -> GenerationFailure:
    if error_code == "PHOTO_UNAVAILABLE":
        details: dict[str, object] = {
            "code": error_code,
            "photo_ids": list(dict.fromkeys(photo_ids)),
        }
        return GenerationFailure(
            422, ErrorCode.REQUEST_VALIDATION_FAILED, details
        )
    return GenerationFailure(
        503,
        ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
        {"code": error_code},
    )


def generate_report(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    actor_id: UUID,
    selections: list[dict[str, object]],
) -> dict[str, object] | GenerationFailure:
    """建立新報告、attempt 與不可變輸入，並保存同源 DOCX／PDF。"""
    if not any(
        item.get("selection_type") == "inspection_item"
        and item.get("selected") is True
        for item in selections
    ):
        from app.api.errors import APIError

        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["至少選取一筆可用查核項目。"],
        )
    project = db.get(Project, project_id)
    if project is None:
        from app.api.errors import APIError

        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)

    now = utc_now()
    try:
        template_version = _demo_template(db, storage, actor_id)
    except OSError:
        return GenerationFailure(
            503,
            ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
            {"code": "STORAGE_UNAVAILABLE"},
        )
    except ReportTemplateError:
        return GenerationFailure(
            503,
            ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
            {"code": "INVALID_TEMPLATE"},
        )
    report = create_draft(
        db,
        project_id=project_id,
        template_version_id=template_version.id,
        actor_id=actor_id,
    )
    save_report_selections(
        db,
        report.id,
        actor_id,
        selections,
    )
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key=str(uuid4()),
        snapshot_id=None,
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now,
        finished_at=None,
        error_code=None,
        lease_expires_at=now + timedelta(minutes=10),
        worker_heartbeat_at=now,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(attempt)
    db.flush()
    start_preview(report, attempt)

    try:
        # RPT-R23：快照失敗只回滾此範圍，保留外層 attempt 與失敗稽核。
        with db.begin_nested():
            view_model = build_report_view_model(
                db,
                report.id,
                generated_by=actor_id,
                generated_at=now,
            )
            snapshot_id = uuid4()
            view_model["report"]["snapshot_id"] = str(snapshot_id)
            snapshot_sha256 = _snapshot_hash(view_model)
            snapshot = ReportSnapshot(
                id=snapshot_id,
                report_id=report.id,
                form_revision=report.form_revision,
                source_revision_hash=view_model["source_revision_hash"],
                data_snapshot_json=view_model,
                snapshot_sha256=snapshot_sha256,
                created_by=actor_id,
                updated_by=actor_id,
            )
            db.add(snapshot)
            db.flush()
            report.snapshot_id = snapshot.id
            attempt.snapshot_id = snapshot.id
    except Exception as exc:
        error_code = (
            exc.code
            if isinstance(exc, ReportGenerationError)
            else "GENERATION_FAILED"
        )
        photo_ids = (
            exc.photo_ids if isinstance(exc, ReportGenerationError) else ()
        )
        logger.error(
            "報告快照建立失敗 report_id=%s error_type=%s",
            report.id,
            type(exc).__name__,
        )
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=error_code,
            photo_ids=photo_ids,
            now=utc_now(),
        )
        return _failure_response(error_code, photo_ids)

    generated_keys: list[UUID] = []
    try:
        template_docx = read_global_template_docx(
            db,
            storage,
            template_id=template_version.template_id,
            version_id=template_version.id,
        )
        photo_bytes = _read_photos(storage, view_model)
        docx = render_report(
            view_model,
            photo_bytes=photo_bytes,
            template_docx=template_docx,
        )
        pdf = convert_docx_to_pdf(docx)
        docx_key = storage.save(BytesIO(docx))
        _queue_cleanup(db, storage, docx_key)
        generated_keys.append(docx_key)
        pdf_key = storage.save(BytesIO(pdf))
        _queue_cleanup(db, storage, pdf_key)
        generated_keys.append(pdf_key)
        files = VerifiedReportFiles(
            docx_key=str(docx_key),
            pdf_key=str(pdf_key),
            docx_sha256=hashlib.sha256(docx).hexdigest(),
            pdf_sha256=hashlib.sha256(pdf).hexdigest(),
            docx_byte_size=len(docx),
            pdf_byte_size=len(pdf),
        )
        replaced_keys = complete_preview(
            report,
            attempt,
            snapshot,
            files,
            source_revision_hash=view_model["source_revision_hash"],
            now=utc_now(),
        )
        report.updated_by = actor_id
        attempt.updated_by = actor_id
        db.flush()
        for old_key in replaced_keys:
            schedule_unreferenced_storage_cleanup(db, storage, old_key)
    except ReportGenerationError as exc:
        _delete_artifacts(db, storage, generated_keys)
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=exc.code,
            photo_ids=exc.photo_ids,
            now=utc_now(),
        )
        return _failure_response(exc.code, exc.photo_ids)
    except ReportRendererError as exc:
        _delete_artifacts(db, storage, generated_keys)
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=exc.code,
            photo_ids=exc.photo_ids,
            now=utc_now(),
        )
        return _failure_response(exc.code, exc.photo_ids)
    except PdfConversionError as exc:
        _delete_artifacts(db, storage, generated_keys)
        error_code = (
            "PDF_CONVERSION_UNAVAILABLE"
            if exc.reason in {"unavailable", "workspace"}
            else "PDF_CONVERSION_FAILED"
        )
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=error_code,
            photo_ids=(),
            now=utc_now(),
        )
        return _failure_response(error_code, ())
    except (OSError, ReportTemplateError) as exc:
        _delete_artifacts(db, storage, generated_keys)
        error_code = "STORAGE_UNAVAILABLE"
        if isinstance(exc, ReportTemplateError):
            error_code = "INVALID_TEMPLATE"
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=error_code,
            photo_ids=(),
            now=utc_now(),
        )
        return _failure_response(error_code, ())
    except ReportStateError:
        _delete_artifacts(db, storage, generated_keys)
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code="GENERATION_FAILED",
            photo_ids=(),
            now=utc_now(),
        )
        return _failure_response("GENERATION_FAILED", ())

    return {
        "report_id": report.id,
        "attempt_id": attempt.id,
        "status": report.status,
        "snapshot_sha256": snapshot.snapshot_sha256,
        "source_revision_hash": snapshot.source_revision_hash,
        "downloads": {
            "docx": "preview.docx",
            "pdf": "preview.pdf",
        },
    }
