"""會刪檔的寫入共用的儲存鎖外層（DPL-R17）。"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import wraps
from typing import Any

from app.api.errors import APIError, ErrorCode
from app.storage.lock import StorageLockTimeoutError, shared_deletion_lock

_RETRY_AFTER_SECONDS = "5"


def storage_busy_error() -> APIError:
    """備份持有儲存鎖時回給呼叫端的可重試 503。"""
    return APIError(
        ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
        503,
        headers={"Retry-After": _RETRY_AFTER_SECONDS},
    )


@contextmanager
def deletion_guard() -> Iterator[None]:
    """線上備份進行中時，刪檔端等鎖；逾時回可重試的 503，不動任何檔案。"""
    try:
        with shared_deletion_lock():
            yield
    except StorageLockTimeoutError:
        raise storage_busy_error() from None


def guarded[F: Callable[..., Any]](function: F) -> F:
    """讓整個服務函式在儲存鎖內執行：取鎖在任何檔案或資料動作之前，
    釋放在交易提交或回滾之後。"""

    @wraps(function)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        with deletion_guard():
            return function(*args, **kwargs)

    return wrapper  # type: ignore[return-value]
