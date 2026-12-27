"""SUP-R49：短期回報內容與不含內容的收據分開保存。"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import JSON, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampedBase, UTCDateTime


class SupportGate(Base):
    """固定單列供跨程序容量、去重及限速共用交易鎖。"""

    __tablename__ = "support_gate"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    serial: Mapped[int] = mapped_column(Integer, default=0)


class SupportReceipt(TimestampedBase):
    """短期收據只存去重指紋及重送憑證雜湊，不保存信箱與描述。"""

    __tablename__ = "support_receipts"
    number: Mapped[str] = mapped_column(String(32), unique=True)
    fingerprint: Mapped[str] = mapped_column(String(64), index=True)
    retry_hash: Mapped[str] = mapped_column(String(64))
    recent_hashes: Mapped[list[dict[str, str | float]]] = mapped_column(
        JSON, default=list
    )
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)


class SupportContent(TimestampedBase):
    """寄送完成即刪；圖片以重編碼 ZIP 存於專用 Storage，不進寄送紀錄。"""

    __tablename__ = "support_contents"
    delivery_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("mail_deliveries.id"), unique=True
    )
    number: Mapped[str] = mapped_column(String(32))
    text: Mapped[str] = mapped_column(Text)
    reply_to: Mapped[str] = mapped_column(String(254))
    subject: Mapped[str] = mapped_column(String(300))
    image_key: Mapped[UUID] = mapped_column(Uuid)
    image_bytes: Mapped[int] = mapped_column(Integer)
