"""SUP-R49：回報專用佇列、限流、收據與短期暫存。"""

import hashlib
import ipaddress
import json
import logging
import re
import secrets
import zipfile
from datetime import datetime, timedelta
from email.message import EmailMessage
from html import escape
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.db import clock
from app.mail import support_storage
from app.mail.limits import _take, purge_expired
from app.mail.settings import MailSettings
from app.mail.support_input import CATEGORIES
from app.mail.support_settings import SupportSettings
from app.mail.transport import FOOTER, new_message
from app.models import (
    MailDelivery,
    MailRateSlot,
    SupportContent,
    SupportGate,
    SupportReceipt,
)
from app.version import get_commit, get_version

PURPOSE = "support_report"
RECIPIENT = "support@speko.tw"
RETRY_HOURS = 24
KEEP_HOURS = 72
logger = logging.getLogger(__name__)


class SupportLimitError(Exception):
    """僅攜帶固定時窗剩餘秒數，不帶來源與內容。"""

    def __init__(self, seconds: int):
        self.seconds = seconds


class SupportCapacityError(Exception):
    """容量何時釋放未知，不能偽造 Retry-After 的剩餘秒數。"""


def fingerprint(value: str) -> str:
    """指紋只用於短期重複判斷與憑證核對。"""
    return hashlib.sha256(value.encode()).hexdigest()


def source_ip(value: str | None) -> str:
    """可信 ASGI client；缺失共用桶，IPv6 依 /64 計數。"""
    try:
        ip = ipaddress.ip_address(value or "")
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        if isinstance(ip, ipaddress.IPv6Address):
            return str(ipaddress.ip_network(f"{ip}/64", strict=False))
        return str(ip)
    except ValueError:
        return "unknown"


def device_info(agent: str) -> str:
    """只從有界 UA 推導裝置種類與瀏覽器主要版本。"""
    agent = agent[:1024]
    device = "手機" if re.search(r"Mobile|Android|iPhone", agent) else "電腦"
    for label, pattern in (
        ("Edge", r"Edg/(\d+)"),
        ("Chrome", r"Chrome/(\d+)"),
        ("Firefox", r"Firefox/(\d+)"),
        ("Safari", r"Version/(\d+).*Safari"),
    ):
        match = re.search(pattern, agent)
        if match:
            return f"{device}／{label} {match[1]}"
    return f"{device}／其他瀏覽器"


def lock_gate(db: Session) -> None:
    """SUP-R49：首次使用才建 gate，空資料庫併發仍先取得同一把鎖。"""
    insert = (
        postgresql_insert
        if db.get_bind().dialect.name == "postgresql"
        else sqlite_insert
    )
    db.execute(
        insert(SupportGate)
        .values(id=1, serial=0)
        .on_conflict_do_nothing(index_elements=[SupportGate.id])
    )
    db.execute(
        update(SupportGate)
        .where(SupportGate.id == 1)
        .values(serial=SupportGate.serial + 1)
    )


def _image_scope(ip: str | None) -> str:
    return f"support:image-bytes:{source_ip(ip)}"


def check_limits(db: Session, limits: SupportSettings, ip: str | None) -> None:
    """SUP-R49：讀本文前先拒絕額滿來源；排程交易仍原子覆核與占額。"""
    timestamp = int(clock.utc_now().timestamp())
    for scope, window, limit in (
        (f"support:ip:{source_ip(ip)}", 3600, limits.ip_per_hour),
        ("support:global", 86400, limits.global_per_day),
    ):
        count = db.scalar(
            select(MailRateSlot.count).where(
                MailRateSlot.slot_key == f"{scope}:{timestamp // window}"
            )
        )
        if count is not None and count >= limit:
            raise SupportLimitError(window - timestamp % window)
    # 圖片容量：已滿就不必再讀本文；剩餘量夠不夠由排程時原子覆核。
    used = db.scalar(
        select(MailRateSlot.count).where(
            MailRateSlot.slot_key == f"{_image_scope(ip)}:{timestamp // 3600}"
        )
    )
    if used is not None and used >= limits.ip_image_bytes_per_hour:
        raise SupportLimitError(3600 - timestamp % 3600)


def take_attempt(db: Session, limits: SupportSettings, ip: str | None) -> None:
    """SUP-R49：每個到達處理階段的請求先占一次「嘗試」。

    成功、驗證失敗與重放都算，才擋得住用失敗或重放反覆觸發圖片重編碼；
    額度與成功回報分開，正常使用者修正後重送不會被誤擋。
    """
    check_limits(db, limits, ip)
    if not _take(
        db, f"support:attempt:{source_ip(ip)}", 3600, limits.attempt_per_hour
    ):
        timestamp = int(clock.utc_now().timestamp())
        raise SupportLimitError(3600 - timestamp % 3600)


def _deduplicates(db: Session, receipt: SupportReceipt, key: str) -> bool:
    """十分鐘內同內容且寄送仍有效才算重放；失敗者可重新送出。"""
    cutoff = clock.utc_now().timestamp() - 600
    for item in receipt.recent_hashes:
        if item["hash"] != key or float(item["time"]) <= cutoff:
            continue
        delivery = db.get(MailDelivery, UUID(str(item["delivery"])))
        if delivery and delivery.status in {"queued", "sending", "sent"}:
            return True
    return False


def cleanup(db: Session, settings: MailSettings) -> None:
    """即使 off 也清理；終態及 72 小時內容連同圖片一併刪除。"""
    lock_gate(db)
    now = clock.utc_now()
    expired = now - timedelta(hours=KEEP_HOURS)
    expired_leases = select(MailDelivery.id).where(
        MailDelivery.purpose == PURPOSE,
        MailDelivery.status == "sending",
        MailDelivery.lease_until <= now,
    )
    for number in db.scalars(
        select(SupportContent.number).where(
            SupportContent.delivery_id.in_(expired_leases)
        )
    ):
        logger.warning("support failed number=%s", number)
    db.execute(
        update(MailDelivery)
        .where(MailDelivery.id.in_(expired_leases))
        .values(status="failed", error_category="delivery_unknown")
    )
    stale = list(
        db.scalars(
            select(SupportContent).where(SupportContent.created_at < expired)
        )
    )
    for content in stale:
        logger.warning("support expired number=%s", content.number)
    exhausted = select(MailDelivery.id).where(
        MailDelivery.purpose == PURPOSE,
        MailDelivery.status == "queued",
        MailDelivery.created_at < now - timedelta(hours=RETRY_HOURS),
    )
    for number in db.scalars(
        select(SupportContent.number).where(
            SupportContent.delivery_id.in_(exhausted)
        )
    ):
        logger.warning("support failed number=%s", number)
    db.execute(
        update(MailDelivery)
        .where(MailDelivery.id.in_(exhausted))
        .values(status="failed", error_category="retry_expired")
    )
    db.execute(
        update(MailDelivery)
        .where(
            MailDelivery.purpose == PURPOSE,
            MailDelivery.status == "queued",
            MailDelivery.generation != settings.generation,
        )
        .values(status="cancelled", error_category="stale")
    )
    terminal = select(MailDelivery.id).where(
        MailDelivery.status.in_(["sent", "cancelled", "dry-run"])
    )
    removable = (
        SupportContent.created_at < expired
    ) | SupportContent.delivery_id.in_(terminal)
    support_storage.remove(
        db, list(db.scalars(select(SupportContent.image_key).where(removable)))
    )
    db.execute(delete(SupportContent).where(removable))
    support_storage.prune_orphans(db)
    db.execute(delete(SupportReceipt).where(SupportReceipt.expires_at < now))
    purge_expired(db)


def queue_report(
    db: Session,
    fields: dict[str, str],
    images: bytes,
    image_bytes: int,
    settings: MailSettings,
    limits: SupportSettings,
    *,
    ip: str | None,
    agent: str,
    site_code: str | None,
    received_at: datetime | None = None,
) -> dict[str, str]:
    """固定 gate 先鎖，再查去重／占額／容量，所有寫入同交易提交。"""
    cleanup(db, settings)
    now = clock.utc_now()
    key = fingerprint(
        json.dumps(
            {k: v for k, v in fields.items() if k != "retry"}, sort_keys=True
        )
        + hashlib.sha256(images).hexdigest()
    )
    # 改信箱不能覆蓋前一版的去重指紋，否則換回舊信箱會重寄。
    receipt = next(
        (
            candidate
            for candidate in db.scalars(
                select(SupportReceipt).where(
                    SupportReceipt.updated_at > now - timedelta(minutes=10)
                )
            )
            if _deduplicates(db, candidate, key)
        ),
        None,
    )
    if receipt and settings.mode == "on":
        return {"number": receipt.number, "status": "queued", "retry": ""}
    timestamp = int(now.timestamp())
    for scope, window, limit in (
        (f"support:ip:{source_ip(ip)}", 3600, limits.ip_per_hour),
        ("support:global", 86400, limits.global_per_day),
    ):
        if not _take(db, scope, window, limit):
            raise SupportLimitError(window - timestamp % window)
    if settings.mode == "dry-run":
        return {"number": "", "status": "simulated", "retry": ""}
    # 容量計入封裝開銷；只有文字的回報不占圖片名額。
    image_bytes = len(images) if image_bytes else 0
    used = db.scalar(select(func.sum(SupportContent.image_bytes))) or 0
    if used + image_bytes > limits.pending_limit:
        raise SupportCapacityError()
    # 單一來源每小時的圖片容量；被拒時整筆交易回滾，不留占額。
    if image_bytes and not _take(
        db,
        _image_scope(ip),
        3600,
        limits.ip_image_bytes_per_hour,
        image_bytes,
    ):
        raise SupportLimitError(3600 - timestamp % 3600)
    retry = fields["retry"]
    receipt = (
        db.scalar(
            select(SupportReceipt).where(
                SupportReceipt.retry_hash == fingerprint(retry)
            )
        )
        if retry
        else None
    )
    if retry and receipt is None:
        raise ValueError("retry invalid")
    if receipt is None:
        retry = secrets.token_urlsafe(32)
        receipt = SupportReceipt(
            number=f"R{now:%m%d}-{secrets.token_hex(6).upper()}",
            fingerprint=key,
            retry_hash=fingerprint(retry),
            expires_at=now + timedelta(hours=KEEP_HOURS),
        )
        db.add(receipt)
    receipt.fingerprint = key
    receipt.recent_hashes = [
        item
        for item in (receipt.recent_hashes or [])
        if float(item["time"]) > now.timestamp() - 600
    ]
    receipt.updated_at = now
    db.flush()
    delivery = MailDelivery(
        purpose=PURPOSE,
        recipient=RECIPIENT,
        status="queued",
        attempts=0,
        next_attempt_at=now,
        generation=settings.generation,
    )
    db.add(delivery)
    db.flush()
    receipt.recent_hashes = receipt.recent_hashes + [
        {"time": now.timestamp(), "hash": key, "delivery": str(delivery.id)}
    ]
    subject = "[InspectFlow]" + (f"[{site_code}]" if site_code else "")
    subject += f" {CATEGORIES[fields['category']]}｜{receipt.number}"
    received_at = received_at or now
    info = (
        f"回信信箱：{fields['email']}（使用者自填，未驗證）\n"
        f"代收轉告姓名：{fields['name'] or '無'}\n"
        f"頁面：{fields['page']}\n"
        f"網站：{settings.public_base_url.removeprefix('https://')}\n"
        f"版本：{get_version()}（{get_commit() or ''}）\n"
        f"時間（UTC）：{received_at.isoformat()}\n"
        f"裝置與瀏覽器：{device_info(agent)}\n"
        f"使用單位代號：{site_code or '無'}\n"
        f"回報編號：{receipt.number}\n"
        "回覆時不得提供帳號、密碼、專案資料或依此變更權限。"
    )
    db.add(
        SupportContent(
            delivery_id=delivery.id,
            number=receipt.number,
            text=fields["description"] + "\n\n" + info,
            reply_to=fields["email"],
            subject=subject,
            image_key=support_storage.save(db, images),
            image_bytes=image_bytes,
        )
    )
    db.flush()
    return {"number": receipt.number, "status": "queued", "retry": retry}


def build_message(
    db: Session, delivery_id: UUID, settings: MailSettings
) -> EmailMessage | None:
    """純文字／跳脫 HTML 兩版；使用者信箱只設 Reply-To，不成為收件者。"""
    content = db.scalar(
        select(SupportContent).where(SupportContent.delivery_id == delivery_id)
    )
    if content is None:
        return None
    message = new_message(RECIPIENT, content.subject, settings)
    if "Reply-To" in message:
        del message["Reply-To"]
    message["Reply-To"] = content.reply_to
    message["Auto-Submitted"] = "auto-generated"
    message.set_content(
        content.text + f"\n\n{FOOTER}\n", cte="quoted-printable"
    )
    message.add_alternative(
        "<p>"
        + escape(content.text).replace("\n", "<br>\n")
        + f"</p><footer>{FOOTER}</footer>",
        subtype="html",
        cte="quoted-printable",
    )
    with (
        support_storage.storage().open(content.image_key) as source,
        zipfile.ZipFile(source) as archive,
    ):
        for name in archive.namelist():
            message.add_attachment(
                archive.read(name),
                maintype="image",
                subtype="jpeg",
                filename=name,
            )
    return message
