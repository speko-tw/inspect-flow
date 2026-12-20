"""寄送紀錄只留必要欄位，禁止存信件全文與 token（PDP-R40）。"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampedBase, UTCDateTime


class MailDelivery(TimestampedBase):
    """以條件更新領取 lease；不確定的交付永不自動重寄。"""

    __tablename__ = "mail_deliveries"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','sending','sent','failed',"
            "'dry-run','cancelled')",
            name="status",
        ),
        CheckConstraint("attempts >= 0", name="attempts"),
        Index("ix_mail_deliveries_due", "status", "next_attempt_at"),
    )
    purpose: Mapped[str] = mapped_column(String(40))
    user_id: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    recipient: Mapped[str] = mapped_column(String(254))
    status: Mapped[str] = mapped_column(String(12), default="queued")
    attempts: Mapped[int] = mapped_column(default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(UTCDateTime)
    lease_until: Mapped[datetime | None] = mapped_column(UTCDateTime)
    lease_owner: Mapped[UUID | None] = mapped_column(Uuid)
    error_category: Mapped[str | None] = mapped_column(String(40))
    generation: Mapped[str] = mapped_column(String(64))
    # 固定時窗的唯一鍵讓多程序限速也由 DB 保證；CLI 不受此欄限制。
    throttle_key: Mapped[str | None] = mapped_column(String(150), unique=True)
    # 每小時固定 20 個全域名額；與每帳號唯一鍵同交易成功才占用。
    global_throttle_key: Mapped[str | None] = mapped_column(
        String(150), unique=True
    )
