"""郵件行為只讀部署環境，不從公開 TOML 取值（PDP-R39）。"""

import ipaddress
import os
import re
import ssl
from dataclasses import dataclass, field
from datetime import time
from urllib.parse import urlsplit

_ADDRESS = re.compile(r'[^@\s,;<>"\\]+@[^@\s,;<>"\\]+\.[^@\s.]+')
PREFIX = "INSPECTFLOW_"


class InvalidMailSettingError(ValueError):
    """只指出錯誤欄位，不把憑證或實際值帶入日誌。"""


def address(value: str) -> str:
    """只接受單一信箱，拒絕標頭注入與收件群組。"""
    if (
        not value.isascii()
        or any(ord(char) < 32 or ord(char) == 127 for char in value)
        or len(value) > 254
        or not _ADDRESS.fullmatch(value)
    ):
        raise InvalidMailSettingError("收件／寄件地址必須是單一有效 email")
    return value


def _positive(name: str, default: int, maximum: int) -> int:
    key = PREFIX + name
    raw = os.environ.get(key, "") or str(default)
    try:
        result = int(raw)
    except ValueError:
        result = 0
    if not 1 <= result <= maximum:
        raise InvalidMailSettingError(f"{key} 必須介於 1 與 {maximum}")
    return result


def _digest_time(value: str) -> time:
    """HH:MM（臺灣時間）；範圍錯誤與格式錯誤都擋啟動（ADM-R86）。"""
    match = re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", value)
    if match is None:
        raise InvalidMailSettingError(
            f"{PREFIX}MAIL_OVERDUE_TIME 必須是 HH:MM（00:00～23:59）"
        )
    return time(int(match[1]), int(match[2]))


def _digest_weekdays(value: str) -> tuple[int, ...]:
    """逗號分隔的星期（1=週一…7=週日），去重排序後保存。"""
    try:
        days = {int(part) for part in value.split(",")}
    except ValueError:
        days = set()
    if not days or not days <= set(range(1, 8)):
        raise InvalidMailSettingError(
            f"{PREFIX}MAIL_OVERDUE_WEEKDAYS 必須是 1～7 的逗號清單"
        )
    return tuple(sorted(days))


@dataclass(frozen=True)
class MailSettings:
    """啟動時驗證的設定；repr 刻意隱藏所有連線識別資訊。"""

    mode: str = "off"
    host: str = field(default="", repr=False)
    port: int = 25
    tls: str = "starttls-required"
    ca_file: str = field(default="", repr=False)
    username: str = field(default="", repr=False)
    password: str = field(default="", repr=False)
    sender: str = field(default="", repr=False)
    sender_name: str = "InspectFlow 查核系統"
    reply_to: str = field(default="", repr=False)
    public_base_url: str = field(default="", repr=False)
    generation: str = "initial"
    attempts: int = 3
    retry_seconds: int = 60
    max_age_seconds: int = 900
    timeout_seconds: int = 10
    test_interval_seconds: int = 60
    # ADM-R86：逾期彙整每日寄送時刻（臺灣時間）與寄送星期（1=週一）。
    overdue_time: time = time(8, 0)
    overdue_weekdays: tuple[int, ...] = (1, 2, 3, 4, 5)


def get_mail_settings() -> MailSettings:
    """非法值一律擋啟動；dry-run 不要求可用 SMTP（PDP-R39）。"""

    def env(name: str, default: str = "") -> str:
        return os.environ.get(PREFIX + name, default)

    mode = env("MAIL_MODE", "off") or "off"
    if mode not in {"off", "dry-run", "on"}:
        raise InvalidMailSettingError(
            "INSPECTFLOW_MAIL_MODE 必須為 off/dry-run/on"
        )
    environment = env("MAIL_ENVIRONMENT", "production") or "production"
    if environment not in {"production", "demo", "rehearsal", "test"}:
        raise InvalidMailSettingError("INSPECTFLOW_MAIL_ENVIRONMENT 不合法")
    if environment != "production":
        mode = "dry-run"
    tls = env("SMTP_TLS_MODE", "starttls-required") or "starttls-required"
    if tls not in {"starttls-required", "starttls-opportunistic", "none"}:
        raise InvalidMailSettingError("INSPECTFLOW_SMTP_TLS_MODE 不合法")
    base = env("PUBLIC_BASE_URL").rstrip("/")
    try:
        parsed = urlsplit(base)
        valid_url = (
            parsed.scheme == "https"
            and parsed.hostname
            and parsed.port != 0
            and not parsed.username
            and not parsed.password
            and not parsed.query
            and not parsed.fragment
            and "?" not in base
            and "#" not in base
            and not re.search(r"[\s\\\x00-\x1f\x7f]", base)
        )
    except ValueError:
        valid_url = False
    if (base or mode != "off") and not valid_url:
        raise InvalidMailSettingError(
            "INSPECTFLOW_PUBLIC_BASE_URL 必須為可信 HTTPS 網址"
        )
    sender, reply = env("SMTP_FROM_ADDRESS"), env("SMTP_REPLY_TO")
    for key, value in (
        ("SMTP_FROM_ADDRESS", sender),
        ("SMTP_REPLY_TO", reply),
    ):
        if value:
            try:
                address(value)
            except InvalidMailSettingError:
                raise InvalidMailSettingError(
                    f"{PREFIX}{key} 必須是單一 email"
                ) from None
    host = env("SMTP_HOST")
    if host:
        try:
            ipaddress.ip_address(host)
        except ValueError:
            labels = host.rstrip(".").split(".")
            if len(host) > 253 or any(
                not re.fullmatch(
                    r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label
                )
                for label in labels
            ):
                raise InvalidMailSettingError(
                    "INSPECTFLOW_SMTP_HOST 必須是有效主機名稱或 IP"
                ) from None
    ca_file = env("SMTP_CA_FILE")
    if ca_file:
        try:
            ssl.create_default_context(cafile=ca_file)
        except (OSError, ValueError):
            raise InvalidMailSettingError(
                "INSPECTFLOW_SMTP_CA_FILE 必須是可讀的 PEM CA 檔"
            ) from None
    username, password = env("SMTP_USERNAME"), env("SMTP_PASSWORD")
    if bool(username) != bool(password):
        raise InvalidMailSettingError(
            "SMTP_USERNAME 與 SMTP_PASSWORD 必須同時設定或留空"
        )
    if username and tls != "starttls-required":
        raise InvalidMailSettingError(
            "SMTP 帳密驗證必須使用 starttls-required"
        )
    name = (
        env("SMTP_FROM_NAME", "InspectFlow 查核系統") or "InspectFlow 查核系統"
    )
    if name != "InspectFlow 查核系統":
        raise InvalidMailSettingError(
            "INSPECTFLOW_SMTP_FROM_NAME 必須維持部署白名單名稱"
        )
    if mode == "on" and (not host or not sender):
        raise InvalidMailSettingError(
            "on 必須設定 INSPECTFLOW_SMTP_HOST 與 SMTP_FROM_ADDRESS"
        )
    generation = env("MAIL_GENERATION", "initial") or "initial"
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", generation):
        raise InvalidMailSettingError(
            "INSPECTFLOW_MAIL_GENERATION 必須為 1 至 64 個英數或 _-"
        )
    return MailSettings(
        mode=mode,
        host=host,
        ca_file=ca_file,
        port=_positive("SMTP_PORT", 25, 65535),
        tls=tls,
        username=username,
        password=password,
        sender=sender,
        sender_name=name,
        reply_to=reply,
        public_base_url=base,
        generation=generation,
        attempts=_positive("MAIL_MAX_ATTEMPTS", 3, 10),
        retry_seconds=_positive("MAIL_RETRY_SECONDS", 60, 3600),
        max_age_seconds=_positive("MAIL_MAX_AGE_SECONDS", 900, 86400),
        timeout_seconds=_positive("SMTP_TIMEOUT_SECONDS", 10, 60),
        test_interval_seconds=_positive(
            "MAIL_TEST_INTERVAL_SECONDS", 60, 86400
        ),
        overdue_time=_digest_time(
            env("MAIL_OVERDUE_TIME", "08:00") or "08:00"
        ),
        overdue_weekdays=_digest_weekdays(
            env("MAIL_OVERDUE_WEEKDAYS", "1,2,3,4,5") or "1,2,3,4,5"
        ),
    )
