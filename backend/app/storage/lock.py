"""儲存區刪檔與線上備份的互斥鎖（DPL-R13、DPL-R17）。

資料庫快照與照片複製之間，不能有「資料庫仍引用的檔案被刪掉」。會刪除
已提交資料庫仍可能引用之檔案的寫入（內業編修、更正取代、Logo 更換）
持**共用鎖**，從動手前到交易結束後才釋放；線上備份從快照到照片複製
完成持**排他鎖**。新上傳不刪舊檔，不取這把鎖，也不受備份影響。

用 ``flock(2)``：app 與備份指令放在同一個資料 volume 的鎖檔上互斥，
容器之間只要掛同一個本機磁碟就有效（網路檔案系統不保證，部署文件已
要求資料放本機磁碟）。行程結束時由作業系統釋放，不會因當機殘留。
"""

import fcntl
import logging
import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from sqlalchemy.engine import make_url

from app.db.settings import get_database_url
from app.storage.settings import get_storage_settings

STORAGE_LOCK_ENV = "INSPECTFLOW_STORAGE_LOCK"
STORAGE_LOCK_TIMEOUT_ENV = "INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS"
LOCK_NAME = ".storage-delete.lock"
DEFAULT_TIMEOUT_SECONDS = 10.0
_POLL_SECONDS = 0.05

logger = logging.getLogger(__name__)


class StorageLockTimeoutError(Exception):
    """取不到儲存鎖（逾時，或鎖檔無法建立）；呼叫端應回可重試的錯誤，
    且不得動任何檔案。"""


def lock_path_for(database: Path | None = None) -> Path:
    """決定鎖檔位置：環境變數優先，否則放在資料庫檔旁（資料 volume）。

    鎖檔不放在照片目錄，避免被盤點成非預期項目。
    """
    override = os.environ.get(STORAGE_LOCK_ENV, "").strip()
    if override:
        return Path(override)
    if database is None:
        url = make_url(get_database_url())
        if url.get_backend_name() == "sqlite" and url.database not in (
            None,
            "",
            ":memory:",
        ):
            database = Path(url.database)
    if database is not None:
        return database.resolve().parent / LOCK_NAME
    return get_storage_settings().root.resolve().parent / LOCK_NAME


def lock_timeout_seconds() -> float:
    """刪檔端等鎖的上限秒數；設定錯誤時直接拒絕，不默默改用預設。"""
    raw = os.environ.get(STORAGE_LOCK_TIMEOUT_ENV, "").strip()
    if not raw:
        return DEFAULT_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError:
        raise ValueError(
            f"{STORAGE_LOCK_TIMEOUT_ENV} must be a number"
        ) from None
    if value < 0:
        raise ValueError(f"{STORAGE_LOCK_TIMEOUT_ENV} must be >= 0")
    return value


@contextmanager
def hold_lock(
    path: Path, *, exclusive: bool, timeout: float
) -> Iterator[None]:
    """取得 ``path`` 上的 flock，逾時丟 ``StorageLockTimeoutError``。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    mode = (fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH) | fcntl.LOCK_NB
    deadline = time.monotonic() + timeout
    try:
        while True:
            try:
                fcntl.flock(descriptor, mode)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise StorageLockTimeoutError(str(path)) from None
                time.sleep(_POLL_SECONDS)
        try:
            yield
        finally:
            fcntl.flock(descriptor, fcntl.LOCK_UN)
    finally:
        os.close(descriptor)


@contextmanager
def shared_deletion_lock(timeout: float | None = None) -> Iterator[None]:
    """會刪除已提交資料可能引用之檔案的寫入，在整個交易外層持有。

    鎖檔無法建立（例如資料目錄唯讀）時 **fail-closed**：同樣丟
    ``StorageLockTimeoutError``（呼叫端回可重試的 503、不動任何檔案）。
    一致性優先：沒有鎖就無法保證備份不會與刪檔交錯。
    """
    path = lock_path_for()
    limit = lock_timeout_seconds() if timeout is None else timeout
    try:
        guard = hold_lock(path, exclusive=False, timeout=limit)
        guard.__enter__()
    except OSError:
        logger.error("storage lock unavailable, refusing the write: %s", path)
        raise StorageLockTimeoutError(str(path)) from None
    try:
        yield
    finally:
        guard.__exit__(None, None, None)
