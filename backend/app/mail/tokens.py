"""郵件流程共用的一次性 token（AUT-R57）。

規則集中在這裡，各流程（忘記密碼、驗證／變更 email、變更密碼，以及
之後的邀請）只決定用途與資料變更，不各自實作 token：

- 至少 256 bit 隨機值，資料庫只存 SHA-256 雜湊。
- 綁定帳號、用途與目標信箱；用途不得互用。
- 單次使用：消耗與資料變更在同一交易，以條件式 UPDATE 保證併發最多
  成功一次；交易回滾時消耗也一併回滾。
- 重寄使同帳號同用途的舊 token 失效。
"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.auth.sessions import generate_token, hash_token
from app.db import clock
from app.models import MailToken
from app.models.mail_token import TOKEN_PURPOSES

# 有效期（AUT-R57～R62）；邀請的 7 天由 #1212 使用。
TTL: dict[str, timedelta] = {
    "reset_password": timedelta(minutes=30),
    "change_password": timedelta(minutes=15),
    "verify_email": timedelta(minutes=15),
    "change_email": timedelta(minutes=15),
    "invitation": timedelta(days=7),
}
assert set(TTL) == set(TOKEN_PURPOSES)


def revoke_tokens(
    db: Session, user_id: UUID, purposes: tuple[str, ...] | None = None
) -> None:
    """撤銷帳號尚未使用的 token（重寄、停用、改信箱、改密碼時）。"""
    statement = update(MailToken).where(
        MailToken.user_id == user_id,
        MailToken.consumed_at.is_(None),
        MailToken.revoked_at.is_(None),
    )
    if purposes is not None:
        statement = statement.where(MailToken.purpose.in_(purposes))
    db.execute(
        statement.values(revoked_at=clock.utc_now()).execution_options(
            synchronize_session=False
        )
    )


def issue_token(
    db: Session,
    user_id: UUID,
    purpose: str,
    target_email: str | None = None,
) -> str:
    """簽發新 token 並回傳明文；同帳號同用途的舊 token 同時失效。

    明文只回給呼叫者組信，不寫入資料庫、日誌或回應本體（PDP-R40）。
    """
    revoke_tokens(db, user_id, (purpose,))
    raw = generate_token()
    now = clock.utc_now()
    db.add(
        MailToken(
            user_id=user_id,
            purpose=purpose,
            target_email=target_email,
            token_hash=hash_token(raw),
            expires_at=now + TTL[purpose],
        )
    )
    db.flush()
    return raw


def find_valid(db: Session, raw: str, purpose: str) -> MailToken | None:
    """回傳仍有效且用途相符的 token；其他一律 ``None``。

    不區分「不存在、過期、用過、撤銷、用途不符」，避免呼叫者洩漏差異。
    只讀取，不消耗（GET／預取不得改資料）。
    """
    if not raw or len(raw) > 200:
        return None
    token = db.scalar(
        select(MailToken).where(MailToken.token_hash == hash_token(raw))
    )
    if (
        token is None
        or token.purpose != purpose
        or token.consumed_at is not None
        or token.revoked_at is not None
        or token.expires_at <= clock.utc_now()
    ):
        return None
    return token


def consume(db: Session, token: MailToken) -> bool:
    """以條件式 UPDATE 消耗 token；回傳 False 代表已被別人用掉。

    必須與資料變更放在同一個交易，呼叫端在 False 時要中止並回滾。
    """
    now = clock.utc_now()
    consumed = db.scalar(
        update(MailToken)
        .where(
            MailToken.id == token.id,
            MailToken.consumed_at.is_(None),
            MailToken.revoked_at.is_(None),
            MailToken.expires_at > now,
        )
        .values(consumed_at=now)
        .returning(MailToken.id)
        .execution_options(synchronize_session=False)
    )
    return consumed is not None
