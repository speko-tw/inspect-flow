"""R2：建立新草稿並以固定快照產出預覽 DOCX 與 PDF。"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import MutableMapping
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID, uuid4, uuid5

from sqlalchemy import event, func, select, text, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, defer

from app.api.errors import APIError, ErrorCode
from app.db.clock import utc_now
from app.models import (
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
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
from app.services.report_docx_template import (
    BUILTIN_TEMPLATE_ZIP_TIMESTAMP,
    DOCX_PACKAGE_ERRORS,
    build_mvp_template,
    canonicalize_docx_package,
    is_builtin_mvp_template,
)
from app.services.report_generation_limits import (
    RETRY_AFTER_SECONDS,
    GenerationBusyError,
    generation_slot,
)
from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf
from app.services.report_photo_assets import (
    schedule_unreferenced_storage_cleanup,
)
from app.services.report_renderer import ReportRendererError, render_report
from app.services.report_selection import (
    ensure_selection_ready,
    load_source_tree,
    save_report_selections,
)
from app.services.report_selection_issues import photo_labels
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    _check_template,
    _lock_project,
    complete_preview,
    create_draft,
    expire_preview,
    fail_preview,
    lock_report_row,
    lock_report_template_then_report,
    start_preview,
)
from app.services.report_templates import (
    ReportTemplateError,
    acquire_template_lease,
    chosen_builtin_version,
    create_template_version,
    follow_system_version,
    read_global_template_docx,
    read_project_template_docx,
    release_template_lease,
)
from app.services.report_view_model import build_report_view_model
from app.services.storage_cleanup import (
    cleanup_pending_files,
    cleanup_unreferenced_files,
    queue_pending_file,
)
from app.storage import Storage
from app.storage.lock import StorageLockTimeoutError, shared_deletion_lock

logger = logging.getLogger(__name__)

_DEMO_TEMPLATE_NAME = "通用自主檢查表"
# 同一份內建版面只登錄一次；兩個程序同時啟動時由識別碼去重。
_BUILTIN_UPLOAD_NAMESPACE = UUID("5d6f0f0c-2c4e-5b7c-9b43-908908908908")
_DEMO_TEMPLATE_ZIP_TIMESTAMP = BUILTIN_TEMPLATE_ZIP_TIMESTAMP
_CLEANUP_KEY = "report_generation_storage_cleanup"
_SAFE_ERROR_CODES = frozenset(
    {
        "PHOTO_UNAVAILABLE",
        "REQUIRED_FIELD_EMPTY",
        "INVALID_TEMPLATE",
        "TEMPLATE_MAPPING_MISMATCH",
        "PHOTO_FIELD_OUTSIDE_BLOCK",
        "CONTINUOUS_SECTION_ON_ITEM_PAGE",
        "ITEM_PAGE_MISMATCH",
        "PDF_CONVERSION_UNAVAILABLE",
        "PDF_CONVERSION_TIMEOUT",
        "PDF_CONVERSION_FAILED",
        "STORAGE_UNAVAILABLE",
        "GENERATION_FAILED",
        # 完成預覽時來源已變，或 attempt 已被 lease 回收（晚到的 worker）。
        "SOURCE_CHANGED",
        "ATTEMPT_SUPERSEDED",
        "TEMPLATE_VERSION_REMOVED",
    }
)


def _canonicalize_demo_template(content: bytes) -> bytes:
    """穩定 ZIP metadata，讓生成樣板的內容身份跨請求與程序一致。"""
    return canonicalize_docx_package(content)


@lru_cache(maxsize=1)
def _demo_template_content() -> bytes:
    """首次需要時由合成欄位 builder 產生並快取內建樣板。"""
    # RPT-R07：樣板以程式生成，讓審查保留可讀文字 diff 與可重現來源；
    # 不提交 DOCX binary，也不包含真實公司、人員、業主或客戶資料。
    return canonicalize_docx_package(build_mvp_template())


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
    headers: dict[str, str] = field(default_factory=dict)


register_audit_event(
    "report.generation_failed",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("attempt_id", "error_code", "photo_ids"),
    optional_fields=("photo_ids",),
    project_scoped=True,
)


def _cleanup_after_rollback(session: Session, transaction) -> None:
    """回滾後重新確認引用，避免刪掉已提交但回覆遺失的報告產物。"""
    if transaction.parent is not None:
        return
    pending = session.info.pop(_CLEANUP_KEY, [])
    cleanup_pending_files(session, pending)


def _forget_cleanup_after_commit(session: Session) -> None:
    if not session.in_nested_transaction():
        session.info.pop(_CLEANUP_KEY, None)


event.listen(Session, "after_soft_rollback", _cleanup_after_rollback)
event.listen(Session, "after_commit", _forget_cleanup_after_commit)


def _queue_cleanup(
    db: Session, storage: Storage, key: UUID, report_id: UUID
) -> None:
    queue_pending_file(db, _CLEANUP_KEY, storage, key, (Report, report_id))


def _shipped_builtin_version(
    db: Session, storage: Storage, content_sha256: str
) -> ReportTemplateVersion | None:
    """找出與目前程式內建版面內容相同、檔案仍讀得到的系統版本。

    v0.7.6 以前沒有保存內容摘要，因此逐版讀檔比對；讀不到或損壞的版本
    視同沒有，讓呼叫端重新登錄一版。
    """
    for version in db.scalars(
        select(ReportTemplateVersion)
        .join(
            ReportTemplate,
            ReportTemplate.id == ReportTemplateVersion.template_id,
        )
        .where(
            ReportTemplate.project_id.is_(None),
            ReportTemplate.is_builtin.is_(True),
            ReportTemplateVersion.is_system.is_(True),
            ReportTemplateVersion.removed_at.is_(None),
        )
        .order_by(
            ReportTemplateVersion.created_at.desc(),
            ReportTemplateVersion.id.desc(),
        )
    ).all():
        if version.content_sha256 not in {None, content_sha256}:
            continue
        try:
            stored = read_global_template_docx(
                db,
                storage,
                template_id=version.template_id,
                version_id=version.id,
            )
            identity = hashlib.sha256(
                _canonicalize_demo_template(stored)
            ).hexdigest()
        except (ReportTemplateError, *DOCX_PACKAGE_ERRORS) as exc:
            if isinstance(exc, OSError):
                # 儲存空間暫時讀不到不等於版本損壞，不可因此重複登錄。
                raise
            continue
        if version.content_sha256 is None:
            # 補上舊版留下的摘要；之後即使移除，也認得出曾經登錄過。
            db.execute(
                update(ReportTemplateVersion)
                .where(ReportTemplateVersion.id == version.id)
                .values(content_sha256=identity)
            )
        if identity == content_sha256:
            return version
    return None


def _builtin_home(db: Session):
    """最近一次登錄系統版面的內建樣板，與它目前的最大版次。"""
    return db.execute(
        select(
            ReportTemplate.id,
            ReportTemplate.name,
            func.max(ReportTemplateVersion.version),
        )
        .join(
            ReportTemplateVersion,
            ReportTemplateVersion.template_id == ReportTemplate.id,
        )
        .where(
            ReportTemplate.project_id.is_(None),
            ReportTemplate.is_builtin.is_(True),
        )
        .group_by(ReportTemplate.id, ReportTemplate.name)
        .order_by(
            func.max(ReportTemplateVersion.created_at).desc(),
            ReportTemplate.id,
        )
        .limit(1)
    ).one_or_none()


def _ship_builtin_version(
    db: Session,
    storage: Storage,
    home,
    content: bytes,
    content_sha256: str,
    actor_id: UUID,
) -> ReportTemplateVersion:
    """登錄目前程式的內建版面：已有內建樣板就加一版，否則新建一份。"""
    if home is not None:
        template_id, name, latest = home
        return create_template_version(
            db,
            storage,
            name=name,
            content=content,
            template_id=template_id,
            is_system=True,
            change_note="系統更新內建版面",
            # 帶上尋找前看到的最大版次：同時啟動的程序算出同一個識別碼而
            # 只留一版；舊檔損壞要重新登錄時版次已不同，仍會產生新的一版。
            upload_request_id=uuid5(
                _BUILTIN_UPLOAD_NAMESPACE, f"{content_sha256}:{latest}"
            ),
            actor_id=actor_id,
        )[1]
    names = set(
        db.scalars(
            select(ReportTemplate.name).where(
                ReportTemplate.project_id.is_(None)
            )
        )
    )
    name = _DEMO_TEMPLATE_NAME
    suffix = 1
    while name in names:
        suffix += 1
        name = f"{_DEMO_TEMPLATE_NAME}（系統內建 {suffix}）"
    return create_template_version(
        db,
        storage,
        name=name,
        content=content,
        is_builtin=True,
        change_note="系統內建版面",
        actor_id=actor_id,
    )[1]


def _registered_builtin_version(
    db: Session, storage: Storage, actor_id: UUID
) -> ReportTemplateVersion:
    """取得目前程式內建版面的版本，還沒登錄就登錄；不改變使用中版本。"""
    content = _demo_template_content()
    content_sha256 = hashlib.sha256(content).hexdigest()
    for _ in range(8):
        # 版次要在尋找之前讀：尋找期間別的程序可能剛登錄完，之後才讀會
        # 算出不同的識別碼而重複加一版。
        home = _builtin_home(db)
        shipped = _shipped_builtin_version(db, storage, content_sha256)
        if shipped is not None:
            return shipped
        try:
            return _ship_builtin_version(
                db, storage, home, content, content_sha256, actor_id
            )
        except ReportTemplateError as exc:
            # 另一個程序同時登錄：重讀它的結果，不重複建立。
            if exc.code not in {
                "TEMPLATE_NAME_CONFLICT",
                "TEMPLATE_VERSION_CONFLICT",
            }:
                raise
    raise ReportTemplateError("TEMPLATE_NAME_CONFLICT")


def _demo_template(
    db: Session, storage: Storage, actor_id: UUID
) -> ReportTemplateVersion:
    """回傳沒有指定樣板時要用的內建版本，必要時登錄目前程式的版面。

    系統出貨的版面與管理者的選擇分開：管理者選過就用他選的那一版；
    沒選過則一律跟著目前程式的內建版面，升級帶來新版面時加一版並啟用，
    舊版本與已引用它的報告都保留。
    """
    for _ in range(8):
        chosen = chosen_builtin_version(db)
        if chosen is not None:
            return chosen
        shipped = _registered_builtin_version(db, storage, actor_id)
        template = db.get(ReportTemplate, shipped.template_id)
        if (
            template is not None
            and template.active_version_id == shipped.id
            and template.version_chosen_at is None
        ):
            # 平常已經在用：不必取得樣板寫鎖，讓報告可以同時建立。
            return shipped
        if follow_system_version(db, shipped, actor_id=actor_id):
            return shipped
        # 取得鎖之後才發現管理者剛選了版本：重讀一次，改用他選的。
    raise ReportTemplateError("TEMPLATE_VERSION_CONFLICT")


def initialize_builtin_template(
    db: Session, storage: Storage, actor_id: UUID
) -> None:
    """啟動時登錄內建版面，讓選單在有人建立報告之前就看得到最新版。

    管理者自選時也會登錄系統的新版面，但不啟用，留給他自己決定。
    """
    _demo_template(db, storage, actor_id)
    content = _demo_template_content()
    if chosen_builtin_version(db) is not None and not _was_shipped(
        db, hashlib.sha256(content).hexdigest()
    ):
        _registered_builtin_version(db, storage, actor_id)


def _was_shipped(db: Session, content_sha256: str) -> bool:
    """自選期間管理者移除過這份系統版面，就不在每次啟動時又加回來。"""
    return (
        db.scalar(
            select(ReportTemplateVersion.id)
            .where(
                ReportTemplateVersion.is_system.is_(True),
                ReportTemplateVersion.content_sha256 == content_sha256,
                ReportTemplateVersion.removed_at.is_not(None),
            )
            .limit(1)
        )
        is not None
    )


def ship_builtin_before_use(
    db: Session, storage: Storage, *, version_id: UUID, actor_id: UUID
) -> None:
    """指定內建版本建立報告前，補上啟動時沒登錄成功的最新內建版面。

    補建後原本指定的版本若不再是使用中，建立報告會被拒絕並請使用者
    重新確認樣板，不會默默用到舊版面。補建失敗不影響原本的選擇。
    """
    if not db.scalar(
        select(ReportTemplate.is_builtin)
        .join(
            ReportTemplateVersion,
            ReportTemplateVersion.template_id == ReportTemplate.id,
        )
        .where(ReportTemplateVersion.id == version_id)
    ):
        return
    try:
        _demo_template(db, storage, actor_id)
        db.commit()
    except (OSError, ReportTemplateError, SQLAlchemyError) as exc:
        db.rollback()
        logger.warning("內建樣板補建失敗 error_type=%s", type(exc).__name__)


class _PhotoBytes(MutableMapping[str, bytes]):
    """逐張凍結到私有暫存區；渲染不再讀取即時 Storage。"""

    def __init__(self) -> None:
        self.directory = TemporaryDirectory(prefix="report-photos-")
        self.root = Path(self.directory.name)
        self.sources: dict[str, str] = {}
        self.extra: dict[str, bytes] = {}

    def __getitem__(self, digest: str) -> bytes:
        if digest in self.extra:
            return self.extra[digest]
        photo_id = self.sources[digest]
        try:
            content = (self.root / digest).read_bytes()
            if hashlib.sha256(content).hexdigest() != digest:
                raise ValueError("photo digest changed")
        except (ValueError, OSError) as exc:
            raise ReportGenerationError(
                "PHOTO_UNAVAILABLE", (photo_id,)
            ) from exc
        return content

    def __setitem__(self, digest: str, content: bytes) -> None:
        self.extra[digest] = content

    def __delitem__(self, digest: str) -> None:
        if digest in self.extra:
            del self.extra[digest]
        else:
            del self.sources[digest]

    def __iter__(self):
        return iter(dict.fromkeys((*self.sources, *self.extra)))

    def __len__(self) -> int:
        return len(set(self.sources) | set(self.extra))


def _read_photos(storage: Storage, view_model: dict) -> _PhotoBytes:
    """先逐張校驗 OFFICE 照片；渲染時不累積整批原圖。"""
    photo_bytes = _PhotoBytes()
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
                if hashlib.sha256(content).hexdigest() != digest:
                    raise ValueError("photo digest mismatch")
                (photo_bytes.root / digest).write_bytes(content)
                photo_bytes.sources[digest] = photo_id
            except (ValueError, OSError):
                photo_bytes.sources.pop(digest, None)
                invalid.append(photo_id)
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


def _is_running_attempt_conflict(exc: IntegrityError) -> bool:
    """辨識同一 Report 已有 RUNNING attempt 的唯一索引衝突。"""
    original = exc.orig
    diagnostic = getattr(original, "diag", None)
    if diagnostic is not None:
        return (
            getattr(diagnostic, "constraint_name", None)
            == "uq_report_attempt_running"
        )
    return (
        str(original)
        == "UNIQUE constraint failed: report_generation_attempts.report_id"
    )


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
    error_code: str,
    photo_ids: tuple[str, ...],
    photos: list[dict[str, str]] | None = None,
) -> GenerationFailure:
    if error_code == "PHOTO_UNAVAILABLE":
        details: dict[str, object] = {
            "code": error_code,
            "photo_ids": list(dict.fromkeys(photo_ids)),
            # 逐張說明是哪個項目、哪個項次的照片（RPT-R27）。
            "photos": photos or [],
        }
        return GenerationFailure(
            422, ErrorCode.REQUEST_VALIDATION_FAILED, details
        )
    if error_code == "SOURCE_CHANGED":
        return GenerationFailure(
            409, ErrorCode.REPORT_SOURCE_CHANGED, {"code": error_code}
        )
    if error_code == "ATTEMPT_SUPERSEDED":
        return GenerationFailure(
            409, ErrorCode.REPORT_ATTEMPT_SUPERSEDED, {"code": error_code}
        )
    return GenerationFailure(
        503,
        ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
        {"code": error_code},
    )


# 完成預覽等待來源寫入者的上限；逾時視為一般失敗，可重試。
_SOURCE_LOCK_TIMEOUT = "10s"


def _lock_source_for_completion(db: Session, project_id: UUID) -> None:
    """RPT-R12：持有來源列的共享鎖到提交，使來源修訂檢查到 commit 無空窗。

    雜湊讀的列分三類：Plan／Task（含其下的項目、結果、照片、快照）、
    分區名稱，以及 Project 本身。前者的寫入者（更正結果、上傳或作廢
    照片、改點位、改計畫）沿用既有鎖序：Plan 再 Task（或只鎖 Task），
    UPDATE／DELETE 也需要列鎖；改分區名稱只更新分區列。這裡在讀取來源前，
    以 FOR SHARE 依序鎖住同專案全部 Plan、Task 與 ProjectZone 列（各依 id
    排序），寫入者因此要等本交易提交，寫入者彼此仍不互鎖。Project 列由
    呼叫端緊接著的 `_lock_project` 以 UPDATE 鎖住，專案基本資料的寫入者
    會與它互斥。

    查驗單移除計畫層後，仍依「檢查表 → 單 → 位置」取得共享鎖。
    專案列由報告收尾流程最後取得，避免與開單的固定順序相反。
    """
    if db.get_bind().dialect.name != "postgresql":
        return
    db.execute(text(f"SET LOCAL lock_timeout = '{_SOURCE_LOCK_TIMEOUT}'"))
    from app.services.lock_rows import lock_rows

    for model in (ProjectInspectionItem, InspectionTask, ProjectZone):
        ids = db.scalars(
            select(model.id)
            .where(model.project_id == project_id)
            .order_by(model.id)
        ).all()
        lock_rows(db, model, ids, shared=True)


def _claim_running_attempt(
    db: Session, attempt_id: UUID, *, expired_before: datetime | None = None
) -> bool:
    """以條件式 UPDATE 搶占仍為 RUNNING 的 attempt；只有一方能成功。

    SQLite 取得寫鎖、PostgreSQL 取得列鎖，輸的一方（回收程序或晚到的
    worker）拿到 0 筆，必須放棄自己的終態寫入。`expired_before` 供回收
    程序限定只搶占已過 lease 者。
    """
    conditions = [
        ReportGenerationAttempt.id == attempt_id,
        ReportGenerationAttempt.status == "RUNNING",
    ]
    if expired_before is not None:
        conditions.append(
            ReportGenerationAttempt.lease_expires_at <= expired_before
        )
    claimed = db.scalar(
        update(ReportGenerationAttempt)
        .where(*conditions)
        .values(updated_at=ReportGenerationAttempt.updated_at)
        .returning(ReportGenerationAttempt.id)
    )
    return claimed is not None


def _classify_failure(exc: Exception) -> tuple[str, tuple[str, ...]]:
    """把產製階段的例外轉成可安全寫入 attempt 的代碼與問題照片 ID。"""
    if isinstance(exc, (ReportGenerationError, ReportRendererError)):
        return exc.code, exc.photo_ids
    if isinstance(exc, PdfConversionError):
        code = {
            "unavailable": "PDF_CONVERSION_UNAVAILABLE",
            "workspace": "PDF_CONVERSION_UNAVAILABLE",
            # 重試多半一樣會逾時，要讓使用者知道可以減少照片。
            "timeout": "PDF_CONVERSION_TIMEOUT",
        }.get(exc.reason, "PDF_CONVERSION_FAILED")
        return code, ()
    if isinstance(exc, ReportTemplateError):
        if exc.code == "TEMPLATE_VERSION_REMOVED":
            return "SOURCE_CHANGED", ()
        return "INVALID_TEMPLATE", ()
    # 備份持有儲存鎖：暫時忙碌，與其他儲存暫時失敗同樣請使用者稍後重試。
    if isinstance(exc, (OSError, StorageLockTimeoutError)):
        return "STORAGE_UNAVAILABLE", ()
    # RPT-R23：renderer 或狀態機的任何非預期例外（例如 lxml 拒絕 XML
    # 不合法字元）也必須落成失敗 attempt，不能讓整個交易靜默回滾。
    # 只記錄例外型別，避免 DB 文字經由例外訊息進入 log。
    logger.error("報告產製發生非預期例外 error_type=%s", type(exc).__name__)
    return "GENERATION_FAILED", ()


def _photo_details(
    db: Session, project_id: UUID, photo_ids: tuple[str, ...]
) -> list[dict[str, str]] | None:
    """失敗回應用的照片位置說明；查不到時略過，不影響原錯誤。"""
    if not photo_ids:
        return None
    try:
        tree = load_source_tree(db, project_id)
    except Exception:  # noqa: BLE001 - 說明只是輔助，不能蓋掉原錯誤
        return None
    return photo_labels(tree.items, list(dict.fromkeys(photo_ids)))


def _fail_generation(
    db: Session,
    storage: Storage,
    *,
    report_id: UUID,
    attempt_id: UUID,
    actor_id: UUID,
    error_code: str,
    photo_ids: tuple[str, ...],
    generated_keys: list[UUID],
) -> GenerationFailure:
    """RPT-R23：以新的短交易提交失敗 attempt 與 `generation_failed` 稽核。

    RUNNING attempt 在檔案 I/O 之前就已提交，因此失敗紀錄不能依賴
    原交易回滾；先結束交易並確認檔案未被引用，再寫失敗狀態。
    """
    # 先接管佇列，避免 rollback listener 在結果未知時提早刪檔。
    pending = db.info.pop(_CLEANUP_KEY, [])
    db.rollback()
    # 每個新檔各自記著是否已隨 commit 送出：沒送出的直接刪（備份持鎖時
    # 也清得掉），已送出的才保守重查。
    cleanup_pending_files(db, pending)
    queued = {entry.key for entry in pending}
    leftover = [key for key in generated_keys if key not in queued]
    if leftover:
        # 沒有登記紀錄就判斷不出提交狀態，一律走保守清理。
        cleanup_unreferenced_files(
            db, storage, leftover, lock_rows=[(Report, report_id)]
        )
    # 與回收程序同一個條件式搶占：attempt 若已被回收成終態，晚到的
    # worker 不得再覆寫，只回錯誤給呼叫端。
    lock_report_row(db, report_id)
    if not _claim_running_attempt(db, attempt_id):
        db.rollback()
        logger.warning("報告 attempt 已非 RUNNING，略過失敗紀錄")
        return _failure_response(error_code, photo_ids)
    report = db.get(Report, report_id, populate_existing=True)
    attempt = db.get(
        ReportGenerationAttempt, attempt_id, populate_existing=True
    )
    try:
        if report is None or attempt is None:
            raise ReportStateError("INVALID_ATTEMPT")
        _record_failure(
            db,
            report,
            attempt,
            actor_id=actor_id,
            error_code=error_code,
            photo_ids=photo_ids,
            now=utc_now(),
        )
        db.commit()
    except ReportStateError:
        db.rollback()
        logger.warning("報告 attempt 已非 RUNNING，略過失敗紀錄")
    return _failure_response(
        error_code,
        photo_ids,
        _photo_details(db, report.project_id, photo_ids) if report else None,
    )


def recover_expired_attempts(
    db: Session,
    *,
    actor_id: UUID,
    project_id: UUID | None = None,
    report_id: UUID | None = None,
    template_version_id: UUID | None = None,
    commit: bool = True,
    skip_archived: bool = False,
) -> int:
    """RPT-R11／R12：回收已過 lease 的 RUNNING attempt，回傳回收筆數。

    attempt 在檔案 I/O 前就已提交，程序中斷或失敗紀錄寫入失敗都會留下
    RUNNING；沒有背景排程，改在同專案產製與讀取預覽時順手回收。
    先鎖報告列，再以條件式 UPDATE 搶占 attempt（SQLite 取寫鎖、
    PostgreSQL 取列鎖）；輸的一方看到 0 筆就略過，因此並行與重複
    呼叫都只會回收一次、只寫一筆稽核。返回狀態與保留舊預覽的規則
    完全交給 `expire_preview`，不在此重寫。`commit=False` 供專案封存
    在持有生命週期鎖的同一交易內回收，由呼叫端一併提交。
    ``template_version_id`` 供移除樣板版本前，只回收使用該版的報告。
    ``skip_archived`` 供讀取路徑使用：封存專案的報告全部凍結（RPT-R25），
    讀取只回報狀態、不寫入。
    """
    now = utc_now()
    query = (
        select(ReportGenerationAttempt.id, Report.id)
        .join(Report, Report.id == ReportGenerationAttempt.report_id)
        .where(
            ReportGenerationAttempt.status == "RUNNING",
            ReportGenerationAttempt.lease_expires_at <= now,
            Report.status == "GENERATING",
        )
    )
    if skip_archived:
        query = query.where(
            Report.project_id.not_in(
                select(Project.id).where(Project.lifecycle_state == "ARCHIVED")
            )
        )
    if project_id is not None:
        query = query.where(Report.project_id == project_id)
    if report_id is not None:
        query = query.where(Report.id == report_id)
    if template_version_id is not None:
        query = query.where(Report.template_version_id == template_version_id)
    recovered = 0
    claimed_any = False
    for attempt_id, target_id in db.execute(
        query.order_by(Report.id, ReportGenerationAttempt.id)
    ).all():
        lock_report_row(db, target_id)
        if not _claim_running_attempt(db, attempt_id, expired_before=now):
            continue
        claimed_any = True
        attempt = db.get(ReportGenerationAttempt, attempt_id)
        assert attempt is not None
        db.refresh(attempt)
        report = db.get(Report, attempt.report_id)
        assert report is not None
        db.refresh(report)
        try:
            expire_preview(report, attempt, now=now)
        except ReportStateError:
            # 狀態已被別的路徑結案；不覆寫它的終態。
            continue
        report.updated_by = actor_id
        attempt.updated_by = actor_id
        db.flush()
        record_audit_event(
            db,
            "report.generation_failed",
            entity_id=report.id,
            before=None,
            after={
                "attempt_id": str(attempt.id),
                "error_code": "LEASE_EXPIRED",
            },
            project_id=report.project_id,
        )
        recovered += 1
    if claimed_any and commit:
        # 立即提交：之後的 404 或產製失敗不得把回收一併回滾。
        db.commit()
    return recovered


def generate_report(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    actor_id: UUID,
    selections: list[dict[str, object]],
) -> dict[str, object] | GenerationFailure:
    """建立新報告、attempt 與不可變輸入，並保存同源 DOCX／PDF。

    交易切成三段，避免 SQLite 寫鎖或 PostgreSQL 專案列鎖跨越檔案 I/O：
    一、提交 RUNNING attempt 與快照；二、無寫入交易下渲染、轉 PDF、
    存檔；三、以新的短交易完成預覽（失敗則另開交易寫失敗紀錄）。
    """
    if not any(
        item.get("selection_type") == "inspection_item"
        and item.get("selected") is True
        for item in selections
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["請至少選取一張可用檢查表。"],
        )
    project = db.get(Project, project_id)
    if project is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)

    # 先回收同專案已過 lease 的卡死產製，避免留下無人結案的 GENERATING。
    recover_expired_attempts(db, actor_id=actor_id, project_id=project_id)
    try:
        with generation_slot(actor_id):
            return _generate_in_slot(
                db,
                storage,
                project_id=project_id,
                actor_id=actor_id,
                selections=selections,
            )
    except GenerationBusyError as exc:
        return GenerationFailure(
            429,
            ErrorCode.REPORT_GENERATION_BUSY,
            {"code": "GENERATION_BUSY", "scope": exc.scope},
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )


def _generate_in_slot(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    actor_id: UUID,
    selections: list[dict[str, object]],
    report_id: UUID | None = None,
) -> dict[str, object] | GenerationFailure:
    now = utc_now()
    template_project_id: UUID | None = None
    if report_id is None:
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
        from app.services.report_selection import lock_selection_sources

        _check_template(db, template_version.id, project_id)
        lock_selection_sources(db, project_id, selections)
        report = create_draft(
            db,
            project_id=project_id,
            template_version_id=template_version.id,
            actor_id=actor_id,
        )
        save_report_selections(db, report.id, actor_id, selections)
        origin_status = "DRAFT"
    else:
        report, _template = lock_report_template_then_report(
            db, report_id, project_id
        )
        if report is None or report.status not in {"DRAFT", "PENDING_ISSUE"}:
            raise ReportStateError("INVALID_STATE")
        template_version = _check_template(
            db,
            report.template_version_id,
            project_id,
            require_active=False,
        )
        template = db.get(ReportTemplate, template_version.template_id)
        assert template is not None
        template_project_id = template.project_id
        # RPT-R12：先確認已存勾選仍對得回目前來源，再建立 attempt；
        # 對不回來就以 409 說明原因，不留下失敗紀錄也不產出缺漏的報告。
        ensure_selection_ready(db, report)
        origin_status = report.status
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key=str(uuid4()),
        snapshot_id=None,
        status="RUNNING",
        origin_status=origin_status,
        started_at=now,
        finished_at=None,
        error_code=None,
        lease_expires_at=now + timedelta(minutes=10),
        worker_heartbeat_at=now,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(attempt)
    try:
        db.flush()
    except IntegrityError as exc:
        if not _is_running_attempt_conflict(exc):
            raise
        db.rollback()
        raise ReportStateError("INVALID_STATE") from exc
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
            attempt.snapshot_id = snapshot.id
    except Exception as exc:
        # 快照階段的 APIError 是來源在準備期間被改動（已驗證過才進來），
        # 屬可直接重試的衝突，不是伺服器故障。
        error_code = (
            exc.code
            if isinstance(exc, ReportGenerationError)
            else "SOURCE_CHANGED"
            if isinstance(exc, APIError)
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
        return _failure_response(
            error_code,
            photo_ids,
            _photo_details(db, report.project_id, photo_ids),
        )

    # 先取出純值：提交後 ORM 物件會過期，後續檔案 I/O 階段不再碰它們。
    report_id = report.id
    attempt_id = attempt.id
    template_id = template_version.template_id
    template_version_id = template_version.id
    source_revision_hash = view_model["source_revision_hash"]
    # F1：寫鎖／列鎖只涵蓋 attempt 與快照的短交易，不跨越檔案 I/O。
    db.commit()

    generated_keys: list[UUID] = []
    template_lease_id: UUID | None = None
    storage_guard = ExitStack()
    try:
        if template_project_id is None:
            template_lease_id = acquire_template_lease(db, template_version_id)
            try:
                template_docx = read_global_template_docx(
                    db,
                    storage,
                    template_id=template_id,
                    version_id=template_version_id,
                )
            finally:
                if template_lease_id is not None:
                    release_template_lease(db, template_lease_id)
                    template_lease_id = None
        else:
            template_docx = read_project_template_docx(
                db,
                storage,
                project_id=project_id,
                template_id=template_id,
                version_id=template_version_id,
            )
        from app.services.report_company_roles import (
            logo_sources,
            read_company_logos,
        )

        logos = logo_sources(db, view_model)
        # 結束讀取用的交易；此時佇列尚空，不會誤清任何待清理檔案。
        db.commit()
        photo_bytes = _read_photos(storage, view_model)
        photo_bytes.update(read_company_logos(storage, logos))
        docx = render_report(
            view_model,
            photo_bytes=photo_bytes,
            template_docx=template_docx,
            builtin_template=(
                bool(view_model.get("template_version", {}).get("is_builtin"))
                and is_builtin_mvp_template(template_docx)
            ),
        )
        pdf = convert_docx_to_pdf(docx, preview=True)
        # DPL-R17：落盤前取鎖，並維持到提交或失敗清理完成；否則備份
        # 已持鎖時，產物寫入後才被拒絕，安全清理也會因同一把鎖而受阻。
        # 不涵蓋渲染與轉檔，避免讓線上備份等候耗時的產製過程。
        storage_guard.enter_context(shared_deletion_lock())
        docx_key = storage.save(BytesIO(docx))
        _queue_cleanup(db, storage, docx_key, report_id)
        generated_keys.append(docx_key)
        pdf_key = storage.save(BytesIO(pdf))
        _queue_cleanup(db, storage, pdf_key, report_id)
        generated_keys.append(pdf_key)
        files = VerifiedReportFiles(
            docx_key=str(docx_key),
            pdf_key=str(pdf_key),
            docx_sha256=hashlib.sha256(docx).hexdigest(),
            pdf_sha256=hashlib.sha256(pdf).hexdigest(),
            docx_byte_size=len(docx),
            pdf_byte_size=len(pdf),
        )
        # RPT-R23：與核發／表單編修一致，先鎖報告列，再鎖來源與
        # 專案；否則重產持專案等報告、核發持報告等專案會死鎖。
        report = lock_report_row(db, report_id)
        if report is None or report.status != "GENERATING":
            raise ReportGenerationError("ATTEMPT_SUPERSEDED")
        _lock_source_for_completion(db, project_id)
        _lock_project(db, project_id)
        if not _claim_running_attempt(db, attempt_id):
            # 已被 lease 回收：RPT-AC23 晚到的 worker 不能再成功提交。
            raise ReportGenerationError("ATTEMPT_SUPERSEDED")
        report = db.get(Report, report_id, populate_existing=True)
        attempt = db.get(
            ReportGenerationAttempt, attempt_id, populate_existing=True
        )
        # 只需快照的識別欄位，略過體積大的 JSON。
        snapshot = db.get(
            ReportSnapshot,
            snapshot_id,
            options=[defer(ReportSnapshot.data_snapshot_json)],
            populate_existing=True,
        )
        if report is None or attempt is None or snapshot is None:
            raise ReportStateError("INVALID_ATTEMPT")
        # RPT-R12：產製期間來源可能已被修改；提交時必須重算目前來源修訂，
        # 不能只拿快照跟自己比。
        current = load_source_tree(
            db, project_id, report_id=report_id
        ).revision_hash
        if current != source_revision_hash:
            raise ReportGenerationError("SOURCE_CHANGED")
        replaced_keys = complete_preview(
            report,
            attempt,
            snapshot,
            files,
            source_revision_hash=source_revision_hash,
            now=utc_now(),
        )
        report.updated_by = actor_id
        attempt.updated_by = actor_id
        db.flush()
        for old_key in replaced_keys:
            schedule_unreferenced_storage_cleanup(db, storage, old_key)
        result: dict[str, object] = {
            "report_id": report_id,
            "attempt_id": attempt_id,
            "status": report.status,
            "snapshot_sha256": snapshot.snapshot_sha256,
            "source_revision_hash": snapshot.source_revision_hash,
            "downloads": {
                "docx": "preview.docx",
                "pdf": "preview.pdf",
            },
        }
        # 提交成功才由 after_commit 放掉清理佇列，保留已發布的兩個檔案。
        db.commit()
    except Exception as exc:
        error_code, photo_ids = _classify_failure(exc)
        return _fail_generation(
            db,
            storage,
            report_id=report_id,
            attempt_id=attempt_id,
            actor_id=actor_id,
            error_code=error_code,
            photo_ids=photo_ids,
            generated_keys=generated_keys,
        )
    finally:
        storage_guard.close()
    return result


def regenerate_report(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    report_id: UUID,
    actor_id: UUID,
) -> dict[str, object] | GenerationFailure:
    """RPT-R11/R12：在同一 Report 建立新 attempt 並重產預覽。"""
    report = db.scalar(
        select(Report).where(
            Report.id == report_id, Report.project_id == project_id
        )
    )
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    recover_expired_attempts(db, actor_id=actor_id, report_id=report_id)
    try:
        with generation_slot(actor_id):
            return _generate_in_slot(
                db,
                storage,
                project_id=project_id,
                actor_id=actor_id,
                selections=[],
                report_id=report_id,
            )
    except GenerationBusyError as exc:
        return GenerationFailure(
            429,
            ErrorCode.REPORT_GENERATION_BUSY,
            {"code": "GENERATION_BUSY", "scope": exc.scope},
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        )
