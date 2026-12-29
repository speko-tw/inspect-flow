"""郵件流程的集中限流（AUT-R57）。

所有會寄信的端點（忘記密碼、驗證、變更 email、變更密碼）共用這裡的
門檻；門檻是正整數常數、集中一處，邊界測試直接改這裡。計數只存在
``mail_rate_slots``，不寫日誌（AUT-Q6）。
"""

import hashlib
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.db import clock
from app.models import MailRateSlot

HOUR = 3600
DAY = 86400
# 同一帳號每小時最多觸發幾封郵件（跨用途合計，含重寄與通知）。
ACCOUNT_PER_HOUR = 5
# 同一可信來源 IP 每小時最多觸發幾次公開請求。
IP_PER_HOUR = 20
# 已登入管理者可批次邀請；獨立於公開重設 IP 桶（AUT-R57）。
INVITATION_IP_PER_HOUR = 100
# 同一收件信箱每日最多收幾封（跨用途、跨帳號，防止換帳號繞過）。
RECIPIENT_PER_DAY = 10


def digest(value: str) -> str:
    """信箱可長達 254 字元，雜湊後才放得進固定長度的鍵。"""
    return hashlib.sha256(value.lower().encode()).hexdigest()


def _take(
    db: Session, scope: str, window: int, limit: int, amount: int = 1
) -> bool:
    """依固定時窗占用 ``amount`` 個名額（預設一個）；放不下回傳 False。

    一個時窗只有一列計數，以單一 ``INSERT ... ON CONFLICT DO UPDATE``
    條件式遞增：已達上限時 WHERE 不成立、沒有任何列被寫入也沒有回傳列，
    多程序併發由資料庫保證不超額；也不像「每個名額一列」那樣在被灌爆
    時放大寫入量。
    """
    if amount > limit:
        return False
    now = clock.utc_now()
    bucket = int(now.timestamp()) // window
    values = {
        "id": uuid4(),
        "created_at": now,
        "updated_at": now,
        "slot_key": f"{scope}:{bucket}",
        "count": amount,
        "expires_at": now + timedelta(seconds=window * 2),
    }
    insert = (
        postgresql_insert
        if db.get_bind().dialect.name == "postgresql"
        else sqlite_insert
    )
    statement = insert(MailRateSlot).values(**values)
    statement = statement.on_conflict_do_update(
        index_elements=[MailRateSlot.slot_key],
        set_={
            "count": MailRateSlot.count + amount,
            "updated_at": now,
        },
        where=MailRateSlot.count + amount <= limit,
    ).returning(MailRateSlot.count)
    return db.execute(statement).first() is not None


def purge_expired(db: Session) -> None:
    """順手清掉過期名額，表不會無限成長。"""
    db.execute(
        delete(MailRateSlot).where(MailRateSlot.expires_at < clock.utc_now())
    )


def allow_send(
    db: Session,
    *,
    account: object | None,
    ip: str | None,
    recipient: str | None,
    account_scope: str = "acct",
    ip_scope: str = "ip",
    ip_limit: int | None = None,
) -> bool:
    """檢查並占用本次寄信需要的所有名額；任一用完即拒絕。

    拒絕時呼叫者要照常回相同回應、不排程、不消耗 token（AUT-R58）。
    ``account_scope`` 讓不同入口各用各的帳號名額：公開的忘記密碼要用
    自己的桶，否則任何人都能灌爆受害者的帳號名額，讓他登入後的驗證、
    變更信箱與密碼被擋（AUT-R57）。
    """
    purge_expired(db)
    if ip is not None and not _take(
        db,
        f"{ip_scope}:{ip}",
        HOUR,
        IP_PER_HOUR if ip_limit is None else ip_limit,
    ):
        return False
    if account is not None and not _take(
        db, f"{account_scope}:{account}", HOUR, ACCOUNT_PER_HOUR
    ):
        return False
    if recipient is not None and not _take(
        db, f"rcpt:{digest(recipient)}", DAY, RECIPIENT_PER_DAY
    ):
        return False
    return True
