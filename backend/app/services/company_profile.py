"""DOM-R80～R82：公司報告資料與 Logo 的驗證、稽核及儲存。"""

import hashlib
from io import BytesIO

from sqlalchemy.orm import Session

from app.models import Company
from app.models.company import PROFILE_LIMITS as PROFILE_LIMITS
from app.models.company import (
    InvalidProfileFieldError,
    normalize_profile_field,
)
from app.services.audit import record_audit_event
from app.services.companies import lock_company_for_mutation
from app.services.logo_images import LogoImageError, normalize_logo_image
from app.services.operator import get_current_operator
from app.services.storage_cleanup import (
    cleanup_new_files,
    cleanup_unreferenced_files,
)
from app.services.storage_guard import deletion_guard
from app.storage import LocalStorage, Storage, get_storage_settings

LOGO_MAX_BYTES = 2 * 1024 * 1024
LOGO_MAX_PIXELS = 4_000_000


def company_storage() -> Storage:
    """與照片使用同一根目錄與 UUID 介面，納入配對備份範圍。"""
    return LocalStorage(get_storage_settings().root)


def update_profile(
    session: Session, company: Company, values: dict[str, str | None]
) -> Company:
    """先驗證所有欄位，再更新；清空與省略欄位的語意分開。"""
    lock_company_for_mutation(session, company)
    clean = {
        name: normalize_profile_field(name, value)
        for name, value in values.items()
    }
    clean = {
        name: value
        for name, value in clean.items()
        if getattr(company, name) != value
    }
    if not clean:
        return company
    before = {name: getattr(company, name) for name in clean}
    for name, value in clean.items():
        setattr(company, name, value)
    company.updated_by = get_current_operator(session).id
    record_audit_event(
        session,
        "company.report_profile_updated",
        entity_id=company.id,
        before=before,
        after=clean,
    )
    session.flush()
    return company


def normalize_logo(content: bytes) -> bytes:
    """解碼檢查實際格式與像素；重編 PNG 去除 metadata 與附加內容。

    解碼規則與部署 Logo（SUP-R34）共用 `normalize_logo_image`；
    這裡只負責帶入 DOM-R81 的上限，並把原因對應回欄位錯誤碼。
    """
    try:
        return normalize_logo_image(
            content,
            max_bytes=LOGO_MAX_BYTES,
            max_pixels=LOGO_MAX_PIXELS,
            max_edge=1600,
            max_output_bytes=LOGO_MAX_BYTES,
        ).png
    except LogoImageError as exc:
        # 公司頁只區分「過大」與「無法接受」兩類（DOM-AC80、AC81）。
        code = (
            exc.code
            if exc.code in {"too_long", "processed_too_large"}
            else "invalid"
        )
        raise InvalidProfileFieldError("logo", code) from exc


def replace_logo(
    session: Session,
    company: Company,
    content: bytes | None,
    *,
    storage: Storage | None = None,
) -> Company:
    """換 Logo：先結束交易再等儲存鎖，鎖內才做實際替換。

    登入檢查等守門已在請求交易裡寫過資料；SQLite 只有一把寫鎖，帶著
    寫入交易等備份的鎖，會讓全系統的寫入一起卡住（#1271）。
    """
    session.commit()
    with deletion_guard():
        return _replace_logo_locked(session, company, content, storage=storage)


def _replace_logo_locked(
    session: Session,
    company: Company,
    content: bytes | None,
    *,
    storage: Storage | None = None,
) -> Company:
    """新檔與 DB 成功後才清除舊檔；失敗則回滾並清掉未提交新檔。"""
    company_id = company.id
    lock_company_for_mutation(session, company)
    normalized = normalize_logo(content) if content is not None else None
    storage = storage or company_storage()
    operator = get_current_operator(session)
    # SQLite 先取得寫鎖，再重新讀鍵；PostgreSQL 也以相同列序列化。
    # 先鎖列並讀取最新內容，避免相同檔案重傳覆寫更新者或時間。
    old_key, old_digest = company.logo_key, company.logo_digest
    digest = (
        hashlib.sha256(normalized).hexdigest()
        if normalized is not None
        else None
    )
    if digest == old_digest:
        session.rollback()
        return company
    company.updated_by = operator.id
    new_key = None
    commit_attempted = False
    try:
        if normalized is not None:
            new_key = storage.save(BytesIO(normalized))
        company.logo_key = new_key
        company.logo_digest = (
            hashlib.sha256(normalized).hexdigest()
            if normalized is not None
            else None
        )
        record_audit_event(
            session,
            "company.report_profile_updated",
            entity_id=company.id,
            before={"logo_digest": old_digest},
            after={"logo_digest": company.logo_digest},
        )
        commit_attempted = True
        session.commit()
    except Exception:
        session.rollback()
        if new_key is not None:
            cleanup_new_files(
                session,
                storage,
                [new_key],
                commit_attempted=commit_attempted,
                lock_rows=[(Company, company_id)],
            )
        raise
    if old_key is not None:
        cleanup_unreferenced_files(
            session,
            storage,
            [old_key],
            lock_rows=[(Company, company_id)],
        )
    return company
