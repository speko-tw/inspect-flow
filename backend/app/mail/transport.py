"""SMTP 交付邊界：可能完成 DATA 後的斷線不得盲目重寄（PDP-R40）。"""

import re
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import formataddr, formatdate, make_msgid
from html import escape

from app.mail.settings import MailSettings, address
from app.mail.support_settings import DATA_TIMEOUT_SECONDS


class DeliveryError(Exception):
    """只暴露固定錯誤類別，不保存 SMTP 回覆中的地址或機密。"""

    def __init__(self, category: str, *, retryable: bool = True):
        self.category = category
        self.retryable = retryable
        super().__init__(category)


FOOTER = "Powered by SPEKO"


def new_message(
    recipient: str, subject: str, settings: MailSettings
) -> EmailMessage:
    """PDP-R42：所有用途共用的標頭（固定寄件名稱、Date、Message-ID）。"""
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((settings.sender_name, settings.sender))
    message["To"] = address(recipient)
    message["Date"] = formatdate(localtime=False)
    domain = settings.sender.rsplit("@", 1)[-1]
    message["Message-ID"] = make_msgid(domain=domain)
    if settings.reply_to:
        message["Reply-To"] = settings.reply_to
    return message


def test_message(
    recipient: str, settings: MailSettings, unit_name: str | None
) -> EmailMessage:
    """PDP-R42：文字與簡單 HTML 共用文案，部署文字必須跳脫。"""
    message = new_message(recipient, "InspectFlow 測試信", settings)
    unit = unit_name or "InspectFlow"
    footer = FOOTER
    text = f"{unit}：這是 InspectFlow 郵件設定測試信。\n\n{footer}\n"
    message.set_content(text, cte="quoted-printable")
    message.add_alternative(
        f"<p>{escape(unit)}：這是 InspectFlow 郵件設定測試信。</p>"
        f"<footer>{footer}</footer>",
        subtype="html",
        cte="quoted-printable",
    )
    return message


def send_smtp(
    message: EmailMessage,
    settings: MailSettings,
    recipient: str,
    *,
    support_report: bool = False,
) -> None:
    """只在呼叫端確定是 on 時使用；永不啟用 SMTP debug log。"""
    smtp = None
    try:
        try:
            recipient = address(recipient)
            payload = message.as_bytes(policy=SMTP)
            # 建構時提供 host，標準庫才保留驗證 TLS 所需的主機名稱。
            smtp = smtplib.SMTP(
                settings.host, settings.port, timeout=settings.timeout_seconds
            )
            smtp.ehlo_or_helo_if_needed()
            if settings.tls != "none":
                if smtp.has_extn("starttls"):
                    smtp.starttls(
                        context=ssl.create_default_context(
                            cafile=settings.ca_file or None
                        )
                    )
                    smtp.ehlo()
                elif settings.tls == "starttls-required":
                    raise DeliveryError("tls_unavailable")
            if settings.username:
                smtp.login(settings.username, settings.password)
            code, _ = smtp.mail(settings.sender)
            if code != 250:
                raise DeliveryError("sender_rejected", retryable=code < 500)
            code, _ = smtp.rcpt(recipient)
            if code not in {250, 251}:
                raise DeliveryError("recipient_rejected", retryable=code < 500)
        except DeliveryError:
            raise
        except ssl.SSLError:
            raise DeliveryError("tls_failed") from None
        except (ValueError, UnicodeError):
            raise DeliveryError("message_invalid", retryable=False) from None
        except smtplib.SMTPAuthenticationError:
            raise DeliveryError(
                "authentication_failed", retryable=False
            ) from None
        except (OSError, smtplib.SMTPException):
            raise DeliveryError("connection_failed") from None
        try:
            if support_report:
                code = _report_data(smtp, payload)
            else:
                code, _ = smtp.data(payload)
            if code != 250:
                raise DeliveryError("data_rejected", retryable=code < 500)
        except DeliveryError:
            raise
        except smtplib.SMTPDataError as error:
            raise DeliveryError(
                "data_rejected", retryable=error.smtp_code < 500
            ) from None
        except (ValueError, UnicodeError):
            raise DeliveryError("message_invalid", retryable=False) from None
        except (OSError, smtplib.SMTPException):
            raise DeliveryError("delivery_unknown", retryable=False) from None
        # DATA 已收到 250；直接關連線，避免 QUIT 失敗把成功改為重試。
    finally:
        if smtp is not None:
            try:
                smtp.close()
            except (OSError, smtplib.SMTPException, ValueError):
                # teardown 不能覆蓋已確認的 DATA 結果或原本安全錯誤。
                pass


def _report_data(smtp: smtplib.SMTP, payload: bytes) -> int:
    """SUP-R49：結尾開始傳送後才有重複交付風險；此前可安全重試。"""
    deadline = time.monotonic() + DATA_TIMEOUT_SECONDS
    completion_started = False

    def remaining() -> None:
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError()
        if smtp.sock is None:
            raise smtplib.SMTPServerDisconnected()
        smtp.sock.settimeout(seconds)

    try:
        remaining()
        code, _ = smtp.docmd("DATA")
        if code != 354:
            raise DeliveryError("data_rejected", retryable=code < 500)
        # 與 SMTP.data 相同的點跳脫；本文與結尾分送才能區分安全重試邊界。
        escaped = re.sub(rb"(?m)^\.", b"..", payload)
        if not escaped.endswith(b"\r\n"):
            escaped += b"\r\n"
        for offset in range(0, len(escaped), 64 * 1024):
            remaining()
            smtp.send(escaped[offset : offset + 64 * 1024])
        remaining()
        completion_started = True
        smtp.send(b".\r\n")
        remaining()
        code, _ = smtp.getreply()
        return code
    except (OSError, smtplib.SMTPException):
        raise DeliveryError(
            "delivery_unknown" if completion_started else "connection_failed",
            retryable=not completion_started,
        ) from None
