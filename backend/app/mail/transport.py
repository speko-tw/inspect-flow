"""SMTP 交付邊界：DATA 後斷線視為不確定，禁止自動重寄（PDP-R40）。"""

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from html import escape

from app.mail.settings import MailSettings


class DeliveryError(Exception):
    """只暴露固定錯誤類別，不保存 SMTP 回覆中的地址或機密。"""

    def __init__(self, category: str, *, retryable: bool = True):
        self.category = category
        self.retryable = retryable
        super().__init__(category)


def test_message(
    recipient: str, settings: MailSettings, unit_name: str | None
) -> EmailMessage:
    """PDP-R42：文字與簡單 HTML 共用文案，部署文字必須跳脫。"""
    message = EmailMessage()
    message["Subject"] = "InspectFlow 測試信"
    message["From"] = formataddr((settings.sender_name, settings.sender))
    message["To"] = recipient
    if settings.reply_to:
        message["Reply-To"] = settings.reply_to
    unit = unit_name or "InspectFlow"
    footer = "Powered by SPEKO"
    text = f"{unit}：這是 InspectFlow 郵件設定測試信。\n\n{footer}\n"
    message.set_content(text)
    message.add_alternative(
        f"<p>{escape(unit)}：這是 InspectFlow 郵件設定測試信。</p>"
        f"<footer>{footer}</footer>",
        subtype="html",
    )
    return message


def send_smtp(message: EmailMessage, settings: MailSettings) -> None:
    """只在呼叫端確定是 on 時使用；永不啟用 SMTP debug log。"""
    smtp = None
    try:
        try:
            # 建構時提供 host，標準庫才保留驗證 TLS 所需的主機名稱。
            smtp = smtplib.SMTP(
                settings.host, settings.port, timeout=settings.timeout_seconds
            )
            smtp.ehlo_or_helo_if_needed()
            if settings.tls != "none":
                if smtp.has_extn("starttls"):
                    smtp.starttls(context=ssl.create_default_context())
                    smtp.ehlo()
                elif settings.tls == "starttls-required":
                    raise DeliveryError("tls_unavailable")
            if settings.username:
                smtp.login(settings.username, settings.password)
            code, _ = smtp.mail(settings.sender)
            if code != 250:
                raise DeliveryError("sender_rejected", retryable=code < 500)
            code, _ = smtp.rcpt(str(message["To"]))
            if code not in {250, 251}:
                raise DeliveryError("recipient_rejected", retryable=code < 500)
        except DeliveryError:
            raise
        except ssl.SSLError:
            raise DeliveryError("tls_failed") from None
        except smtplib.SMTPAuthenticationError:
            raise DeliveryError(
                "authentication_failed", retryable=False
            ) from None
        except (OSError, smtplib.SMTPException):
            raise DeliveryError("connection_failed") from None
        try:
            code, _ = smtp.data(message.as_bytes())
            if code != 250:
                raise DeliveryError("data_rejected", retryable=code < 500)
        except DeliveryError:
            raise
        except (OSError, smtplib.SMTPException):
            raise DeliveryError("delivery_unknown", retryable=False) from None
        # DATA 已收到 250；QUIT 的斷線不會把成功改為重試。
    finally:
        if smtp is not None:
            smtp.close()
