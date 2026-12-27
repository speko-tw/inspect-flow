"""以已驗證備份還原 SQLite 資料與上傳檔（PDP-R25）。"""

import argparse
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path, PurePosixPath
from typing import Any

from alembic.config import Config
from alembic.script import ScriptDirectory
from alembic.util.exc import CommandError
from packaging.version import InvalidVersion, Version
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError

from app.cli.integrity_report import build_report, exit_code
from app.cli.ops_common import (
    BACKUP_DATABASE,
    BACKUP_UPLOADS,
    MANIFEST_KIND,
    MANIFEST_NAME,
    MANIFEST_SCHEMA,
    OpsError,
    sha256_file,
)
from app.db.settings import get_database_url
from app.storage.lock import (
    StorageLockTimeoutError,
    _open_directory_chain,
    restore_active_lock,
    restore_journal_path,
)
from app.storage.settings import get_storage_settings
from app.version import get_version

SUMS_NAME = "SHA256SUMS"
_DIGEST_LENGTH = 64
_CHUNK = 1024 * 1024
# 暫存複本名稱含 stage，與原件封存（.inspectflow-restore-<id>-*）分明，
# 人工清理時不會誤刪原件。
_STAGE_DATABASE_PREFIX = ".inspectflow-restore-stage-db-"
_STAGE_UPLOADS_PREFIX = ".inspectflow-restore-stage-uploads-"


def _runtime_identity(requested: str | None) -> tuple[int, int]:
    """root 維護必須明示正常 app 身分；非 root 僅能交付自身。"""
    current = (os.geteuid(), os.getegid())
    if requested is None:
        if current[0] == 0:
            raise OpsError("root 還原必須明示 --runtime-owner UID:GID")
        return current
    if not re.fullmatch(r"[0-9]+:[0-9]+", requested):
        raise OpsError("--runtime-owner 格式必須是 UID:GID")
    owner = tuple(int(value) for value in requested.split(":"))
    if len(owner) != 2 or any(value >= 2**32 - 1 for value in owner):
        raise OpsError("runtime UID/GID 超出支援範圍")
    uid, gid = owner
    if uid == 0 or (current[0] != 0 and owner != current):
        raise OpsError("正常 app 必須使用非 root；非 root 僅可指定自身身分")
    return uid, gid


def _prepare_runtime_metadata(path: Path, owner: tuple[int, int]) -> None:
    """僅對新 staging inode 設定 owner/mode，不跟隨任何連結。"""

    def prepare(descriptor: int) -> None:
        info = os.fstat(descriptor)
        directory = stat.S_ISDIR(info.st_mode)
        if not directory and (
            not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
        ):
            raise OpsError("staging 含連結或特殊檔案，拒絕設定權限")
        if directory:
            for name in os.listdir(descriptor):
                child = os.open(
                    name,
                    os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                    dir_fd=descriptor,
                )
                try:
                    prepare(child)
                finally:
                    os.close(child)
        os.fchmod(descriptor, 0o700 if directory else 0o600)
        if (info.st_uid, info.st_gid) != owner:
            os.fchown(descriptor, *owner)
        os.fsync(descriptor)

    parent = _open_directory_chain(path.parent)
    try:
        descriptor = os.open(
            path.name,
            os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
            dir_fd=parent,
        )
        try:
            prepare(descriptor)
        finally:
            os.close(descriptor)
    finally:
        os.close(parent)


def _now_id() -> str:
    """回傳不含使用者資料的還原紀錄識別碼。"""
    return (
        datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex
    )


def _reject_symlink_chain(path: Path) -> None:
    """拒絕路徑任一既有元件為符號連結，避免解析時跳出根目錄。"""
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current /= part
        try:
            if current.is_symlink():
                raise OpsError(
                    f"路徑含符號連結，為避免跳脫拒絕操作：{current}"
                )
        except OSError as error:
            raise OpsError(f"無法檢查路徑：{error}") from error


def _normalized_path(path: Path) -> Path:
    """拒絕 traversal/symlink，回傳可供比較與 journal 綁定的絕對路徑。"""
    if ".." in path.parts:
        raise OpsError("路徑不可包含 `..`")
    absolute = path.expanduser().absolute()
    _reject_symlink_chain(absolute)
    return absolute.resolve(strict=False)


def _record_directory(
    requested: Path,
    backup: Path,
    database: Path,
    uploads: Path,
    journal: Path,
) -> Path:
    """驗證外部紀錄根目錄不會覆蓋或包含任何交易資料。"""
    directory = _normalized_path(requested)
    protected = [
        backup,
        database,
        Path(f"{database}-wal"),
        Path(f"{database}-shm"),
        uploads,
        journal,
    ]
    for target in protected:
        if (
            directory == target
            or directory in target.parents
            or target in directory.parents
        ):
            raise OpsError("還原紀錄目錄與資料路徑重疊")
    return directory


def _safe_member(root: Path, value: object) -> Path:
    """把 manifest 相對路徑限制在備份目錄內，並拒絕符號連結。"""
    if not isinstance(value, str) or "\\" in value:
        raise OpsError("備份清單有無效路徑")
    relative = PurePosixPath(value)
    if relative.is_absolute() or not relative.parts or ".." in relative.parts:
        raise OpsError("備份清單含跳脫目錄的路徑")
    target = root.joinpath(*relative.parts)
    _reject_symlink_chain(target)
    try:
        target.resolve(strict=True).relative_to(root.resolve(strict=True))
    except (OSError, ValueError) as error:
        raise OpsError("備份檔案不在備份目錄內或不存在") from error
    if (
        not target.is_file()
        or not target.stat().st_mode & 0o170000 == 0o100000
    ):
        raise OpsError(f"備份項目不是一般檔案：{value}")
    return target


def _load_manifest(root: Path) -> dict[str, Any]:
    """讀取並檢查備份格式；舊式 tar 沒有 manifest 時會安全拒絕。"""
    _reject_symlink_chain(root)
    if not root.is_dir():
        raise OpsError("找不到備份目錄；請先確認備份路徑")
    path = _safe_member(root, MANIFEST_NAME)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise OpsError("manifest.json 無法讀取或格式錯誤") from error
    if not isinstance(data, dict) or data.get("kind") != MANIFEST_KIND:
        raise OpsError("這不是 InspectFlow 完整備份；舊式 tar 不支援此指令")
    if data.get("schema") != MANIFEST_SCHEMA:
        raise OpsError("備份 manifest 版本不相容")
    return data


def _expected_files(root: Path, manifest: dict[str, Any]) -> dict[str, str]:
    """確認 manifest、SHA256SUMS 與實際檔案完全相符。"""
    database = manifest.get("database")
    image = manifest.get("image")
    alembic = manifest.get("alembic")
    app = manifest.get("app")
    uploads = manifest.get("uploads")
    if (
        not isinstance(database, dict)
        or not isinstance(image, dict)
        or not isinstance(alembic, dict)
        or not isinstance(app, dict)
        or not isinstance(uploads, dict)
    ):
        raise OpsError("備份 manifest 缺少必要欄位")
    digest = image.get("digest")
    if (
        not isinstance(digest, str)
        or len(digest.removeprefix("sha256:")) != _DIGEST_LENGTH
    ):
        raise OpsError("備份沒有有效的 image digest")
    if any(
        char not in "0123456789abcdef"
        for char in digest.removeprefix("sha256:")
    ):
        raise OpsError("備份 image digest 格式錯誤")
    revision = alembic.get("revision")
    if not isinstance(revision, str) or not revision:
        raise OpsError("備份沒有 Alembic revision")
    if not isinstance(app.get("version"), str) or not app["version"]:
        raise OpsError("備份沒有應用程式版本")
    if not isinstance(database.get("sha256"), str):
        raise OpsError("備份沒有資料庫雜湊")
    if (
        database.get("path") != BACKUP_DATABASE
        or uploads.get("path") != BACKUP_UPLOADS
    ):
        raise OpsError("備份資料路徑不符合支援格式")
    listed = {BACKUP_DATABASE: database["sha256"]}
    entries = uploads.get("files")
    if not isinstance(entries, list):
        raise OpsError("備份沒有完整的上傳檔清單")
    for entry in entries:
        if not isinstance(entry, dict):
            raise OpsError("上傳檔清單格式錯誤")
        member = entry.get("path")
        expected = entry.get("sha256")
        if (
            not isinstance(member, str)
            or member in listed
            or not isinstance(expected, str)
        ):
            raise OpsError("上傳檔清單有重複路徑或無效雜湊")
        if not member.startswith(f"{BACKUP_UPLOADS}/"):
            raise OpsError("上傳檔路徑跳出備份資料夾")
        listed[member] = expected
    for member, expected in listed.items():
        if len(expected) != _DIGEST_LENGTH or any(
            char not in "0123456789abcdef" for char in expected
        ):
            raise OpsError(f"備份雜湊格式錯誤：{member}")
        if sha256_file(_safe_member(root, member)) != expected:
            raise OpsError(f"備份檔案雜湊不符：{member}")
    sums_path = _safe_member(root, SUMS_NAME)
    parsed: dict[str, str] = {}
    try:
        for line in sums_path.read_text(encoding="ascii").splitlines():
            value, member = line.split("  ", 1)
            if member in parsed:
                raise ValueError("duplicate path")
            parsed[member] = value
    except (OSError, UnicodeError, ValueError) as error:
        raise OpsError("SHA256SUMS 格式錯誤") from error
    manifest_hash = sha256_file(_safe_member(root, MANIFEST_NAME))
    expected_sums = {**listed, MANIFEST_NAME: manifest_hash}
    if parsed != expected_sums:
        raise OpsError("SHA256SUMS 與 manifest 或備份檔案不一致")
    allowed = {MANIFEST_NAME, SUMS_NAME, *listed}
    actual: set[str] = set()
    for base, dirs, files in os.walk(root, followlinks=False):
        directory = Path(base)
        for name in dirs:
            path = directory / name
            if path.is_symlink():
                raise OpsError(f"備份含符號連結：{path.relative_to(root)}")
            relative = path.relative_to(root).as_posix()
            if relative not in {"database", BACKUP_UPLOADS}:
                raise OpsError(f"備份含未列出的資料夾：{relative}")
        for name in files:
            path = directory / name
            relative = path.relative_to(root).as_posix()
            if path.is_symlink() or relative not in allowed:
                raise OpsError(f"備份含未列出的檔案：{relative}")
            actual.add(relative)
    if actual != allowed:
        raise OpsError("備份缺少 manifest 列出的檔案")
    return listed


def _open_file_probe(paths: set[Path]) -> None:
    """以 descriptor inode 與核心鎖表確認資料檔已離線。"""
    proc = Path("/proc")
    if not proc.is_dir() or not (proc / "locks").is_file():
        raise OpsError(
            "無法確認哪些服務開著資料庫；請在 Linux Docker 主機 PID 範圍執行"
        )
    wanted: set[tuple[int, int]] = set()
    for path in paths:
        try:
            info = path.stat()
        except FileNotFoundError:
            continue
        wanted.add((info.st_dev, info.st_ino))
    inaccessible: list[str] = []
    for process in proc.iterdir():
        if not process.name.isdigit():
            continue
        descriptors = process / "fd"
        try:
            entries = list(descriptors.iterdir())
        except FileNotFoundError:
            continue
        except PermissionError:
            inaccessible.append(process.name)
            continue
        for descriptor in entries:
            try:
                os.readlink(descriptor)
            except FileNotFoundError:
                continue
            except PermissionError:
                inaccessible.append(process.name)
                break
            try:
                info = descriptor.stat()
            except OSError:
                inaccessible.append(process.name)
                break
            if (info.st_dev, info.st_ino) in wanted:
                raise OpsError(
                    "資料庫仍被服務或其他程序開啟；先停止服務再重試"
                )
    if inaccessible:
        raise OpsError(
            "目前權限看不到所有程序的開檔狀態；請用具備 /proc 開檔檢查權限 "
            "且能看見 Docker 服務 PID 的維護環境重試"
        )
    try:
        lock_lines = (proc / "locks").read_text(encoding="ascii").splitlines()
    except OSError as error:
        raise OpsError(
            "無法讀取 /proc/locks；拒絕在無法驗證離線時還原"
        ) from error
    for line in lock_lines:
        fields = line.split()
        # 「->」開頭是等待者；持有者另有一行，不重複判斷也不誤讀欄位。
        if len(fields) < 6 or fields[1] == "->":
            continue
        try:
            major_text, minor_text, inode_text = fields[5].split(":")
            device = os.makedev(int(major_text, 16), int(minor_text, 16))
            inode = int(inode_text)
        except (ValueError, OSError) as error:
            raise OpsError("/proc/locks 格式無法驗證；拒絕還原") from error
        if any(dev == device and ino == inode for dev, ino in wanted):
            raise OpsError("資料庫仍有核心檔案鎖；先停止服務再重試")


def _sqlite_exclusive_probe(database: Path) -> None:
    """不開啟目標 SQLite；離線狀態由 /proc fd 與鎖表正向驗證。"""
    if not database.exists():
        return
    _open_file_probe(
        {database, Path(f"{database}-wal"), Path(f"{database}-shm")}
    )


def _check_revision(
    revision: str, source_version: str, allow_upgrade: bool
) -> None:
    """只接受目前 migration 鏈可識別的 revision 與單向升級。"""
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    script = ScriptDirectory.from_config(config)
    try:
        known = script.get_revision(revision)
        current = Version(get_version())
        source = Version(source_version)
    except (KeyError, InvalidVersion, CommandError) as error:
        raise OpsError("備份版本或 revision 無法由目前程式確認") from error
    if known is None:
        raise OpsError("備份 revision 不在目前程式支援的 migration 鏈")
    if source < current and not allow_upgrade:
        raise OpsError("備份版本較舊；先明確加 --allow-upgrade 演練升級")
    if source > current:
        raise OpsError("備份版本比目前程式新；請先取得相符或更新的 image")


def _verify_report(
    database: Path, uploads: Path, manifest: dict[str, Any]
) -> list[str]:
    """對備份或還原目標執行完整資料完整性檢查。

    只有錯誤會擋下還原；警告（例如備份時多出的孤兒檔，備份手冊視為
    正常）不阻擋，回傳訊息供呼叫端列出。
    """
    revision = manifest["alembic"]["revision"]
    # PDP-R25：mode=ro 仍會建立 WAL/SHM；僅讓驗證器開啟私有副本，
    # 讓來源備份、待交換資料與 rollback 指紋都維持原樣。
    with tempfile.TemporaryDirectory(
        prefix="inspectflow-restore-check-"
    ) as raw:
        checked_database = Path(raw) / database.name
        shutil.copyfile(database, checked_database)
        report = build_report(
            checked_database,
            uploads,
            expect_revision=[revision],
            check_revision=True,
            check_hash=True,
            manifest=manifest,
            verify_database_file=True,
        )
    if exit_code(report, strict=False) != 0:
        raise OpsError("完整性檢查未通過；尚未替換現有資料")
    return [
        str(item["message"])
        for item in report["findings"]
        if item["level"] == "warning"
    ]


def _fsync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _write_json(path: Path, value: dict[str, Any]) -> None:
    """以權限 0600 原子寫入維運紀錄。"""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    descriptor = os.open(
        temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600
    )
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            json.dump(value, output, ensure_ascii=False, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        _fsync_directory(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def _copy_stage(
    root: Path, manifest: dict[str, Any], database: Path, uploads: Path
) -> tuple[Path, Path]:
    """將完整備份複製到目標各自的檔案系統，先驗證後才準備交換。"""
    database.parent.mkdir(parents=True, exist_ok=True)
    uploads.parent.mkdir(parents=True, exist_ok=True)
    stage_db_dir = Path(
        tempfile.mkdtemp(prefix=_STAGE_DATABASE_PREFIX, dir=database.parent)
    )
    stage_uploads_dir: Path | None = None
    try:
        stage_uploads_dir = Path(
            tempfile.mkdtemp(prefix=_STAGE_UPLOADS_PREFIX, dir=uploads.parent)
        )
        stage_db = stage_db_dir / database.name
        shutil.copyfile(root / BACKUP_DATABASE, stage_db)
        shutil.rmtree(stage_uploads_dir)
        shutil.copytree(
            root / BACKUP_UPLOADS, stage_uploads_dir, symlinks=False
        )
        if sha256_file(stage_db) != manifest["database"]["sha256"]:
            raise OpsError("暫存資料庫雜湊不符；現有資料未更動")
        for entry in manifest["uploads"]["files"]:
            relative = entry["path"].removeprefix(f"{BACKUP_UPLOADS}/")
            staged = stage_uploads_dir / relative
            if not staged.is_file() or sha256_file(staged) != entry["sha256"]:
                raise OpsError("暫存上傳檔雜湊不符；現有資料未更動")
        _verify_report(stage_db, stage_uploads_dir, manifest)
        _fsync_tree(stage_db)
        _fsync_tree(stage_uploads_dir)
        _fsync_directory(stage_db.parent)
        _fsync_directory(stage_uploads_dir.parent)
        return stage_db, stage_uploads_dir
    except BaseException:
        # 只持有本次 mkdtemp 回傳的目錄；不可依字首掃描其他還原工作。
        _discard_stage(stage_db_dir, stage_uploads_dir)
        raise


def _discard_stage(database_dir: Path, uploads_dir: Path | None) -> None:
    """journal 尚未接管前，清理本次建立的兩個 staging 目錄。"""
    for directory in (database_dir, uploads_dir):
        if directory is not None:
            shutil.rmtree(directory, ignore_errors=True)


def _remove_empty_stage_directory(stage: Path) -> None:
    """成功後清掉已搬空的暫存資料夾，避免在資料目錄留下殘骸。

    只刪本次命名規則建立且已空的資料夾；非空或刪不掉就保留，
    不影響已完成的還原結果。
    """
    directory = stage.parent
    if not directory.name.startswith(_STAGE_DATABASE_PREFIX):
        return
    try:
        directory.rmdir()
        _fsync_directory(directory.parent)
    except OSError:
        return


def _remove_path(path: Path) -> None:
    """移除本次建立的檔案或資料夾；拒絕跟隨符號連結。"""
    if path.is_symlink():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def _fingerprint(path: Path) -> str | None:
    """回傳一般檔案或資料樹的穩定 SHA-256；不存在時回傳 None。"""
    if not path.exists() and not path.is_symlink():
        return None
    if path.is_symlink():
        raise OpsError(f"交易路徑意外成為符號連結：{path}")
    digest = sha256()
    if path.is_file():
        digest.update(b"F\0")
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(_CHUNK), b""):
                digest.update(chunk)
        return digest.hexdigest()
    if not path.is_dir():
        raise OpsError(f"交易路徑不是一般檔案或資料夾：{path}")
    digest.update(b"D\0")
    for item in sorted(
        path.rglob("*"), key=lambda value: value.relative_to(path).as_posix()
    ):
        relative = item.relative_to(path).as_posix().encode("utf-8")
        if item.is_symlink():
            raise OpsError(f"交易資料含符號連結：{item}")
        digest.update(relative + b"\0")
        if item.is_dir():
            digest.update(b"D\0")
        elif item.is_file():
            digest.update(b"F\0")
            with item.open("rb") as source:
                for chunk in iter(lambda: source.read(_CHUNK), b""):
                    digest.update(chunk)
        else:
            raise OpsError(f"交易資料含特殊檔案：{item}")
    return digest.hexdigest()


def _fsync_tree(path: Path) -> None:
    """先同步每個 staged file，再由深至淺同步目錄項目。"""
    directories = [path] if path.is_dir() else []
    if path.is_dir():
        for item in path.rglob("*"):
            if item.is_symlink():
                raise OpsError(f"暫存資料含符號連結：{item}")
            if item.is_file():
                with item.open("rb") as source:
                    os.fsync(source.fileno())
            elif item.is_dir():
                directories.append(item)
    elif path.is_file():
        with path.open("rb") as source:
            os.fsync(source.fileno())
    for directory in sorted(
        directories, key=lambda item: len(item.parts), reverse=True
    ):
        _fsync_directory(directory)


def _rollback(journal: dict[str, Any], hook: Any = None) -> None:
    """先原子隔離新資料、復原舊資料，再可重入清除隔離資料。"""
    entries = journal.get("items")
    if not isinstance(entries, list) or len(entries) != 4:
        raise OpsError("還原 journal schema 錯誤；保留 journal 並拒絕啟動")
    for index, entry in enumerate(entries):
        target = Path(entry["target"])
        archive = Path(entry["archive"])
        disposal = Path(entry["disposal"])
        stage = Path(entry["stage"]) if entry["stage"] else None
        had_original = entry["had_original"]
        original_hash = entry["original_hash"]
        new_hash = entry["new_hash"]
        archived_hash = _fingerprint(archive)
        current_hash = _fingerprint(target)
        if had_original:
            if archived_hash is not None:
                if archived_hash != original_hash:
                    raise OpsError(
                        "原始資料封存雜湊不符；保留 journal 並拒絕復原"
                    )
                if current_hash is not None:
                    if current_hash != new_hash:
                        raise OpsError(
                            "目標資料無法證明屬於本次交易；保留 journal"
                        )
                    if disposal.exists():
                        raise OpsError(
                            "journal disposal 與新目標同時存在；保留 journal"
                        )
                    if hook:
                        hook(f"rollback_before_dispose_{index}")
                    os.replace(target, disposal)
                    _fsync_directory(target.parent)
                    if hook:
                        hook(f"rollback_after_dispose_{index}")
                if hook:
                    hook(f"rollback_before_restore_{index}")
                os.replace(archive, target)
                _fsync_directory(target.parent)
                _fsync_directory(archive.parent)
                if hook:
                    hook(f"rollback_after_restore_{index}")
            elif current_hash != original_hash:
                raise OpsError("原始封存與目標原件均無法驗證；保留 journal")
        elif current_hash is not None:
            if current_hash != new_hash:
                raise OpsError("新目標資料無法證明屬於本次交易；保留 journal")
            if disposal.exists():
                raise OpsError(
                    "journal disposal 與新目標同時存在；保留 journal"
                )
            if hook:
                hook(f"rollback_before_dispose_{index}")
            os.replace(target, disposal)
            _fsync_directory(target.parent)
            if hook:
                hook(f"rollback_after_dispose_{index}")
        if stage is not None and _fingerprint(stage) is not None:
            _remove_path(stage)
            _fsync_directory(stage.parent)
        if stage is not None:
            _remove_empty_stage_directory(stage)
    for index, entry in enumerate(entries):
        disposal = Path(entry["disposal"])
        if disposal.exists():
            if hook:
                hook(f"rollback_before_cleanup_{index}")
            _remove_path(disposal)
            _fsync_directory(disposal.parent)
            if hook:
                hook(f"rollback_after_cleanup_{index}")


def _open_database_probe(database: Path) -> None:
    """檢查資料庫、WAL 與 SHM 在同一 PID namespace 中沒有開檔行程。"""
    _open_file_probe(
        {database, Path(f"{database}-wal"), Path(f"{database}-shm")}
    )


def _validate_journal(
    journal: dict[str, Any],
    database: Path,
    uploads: Path,
    record_dir: Path,
) -> None:
    """只接受綁定本次 CLI target 且位於預期 sibling 位置的 journal。"""
    transaction_id = journal.get("id")
    if not isinstance(transaction_id, str) or not re.fullmatch(
        r"\d{8}T\d{6}Z-[0-9a-f]{32}", transaction_id
    ):
        raise OpsError("journal transaction id 不符；保留 journal")
    if journal.get("schema") != 1 or journal.get("database") != str(database):
        raise OpsError("journal schema 或 database target 不符；保留 journal")
    if journal.get("uploads") != str(uploads):
        raise OpsError("journal uploads target 不符；保留 journal")
    record_path = journal.get("record")
    expected_record = record_dir / f"restore-{transaction_id}.json"
    if (
        not isinstance(record_path, str)
        or record_path != str(expected_record)
        or _normalized_path(Path(record_path)) != expected_record
    ):
        raise OpsError("journal record path 不符；保留 journal")
    entries = journal.get("items")
    expected = {
        str(database),
        str(Path(f"{database}-wal")),
        str(Path(f"{database}-shm")),
        str(uploads),
    }
    if (
        not isinstance(entries, list)
        or len(entries) != 4
        or any(not isinstance(item, dict) for item in entries)
        or {item.get("target") for item in entries} != expected
    ):
        raise OpsError("journal item target 不符；保留 journal")
    expected_labels = {
        str(database): "database",
        str(Path(f"{database}-wal")): "wal",
        str(Path(f"{database}-shm")): "shm",
        str(uploads): "uploads",
    }
    for entry in entries:
        target = Path(entry["target"])
        archive_raw = entry.get("archive")
        if not isinstance(archive_raw, str):
            raise OpsError("journal archive path 格式錯誤；保留 journal")
        archive = Path(archive_raw)
        label = expected_labels[str(target)]
        expected_prefix = f".inspectflow-restore-{transaction_id}-"
        if archive != target.parent / f"{expected_prefix}{label}":
            raise OpsError("journal archive path 不符；保留 journal")
        disposal_raw = entry.get("disposal")
        if not isinstance(disposal_raw, str):
            raise OpsError("journal disposal path 格式錯誤；保留 journal")
        disposal = Path(disposal_raw)
        if disposal != target.parent / f"{expected_prefix}discard-{label}":
            raise OpsError("journal disposal path 不符；保留 journal")
        had_original = entry.get("had_original")
        original_hash = entry.get("original_hash")
        new_hash = entry.get("new_hash")
        if not isinstance(had_original, bool):
            raise OpsError("journal original flag 不符；保留 journal")
        for digest in (original_hash, new_hash):
            if digest is not None and (
                not isinstance(digest, str)
                or not re.fullmatch(r"[0-9a-f]{64}", digest)
            ):
                raise OpsError("journal fingerprint 不符；保留 journal")
        if had_original != (original_hash is not None):
            raise OpsError("journal original fingerprint 不符；保留 journal")
        stage_raw = entry.get("stage")
        if stage_raw:
            if not isinstance(stage_raw, str):
                raise OpsError("journal stage path 格式錯誤；保留 journal")
            stage = _normalized_path(Path(stage_raw))
            if stage_raw != str(stage):
                raise OpsError("journal stage path 不符；保留 journal")
            valid_file_stage = (
                target == database
                and stage.parent.parent == database.parent
                and stage.parent.name.startswith(_STAGE_DATABASE_PREFIX)
                and stage.name == database.name
            )
            valid_upload_stage = (
                target == uploads
                and stage.parent == uploads.parent
                and stage.name.startswith(_STAGE_UPLOADS_PREFIX)
            )
            if not (valid_file_stage or valid_upload_stage):
                raise OpsError("journal stage path 不符；保留 journal")


def _parse_mountinfo(text: str) -> set[Path]:
    """解析本 mount namespace 的掛載點，保留同檔案系統 bind mount。"""
    points: set[Path] = set()
    for line in text.splitlines():
        left, separator, right = line.partition(" - ")
        fields = left.split()
        if (
            not separator
            or not right
            or len(fields) < 6
            or not fields[0].isdigit()
            or not fields[1].isdigit()
            or not fields[4].startswith("/")
            or re.search(r"\\(?!040|011|012|134)", fields[4])
        ):
            raise OpsError(
                "mountinfo 格式無法確認；請查手冊 4.5 父目錄 bind 配置"
            )
        decoded = re.sub(
            r"\\(040|011|012|134)",
            lambda match: chr(int(match.group(1), 8)),
            fields[4],
        )
        points.add(Path(decoded))
    if Path("/") not in points:
        raise OpsError("mountinfo 缺少根掛載點，拒絕無法驗證的配置")
    return points


def _mount_points() -> set[Path]:
    """無法讀取 Linux 掛載資訊時拒絕，不猜測 bind mount 邊界。"""
    try:
        text = Path("/proc/self/mountinfo").read_text(encoding="utf-8")
    except OSError as error:
        raise OpsError(
            "無法讀取掛載資訊；請查手冊 4.5 父目錄 bind 配置"
        ) from error
    return _parse_mountinfo(text)


def _require_rename_layout(database: Path, uploads: Path) -> None:
    """交換目標必須是可改名的子項，不能是容器 mount root。"""
    mounted = _mount_points()
    if uploads in mounted or database in mounted:
        raise OpsError("還原目標是掛載根，不能改名；請依手冊 4.5 掛共同父目錄")
    if uploads.exists() and not uploads.is_dir():
        raise OpsError("uploads 目標必須是目錄")
    for parent in {database.parent, uploads.parent}:
        if not os.access(parent, os.W_OK | os.X_OK):
            raise OpsError(
                "目標父目錄不能建立或交換資料；請查手冊 4.5 bind 配置"
            )


def _preflight(
    backup: Path,
    database: Path,
    uploads: Path,
    current_image_ref: str,
    allow_upgrade: bool,
    warnings: list[str] | None = None,
) -> dict[str, Any]:
    """驗證所有來源、目標與容量；不改動目前資料。

    備份檢查的警告附加到 ``warnings``（只列出，不阻擋）。
    """
    if not current_image_ref or "@sha256:" not in current_image_ref:
        raise OpsError("請提供目前 image 的完整名稱與 sha256 digest")
    current_digest = current_image_ref.rsplit("@sha256:", 1)[-1]
    if len(current_digest) != _DIGEST_LENGTH or any(
        char not in "0123456789abcdef" for char in current_digest
    ):
        raise OpsError("目前 image digest 格式錯誤")
    if database.exists() and database.is_symlink():
        raise OpsError("目標資料庫是符號連結，拒絕還原")
    if uploads.exists() and uploads.is_symlink():
        raise OpsError("目標上傳目錄是符號連結，拒絕還原")
    _reject_symlink_chain(database.parent)
    _reject_symlink_chain(uploads.parent)
    resolved = [backup.resolve(), database.resolve(), uploads.resolve()]
    for index, left in enumerate(resolved):
        for right in resolved[index + 1 :]:
            if left == right or left in right.parents or right in left.parents:
                raise OpsError("備份、資料庫與上傳路徑不可互相包含或重疊")
    if not database.parent.is_dir() or not uploads.parent.is_dir():
        raise OpsError("資料庫或上傳目錄的父資料夾不存在")
    _require_rename_layout(database, uploads)
    _open_database_probe(database)
    manifest = _load_manifest(backup)
    _expected_files(backup, manifest)
    _check_revision(
        manifest["alembic"]["revision"],
        manifest["app"]["version"],
        allow_upgrade,
    )
    source_digest = manifest["image"]["digest"].removeprefix("sha256:")
    if source_digest != current_digest and not allow_upgrade:
        raise OpsError(
            "image digest 與備份不同；要升級需明確加 --allow-upgrade"
        )
    if source_digest == current_digest and allow_upgrade:
        raise OpsError("備份與目前 image 相同，不需要 --allow-upgrade")
    temporary_parent = Path(tempfile.gettempdir()).resolve(strict=True)
    for protected in (backup, uploads):
        if (
            temporary_parent == protected
            or protected in temporary_parent.parents
        ):
            raise OpsError("驗證暫存目錄不可位於備份或上傳資料內")
    source_db = backup / BACKUP_DATABASE
    source_uploads = backup / BACKUP_UPLOADS
    found = _verify_report(source_db, source_uploads, manifest)
    if warnings is not None:
        warnings.extend(found)
    needed_db = source_db.stat().st_size
    needed_uploads = sum(
        _safe_member(backup, item["path"]).stat().st_size
        for item in manifest["uploads"]["files"]
    )
    reserve = 1024 * 1024
    required_by_device: dict[int, int] = {}
    path_by_device: dict[int, Path] = {}
    database_device = database.parent.stat().st_dev
    uploads_device = uploads.parent.stat().st_dev
    required_by_device[database_device] = needed_db + reserve
    path_by_device[database_device] = database.parent
    if uploads_device == database_device:
        required_by_device[uploads_device] += needed_uploads
    else:
        required_by_device[uploads_device] = needed_uploads + reserve
        path_by_device[uploads_device] = uploads.parent
    # PDP-R25：stage 已存在時仍要再複製 DB 作完整性驗證，須合算峰值。
    temporary_device = temporary_parent.stat().st_dev
    required_by_device[temporary_device] = (
        required_by_device.get(temporary_device, reserve) + needed_db
    )
    path_by_device.setdefault(temporary_device, temporary_parent)
    for device, required in required_by_device.items():
        if shutil.disk_usage(path_by_device[device]).free < required:
            raise OpsError(
                "資料庫、上傳檔或驗證暫存磁碟空間不足；現有資料未更動"
            )
    return manifest


def run_restore(
    backup: Path,
    database: Path,
    uploads: Path,
    current_image_ref: str,
    *,
    allow_upgrade: bool,
    confirm: bool,
    record_dir: Path | None = None,
    _hook: Any = None,
    runtime_owner: str | None = None,
) -> dict[str, Any]:
    """預設只驗證；確認後在兩個 volume 交換資料並可復原中斷。"""
    owner = _runtime_identity(runtime_owner)
    database = database.absolute()
    uploads = uploads.absolute()
    backup = _normalized_path(backup)
    database = _normalized_path(database)
    uploads = _normalized_path(uploads)
    journal_path = restore_journal_path(database)
    if journal_path is None:
        raise OpsError("還原只支援 file-backed SQLite")
    try:
        with restore_active_lock(
            exclusive=True, database=database, runtime_owner=owner
        ):
            if journal_path.exists():
                if not confirm:
                    raise OpsError(
                        "發現未完成的還原交易；請保持停機，並用 --confirm 復原"
                    )
                _open_database_probe(database)
                record_dir = _record_directory(
                    record_dir
                    or backup.parent / ".inspectflow-restore-records",
                    backup,
                    database,
                    uploads,
                    journal_path,
                )
                _reject_symlink_chain(journal_path)
                journal = json.loads(journal_path.read_text(encoding="utf-8"))
                if not isinstance(journal, dict):
                    raise OpsError("journal 格式錯誤；保留 journal")
                _validate_journal(journal, database, uploads, record_dir)
                if journal.get("phase") == "verified":
                    _verify_report(database, uploads, journal["manifest"])
                    _write_json(
                        Path(journal["record"]),
                        {**journal, "status": "restored"},
                    )
                    journal_path.unlink()
                    _fsync_directory(journal_path.parent)
                    _remove_empty_stage_directory(
                        Path(journal["items"][0]["stage"])
                    )
                    return {"status": "RECOVERED", "record": journal["record"]}
                _rollback(journal)
                _write_json(
                    Path(journal["record"]),
                    {**journal, "status": "rolled_back"},
                )
                journal_path.unlink()
                _fsync_directory(journal_path.parent)
                return {"status": "ROLLED_BACK", "record": journal["record"]}
            warnings: list[str] = []
            manifest = _preflight(
                backup,
                database,
                uploads,
                current_image_ref,
                allow_upgrade,
                warnings,
            )
            if not confirm:
                return {
                    "status": "CHECK_ONLY",
                    "database": str(database),
                    "uploads": str(uploads),
                    "image": manifest["image"],
                    "revision": manifest["alembic"]["revision"],
                    "replace": [
                        str(database),
                        str(uploads),
                        str(database) + "-wal",
                        str(database) + "-shm",
                    ],
                    "warnings": warnings,
                }
            record_dir = _record_directory(
                record_dir or backup.parent / ".inspectflow-restore-records",
                backup,
                database,
                uploads,
                journal_path,
            )
            if not os.access(record_dir.parent, os.W_OK):
                raise OpsError("外部還原紀錄目錄不可寫；未開始還原")
            stage_database, stage_uploads = _copy_stage(
                backup, manifest, database, uploads
            )
            record: Path | None = None
            prepared: dict[str, Any] | None = None
            try:
                _prepare_runtime_metadata(stage_database, owner)
                _prepare_runtime_metadata(stage_uploads, owner)
                restore_id = _now_id()
                archive_base = f".inspectflow-restore-{restore_id}"
                archive_db = database.parent / f"{archive_base}-database"
                archive_wal = database.parent / f"{archive_base}-wal"
                archive_shm = database.parent / f"{archive_base}-shm"
                archive_uploads = uploads.parent / f"{archive_base}-uploads"
                disposal_db = (
                    database.parent / f"{archive_base}-discard-database"
                )
                disposal_wal = database.parent / f"{archive_base}-discard-wal"
                disposal_shm = database.parent / f"{archive_base}-discard-shm"
                disposal_uploads = (
                    uploads.parent / f"{archive_base}-discard-uploads"
                )
                record = record_dir / f"restore-{restore_id}.json"
                targets = [
                    database,
                    Path(f"{database}-wal"),
                    Path(f"{database}-shm"),
                    uploads,
                ]
                archives = [
                    archive_db,
                    archive_wal,
                    archive_shm,
                    archive_uploads,
                ]
                disposals = [
                    disposal_db,
                    disposal_wal,
                    disposal_shm,
                    disposal_uploads,
                ]
                stages: list[Path | None] = [
                    stage_database,
                    None,
                    None,
                    stage_uploads,
                ]
                items = []
                for target, archive, disposal, stage in zip(
                    targets, archives, disposals, stages, strict=True
                ):
                    if archive.exists() or disposal.exists():
                        raise OpsError("還原交易路徑已存在；請保留現況並檢查")
                    before = _fingerprint(target)
                    items.append(
                        {
                            "target": str(target),
                            "archive": str(archive),
                            "disposal": str(disposal),
                            "stage": str(stage) if stage else None,
                            "had_original": before is not None,
                            "original_hash": before,
                            "new_hash": _fingerprint(stage) if stage else None,
                        }
                    )
                journal: dict[str, Any] = {
                    "schema": 1,
                    "id": restore_id,
                    "status": "in_progress",
                    "phase": "prepared",
                    "started_at": datetime.now(UTC).isoformat(),
                    "backup_manifest_sha256": sha256_file(
                        backup / MANIFEST_NAME
                    ),
                    "source_version": manifest["app"]["version"],
                    "source_image": manifest["image"],
                    "source_revision": manifest["alembic"]["revision"],
                    "database": str(database),
                    "uploads": str(uploads),
                    "items": items,
                    "manifest": manifest,
                    "record": str(record),
                }
                prepared = journal
                record.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                _write_json(record, journal)
                _write_json(journal_path, journal)
            except BaseException:
                # journal 一旦可見便交給既有復原協定；不能刪掉它所需的 stage。
                journal_written = journal_path.exists()
                if not journal_written:
                    _discard_stage(stage_database.parent, stage_uploads)
                if record is not None and prepared is not None:
                    terminal = (
                        "recovery_required" if journal_written else "failed"
                    )
                    try:
                        _write_json(
                            record,
                            {
                                **prepared,
                                "status": terminal,
                                "finished_at": datetime.now(UTC).isoformat(),
                            },
                        )
                    except Exception:
                        # 寫不回終態時移除不實的 in_progress 記錄。
                        record.unlink(missing_ok=True)
                        _fsync_directory(record.parent)
                raise
            try:
                labels = ("database", "wal", "shm", "uploads")
                for label, target, archive in zip(
                    labels, targets, archives, strict=True
                ):
                    if target.exists():
                        if _hook:
                            _hook(f"before_archive_{label}")
                        os.replace(target, archive)
                        _fsync_directory(target.parent)
                        if _hook:
                            _hook(f"after_archive_{label}")
                if _hook:
                    _hook("after_archive")
                if _hook:
                    _hook("before_install_database")
                os.replace(stage_database, database)
                _fsync_directory(database.parent)
                if _hook:
                    _hook("after_install_database")
                journal["phase"] = "database_swapped"
                _write_json(journal_path, journal)
                if _hook:
                    _hook("database_swapped")
                if _hook:
                    _hook("before_install_uploads")
                os.replace(stage_uploads, uploads)
                _fsync_directory(uploads.parent)
                if _hook:
                    _hook("after_install_uploads")
                journal["phase"] = "uploads_swapped"
                _write_json(journal_path, journal)
                if _hook:
                    _hook("uploads_swapped")
                _verify_report(database, uploads, manifest)
                journal["phase"] = "verified"
                journal["status"] = "restored"
                journal["finished_at"] = datetime.now(UTC).isoformat()
                _write_json(journal_path, journal)
                _write_json(record, journal)
                journal_path.unlink()
                _fsync_directory(database.parent)
                _fsync_directory(uploads.parent)
                _remove_empty_stage_directory(stage_database)
                return {
                    "status": "RESTORED",
                    "record": str(record),
                    "warnings": warnings,
                }
            except BaseException:
                if journal["phase"] == "verified":
                    # 復原一旦開始，journal 就不能再標示為已驗證：否則
                    # 復原中途被中止，下次 --confirm 會把半復原的資料
                    # 當成已驗證的還原去檢查而永遠失敗。寫不進去就維持
                    # 已驗證狀態並結束，資料仍是完整的還原結果。
                    journal["phase"] = "rolling_back"
                    _write_json(journal_path, journal)
                _rollback(journal, _hook)
                journal["status"] = "rolled_back"
                journal["finished_at"] = datetime.now(UTC).isoformat()
                _write_json(record, journal)
                journal_path.unlink()
                _fsync_directory(journal_path.parent)
                raise
    except StorageLockTimeoutError as error:
        raise OpsError(
            "服務仍開著資料庫，或另一個還原正在執行；先停服務再重試"
        ) from error


def _restore_target_paths(
    explicit_database: str | None, explicit_uploads: str | None
) -> tuple[Path, Path]:
    """還原允許新 DB；保留 raw 路徑讓後續先拒絕連結再正規化。"""
    try:
        url = make_url(get_database_url())
    except (ArgumentError, TypeError, ValueError):
        raise OpsError("資料庫設定格式無效；請檢查 SQLite 檔案設定") from None
    if (
        url.get_backend_name() != "sqlite"
        or not url.database
        or url.database == ":memory:"
        or url.database.startswith("file:")
        or "uri" in url.query
        or url.query.get("mode") == "memory"
        or url.username is not None
        or url.password is not None
        or url.host is not None
        or url.port is not None
    ):
        raise OpsError(
            "還原只支援一般 SQLite 檔案設定，不支援其他資料庫或記憶體"
        )
    database = (
        Path(explicit_database)
        if explicit_database is not None
        else Path(url.database)
    )
    if str(database) == ":memory:" or database.is_dir():
        raise OpsError("還原目標必須是 SQLite 檔案路徑，不能是記憶體或目錄")
    try:
        uploads = (
            Path(explicit_uploads)
            if explicit_uploads is not None
            else get_storage_settings().root
        )
    except ValueError:
        raise OpsError("照片儲存設定無效；請檢查路徑與上限") from None
    return database, uploads


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.restore",
        description="先驗證備份；只有加 --confirm 才會取代資料。",
    )
    parser.add_argument("--backup", required=True, help="線上備份目錄")
    parser.add_argument(
        "--current-image-ref",
        required=True,
        help="目前映像名稱與 sha256 digest",
    )
    parser.add_argument("--database", help="SQLite 目標檔；預設依部署設定")
    parser.add_argument("--uploads", help="上傳目標目錄；預設依部署設定")
    parser.add_argument(
        "--allow-upgrade",
        action="store_true",
        help="明確允許把較舊備份還原後升級",
    )
    parser.add_argument(
        "--confirm", action="store_true", help="執行還原；沒有此參數只檢查"
    )
    parser.add_argument("--record-dir", help="外部還原紀錄目錄；預設在備份旁")
    parser.add_argument(
        "--runtime-owner", help="正常 app 的 UID:GID；root 必填"
    )
    parser.add_argument("--json", action="store_true", help="輸出 JSON 結果")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """指令入口；結束碼 0 成功、2 前置檢查失敗、1 還原失敗。"""
    args = _parser().parse_args(argv)
    try:
        database, uploads = _restore_target_paths(args.database, args.uploads)
        result = run_restore(
            Path(args.backup),
            database,
            uploads,
            args.current_image_ref,
            allow_upgrade=args.allow_upgrade,
            confirm=args.confirm,
            record_dir=Path(args.record_dir) if args.record_dir else None,
            runtime_owner=args.runtime_owner,
        )
    except OpsError as error:
        print(f"restore: {error}", file=sys.stderr)
        return 2
    except (OSError, SQLAlchemyError, ValueError, KeyError) as error:
        print(
            f"restore: 還原失敗，請維持停機並檢查外部還原紀錄：{error}",
            file=sys.stderr,
        )
        return 1
    if result["status"] == "ROLLED_BACK":
        # 中斷的還原被復原到還原前狀態：資料沒有被還原，不能當成成功，
        # 否則照手冊啟動會建出空站。
        print(
            "restore: ROLLED_BACK 尚未還原：中斷的還原已復原到還原前狀態，"
            "請再執行一次相同的 --confirm 指令完成還原。",
            file=sys.stderr,
        )
        if args.json:
            json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
            print()
        return 1
    if args.json:
        json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
        print()
    else:
        print(f"restore: {result['status']}")
        for warning in result.get("warnings", []):
            print(f"警告（不影響還原）：{warning}")
        if result.get("replace"):
            print("將取代：" + "、".join(result["replace"]))
        if result.get("record"):
            print(f"還原紀錄：{result['record']}")
        print(
            "下一步：依部署手冊啟動，並執行 integrity_report --strict 核對。"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
