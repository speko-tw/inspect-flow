"""逾期彙整信的偏好與每日防重寄柵欄（DOM-R98、ADM-R86、PDP-R41）。

三張表都不存信件全文、token 或密碼；個人偏好另表保存，避免改動
``User`` 的欄位與其驗證（email 驗證欄位由 #1210 承接）。
"""

from datetime import date
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    String,
    Uuid,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampedBase


class MailNotificationSettings(TimestampedBase):
    """Admin 全站逾期信開關單例（DOM-R98）。

    ``singleton`` 固定為 true 並唯一，資料庫層就只容得下一列；部署
    migration 建立這一列，預設開啟。
    """

    __tablename__ = "mail_notification_settings"
    __table_args__ = (CheckConstraint("singleton IS TRUE", name="singleton"),)
    singleton: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        unique=True,
        default=True,
        server_default=true(),
    )
    overdue_email_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    updated_by: Mapped[UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )


class UserMailPreference(TimestampedBase):
    """本人的逾期信開關；沒有列代表預設允許（DOM-R98）。"""

    __tablename__ = "user_mail_preferences"
    user_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    overdue_email_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )


class MailGenerationFence(TimestampedBase):
    """每個寄送世代的當日彙整防重寄柵欄（PDP-R41）。

    世代第一次出現時記下當日；彙整只寄比柵欄日期晚的臺灣日期。還原
    備份後部署端更換世代，還原資料裡沒有新世代的柵欄，因此會建立新的
    柵欄而略過當日，確保無法重建「當日已寄」狀態時仍至多一封。
    """

    __tablename__ = "mail_generation_fences"
    generation: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True
    )
    fence_date: Mapped[date] = mapped_column(Date, nullable=False)
