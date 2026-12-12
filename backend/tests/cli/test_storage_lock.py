"""DPL-AC18：儲存鎖在不同行程之間確實互斥，且行程消失時自動釋放。"""

import subprocess
import sys
import time
from pathlib import Path

import pytest

from app.api.errors import APIError
from app.services.storage_guard import deletion_guard
from app.storage.lock import (
    STORAGE_LOCK_ENV,
    STORAGE_LOCK_TIMEOUT_ENV,
    StorageLockTimeoutError,
    hold_lock,
    lock_path_for,
    lock_timeout_seconds,
    shared_deletion_lock,
)

_HOLDER = """
import sys, time
from pathlib import Path
from app.storage.lock import hold_lock
with hold_lock(Path(sys.argv[1]), exclusive=sys.argv[2] == "ex", timeout=5):
    print("held", flush=True)
    time.sleep(60)
"""


def _spawn(path: Path, mode: str) -> subprocess.Popen[str]:
    process = subprocess.Popen(
        [sys.executable, "-c", _HOLDER, str(path), mode],
        stdout=subprocess.PIPE,
        text=True,
    )
    assert process.stdout is not None
    assert process.stdout.readline().strip() == "held"
    return process


@pytest.fixture
def lock(tmp_path: Path) -> Path:
    return tmp_path / "data" / "storage.lock"


def test_dpl_ac18_exclusive_holder_in_another_process_blocks_deleters(
    lock: Path,
) -> None:
    holder = _spawn(lock, "ex")
    try:
        with pytest.raises(StorageLockTimeoutError):
            with hold_lock(lock, exclusive=False, timeout=0.2):
                pass
    finally:
        holder.kill()
        holder.wait()
    # 持有者被強制結束後鎖立即釋放，不會殘留。
    with hold_lock(lock, exclusive=False, timeout=1):
        pass


def test_dpl_ac18_shared_holders_coexist_but_block_the_backup(
    lock: Path,
) -> None:
    holder = _spawn(lock, "sh")
    try:
        with hold_lock(lock, exclusive=False, timeout=0.2):
            pass  # 多個刪檔寫入可同時進行
        with pytest.raises(StorageLockTimeoutError):
            with hold_lock(lock, exclusive=True, timeout=0.2):
                pass
    finally:
        holder.kill()
        holder.wait()
    with hold_lock(lock, exclusive=True, timeout=1):
        pass


def test_dpl_ac18_exclusive_waits_until_the_shared_holder_leaves(
    lock: Path,
) -> None:
    holder = _spawn(lock, "sh")
    started = time.monotonic()
    try:
        # 持有者 0.3 秒後被結束；備份應該在那之後才取得鎖。
        import threading

        timer = threading.Timer(0.3, holder.kill)
        timer.start()
        with hold_lock(lock, exclusive=True, timeout=5):
            assert time.monotonic() - started >= 0.25
        timer.join()
    finally:
        holder.kill()
        holder.wait()


def test_dpl_ac18_path_defaults_next_to_the_database_and_is_overridable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "data" / "inspectflow.db"
    monkeypatch.delenv(STORAGE_LOCK_ENV, raising=False)
    assert lock_path_for(database) == database.parent / ".storage-delete.lock"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{database}")
    assert lock_path_for() == database.parent / ".storage-delete.lock"
    monkeypatch.setenv(STORAGE_LOCK_ENV, str(tmp_path / "x.lock"))
    assert lock_path_for(database) == tmp_path / "x.lock"


def test_dpl_ac18_timeout_setting_is_validated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(STORAGE_LOCK_TIMEOUT_ENV, raising=False)
    assert lock_timeout_seconds() == 10
    monkeypatch.setenv(STORAGE_LOCK_TIMEOUT_ENV, "2.5")
    assert lock_timeout_seconds() == 2.5
    for bad in ("soon", "-1"):
        monkeypatch.setenv(STORAGE_LOCK_TIMEOUT_ENV, bad)
        with pytest.raises(ValueError):
            lock_timeout_seconds()


def test_dpl_ac18_unwritable_lock_location_fails_closed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """鎖檔建不起來時不放行刪檔：一致性優先，呼叫端回可重試的 503。"""
    blocker = tmp_path / "file"
    blocker.write_text("not a directory")
    monkeypatch.setenv(STORAGE_LOCK_ENV, str(blocker / "x.lock"))
    ran = []
    with pytest.raises(StorageLockTimeoutError):
        with shared_deletion_lock(timeout=0.1):
            ran.append(True)
    assert ran == []
    with pytest.raises(APIError) as raised:
        with deletion_guard():
            ran.append(True)
    assert ran == []
    assert raised.value.status_code == 503
    assert raised.value.headers == {"Retry-After": "5"}
