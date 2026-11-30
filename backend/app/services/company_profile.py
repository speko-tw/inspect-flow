"""DOM-R80～R82：公司報告資料與 Logo 的驗證、稽核及儲存。"""

import hashlib
import logging
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Company
from app.models.company import PROFILE_LIMITS as PROFILE_LIMITS
from app.models.company import (
    InvalidProfileFieldError,
    normalize_profile_field,
)
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator
from app.storage import LocalStorage, Storage, get_storage_settings

LOGO_MAX_BYTES = 2 * 1024 * 1024
LOGO_MAX_PIXELS = 4_000_000
logger = logging.getLogger(__name__)


def company_storage() -> Storage:
    """與照片使用同一根目錄與 UUID 介面，納入配對備份範圍。"""
    return LocalStorage(get_storage_settings().root)


def update_profile(
    session: Session, company: Company, values: dict[str, str | None]
) -> Company:
    """先驗證所有欄位，再更新；清空與省略欄位的語意分開。"""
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
    """解碼檢查實際格式與像素；重編 PNG 去除 metadata 與附加內容。"""
    if not content or len(content) > LOGO_MAX_BYTES:
        raise InvalidProfileFieldError("logo", "too_long")
    try:
        with Image.open(
            BytesIO(content), formats=["PNG", "JPEG", "WEBP"]
        ) as image:
            if (
                image.format not in {"PNG", "JPEG", "WEBP", "MPO"}
                or image.width * image.height > LOGO_MAX_PIXELS
                or (
                    getattr(image, "n_frames", 1) != 1
                    and image.format != "MPO"
                )
            ):
                raise InvalidProfileFieldError("logo")
            # JPEG 解碼器讀取 MPO 中作為主影像的第一張 JPEG。
            image = ImageOps.exif_transpose(image)
            image.load()
            output = BytesIO()
            normalized_image = image.convert("RGBA")
            normalized_image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            normalized_image.info.clear()
            normalized_image.save(output, format="PNG")
            normalized = output.getvalue()
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
    ) as exc:
        raise InvalidProfileFieldError("logo") from exc
    if len(normalized) > LOGO_MAX_BYTES:
        raise InvalidProfileFieldError("logo", "processed_too_large")
    return normalized


def replace_logo(
    session: Session,
    company: Company,
    content: bytes | None,
    *,
    storage: Storage | None = None,
) -> Company:
    """新檔與 DB 成功後才清除舊檔；失敗則回滾並清掉未提交新檔。"""
    normalized = normalize_logo(content) if content is not None else None
    storage = storage or company_storage()
    operator = get_current_operator(session)
    # SQLite 先取得寫鎖，再重新讀鍵；PostgreSQL 也以相同列序列化。
    # 先鎖列並讀取最新內容，避免相同檔案重傳覆寫更新者或時間。
    session.execute(
        update(Company)
        .where(Company.id == company.id)
        .values(updated_by=Company.updated_by)
    )
    session.refresh(company)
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
        session.commit()
    except Exception:
        session.rollback()
        if new_key is not None:
            storage.delete(new_key)
        raise
    if old_key is not None:
        try:
            storage.delete(old_key)
        except OSError:
            # DB 已指向完整新檔；清理失敗留給共用唯讀孤兒盤點處理。
            logger.warning("Company logo cleanup failed: %s", company.id)
    return company
