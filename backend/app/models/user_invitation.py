"""帳號邀請紀錄（DOM-R97、AUT-R62）。

邀請本身（誰、寄給哪個信箱、是否仍有效）與一次性 token 分開存放：
token 在 worker 實際寄出時才簽發，重寄會換新；邀請列則在管理者建帳
或重寄的當下就存在，讓清單能顯示「待接受邀請」而不必依賴 token。
明文連結與 token 都不存在這裡（AUT-R57）。
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampedBase, UTCDateTime

INVITATION_STATES = ("active", "accepted", "revoked")


class UserInvitation(TimestampedBase):
    """每個帳號同時最多一筆 ``active``；接受或撤銷後永久定案。"""

    __tablename__ = "user_invitations"
    __table_args__ = (
        CheckConstraint(
            "state IN (" + ",".join(f"'{s}'" for s in INVITATION_STATES) + ")",
            name="state",
        ),
        # 併發建立／重寄時，資料庫保證同帳號只有一筆有效邀請。
        Index(
            "uq_user_invitations_active",
            "user_id",
            unique=True,
            sqlite_where=text("state = 'active'"),
            postgresql_where=text("state = 'active'"),
        ),
    )

    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # 建立時的信箱；信箱被更正後這筆邀請即失效，改開新的一筆。
    target_email: Mapped[str] = mapped_column(String(254))
    state: Mapped[str] = mapped_column(
        String(10), default="active", server_default="active"
    )
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
