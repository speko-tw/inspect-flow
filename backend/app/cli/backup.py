"""不停機線上備份（DPL-R13）：資料庫一致快照＋照片＋manifest。

在 backend 執行 ``uv run --locked python -m app.cli.backup --output DIR``；
容器內（備份目錄須是 app 服務可寫的掛載，見 docs/deployment）：

    docker compose exec -T app python -m app.cli.backup --output /backups

一致性取捨（#947）：照片不只新增——內業編修、更正取代與 Logo 更換會
建立新檔、換掉儲存鍵並**刪除舊檔**（內業編修與更正取代是「先刪舊檔、
後提交資料庫」）。因此備份與這些刪檔寫入以 ``flock`` 互斥（鎖檔在資料
volume，見 ``app.storage.lock``）：

1. 先取得**排他**儲存鎖，等進行中的刪檔寫入提交完畢；之後想刪檔的
   寫入會等鎖（逾時回可重試的 503），不會動任何檔案。
2. 持鎖期間用 SQLite online backup API（分段複製、每段檢查時限；來源被
   改動時 API 會自動重來，結果仍是單一時間點）取得資料庫
   快照，再複製照片，最後驗證備份，全部做完才放鎖。
3. 新上傳不刪舊檔、不取這把鎖，備份期間照常進行：快照之後新上傳的
   檔案會被一併複製，但不在快照裡，報告中是「孤兒檔」警告，不是錯誤。
4. 驗證「快照引用的每個檔案都在備份裡且大小、雜湊相符」；缺任何一個
   即視為不完整（結束碼 4）。
5. manifest 必須記錄 app image 名稱與 sha256 digest（``--image``、
   ``--image-digest`` 或同名環境變數）；缺 digest 不備份（結束碼 2），
   因為備份只能還原到相同 image。

照片檔以 UUID 命名且寫入後不再變動，因此與上一份備份大小相同的檔案
改用硬連結，不重複佔用空間；重用前會實際讀取舊檔、與來源雜湊比對，
不符（舊備份被損毀）就從來源重新複製。用 ``--full`` 強制整份重新複製。

結束碼：0 成功；1 執行失敗；2 參數或環境錯誤；3 已有升級／還原／備份
持有維運鎖，或進行中的刪檔寫入遲遲未結束；4 備份已寫出但驗證不完整；
5 超過時限。
"""

import argparse
import fcntl
import json
import os
import re
import shutil
import sys
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from typing import Any

from app.cli.integrity_report import build_report, expected_hashes
from app.cli.ops_common import (
    BACKUP_DATABASE,
    BACKUP_UPLOADS,
    DB_ERRORS,
    MANIFEST_KIND,
    MANIFEST_NAME,
    MANIFEST_SCHEMA,
    OpsError,
    alembic_heads,
    env_path,
    human_bytes,
    is_within,
    iso_utc,
    open_readonly,
    open_writable,
    resolve_database_path,
    resolve_uploads_root,
    sha256_file,
    utc_now,
)
from app.storage.lock import (
    StorageLockTimeoutError,
    hold_lock,
    lock_path_for,
)
from app.version import get_commit, get_version

DEFAULT_KEEP = 14
DEFAULT_STORAGE_LOCK_TIMEOUT = 60.0
DEFAULT_TIMEOUT_SECONDS = 3600
SUMS_NAME = "SHA256SUMS"
_PREFIX = "inspectflow-backup-"
# 只有這個格式的目錄才會被輪替刪除；-keep（升級前備份）與
# -incomplete（驗證不完整）永遠不會被自動清除。
_ROTATING = re.compile(r"^inspectflow-backup-\d{8}T\d{6}Z$")
_FINISHED = re.compile(r"^inspectflow-backup-\d{8}T\d{6}Z(-keep)?$")
_DIGEST = re.compile(r"^(sha256:)?[0-9a-f]{64}$")
_STALE_PART = re.compile(r"^\.inspectflow-backup-.*\.part$")
_UUID_NAME = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)
_CHUNK = 1024 * 1024
# 每段複製的分頁數；整份資料庫通常只有幾千頁，段數不多。
_SNAPSHOT_PAGES = 128


def _monotonic() -> float:
    """整體時限用的時鐘；獨立成函式讓測試可以快轉。"""
    return time.monotonic()


class Deadline:
    """整體時限（``--timeout``）：從 ``run_backup`` 開始就計，涵蓋等鎖、
    快照、複製、驗證與寫 manifest，到輪替之前。``seconds`` 為 0 表示不限。"""

    def __init__(self, seconds: float) -> None:
        self._at = _monotonic() + seconds if seconds > 0 else None

    def remaining(self) -> float | None:
        """剩餘秒數；不限時回 ``None``。"""
        return None if self._at is None else self._at - _monotonic()

    def expired(self) -> bool:
        """是否已超過時限。"""
        left = self.remaining()
        return left is not None and left <= 0

    def check(self) -> None:
        """超過時限就丟 ``BackupTimeoutError``。"""
        if self.expired():
            raise BackupTimeoutError("backup exceeded the time limit")

    def wait_limit(self, wanted: float) -> float:
        """等鎖的上限：``wanted`` 與剩餘時限取小者。"""
        left = self.remaining()
        return wanted if left is None else max(0.0, min(wanted, left))


class LockBusyError(OpsError):
    """維運鎖已被升級、還原或另一個備份持有。"""


class BackupTimeoutError(OpsError):
    """超過 ``--timeout`` 設定的時限。"""


class BackupIncompleteError(OpsError):
    """備份已寫出，但驗證發現快照引用的檔案缺漏或資料損壞。"""

    def __init__(self, message: str, path: Path) -> None:
        super().__init__(message)
        self.path = path


@dataclass(frozen=True)
class BackupOptions:
    """一次備份的設定；``lock_file`` 預設在輸出目錄內，``storage_lock``
    預設在資料庫檔旁（與 app 的刪檔寫入共用，見 ``app.storage.lock``）。"""

    database: Path
    uploads: Path
    output: Path
    lock_file: Path
    # 備份只能還原到相同 image，所以名稱與 digest 都是必填（DPL-R13）。
    image: str
    image_digest: str
    storage_lock: Path | None = None
    storage_lock_timeout: float = DEFAULT_STORAGE_LOCK_TIMEOUT
    keep: int = DEFAULT_KEEP
    lock_timeout: float = 0
    timeout: float = DEFAULT_TIMEOUT_SECONDS
    full: bool = False
    keep_forever: bool = False


@contextmanager
def maintenance_lock(
    path: Path, timeout: float, deadline: Deadline
) -> Iterator[None]:
    """取得升級／還原／備份共用的排他檔案鎖。

    用 ``flock(2)``，部署端的腳本可用 ``flock -x <鎖檔> <指令>`` 與它互斥。
    鎖在行程結束時由作業系統釋放，不會因當機殘留。
    """
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    give_up = time.monotonic() + deadline.wait_limit(timeout)
    while True:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            if time.monotonic() >= give_up:
                os.close(descriptor)
                # 等鎖的時間被整體時限截斷時，算逾時而不是「忙碌」。
                deadline.check()
                raise LockBusyError(
                    f"maintenance lock is held by another process: {path}"
                ) from None
            time.sleep(min(0.5, max(0.01, give_up - time.monotonic())))
    try:
        os.ftruncate(descriptor, 0)
        os.write(descriptor, f"backup pid={os.getpid()}\n".encode())
        yield
    finally:
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        os.close(descriptor)


@contextmanager
def _exclusive_storage(
    options: BackupOptions, deadline: Deadline
) -> Iterator[None]:
    """取得與刪檔寫入互斥的儲存鎖；逾時視為「忙碌」（結束碼 3）。"""
    path = options.storage_lock or lock_path_for(options.database)
    try:
        with hold_lock(
            path,
            exclusive=True,
            timeout=deadline.wait_limit(options.storage_lock_timeout),
        ):
            yield
    except StorageLockTimeoutError:
        deadline.check()
        raise LockBusyError(
            "storage lock is held by a file deletion still in progress: "
            f"{path}"
        ) from None


def normalize_digest(value: str) -> str:
    """接受 ``sha256:<64 位十六進位>`` 或純雜湊，統一成前者。"""
    text = value.strip().lower()
    if not _DIGEST.match(text):
        raise OpsError("image digest must be sha256:<64 hex digits>")
    return text if text.startswith("sha256:") else f"sha256:{text}"


def assert_safe_output(output: Path, uploads: Path) -> None:
    """備份不得寫進照片目錄、repo 工作樹或靜態檔公開路徑。"""
    if is_within(output, uploads):
        raise OpsError(f"backup output must not be inside uploads: {output}")
    static = env_path("INSPECTFLOW_STATIC_DIR")
    if static and is_within(output, Path(static)):
        raise OpsError(f"backup output must not be a public path: {output}")
    for parent in (output, *output.parents):
        if (parent / ".git").exists():
            raise OpsError(
                f"backup output must not be inside a git work tree: {output}"
            )


def _fsync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _snapshot_database(source: Path, target: Path, deadline: Deadline) -> None:
    """用 online backup API 取得一致快照，分段複製並在每段檢查時限。

    分段之間若來源被其他連線改動，API 會自動從頭重來，最後得到的仍是
    單一時間點的一致快照；時限讓「一直被改動而重來」不會卡住備份。
    複本改成 DELETE 日誌模式，讓它是自足的單一檔案，之後可直接唯讀開啟。
    """

    def progress(status: int, remaining: int, total: int) -> None:
        deadline.check()

    reader = open_readonly(source)
    try:
        writer = open_writable(target)
        try:
            reader.driver_connection.backup(
                writer.driver_connection,
                pages=_SNAPSHOT_PAGES,
                progress=progress,
                sleep=0.05,
            )
            # db-dependency: sqlite
            writer.execute("PRAGMA journal_mode=DELETE")
        finally:
            writer.close()
    finally:
        reader.close()
    os.chmod(target, 0o600)
    descriptor = os.open(target, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _copy_stable(
    source: Path, target: Path, deadline: Deadline
) -> tuple[int, str] | None:
    """複製並同時算雜湊；來源在複製期間變動則重試一次後放棄。

    回傳 ``None`` 代表來源消失（例如失敗交易回滾刪檔）或持續變動；
    這類檔案不會被快照引用，略過即可。
    """
    for _attempt in range(2):
        try:
            descriptor = os.open(source, os.O_RDONLY | os.O_NOFOLLOW)
        except FileNotFoundError:
            return None
        with os.fdopen(descriptor, "rb") as reader:
            before = os.fstat(reader.fileno())
            digest = sha256()
            copied = 0
            out = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(out, "wb") as writer:
                while True:
                    deadline.check()  # 每塊都檢查，大檔也能中途中止
                    chunk = reader.read(_CHUNK)
                    if not chunk:
                        break
                    writer.write(chunk)
                    digest.update(chunk)
                    copied += len(chunk)
                writer.flush()
                os.fsync(writer.fileno())
            after = os.fstat(reader.fileno())
        if (
            copied == before.st_size == after.st_size
            and before.st_mtime_ns == after.st_mtime_ns
        ):
            return copied, digest.hexdigest()
        target.unlink(missing_ok=True)
    return None


def _finished_backups(output: Path) -> list[Path]:
    """依時間由舊到新列出已完成的備份目錄（只認嚴格的名稱格式）。"""
    if not output.is_dir():
        return []
    found = [
        entry
        for entry in output.iterdir()
        if _FINISHED.match(entry.name)
        and entry.is_dir()
        and not entry.is_symlink()
        and (entry / MANIFEST_NAME).is_file()
    ]
    return sorted(found, key=lambda entry: entry.name[: len(_PREFIX) + 16])


def _previous_files(output: Path) -> tuple[Path, dict[str, dict]] | None:
    """最近一份備份的照片清單，供硬連結重用；讀不懂就當作沒有。"""
    for candidate in reversed(_finished_backups(output)):
        try:
            data = json.loads((candidate / MANIFEST_NAME).read_text("utf-8"))
            files = {
                Path(item["path"]).name: item
                for item in data["uploads"]["files"]
            }
        except (OSError, ValueError, KeyError, TypeError):
            continue
        return candidate, files
    return None


def _copy_one(
    source: Path,
    target: Path,
    previous: tuple[Path, dict[str, dict]] | None,
    expected: Mapping[str, str],
    deadline: Deadline,
    *,
    full: bool,
) -> dict[str, Any] | None:
    """複製一個照片檔，回傳 manifest 項目；來源消失或持續變動回傳 None。

    與上一份備份大小相同的檔案，**實際讀取並計算 sha256**，與來源的
    雜湊（資料庫記錄；沒有記錄的引用或孤兒檔則是來源檔本身的雜湊）
    相符才用硬連結重用；不符（舊備份被損毀）就從來源重新複製，不沿用
    舊 manifest 記載的雜湊。
    """
    name = source.name
    destination = target / name
    try:
        size = source.lstat().st_size
    except FileNotFoundError:
        return None
    digest: str | None = None
    linked = False
    if previous is not None and not full:
        old = previous[1].get(name)
        old_path = previous[0] / BACKUP_UPLOADS / name
        if (
            old is not None
            and old["size"] == size
            and old_path.is_file()
            and old_path.stat().st_size == size
        ):
            actual = sha256_file(old_path, deadline.check)
            truth = expected.get(name)
            if truth is None:
                # 沒有資料庫記錄的檔案（孤兒）可能在這時被清掉：記為
                # 略過。被引用的檔案缺失不在這裡救；它不會進清單，
                # 備份最後的引用驗證會因此失敗。
                try:
                    truth = sha256_file(source, deadline.check)
                except FileNotFoundError:
                    return None
            if actual == truth:
                try:
                    os.link(old_path, destination)
                    digest, linked = actual, True
                except OSError:
                    digest = None  # 不同檔案系統等：退回複製。
    if digest is None:
        copied = _copy_stable(source, destination, deadline)
        if copied is None:
            return None
        size, digest = copied
    return {
        "path": f"{BACKUP_UPLOADS}/{name}",
        "size": size,
        "sha256": digest,
        "linked": linked,
    }


def _copy_uploads(
    source: Path,
    target: Path,
    previous: tuple[Path, dict[str, dict]] | None,
    expected: Mapping[str, str],
    *,
    full: bool,
    deadline: Deadline,
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """複製照片目錄現有的檔案；回傳項目清單與被略過的項目。"""
    entries: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    if not source.is_dir():
        return entries, skipped
    for entry in sorted(os.scandir(source), key=lambda item: item.name):
        deadline.check()
        if (
            not _UUID_NAME.match(entry.name)
            or entry.is_symlink()
            or not entry.is_file()
        ):
            skipped.append({"name": entry.name, "reason": "unexpected_entry"})
            continue
        item = _copy_one(
            Path(entry.path), target, previous, expected, deadline, full=full
        )
        if item is None:
            skipped.append({"name": entry.name, "reason": "unstable"})
            continue
        entries.append(item)
    return entries, skipped


def _write_sums(
    root: Path, manifest: dict[str, Any], deadline: Deadline
) -> None:
    """寫 ``SHA256SUMS``，讓部署端在備份目錄內 ``sha256sum -c`` 即可驗證。"""
    lines = [f"{manifest['database']['sha256']}  {BACKUP_DATABASE}"]
    lines += [
        f"{item['sha256']}  {item['path']}"
        for item in manifest["uploads"]["files"]
    ]
    digest = sha256_file(root / MANIFEST_NAME, deadline.check)
    lines.append(f"{digest}  {MANIFEST_NAME}")
    _write_text(root / SUMS_NAME, "\n".join(lines) + "\n")


def _write_text(path: Path, text: str) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(text)
        target.flush()
        os.fsync(target.fileno())


def _prune(output: Path, keep: int) -> list[str]:
    """只保留最新 ``keep`` 份輪替備份；``keep`` 為 0 表示不清理。"""
    if keep <= 0:
        return []
    rotating = [
        entry
        for entry in _finished_backups(output)
        if _ROTATING.match(entry.name)
    ]
    removed = []
    for entry in rotating[: max(0, len(rotating) - keep)]:
        shutil.rmtree(entry)
        removed.append(entry.name)
    return removed


def _manifest(
    *,
    name: str,
    started: datetime,
    finished: datetime,
    snapshot_at: datetime,
    report: dict[str, Any],
    database_sha: str,
    entries: list[dict[str, Any]],
    skipped: list[dict[str, str]],
    options: BackupOptions,
) -> dict[str, Any]:
    heads = alembic_heads()
    revisions = report["alembic"]["revisions"]
    revision = revisions[0] if len(revisions) == 1 else None
    uploads = report["uploads"]
    return {
        "schema": MANIFEST_SCHEMA,
        "kind": MANIFEST_KIND,
        "name": name,
        "created_at": iso_utc(started),
        "finished_at": iso_utc(finished),
        "duration_seconds": round((finished - started).total_seconds(), 3),
        "app": {"version": get_version(), "commit": get_commit()},
        "image": {"name": options.image, "digest": options.image_digest},
        "alembic": {
            "revision": revision,
            "head": heads[0] if len(heads) == 1 else None,
            "matches_head": revisions == list(heads),
        },
        "database": {
            "path": BACKUP_DATABASE,
            "size_bytes": report["database"]["size_bytes"],
            "sha256": database_sha,
            "integrity_check": report["integrity_check"]["ok"],
            "foreign_key_check": report["foreign_key_check"]["ok"],
        },
        "tables": report["tables"],
        "photos": report["photos"],
        "uploads": {
            "path": BACKUP_UPLOADS,
            "file_count": uploads["file_count"],
            "total_bytes": uploads["total_bytes"],
            "files": entries,
            "skipped": skipped,
        },
        "consistency": {
            "order": "database snapshot, then uploads, under an "
            "exclusive storage lock that blocks file deletions",
            "database_snapshot_at": iso_utc(snapshot_at),
            "referenced_files_missing": report["references"]["missing_count"],
            "referenced_files_mismatched": report["references"][
                "mismatched_count"
            ],
            "extra_files_not_in_snapshot": report["orphans"]["count"],
        },
        "verification": {
            **report["summary"],
            "findings": report["findings"],
        },
        "options": {
            "full": options.full,
            "keep": options.keep,
            "keep_forever": options.keep_forever,
        },
    }


def run_backup(
    options: BackupOptions,
    *,
    _hook: Callable[[str], None] | None = None,
) -> tuple[Path, dict[str, Any], list[str]]:
    """執行一次備份；成功回傳（備份目錄、manifest、被輪替刪除的名稱）。

    整體時限（``options.timeout``）從這裡開始計，涵蓋等鎖、快照、複製、
    驗證與寫 manifest，到輪替之前；逾時會清除半成品並釋放鎖。

    ``_hook`` 只供測試在關鍵時點（``after_lock``：取得儲存鎖後；
    ``after_snapshot``：快照後、複製照片前；``after_copy``：複製後、
    驗證前）插入寫入、編修或快轉時鐘。
    """
    deadline = Deadline(options.timeout)
    output = options.output.resolve()
    assert_safe_output(output, options.uploads)
    previous_umask = os.umask(0o077)
    try:
        with maintenance_lock(
            options.lock_file, options.lock_timeout, deadline
        ):
            return _run_locked(output, options, _hook, deadline)
    finally:
        os.umask(previous_umask)


def _run_locked(
    output: Path,
    options: BackupOptions,
    hook: Callable[[str], None] | None,
    deadline: Deadline,
) -> tuple[Path, dict[str, Any], list[str]]:
    check_deadline = deadline.check
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    # 已持有排他鎖，殘留的 .part 一定是先前當機留下的。
    for entry in output.iterdir():
        if _STALE_PART.match(entry.name) and entry.is_dir():
            shutil.rmtree(entry)
    started = utc_now()
    name = _PREFIX + started.strftime("%Y%m%dT%H%M%SZ")
    if options.keep_forever:
        name += "-keep"
    final = output / name
    if final.exists():
        raise OpsError(f"backup already exists: {final}")
    work = output / f".{name}.part"
    (work / "database").mkdir(parents=True, mode=0o700)
    (work / BACKUP_UPLOADS).mkdir(mode=0o700)
    try:
        previous = _previous_files(output)
        database_copy = work / BACKUP_DATABASE
        uploads_copy = work / BACKUP_UPLOADS
        # 快照到照片複製完成整段持排他鎖：這段時間內不會有刪檔的寫入
        # 提交，所以快照引用的檔案不會在複製前消失。
        with _exclusive_storage(options, deadline):
            if hook is not None:
                hook("after_lock")
            check_deadline()
            _snapshot_database(options.database, database_copy, deadline)
            snapshot_at = utc_now()
            if hook is not None:
                hook("after_snapshot")
            check_deadline()
            entries, skipped = _copy_uploads(
                options.uploads,
                uploads_copy,
                previous,
                expected_hashes(database_copy),
                full=options.full,
                deadline=deadline,
            )
            if hook is not None:
                hook("after_copy")
            check_deadline()
            # 驗證的是備份本身，每個檔案都重新計算雜湊，不信任複製時的值。
            report = build_report(
                database_copy,
                uploads_copy,
                check_revision=False,
                check_deadline=check_deadline,
            )
        check_deadline()
        manifest = _manifest(
            name=name,
            started=started,
            finished=utc_now(),
            snapshot_at=snapshot_at,
            report=report,
            database_sha=sha256_file(database_copy, deadline.check),
            entries=entries,
            skipped=skipped,
            options=options,
        )
        check_deadline()
        _write_text(
            work / MANIFEST_NAME,
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        )
        _write_sums(work, manifest, deadline)
        _fsync_directory(work)
        check_deadline()
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise
    if manifest["verification"]["status"] == "fail":
        # 保留現場供調查；不輪替、不刪除任何舊備份。
        incomplete = output / f"{name}-incomplete"
        os.rename(work, incomplete)
        raise BackupIncompleteError(
            "backup is incomplete: "
            f"{manifest['verification']['errors']} verification error(s)",
            incomplete,
        )
    os.rename(work, final)
    _fsync_directory(output)
    # 輪替前最後一次檢查：逾時就不刪任何舊備份（本份已完整保留）。
    check_deadline()
    removed = _prune(output, options.keep)
    return final, manifest, removed


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.backup",
        description="不停機備份資料庫與照片，並寫入 manifest。",
    )
    parser.add_argument(
        "--output",
        help="備份根目錄；預設用 INSPECTFLOW_BACKUP_DIR",
    )
    parser.add_argument(
        "--keep",
        type=int,
        help=f"保留份數（0 不清理）；預設 INSPECTFLOW_BACKUP_KEEP 或 "
        f"{DEFAULT_KEEP}",
    )
    parser.add_argument(
        "--keep-forever",
        action="store_true",
        help="本份標為不輪替（例如升級前備份），目錄名加 -keep",
    )
    parser.add_argument(
        "--full",
        action="store_true",
        help="不重用上一份的硬連結，整份重新複製並重算雜湊",
    )
    parser.add_argument(
        "--lock-file",
        help="維運鎖路徑；預設 INSPECTFLOW_MAINTENANCE_LOCK 或"
        "輸出目錄內的 .maintenance.lock",
    )
    parser.add_argument(
        "--lock-timeout",
        type=float,
        default=0,
        help="等待鎖的秒數；預設 0（拿不到立刻以結束碼 3 離開）",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help=f"整體時限秒數（0 不限）；預設 {DEFAULT_TIMEOUT_SECONDS}",
    )
    parser.add_argument(
        "--image",
        help="目前 app 的 image 名稱（寫入 manifest）；預設 INSPECTFLOW_IMAGE",
    )
    parser.add_argument(
        "--image-digest",
        help="目前 app image 的 sha256 digest（必填，缺少則不備份）；"
        "預設 INSPECTFLOW_IMAGE_DIGEST",
    )
    parser.add_argument(
        "--storage-lock",
        help="儲存鎖路徑；預設 INSPECTFLOW_STORAGE_LOCK 或資料庫檔旁",
    )
    parser.add_argument(
        "--storage-lock-timeout",
        type=float,
        default=DEFAULT_STORAGE_LOCK_TIMEOUT,
        help="等進行中的刪檔寫入結束的秒數；預設 "
        f"{DEFAULT_STORAGE_LOCK_TIMEOUT:g}，逾時以結束碼 3 離開",
    )
    parser.add_argument("--database", help="SQLite 檔；預設用應用程式設定")
    parser.add_argument("--uploads", help="照片目錄；預設用應用程式設定")
    parser.add_argument(
        "--json", action="store_true", help="stdout 輸出 manifest JSON"
    )
    return parser


def _options(args: argparse.Namespace) -> BackupOptions:
    output_text = args.output or env_path("INSPECTFLOW_BACKUP_DIR")
    if not output_text:
        raise OpsError("--output or INSPECTFLOW_BACKUP_DIR is required")
    keep = args.keep
    if keep is None:
        raw = env_path("INSPECTFLOW_BACKUP_KEEP")
        try:
            keep = int(raw) if raw else DEFAULT_KEEP
        except ValueError:
            raise OpsError(
                "INSPECTFLOW_BACKUP_KEEP must be an integer"
            ) from None
    if (
        keep < 0
        or args.timeout < 0
        or args.lock_timeout < 0
        or args.storage_lock_timeout < 0
    ):
        raise OpsError("--keep and the timeouts must be >= 0")
    image = args.image or env_path("INSPECTFLOW_IMAGE")
    digest = args.image_digest or env_path("INSPECTFLOW_IMAGE_DIGEST")
    if not image or not digest:
        raise OpsError(
            "the image name and sha256 digest are required "
            "(--image/--image-digest or INSPECTFLOW_IMAGE/"
            "INSPECTFLOW_IMAGE_DIGEST); a backup without them is not valid"
        )
    storage_lock = args.storage_lock or env_path("INSPECTFLOW_STORAGE_LOCK")
    output = Path(output_text)
    lock = args.lock_file or env_path("INSPECTFLOW_MAINTENANCE_LOCK")
    return BackupOptions(
        database=resolve_database_path(args.database),
        uploads=resolve_uploads_root(args.uploads),
        output=output,
        lock_file=Path(lock) if lock else output / ".maintenance.lock",
        image=image.strip(),
        image_digest=normalize_digest(digest),
        storage_lock=Path(storage_lock) if storage_lock else None,
        storage_lock_timeout=args.storage_lock_timeout,
        keep=keep,
        lock_timeout=args.lock_timeout,
        timeout=args.timeout,
        full=args.full,
        keep_forever=args.keep_forever,
    )


def _summary(path: Path, manifest: dict[str, Any], removed: list[str]) -> str:
    uploads = manifest["uploads"]
    linked = sum(1 for item in uploads["files"] if item["linked"])
    verification = manifest["verification"]
    return "\n".join(
        [
            f"backup: {path}",
            f"  database: {human_bytes(manifest['database']['size_bytes'])}"
            f" sha256={manifest['database']['sha256']}",
            f"  revision: {manifest['alembic']['revision']}"
            f" (head matches: {manifest['alembic']['matches_head']})",
            f"  uploads: {uploads['file_count']} files, "
            f"{human_bytes(uploads['total_bytes'])} "
            f"(hard-linked {linked}, copied {len(uploads['files']) - linked})",
            f"  verification: {verification['status']} "
            f"({verification['errors']} errors, "
            f"{verification['warnings']} warnings)",
            f"  rotation: removed {len(removed)} old backup(s)",
        ]
    )


def main(argv: Sequence[str] | None = None) -> int:
    """指令入口；回傳結束碼（見模組說明）。"""
    args = _parser().parse_args(argv)
    try:
        options = _options(args)
        path, manifest, removed = run_backup(options)
    except LockBusyError as error:
        print(f"backup: {error}", file=sys.stderr)
        return 3
    except BackupTimeoutError as error:
        print(f"backup: {error}", file=sys.stderr)
        return 5
    except BackupIncompleteError as error:
        print(
            f"backup: {error}; kept for inspection: {error.path}",
            file=sys.stderr,
        )
        return 4
    except OpsError as error:
        print(f"backup: {error}", file=sys.stderr)
        return 2
    except (OSError, *DB_ERRORS) as error:
        print(f"backup failed: {error}", file=sys.stderr)
        return 1
    if args.json:
        json.dump(manifest, sys.stdout, ensure_ascii=False, indent=2)
        print()
    else:
        print(_summary(path, manifest, removed))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
