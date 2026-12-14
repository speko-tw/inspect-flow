"""RPT-R16 專案內共享照片 blob 與交易後清理。"""

from __future__ import annotations

import hashlib
import logging
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from io import BytesIO
from uuid import UUID, uuid4

from sqlalchemy import event, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import (
    Company,
    Evidence,
    EvidenceVariant,
    Report,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportTemplateVersion,
)
from app.storage import Storage

logger = logging.getLogger(__name__)

_SHA256_RE = re.compile(r"[0-9a-f]{64}\Z")
_ROLLBACK_FILES_KEY = "report_photo_blob_rollback_files"
_AFTER_COMMIT_DELETE_KEY = "report_photo_blob_after_commit_delete"


class ReportPhotoBlobError(ValueError):
    """照片快照無法安全重用或建立。"""


@dataclass(frozen=True)
class _StorageTask:
    """把清理動作綁到建立它的交易層級。"""

    transaction: object | None
    storage: Storage
    key: UUID


def _current_scope(session: Session) -> object | None:
    return session.get_nested_transaction() or session.get_transaction()


def _inside(scope: object | None, transaction: object) -> bool:
    current = scope
    while current is not None:
        if current is transaction:
            return True
        current = getattr(current, "parent", None)
    return False


def _delete(tasks: Iterable[_StorageTask], *, context: str) -> None:
    for task in tasks:
        try:
            task.storage.delete(task.key)
        except OSError:
            logger.error(
                "報告照片 blob 清理失敗（%s）：%s",
                context,
                task.key,
                exc_info=True,
            )


def _after_commit(session: Session) -> None:
    """只在外層 commit 後刪除已無 DB 引用的檔案。"""
    if session.in_nested_transaction():
        return
    pending = session.info.pop(_AFTER_COMMIT_DELETE_KEY, [])
    session.info.pop(_ROLLBACK_FILES_KEY, None)
    _delete(pending, context="after_commit")


def _after_rollback(session: Session, transaction) -> None:
    """新寫檔在回滾時清除；排程刪除在回滾時撤銷。"""
    rollback_files = session.info.get(_ROLLBACK_FILES_KEY, [])
    delete_after_commit = session.info.get(_AFTER_COMMIT_DELETE_KEY, [])
    if transaction.parent is None:
        session.info.pop(_ROLLBACK_FILES_KEY, None)
        session.info.pop(_AFTER_COMMIT_DELETE_KEY, None)
        _delete(rollback_files, context="outer_rollback")
        return

    doomed = [
        task
        for task in rollback_files
        if _inside(task.transaction, transaction)
    ]
    session.info[_ROLLBACK_FILES_KEY] = [
        task for task in rollback_files if task not in doomed
    ]
    session.info[_AFTER_COMMIT_DELETE_KEY] = [
        task
        for task in delete_after_commit
        if not _inside(task.transaction, transaction)
    ]
    _delete(doomed, context="nested_rollback")


event.listen(Session, "after_commit", _after_commit)
event.listen(Session, "after_soft_rollback", _after_rollback)


def _queue_rollback_file(
    session: Session, storage: Storage, key: UUID
) -> None:
    task = _StorageTask(_current_scope(session), storage, key)
    session.info.setdefault(_ROLLBACK_FILES_KEY, []).append(task)


def _queue_after_commit_delete(
    session: Session, storage: Storage, key: UUID
) -> None:
    task = _StorageTask(_current_scope(session), storage, key)
    session.info.setdefault(_AFTER_COMMIT_DELETE_KEY, []).append(task)


def schedule_unreferenced_storage_cleanup(
    session: Session, storage: Storage, key_value: str
) -> bool:
    """只排程外層交易成功後已無任何資料列引用的 UUID 檔案。"""
    try:
        key = UUID(key_value)
    except ValueError:
        return False
    if _key_is_referenced(session, key):
        return False
    _queue_after_commit_delete(session, storage, key)
    return True


def _read_verified(
    storage: Storage,
    key: UUID,
    *,
    digest: str,
    expected_bytes: bytes,
) -> bytes | None:
    try:
        with storage.open(key) as source:
            content = source.read()
    except OSError:
        return None
    if hashlib.sha256(content).hexdigest() != digest:
        return None
    if content != expected_bytes:
        raise ReportPhotoBlobError("SHA256_COLLISION")
    return content


def _candidate_legacy_keys(
    session: Session, blob: ReportPhotoBlob
) -> tuple[UUID, ...]:
    values = session.scalars(
        select(ReportPhotoReference.report_storage_key)
        .where(
            ReportPhotoReference.blob_id == blob.id,
            ReportPhotoReference.report_storage_key.is_not(None),
        )
        .order_by(ReportPhotoReference.report_storage_key)
        .with_for_update()
    )
    keys: set[UUID] = set()
    for value in values:
        try:
            keys.add(UUID(str(value)))
        except ValueError:
            continue
    return tuple(sorted(keys, key=str))


def _is_blob_identity_conflict(error: IntegrityError) -> bool:
    """只把 project/SHA 唯一鍵競爭視為可重讀的既有 blob。"""
    constraint = getattr(
        getattr(error.orig, "diag", None), "constraint_name", None
    )
    if constraint == "uq_report_photo_blobs_project_id":
        return True
    return (
        "UNIQUE constraint failed: report_photo_blobs.project_id, "
        "report_photo_blobs.sha256"
    ) in str(error.orig)


def _ensure_sqlite_outer_transaction(session: Session) -> None:
    """SQLite SAVEPOINT 需有實體外層交易，且不接受外部 nested caller。"""
    connection = session.connection()
    if connection.dialect.name != "sqlite":
        return
    if session.in_nested_transaction():
        raise ReportPhotoBlobError("NESTED_TRANSACTION_UNSUPPORTED")
    driver = connection.connection.driver_connection
    if not getattr(driver, "in_transaction", False):
        connection.exec_driver_sql("BEGIN")


def _save_new_blob(
    session: Session,
    storage: Storage,
    *,
    project_id: UUID,
    digest: str,
    content: bytes,
    actor_id: UUID,
) -> ReportPhotoBlob:
    """唯一鍵仲裁後才建立 UUID blob，競爭者不會覆寫贏家的位元組。"""
    for _ in range(3):
        blob = ReportPhotoBlob(
            id=uuid4(),
            project_id=project_id,
            sha256=digest,
            storage_key=uuid4(),
            byte_size=len(content),
            created_by=actor_id,
            updated_by=actor_id,
        )
        try:
            with session.begin_nested():
                session.add(blob)
                session.flush()
                storage.restore(blob.storage_key, BytesIO(content))
                _queue_rollback_file(session, storage, blob.storage_key)
            return blob
        except IntegrityError as error:
            if not _is_blob_identity_conflict(error):
                raise
            winner = session.scalar(
                select(ReportPhotoBlob)
                .where(
                    ReportPhotoBlob.project_id == project_id,
                    ReportPhotoBlob.sha256 == digest,
                )
                .with_for_update()
            )
            if winner is not None:
                return winner
    raise ReportPhotoBlobError("BLOB_CONCURRENCY_RETRY")


def acquire_report_photo_blob(
    session: Session,
    storage: Storage,
    *,
    project_id: UUID,
    source_sha256: str,
    source_bytes: bytes,
    actor_id: UUID,
) -> ReportPhotoBlob:
    """驗證原始照片並取得同專案同 SHA 的 UUID blob，不重寫既有副本。"""
    if (
        not isinstance(source_bytes, bytes)
        or not _SHA256_RE.fullmatch(source_sha256)
        or hashlib.sha256(source_bytes).hexdigest() != source_sha256
        or not source_bytes
    ):
        raise ReportPhotoBlobError("PHOTO_UNAVAILABLE")

    _ensure_sqlite_outer_transaction(session)

    blob = session.scalar(
        select(ReportPhotoBlob)
        .where(
            ReportPhotoBlob.project_id == project_id,
            ReportPhotoBlob.sha256 == source_sha256,
        )
        .with_for_update()
    )
    if blob is None:
        blob = _save_new_blob(
            session,
            storage,
            project_id=project_id,
            digest=source_sha256,
            content=source_bytes,
            actor_id=actor_id,
        )

    keys = (blob.storage_key, *_candidate_legacy_keys(session, blob))
    for key in dict.fromkeys(keys):
        content = _read_verified(
            storage,
            key,
            digest=source_sha256,
            expected_bytes=source_bytes,
        )
        if content is None:
            continue
        if key != blob.storage_key:
            blob.storage_key = key
        blob.byte_size = len(content)
        blob.updated_by = actor_id
        session.flush()
        return blob

    # The metadata row survives a missing legacy object. Use a new UUID rather
    # than restoring over a possibly damaged or still referenced key.
    replacement_key = uuid4()
    storage.restore(replacement_key, BytesIO(source_bytes))
    _queue_rollback_file(session, storage, replacement_key)
    blob.storage_key = replacement_key
    blob.byte_size = len(source_bytes)
    blob.updated_by = actor_id
    session.flush()
    return blob


def create_issued_photo_references(
    session: Session,
    storage: Storage,
    *,
    report_id: UUID,
    actor_id: UUID,
    photos: Sequence[tuple[UUID, str, bytes]],
) -> tuple[ReportPhotoReference, ...]:
    """在核發交易中保存原始照片引用；不建立公開核發 API。"""
    report = session.scalar(
        select(Report).where(Report.id == report_id).with_for_update()
    )
    if report is None:
        raise ReportPhotoBlobError("REPORT_UNAVAILABLE")
    if report.status != "PENDING_ISSUE":
        raise ReportPhotoBlobError("REPORT_NOT_READY")

    references: list[ReportPhotoReference] = []
    by_evidence: dict[UUID, tuple[str, bytes]] = {}
    for evidence_id, digest, content in photos:
        previous = by_evidence.get(evidence_id)
        if previous is not None:
            if previous != (digest, content):
                raise ReportPhotoBlobError("PHOTO_UNAVAILABLE")
            continue
        by_evidence[evidence_id] = (digest, content)

    # Every multi-photo operation takes project/hash locks in the same order.
    ordered_photos = sorted(
        (
            (evidence_id, digest, content)
            for evidence_id, (digest, content) in by_evidence.items()
        ),
        key=lambda item: (item[1], str(item[0])),
    )
    for evidence_id, digest, content in ordered_photos:
        source = session.scalar(
            select(EvidenceVariant)
            .join(Evidence, Evidence.id == EvidenceVariant.evidence_id)
            .where(
                EvidenceVariant.evidence_id == evidence_id,
                EvidenceVariant.variant_type == "OFFICE",
                EvidenceVariant.sha256 == digest,
                Evidence.project_id == report.project_id,
            )
            .with_for_update()
        )
        if source is None:
            raise ReportPhotoBlobError("PHOTO_UNAVAILABLE")
        blob = acquire_report_photo_blob(
            session,
            storage,
            project_id=report.project_id,
            source_sha256=digest,
            source_bytes=content,
            actor_id=actor_id,
        )
        reference = session.scalar(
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
                blob_id=blob.id,
                report_storage_key=None,
                issued=True,
                created_by=actor_id,
                updated_by=actor_id,
            )
            session.add(reference)
        elif reference.issued:
            if (
                reference.source_sha256 != digest
                or reference.blob_id != blob.id
            ):
                raise ReportPhotoBlobError("REFERENCE_CONFLICT")
        else:
            reference.source_sha256 = digest
            reference.blob_id = blob.id
            reference.issued = True
            reference.updated_by = actor_id
        references.append(reference)
    session.flush()
    return tuple(references)


def _key_is_referenced(session: Session, key: UUID) -> bool:
    """保護仍被任何報告產物、樣板、公司圖示或 Evidence 使用的鍵。"""
    value = str(key)
    checks = (
        exists(select(1).where(Report.preview_docx_storage_key == value)),
        exists(select(1).where(Report.preview_pdf_storage_key == value)),
        exists(select(1).where(Report.issued_docx_storage_key == value)),
        exists(select(1).where(Report.issued_pdf_storage_key == value)),
        exists(select(1).where(ReportPhotoBlob.storage_key == key)),
        exists(
            select(1).where(ReportPhotoReference.report_storage_key == value)
        ),
        exists(
            select(1).where(ReportTemplateVersion.docx_storage_key == value)
        ),
        exists(select(1).where(Company.logo_key == key)),
        exists(select(1).where(EvidenceVariant.storage_key == key)),
    )
    return bool(session.scalar(select(or_(*checks))))


def release_report_photo_references(
    session: Session,
    storage: Storage,
    *,
    report_id: UUID,
) -> tuple[UUID, ...]:
    """釋放本報告照片引用；只排程清理最後引用且無其他用途的 UUID。"""
    report = session.scalar(
        select(Report).where(Report.id == report_id).with_for_update()
    )
    if report is None:
        return ()
    blob_ids = {
        blob_id
        for blob_id in session.scalars(
            select(ReportPhotoReference.blob_id).where(
                ReportPhotoReference.report_id == report_id,
                ReportPhotoReference.blob_id.is_not(None),
            )
        )
        if blob_id is not None
    }
    blobs = (
        list(
            session.scalars(
                select(ReportPhotoBlob)
                .where(ReportPhotoBlob.id.in_(blob_ids))
                .order_by(ReportPhotoBlob.project_id, ReportPhotoBlob.sha256)
                .with_for_update()
            )
        )
        if blob_ids
        else []
    )
    # Acquire and release lock Report → sorted blob → reference, avoiding
    # acquire(blob→reference) / release(reference→blob) deadlocks.
    references = list(
        session.scalars(
            select(ReportPhotoReference)
            .where(ReportPhotoReference.report_id == report_id)
            .order_by(ReportPhotoReference.id)
            .with_for_update()
        )
    )
    candidate_keys: set[UUID] = set()
    for blob in blobs:
        candidate_keys.add(blob.storage_key)
    for reference in references:
        if reference.report_storage_key:
            try:
                candidate_keys.add(UUID(reference.report_storage_key))
            except ValueError:
                continue
        session.delete(reference)
    session.flush()

    for blob in blobs:
        remaining = session.scalar(
            select(func.count())
            .select_from(ReportPhotoReference)
            .where(ReportPhotoReference.blob_id == blob.id)
        )
        if not remaining:
            session.delete(blob)
    session.flush()

    releasable = tuple(
        sorted(
            (
                key
                for key in candidate_keys
                if not _key_is_referenced(session, key)
            ),
            key=str,
        )
    )
    for key in releasable:
        _queue_after_commit_delete(session, storage, key)
    return releasable
