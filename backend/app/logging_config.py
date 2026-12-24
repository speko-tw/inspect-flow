"""應用程式共用 stdout 日誌；不改 uvicorn 或第三方套件的層級。"""

import json
import logging
import sys
from datetime import UTC, datetime
from ipaddress import ip_address

from starlette.requests import Request

from app.logging_utils import safe_exception_details


def request_source_ip(request: Request) -> str | None:
    """沿用 uvicorn 已套用可信代理規則的 client，不自行相信標頭。"""
    if request.client is None:
        return None
    try:
        return str(ip_address(request.client.host))
    except ValueError:
        return None


class ApplicationFormatter(logging.Formatter):
    """只輸出固定結構欄位，不傾倒 extra 或例外中的個資與憑證。"""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.fromtimestamp(
                record.created, UTC
            ).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.name == "app.auth":
            for key in ("event", "user_id", "reason", "source_ip"):
                payload[key] = getattr(record, key, None)
        if record.exc_info and record.exc_info[1] is not None:
            exception_type, frames = safe_exception_details(record.exc_info[1])
            payload["exception_type"] = exception_type
            payload["traceback"] = frames
        return json.dumps(payload, ensure_ascii=False)


def configure_application_logging() -> None:
    """固定 app 家族 INFO、單一 stdout handler，重建 app 不重複掛載。"""
    logger = logging.getLogger("app")
    logger.setLevel(logging.INFO)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(ApplicationFormatter())
    logger.handlers = [handler]
    # uvicorn 自有 handler 不在 app 的祖先上；保留 root 的監測接點。
    logger.propagate = True
