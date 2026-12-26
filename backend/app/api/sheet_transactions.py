"""查驗單寫入遭暫時性鎖衝突時，整筆回滾並重新守門與授權。"""

from collections.abc import Callable

from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode


def retry_sheet_write[T](db: Session, action: Callable[[], T]) -> T:
    """SHT 鎖序：死結、序列化失敗或 SQLite busy 最多重試兩次。"""
    for attempt in range(3):
        try:
            return action()
        except OperationalError as error:
            original = error.orig
            sqlite_code = getattr(original, "sqlite_errorcode", 0)
            retryable = (
                getattr(original, "sqlstate", None) in {"40001", "40P01"}
                or sqlite_code & 255 in {5, 6}
                or "database is locked" in str(original)
                or "database table is locked" in str(original)
            )
            if not retryable:
                raise
            # rollback 也會清掉請求權限快取；action 每次須重做授權與取鎖。
            db.rollback()
            if attempt == 2:
                raise APIError(ErrorCode.SERVER_BUSY, 503) from error
    raise AssertionError("unreachable")
