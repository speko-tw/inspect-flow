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
import stat
import time
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path

from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from app.db.settings import get_database_url
from app.storage.settings import get_storage_settings

STORAGE_LOCK_ENV = "INSPECTFLOW_STORAGE_LOCK"
STORAGE_LOCK_TIMEOUT_ENV = "INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS"
LOCK_NAME = ".storage-delete.lock"
RESTORE_ACTIVE_LOCK_NAME = ".restore-active.lock"
RESTORE_JOURNAL_NAME = ".restore-in-progress.json"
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


def restore_active_lock_path(database: Path | None = None) -> Path | None:
    """回傳跨容器共用的還原活動鎖，與線上備份鎖分開。"""
    if database is None:
        url = make_url(get_database_url())
        if url.get_backend_name() == "sqlite" and url.database not in (
            None,
            "",
            ":memory:",
        ):
            database = Path(url.database)
    if database is None:
        return None
    return database.absolute().parent / RESTORE_ACTIVE_LOCK_NAME


def restore_journal_path(database: Path | None = None) -> Path | None:
    """回傳跨服務可見的還原交易記錄位置。"""
    path = restore_active_lock_path(database)
    return path.with_name(RESTORE_JOURNAL_NAME) if path else None


def _open_directory_chain(path: Path) -> int:
    """逐段以 no-follow fd 開啟目錄，避免 root 維護時跟隨替換的連結。"""
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("directory must be canonical and absolute")
    descriptor = os.open(path.anchor, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for name in path.parts[1:]:
            following = os.open(
                name,
                os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                dir_fd=descriptor,
            )
            os.close(descriptor)
            descriptor = following
        return descriptor
    except BaseException:
        os.close(descriptor)
        raise


@contextmanager
def restore_active_lock(
    *,
    exclusive: bool,
    database: Path | None = None,
    runtime_owner: tuple[int, int] | None = None,
) -> Iterator[None]:
    """持安全 fd 鎖；root 維護只調整此確切 inode 的執行身分。"""
    path = restore_active_lock_path(database)
    if path is None:
        raise ValueError("restore requires a file-backed SQLite database")
    parent = _open_directory_chain(path.parent)
    descriptor = None
    try:
        flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
        try:
            descriptor = os.open(
                path.name,
                flags | os.O_CREAT | os.O_EXCL,
                0o600,
                dir_fd=parent,
            )
            created = True
        except FileExistsError:
            descriptor = os.open(path.name, flags, dir_fd=parent)
            created = False
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("restore lock must be an unlinked regular file")
        mode = fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH
        try:
            fcntl.flock(descriptor, mode | fcntl.LOCK_NB)
        except BlockingIOError:
            raise StorageLockTimeoutError(
                "application service or restore operation is active"
            ) from None
        if runtime_owner is not None:
            try:
                os.fchmod(descriptor, 0o600)
                if (info.st_uid, info.st_gid) != runtime_owner:
                    os.fchown(descriptor, *runtime_owner)
                os.fsync(descriptor)
                os.fsync(parent)
            except BaseException:
                # 只撤銷本次新建且仍指向所持 fd 的鎖；不碰替換者或舊鎖。
                if created:
                    try:
                        current = os.stat(
                            path.name, dir_fd=parent, follow_symlinks=False
                        )
                    except FileNotFoundError:
                        current = None
                    if current and (current.st_dev, current.st_ino) == (
                        info.st_dev,
                        info.st_ino,
                    ):
                        os.unlink(path.name, dir_fd=parent)
                        os.fsync(parent)
                raise
        yield
    finally:
        if descriptor is not None:
            os.close(descriptor)
        os.close(parent)


def _guard_database_path() -> Path | None:
    """回傳啟動防護要看的 SQLite 檔（已解析符號連結與 ``..``）。

    不是檔案型 SQLite、或設定無法解析時回傳 ``None``：這些情況沒有
    可還原的資料，防護不介入。
    """
    try:
        url = make_url(get_database_url())
    except (ArgumentError, ValueError):
        return None
    if url.get_backend_name() != "sqlite" or url.database in (
        None,
        "",
        ":memory:",
    ):
        return None
    try:
        return Path(url.database).resolve()
    except (OSError, RuntimeError):
        return None


@contextmanager
def restore_start_guard(service: str) -> Iterator[None]:
    """app、migrate、initialize 啟動前檢查還原狀態（PDP-R25）。

    只有兩種情況拒絕：還原交易記錄存在（上次還原未完成），或還原
    指令持有排他鎖（還原正在進行）。其他任何無法檢查的情況（資料夾
    不存在或唯讀、鎖檔擁有者不符、硬連結快照等）只記警告，照常啟動：
    這道防護不得擋住原本能正常啟動的站台。共用鎖在整個服務執行期間
    持有，還原指令因此無法在服務執行中開始。
    """
    database = _guard_database_path()
    if database is None or not database.parent.is_dir():
        yield
        return
    journal = database.parent / RESTORE_JOURNAL_NAME

    def unfinished() -> bool:
        try:
            return os.path.lexists(journal)
        except OSError:
            return False

    refusal = (
        f"{service}: an unfinished restore requires operator recovery "
        "before this service can start; run the restore command again "
        "with --confirm"
    )
    if unfinished():
        raise RuntimeError(refusal)
    with ExitStack() as stack:
        try:
            stack.enter_context(
                restore_active_lock(exclusive=False, database=database)
            )
        except StorageLockTimeoutError:
            raise RuntimeError(
                f"{service}: a restore is running; wait for it to finish"
            ) from None
        except (OSError, ValueError) as error:
            logger.warning(
                "%s: restore guard lock unavailable, starting without it (%s)",
                service,
                type(error).__name__,
            )
        if unfinished():
            raise RuntimeError(refusal)
        yield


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
