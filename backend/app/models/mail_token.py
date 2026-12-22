"""郵件流程的一次性 token 與限流名額（AUT-R57）。

token 明文只存在信件與使用者瀏覽器，資料庫只留雜湊；``purpose`` 區分
用途，之後的邀請（#1212）直接新增用途值即可重用，不必改表。
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampedBase, UTCDateTime

# 用途清單集中在此：CHECK、服務層與測試共用同一份，避免漏改。
TOKEN_PURPOSES = (
    "reset_password",
    "change_password",
    "verify_email",
    "change_email",
    "invitation",
)


class MailToken(TimestampedBase):
    """綁定帳號、用途與目標信箱；成功使用或撤銷後永久失效。"""

    __tablename__ = "mail_tokens"
    __table_args__ = (
        CheckConstraint(
            "purpose IN (" + ",".join(f"'{p}'" for p in TOKEN_PURPOSES) + ")",
            name="purpose",
        ),
        Index("ix_mail_tokens_user_purpose", "user_id", "purpose"),
    )

    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    purpose: Mapped[str] = mapped_column(String(30))
    # 驗證／變更信箱時綁定的信箱；使用時須與帳號當下狀態相符。
    target_email: Mapped[str | None] = mapped_column(String(254))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    consumed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class MailRateSlot(TimestampedBase):
    """固定時窗的計數列：一個 ``slot_key`` 一列，``count`` 是已用名額。

    以單一條件式 upsert 遞增，而不是「先數再寫」或每個名額一列，多程序
    併發也不會超額，SQLite 上也不會放大寫入（AUT-R57）。
    """

    __tablename__ = "mail_rate_slots"
    __table_args__ = (Index("ix_mail_rate_slots_expires", "expires_at"),)

    slot_key: Mapped[str] = mapped_column(String(200), unique=True)
    count: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
