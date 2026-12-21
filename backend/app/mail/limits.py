"""郵件流程的集中限流（AUT-R57）。

所有會寄信的端點（忘記密碼、驗證、變更 email、變更密碼）共用這裡的
門檻；門檻是正整數常數、集中一處，邊界測試直接改這裡。計數只存在
``mail_rate_slots``，不寫日誌（AUT-Q6）。
"""

import hashlib
from datetime import timedelta

from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import clock
from app.models import MailRateSlot

HOUR = 3600
DAY = 86400
# 同一帳號每小時最多觸發幾封郵件（跨用途合計，含重寄與通知）。
ACCOUNT_PER_HOUR = 5
# 同一可信來源 IP 每小時最多觸發幾次公開請求。
IP_PER_HOUR = 20
# 同一收件信箱每日最多收幾封（跨用途、跨帳號，防止換帳號繞過）。
RECIPIENT_PER_DAY = 10


def _digest(value: str) -> str:
    """信箱可長達 254 字元，雜湊後才放得進固定長度的鍵。"""
    return hashlib.sha256(value.lower().encode()).hexdigest()


def _take(db: Session, scope: str, window: int, limit: int) -> bool:
    """依固定時窗占用一個名額；名額用完回傳 False。

    每個名額是唯一鍵的一列，衝突即代表被占用；多程序併發時由資料庫
    保證不超額。savepoint 讓失敗的嘗試不破壞呼叫者的交易。
    """
    now = clock.utc_now()
    bucket = int(now.timestamp()) // window
    expires = now + timedelta(seconds=window * 2)
    for index in range(limit):
        try:
            with db.begin_nested():
                db.add(
                    MailRateSlot(
                        slot_key=f"{scope}:{bucket}:{index}",
                        expires_at=expires,
                    )
                )
                db.flush()
            return True
        except IntegrityError:
            continue
    return False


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
) -> bool:
    """檢查並占用本次寄信需要的所有名額；任一用完即拒絕。

    拒絕時呼叫者要照常回相同回應、不排程、不消耗 token（AUT-R58）。
    """
    purge_expired(db)
    if ip is not None and not _take(db, f"ip:{ip}", HOUR, IP_PER_HOUR):
        return False
    if account is not None and not _take(
        db, f"acct:{account}", HOUR, ACCOUNT_PER_HOUR
    ):
        return False
    if recipient is not None and not _take(
        db, f"rcpt:{_digest(recipient)}", DAY, RECIPIENT_PER_DAY
    ):
        return False
    return True
