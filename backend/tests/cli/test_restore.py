"""DPL-R25：備份檢查、還原與失敗回復。"""

import json
import os
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy.engine import make_url

from app.cli import backup, restore
from app.cli.ops_common import sha256_file
from app.storage.lock import restore_journal_path
from tests.cli.ops_support import World, add_photo, build_world

IMAGE = "registry.example/inspectflow"
DIGEST = "sha256:" + "ab" * 32
IMAGE_REF = f"{IMAGE}@{DIGEST}"


def _required_journal_path(database: Path) -> Path:
    """檔案式 SQLite fixture 必須提供有效的 journal 路徑。"""
    path = restore_journal_path(database)
    assert path is not None
    return path


@pytest.fixture
def real_restore_environment() -> None:
    """明確讓專用 Linux 探針使用真 OS；交易單元測試不得依賴此權限。"""


@pytest.fixture(autouse=True)
def _offline_probe_adapter(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    """各 OS 的交易單元測試隔離外部 gate，專用實機探針顯式 opt-out。"""
    if "real_restore_environment" in request.fixturenames:
        return
    monkeypatch.setattr(restore, "_open_file_probe", lambda _paths: None)
    monkeypatch.setattr(restore, "_mount_points", lambda: set())


@pytest.fixture
def world(
    migrated_url: str,
    session_factory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> World:
    uploads = tmp_path / "source-uploads"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(uploads))
    return build_world(session_factory, uploads)


@pytest.fixture
def backup_dir(world: World, tmp_path: Path, migrated_url: str) -> Path:
    source_name = make_url(migrated_url).database
    assert source_name is not None
    source_database = Path(source_name)
    connection = sqlite3.connect(source_database)
    try:
        mode = connection.execute("PRAGMA journal_mode=WAL").fetchone()[0]
    finally:
        connection.close()
    assert mode == "wal"
    photo = add_photo(world)
    output = tmp_path / "backups"
    assert (
        backup.main(
            [
                "--output",
                str(output),
                "--image",
                IMAGE,
                "--image-digest",
                DIGEST,
                "--keep-forever",
            ]
        )
        == 0
    )
    result = next(output.glob("inspectflow-backup-*-keep"))
    assert (result / "uploads" / str(photo.key)).is_file()
    return result


@pytest.fixture
def target(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[Path, Path, bytes]:
    data = tmp_path / "target-data"
    uploads = tmp_path / "target-uploads"
    data.mkdir()
    uploads.mkdir()
    database = data / "inspectflow.db"
    connection = sqlite3.connect(database)
    connection.execute("CREATE TABLE old_state (value TEXT)")
    connection.execute("INSERT INTO old_state VALUES ('before')")
    connection.commit()
    connection.close()
    old_database = database.read_bytes()
    (uploads / "prior.bin").write_bytes(b"old upload")
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{database}")
    return database, uploads, old_database


def _run(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    *,
    confirm: bool = False,
    record_dir: Path | None = None,
    hook=None,
) -> dict:
    database, uploads, _ = target
    return restore.run_restore(
        backup_dir,
        database,
        uploads,
        IMAGE_REF,
        allow_upgrade=False,
        confirm=confirm,
        record_dir=record_dir,
        _hook=hook,
    )


def test_restore_preview_preserves_then_confirm_restores_data(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    prior_upload = uploads / "prior.bin"

    preview = _run(backup_dir, target)
    assert preview["status"] == "CHECK_ONLY"
    assert database.read_bytes() == prior_database
    assert prior_upload.read_bytes() == b"old upload"

    result = _run(backup_dir, target, confirm=True)
    assert result["status"] == "RESTORED"
    assert not prior_upload.exists()
    with sqlite3.connect(database) as connection:
        assert (
            connection.execute("SELECT 1 FROM projects").fetchone() is not None
        )
    restored_photo = next((uploads).iterdir())
    assert restored_photo.name != "prior.bin"
    assert restored_photo.is_file()
    record = Path(result["record"])
    assert record.is_file()
    assert json.loads(record.read_text())["status"] == "restored"
    assert not _required_journal_path(database).exists()
    # 暫存資料夾已搬空，不應在資料目錄留下殘骸。
    assert not list(database.parent.glob(".inspectflow-restore-stage-db-*"))


def test_restore_rejects_missing_backup_file_without_changing_targets(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    victim = next((backup_dir / "uploads").iterdir())
    victim.unlink()

    with pytest.raises(restore.OpsError, match="不存在|缺少"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert sorted(item.name for item in uploads.iterdir()) == ["prior.bin"]


def test_restore_rejects_changed_backup_hash_without_changing_targets(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    victim = next((backup_dir / "uploads").iterdir())
    victim.write_bytes(b"changed")

    with pytest.raises(restore.OpsError, match="雜湊"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert sorted(item.name for item in uploads.iterdir()) == ["prior.bin"]


def test_restore_rolls_back_when_failure_occurs_between_database_and_uploads(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target

    def fail_after_database(phase: str) -> None:
        if phase == "database_swapped":
            raise OSError("injected restore failure")

    with pytest.raises(OSError, match="injected"):
        _run(backup_dir, target, confirm=True, hook=fail_after_database)

    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not _required_journal_path(database).exists()


def test_restore_preserves_existing_wal_and_shm_on_failed_transaction(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    wal = Path(f"{database}-wal")
    shm = Path(f"{database}-shm")
    wal.write_bytes(b"old wal bytes")
    shm.write_bytes(b"old shm bytes")

    def fail_once(phase: str) -> None:
        if phase == "after_install_database":
            raise OSError("injected after DB rename")

    with pytest.raises(OSError, match="injected"):
        _run(backup_dir, target, confirm=True, hook=fail_once)

    assert database.read_bytes() == prior_database
    assert wal.read_bytes() == b"old wal bytes"
    assert shm.read_bytes() == b"old shm bytes"
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not _required_journal_path(database).exists()


@pytest.mark.parametrize(
    "failure_point",
    [
        "before_archive_database",
        "after_archive_database",
        "before_archive_wal",
        "after_archive_wal",
        "before_archive_shm",
        "after_archive_shm",
        "before_archive_uploads",
        "after_archive_uploads",
        "before_install_database",
        "after_install_database",
        "before_install_uploads",
        "after_install_uploads",
    ],
)
def test_restore_forward_rename_faults_restore_all_original_bytes(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    failure_point: str,
) -> None:
    database, uploads, prior_database = target
    wal = Path(f"{database}-wal")
    shm = Path(f"{database}-shm")
    wal.write_bytes(b"stable wal")
    shm.write_bytes(b"stable shm")

    def fail_at(phase: str) -> None:
        if phase == failure_point:
            raise OSError(f"injected {phase}")

    with pytest.raises(OSError, match="injected"):
        _run(backup_dir, target, confirm=True, hook=fail_at)

    assert database.read_bytes() == prior_database
    assert wal.read_bytes() == b"stable wal"
    assert shm.read_bytes() == b"stable shm"
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not _required_journal_path(database).exists()


@pytest.mark.parametrize(
    "rollback_point",
    [
        "rollback_before_dispose_0",
        "rollback_before_dispose_3",
        "rollback_after_dispose_0",
        "rollback_after_dispose_3",
        *(f"rollback_before_restore_{index}" for index in range(4)),
        *(f"rollback_after_restore_{index}" for index in range(4)),
        *(f"rollback_before_cleanup_{index}" for index in (0, 3)),
        *(f"rollback_after_cleanup_{index}" for index in (0, 3)),
    ],
)
def test_restore_rollback_interruption_is_reentrant(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    rollback_point: str,
) -> None:
    database, uploads, prior_database = target
    wal = Path(f"{database}-wal")
    shm = Path(f"{database}-shm")
    wal.write_bytes(b"stable wal")
    shm.write_bytes(b"stable shm")
    fired = False

    def fail_once(phase: str) -> None:
        nonlocal fired
        if phase == "after_install_uploads" or (
            phase == rollback_point and not fired
        ):
            if phase == rollback_point:
                fired = True
            raise OSError(f"injected {phase}")

    with pytest.raises(OSError, match="injected"):
        _run(backup_dir, target, confirm=True, hook=fail_once)

    assert _required_journal_path(database).is_file()
    recovered = _run(backup_dir, target, confirm=True)
    assert recovered["status"] == "ROLLED_BACK"
    assert database.read_bytes() == prior_database
    assert wal.read_bytes() == b"stable wal"
    assert shm.read_bytes() == b"stable shm"
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not _required_journal_path(database).exists()


@pytest.mark.parametrize("sidecar", ["-wal", "-shm"])
def test_restore_keeps_unknown_sidecar_and_journal_on_rollback(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    sidecar: str,
) -> None:
    database, uploads, prior_database = target
    original = Path(f"{database}{sidecar}")
    original.write_bytes(f"old{sidecar}".encode())
    unknown = f"unrecognized{sidecar}".encode()

    def inject_unknown_sidecar(phase: str) -> None:
        if phase == "after_install_database":
            Path(f"{database}{sidecar}").write_bytes(unknown)
            raise OSError("injected unknown sidecar")

    with pytest.raises(restore.OpsError, match="無法證明屬於本次交易"):
        _run(backup_dir, target, confirm=True, hook=inject_unknown_sidecar)

    assert Path(f"{database}{sidecar}").read_bytes() == unknown
    assert database.read_bytes() == prior_database
    journal_path = _required_journal_path(database)
    assert journal_path is not None and journal_path.is_file()
    journal = json.loads(journal_path.read_text())
    uploads_item = next(
        item for item in journal["items"] if item["target"] == str(uploads)
    )
    archived_uploads = Path(uploads_item["archive"])
    assert (
        restore._fingerprint(archived_uploads) == uploads_item["original_hash"]
    )
    assert (archived_uploads / "prior.bin").read_bytes() == b"old upload"


def test_restore_default_record_is_outside_backup_and_allows_repeat(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    first = _run(backup_dir, target, confirm=True)
    second = _run(backup_dir, target, confirm=True)

    assert Path(first["record"]).parent != backup_dir
    assert Path(second["record"]).parent != backup_dir
    assert (backup_dir / "manifest.json").is_file()
    assert first["record"] != second["record"]
    assert first["status"] == second["status"] == "RESTORED"


@pytest.mark.parametrize("mode", ["DELETE", "WAL"])
@pytest.mark.parametrize("read_only", [False, True])
def test_restore_check_only_twice_does_not_change_backup_tree(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    mode: str,
    read_only: bool,
) -> None:
    source_database = backup_dir / "database" / "inspectflow.db"
    connection = sqlite3.connect(source_database)
    try:
        actual_mode = connection.execute(
            f"PRAGMA journal_mode={mode}"
        ).fetchone()[0]
        assert actual_mode == mode.lower()
    finally:
        connection.close()
    manifest_path = backup_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["database"]["sha256"] = sha256_file(source_database)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    members = {
        "database/inspectflow.db": manifest["database"]["sha256"],
        "manifest.json": sha256_file(manifest_path),
    }
    members.update(
        {item["path"]: item["sha256"] for item in manifest["uploads"]["files"]}
    )
    (backup_dir / "SHA256SUMS").write_text(
        "".join(
            f"{digest}  {name}\n" for name, digest in sorted(members.items())
        )
    )
    restore._expected_files(backup_dir, manifest)
    assert not Path(f"{source_database}-wal").exists()
    assert not Path(f"{source_database}-shm").exists()
    header = source_database.read_bytes()[:20]
    expected_header = b"\x02\x02" if mode == "WAL" else b"\x01\x01"
    assert header[18:20] == expected_header

    def snapshot() -> dict[str, tuple[int, str]]:
        result = {}
        for item in backup_dir.rglob("*"):
            if item.is_file():
                result[item.relative_to(backup_dir).as_posix()] = (
                    item.stat().st_size,
                    sha256_file(item),
                )
        return result

    before = snapshot()
    owned_paths = [backup_dir, *backup_dir.rglob("*")]
    try:
        if read_only:
            for item in owned_paths:
                item.chmod(0o555 if item.is_dir() else 0o444)
        first = _run(backup_dir, target)
        middle = snapshot()
        assert before == middle, "first check-only changed backup files"
        second = _run(backup_dir, target)
        assert first["status"] == second["status"] == "CHECK_ONLY"
        assert before == snapshot()
        for _ in range(2):
            assert (
                _run(backup_dir, target, confirm=True)["status"] == "RESTORED"
            )
            assert before == snapshot()
            database, _, _ = target
            assert database.read_bytes() == source_database.read_bytes()
            assert not Path(f"{database}-wal").exists()
            assert not Path(f"{database}-shm").exists()
        assert not Path(f"{source_database}-wal").exists()
        assert not Path(f"{source_database}-shm").exists()
    finally:
        for item in owned_paths:
            item.chmod(0o755 if item.is_dir() else 0o644)


@pytest.mark.parametrize("failure", ["temporary_directory", "copy"])
def test_restore_verification_temp_failure_preserves_all_data(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
    failure: str,
) -> None:
    """驗證用暫存空間不可用時，備份及目前資料都不得被更動。"""
    database, uploads, prior_database = target
    before = {
        path.relative_to(backup_dir).as_posix(): sha256_file(path)
        for path in backup_dir.rglob("*")
        if path.is_file()
    }

    def unavailable(*_args, **_kwargs):
        raise OSError("verification temporary storage unavailable")

    if failure == "temporary_directory":
        monkeypatch.setattr(
            restore.tempfile, "TemporaryDirectory", unavailable
        )
    else:
        monkeypatch.setattr(restore.shutil, "copyfile", unavailable)
    with pytest.raises(OSError, match="temporary storage unavailable"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not _required_journal_path(database).exists()
    assert before == {
        path.relative_to(backup_dir).as_posix(): sha256_file(path)
        for path in backup_dir.rglob("*")
        if path.is_file()
    }


def test_restore_refuses_running_service_lock(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    with restore.restore_active_lock(exclusive=False):
        with pytest.raises(restore.OpsError, match="服務仍開著"):
            _run(backup_dir, target, confirm=True)
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def _require_readable_proc_descriptors(tmp_path: Path) -> None:
    """以獨立 OS 呼叫校準權限；只因真實 PermissionError 略過。"""
    proc = Path("/proc")
    try:
        calibration = tmp_path / "proc-permission-calibration"
        with calibration.open("wb") as owned:
            descriptor = proc / "self" / "fd" / str(owned.fileno())
            assert descriptor.stat().st_ino == calibration.stat().st_ino
        (proc / "locks").read_bytes()
        for process in proc.iterdir():
            if not process.name.isdigit():
                continue
            try:
                descriptors = list((process / "fd").iterdir())
            except FileNotFoundError:
                continue
            for descriptor in descriptors:
                try:
                    os.readlink(descriptor)
                    descriptor.stat()
                except FileNotFoundError:
                    continue
    except PermissionError as error:
        pytest.skip(f"獨立 OS 探針確認 /proc 開檔權限不足：{error}")


@pytest.mark.usefixtures("real_restore_environment")
@pytest.mark.skipif(
    not Path("/proc/locks").is_file(), reason="需要 Linux /proc，macOS 未執行"
)
def test_restore_open_file_probe_rejects_own_open_sqlite_handle(
    tmp_path: Path,
) -> None:
    """自己仍開著資料庫時，必須實際走 Linux inode 探針拒絕。"""
    database = tmp_path / "open.db"
    connection = sqlite3.connect(database)
    try:
        with pytest.raises(restore.OpsError, match="仍被服務"):
            restore._open_file_probe({database})
    finally:
        connection.close()


@pytest.mark.usefixtures("real_restore_environment")
@pytest.mark.skipif(
    not Path("/proc/locks").is_file(), reason="需要 Linux /proc，macOS 未執行"
)
def test_restore_open_file_probe_accepts_closed_sqlite_handle(
    tmp_path: Path,
) -> None:
    """全 /proc 可讀時，關閉連線後才允許離線探針通過。"""
    database = tmp_path / "closed.db"
    connection = sqlite3.connect(database)
    connection.close()
    _require_readable_proc_descriptors(tmp_path)
    restore._open_file_probe({database})


def test_restore_rejects_unknown_revision_before_replacement(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    manifest_path = backup_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["alembic"]["revision"] = "unknown-revision"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    sums_path = backup_dir / "SHA256SUMS"
    lines = sums_path.read_text().splitlines()
    lines[-1] = f"{sha256_file(manifest_path)}  manifest.json"
    sums_path.write_text("\n".join(lines) + "\n")

    with pytest.raises(restore.OpsError, match="revision"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert sorted(item.name for item in uploads.iterdir()) == ["prior.bin"]


def test_restore_rejects_symlink_in_backup_without_changing_targets(
    backup_dir: Path, target: tuple[Path, Path, bytes], tmp_path: Path
) -> None:
    database, uploads, prior_database = target
    victim = next((backup_dir / "uploads").iterdir())
    outside = tmp_path / "outside.bin"
    outside.write_bytes(victim.read_bytes())
    victim.unlink()
    victim.symlink_to(outside)

    with pytest.raises(restore.OpsError, match="符號連結"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert sorted(item.name for item in uploads.iterdir()) == ["prior.bin"]


@pytest.mark.parametrize(
    "overlap", ["backup_uploads", "backup_database", "nested_db"]
)
def test_restore_rejects_nested_backup_and_target_paths(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    overlap: str,
) -> None:
    database, uploads, _ = target
    if overlap == "backup_uploads":
        bad_database, bad_uploads = database, backup_dir / "uploads"
    elif overlap == "backup_database":
        bad_database, bad_uploads = (
            backup_dir / "database" / "inspectflow.db",
            uploads,
        )
    else:
        bad_database, bad_uploads = (
            uploads / "nested" / "inspectflow.db",
            uploads,
        )

    with pytest.raises(restore.OpsError, match="包含或重疊"):
        restore._preflight(
            backup_dir, bad_database, bad_uploads, IMAGE_REF, False
        )


def test_restore_rejects_record_directory_nested_in_uploads(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior_database = target
    with pytest.raises(restore.OpsError, match="重疊|不可包含"):
        _run(backup_dir, target, confirm=True, record_dir=uploads / "records")
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


@pytest.mark.parametrize(
    "record_target", ["database", "wal", "shm", "uploads", "backup", "dotdot"]
)
def test_restore_rejects_record_directory_equal_to_protected_target(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    record_target: str,
) -> None:
    database, uploads, prior_database = target
    record_dirs = {
        "database": database,
        "wal": Path(f"{database}-wal"),
        "shm": Path(f"{database}-shm"),
        "uploads": uploads,
        "backup": backup_dir,
        "dotdot": uploads.parent / uploads.name / ".." / uploads.name,
    }
    with pytest.raises(restore.OpsError, match="重疊|不可包含"):
        _run(
            backup_dir,
            target,
            confirm=True,
            record_dir=record_dirs[record_target],
        )
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def test_restore_recovery_rejects_record_path_retargeted_to_database(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, _, prior_database = target
    real_rollback = restore._rollback

    def fail_rollback(*_args, **_kwargs) -> None:
        raise OSError("leave journal for recovery test")

    def fail_after_database(phase: str) -> None:
        if phase == "after_install_database":
            raise OSError("swap failure")

    monkeypatch.setattr(restore, "_rollback", fail_rollback)
    with pytest.raises(OSError, match="leave journal"):
        _run(
            backup_dir,
            target,
            confirm=True,
            hook=fail_after_database,
        )
    journal_path = _required_journal_path(database)
    assert journal_path is not None
    journal = json.loads(journal_path.read_text())
    journal["record"] = str(database)
    journal_path.write_text(json.dumps(journal))
    monkeypatch.setattr(restore, "_rollback", real_rollback)
    before_recovery = database.read_bytes()

    with pytest.raises(restore.OpsError, match="record"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == before_recovery
    assert before_recovery != prior_database
    assert journal_path.is_file()


def test_restore_rejects_record_directory_symlink(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    tmp_path: Path,
) -> None:
    database, uploads, prior_database = target
    link = tmp_path / "records-link"
    link.symlink_to(uploads, target_is_directory=True)

    with pytest.raises(restore.OpsError, match="符號連結"):
        _run(backup_dir, target, confirm=True, record_dir=link)

    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def test_restore_reenters_after_partial_recursive_delete(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, uploads, prior_database = target
    real_rmtree = restore.shutil.rmtree
    interrupted = False

    def partial_rmtree(path, *args, **kwargs) -> None:
        nonlocal interrupted
        if Path(path).name.endswith("-discard-uploads") and not interrupted:
            interrupted = True
            child = next(Path(path).iterdir())
            if child.is_file():
                child.unlink()
            raise OSError("injected partial rmtree")
        real_rmtree(path, *args, **kwargs)

    monkeypatch.setattr(restore.shutil, "rmtree", partial_rmtree)

    with pytest.raises(OSError, match="partial rmtree"):
        _run(
            backup_dir,
            target,
            confirm=True,
            hook=lambda phase: (
                (_ for _ in ()).throw(OSError("start rollback"))
                if phase == "after_install_uploads"
                else None
            ),
        )

    journal_path = _required_journal_path(database)
    assert journal_path is not None and journal_path.is_file()
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    monkeypatch.setattr(restore.shutil, "rmtree", real_rmtree)
    result = _run(backup_dir, target, confirm=True)

    assert result["status"] == "ROLLED_BACK"
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not journal_path.exists()


def test_restore_checks_combined_same_filesystem_space_and_actual_file_sizes(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, uploads, prior_database = target
    source_database = backup_dir / "database" / database.name
    source_upload = next((backup_dir / "uploads").iterdir())
    combined_size = (
        source_database.stat().st_size + source_upload.stat().st_size
    )
    monkeypatch.setattr(
        restore.shutil,
        "disk_usage",
        lambda _path: SimpleNamespace(free=combined_size - 1),
    )

    with pytest.raises(restore.OpsError, match="空間不足"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def test_restore_rejects_manifest_size_smaller_than_actual_file(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
) -> None:
    database, uploads, prior_database = target
    manifest_path = backup_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    manifest["uploads"]["files"][0]["size"] = -1
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    sums_path = backup_dir / "SHA256SUMS"
    lines = sums_path.read_text().splitlines()
    manifest_hash = sha256_file(manifest_path)
    sums_path.write_text(
        "\n".join(
            f"{manifest_hash}  manifest.json"
            if line.endswith("  manifest.json")
            else line
            for line in lines
        )
        + "\n"
    )

    with pytest.raises(restore.OpsError, match="完整性檢查"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


@pytest.mark.parametrize("link_kind", ["direct", "broken", "chain"])
def test_restore_recovery_rejects_stage_parent_symlink_before_any_change(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    link_kind: str,
) -> None:
    """journal 的暫存父路徑即使有合法字首，也不能跳至外部資料。"""
    database, uploads, _ = target
    real_rollback = restore._rollback

    def leave_journal(*_args, **_kwargs):
        raise OSError("leave transaction for stage-link test")

    def fail_after_install(phase: str) -> None:
        if phase == "after_install_database":
            raise OSError("injected install failure")

    monkeypatch.setattr(restore, "_rollback", leave_journal)
    with pytest.raises(OSError, match="stage-link"):
        _run(backup_dir, target, confirm=True, hook=fail_after_install)
    monkeypatch.setattr(restore, "_rollback", real_rollback)
    journal_path = _required_journal_path(database)
    assert journal_path is not None
    journal = json.loads(journal_path.read_text())
    external = tmp_path / "unrelated" / "nested"
    external.mkdir(parents=True)
    victim = external / database.name
    victim.write_bytes(b"unrelated external data")
    parent_link = database.parent / ".inspectflow-restore-stage-db-link"
    if link_kind == "broken":
        parent_link.symlink_to(external / "missing", target_is_directory=True)
    elif link_kind == "chain":
        middle = tmp_path / "intermediate-link"
        middle.symlink_to(external, target_is_directory=True)
        parent_link.symlink_to(middle, target_is_directory=True)
    else:
        parent_link.symlink_to(external, target_is_directory=True)
    journal["items"][0]["stage"] = str(parent_link / database.name)
    journal_path.write_text(json.dumps(journal))
    journal_before = journal_path.read_bytes()
    database_before = database.read_bytes()
    archives_before = {
        item["archive"]: restore._fingerprint(Path(item["archive"]))
        for item in journal["items"]
    }
    uploads_before = restore._fingerprint(uploads)

    with pytest.raises(restore.OpsError, match="符號連結"):
        _run(backup_dir, target, confirm=True)

    assert database.read_bytes() == database_before
    assert victim.read_bytes() == b"unrelated external data"
    assert restore._fingerprint(uploads) == uploads_before
    assert journal_path.read_bytes() == journal_before
    assert archives_before == {
        item["archive"]: restore._fingerprint(Path(item["archive"]))
        for item in journal["items"]
    }


@pytest.mark.parametrize(
    ("separate_temp_fs", "insufficient"),
    [
        (False, "none"),
        (False, "shared"),
        (True, "none"),
        (True, "temporary"),
        (True, "target"),
    ],
)
def test_restore_counts_verification_copy_peak_space_by_filesystem(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    separate_temp_fs: bool,
    insufficient: str,
) -> None:
    """驗證副本與stage共用磁碟時合算，不同磁碟則逐顆檢查。"""
    database, uploads, prior_database = target
    temporary_root = tmp_path / "verification-tmp"
    temporary_root.mkdir()
    monkeypatch.setattr(
        restore.tempfile, "gettempdir", lambda: str(temporary_root)
    )
    database_size = (backup_dir / "database/inspectflow.db").stat().st_size
    uploads_size = sum(
        path.stat().st_size for path in (backup_dir / "uploads").iterdir()
    )
    reserve = 1024 * 1024
    target_free = database_size + uploads_size + reserve
    temporary_free = database_size + reserve
    if not separate_temp_fs:
        target_free += database_size
    if insufficient in {"target", "shared"}:
        target_free -= 1
    if insufficient == "temporary":
        temporary_free -= 1
    real_stat = Path.stat
    target_device = database.parent.stat().st_dev

    def capacity_stat(path: Path, *args, **kwargs):
        original = real_stat(path, *args, **kwargs)
        if path == temporary_root and separate_temp_fs:
            fields = list(original)
            fields[2] = target_device + 1
            return os.stat_result(fields)
        return original

    def free_space(path):
        available = (
            temporary_free if Path(path) == temporary_root else target_free
        )
        return SimpleNamespace(free=available)

    monkeypatch.setattr(Path, "stat", capacity_stat)
    monkeypatch.setattr(restore.shutil, "disk_usage", free_space)
    if insufficient == "none":
        assert _run(backup_dir, target)["status"] == "CHECK_ONLY"
    else:
        with pytest.raises(restore.OpsError, match="空間不足"):
            _run(backup_dir, target, confirm=True)
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


@pytest.mark.parametrize("alias_kind", ["stage", "record", "canonical"])
def test_restore_recovery_uses_only_canonical_journal_paths(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    alias_kind: str,
) -> None:
    """檢查用expanduser與操作用raw路徑必須指向同一個資料位置。"""
    database, uploads, prior_database = target
    real_rollback = restore._rollback

    def leave_journal(*_args, **_kwargs):
        raise OSError("leave journal for canonical-path test")

    def fail_after_install(phase: str) -> None:
        if phase == "after_install_database":
            raise OSError("injected install failure")

    monkeypatch.setattr(restore, "_rollback", leave_journal)
    with pytest.raises(OSError, match="canonical-path"):
        _run(backup_dir, target, confirm=True, hook=fail_after_install)
    monkeypatch.setattr(restore, "_rollback", real_rollback)
    journal_path = _required_journal_path(database)
    assert journal_path is not None
    journal = json.loads(journal_path.read_text())
    working = tmp_path / "maintenance-cwd"
    working.mkdir()
    monkeypatch.chdir(working)
    if alias_kind == "stage":
        raw_path = (
            Path("~/.inspectflow-restore-stage-db-alias") / database.name
        )
        expanded = (
            database.parent
            / ".inspectflow-restore-stage-db-alias"
            / database.name
        )
        journal["items"][0]["stage"] = str(raw_path)
    else:
        filename = f"restore-{journal['id']}.json"
        raw_path = Path("~/.inspectflow-restore-records") / filename
        expanded = (
            backup_dir.parent / ".inspectflow-restore-records" / filename
        )
        if alias_kind == "record":
            journal["record"] = str(raw_path)
    literal_victim = working / raw_path
    literal_victim.parent.mkdir(parents=True)
    literal_victim.write_bytes(b"unrelated literal-tilde data")
    real_expanduser = Path.expanduser

    def synthetic_expanduser(path: Path) -> Path:
        if path == raw_path:
            return expanded
        return real_expanduser(path)

    monkeypatch.setattr(Path, "expanduser", synthetic_expanduser)
    journal_path.write_text(json.dumps(journal))
    before_journal = journal_path.read_bytes()
    before_database = database.read_bytes()
    before_uploads = restore._fingerprint(uploads)
    before_archives = {
        item["archive"]: restore._fingerprint(Path(item["archive"]))
        for item in journal["items"]
    }
    if alias_kind == "canonical":
        assert (
            _run(backup_dir, target, confirm=True)["status"] == "ROLLED_BACK"
        )
        assert database.read_bytes() == prior_database
        assert (uploads / "prior.bin").read_bytes() == b"old upload"
        assert not journal_path.exists()
    else:
        with pytest.raises(restore.OpsError, match="path"):
            _run(backup_dir, target, confirm=True)
        assert database.read_bytes() == before_database
        assert restore._fingerprint(uploads) == before_uploads
        assert journal_path.read_bytes() == before_journal
        assert before_archives == {
            item["archive"]: restore._fingerprint(Path(item["archive"]))
            for item in journal["items"]
        }
    assert literal_victim.read_bytes() == b"unrelated literal-tilde data"


@pytest.mark.parametrize("requested", [None, "bad", "0:0", "1:-1"])
def test_root_restore_requires_valid_explicit_runtime_owner_before_lock(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, requested: str | None
) -> None:
    monkeypatch.setattr(restore.os, "geteuid", lambda: 0)

    def forbidden(**_kwargs):
        raise AssertionError("identity must be checked before opening lock")

    monkeypatch.setattr(restore, "restore_active_lock", forbidden)
    with pytest.raises(restore.OpsError):
        restore.run_restore(
            tmp_path / "backup",
            tmp_path / "db",
            tmp_path / "uploads",
            IMAGE_REF,
            allow_upgrade=False,
            confirm=True,
            runtime_owner=requested,
        )


def test_staged_metadata_is_fd_bound_and_private(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = tmp_path / "new-stage"
    (root / "nested").mkdir(parents=True)
    (root / "nested/photo").write_bytes(b"new data")
    observed = []

    def record(descriptor, uid, gid):
        info = os.fstat(descriptor)
        observed.append((uid, gid, info.st_mode & 0o777))

    monkeypatch.setattr(restore.os, "fchown", record)
    restore._prepare_runtime_metadata(root, (999, 999))
    assert sorted(observed) == [
        (999, 999, 0o600),
        (999, 999, 0o700),
        (999, 999, 0o700),
    ]
    assert (root / "nested/photo").read_bytes() == b"new data"


def test_staged_owner_failure_precedes_data_swap(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, uploads, prior = target
    original = database.stat()

    def denied(*_args):
        raise PermissionError("staged chown denied")

    monkeypatch.setattr(restore, "_prepare_runtime_metadata", denied)
    with pytest.raises(PermissionError, match="staged chown"):
        _run(backup_dir, target, confirm=True)
    assert database.read_bytes() == prior
    assert (
        database.stat().st_uid,
        database.stat().st_gid,
        database.stat().st_mode,
    ) == (original.st_uid, original.st_gid, original.st_mode)
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def test_rollback_preserves_original_metadata(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior = target
    database.chmod(0o640)
    uploads.chmod(0o750)
    before = [
        (path.stat().st_uid, path.stat().st_gid, path.stat().st_mode)
        for path in (database, uploads)
    ]

    def fail(phase):
        if phase == "after_install_uploads":
            raise OSError("rollback metadata probe")

    with pytest.raises(OSError, match="metadata probe"):
        _run(backup_dir, target, confirm=True, hook=fail)
    assert before == [
        (path.stat().st_uid, path.stat().st_gid, path.stat().st_mode)
        for path in (database, uploads)
    ]
    assert database.read_bytes() == prior


def test_real_staged_chown_error_prevents_any_install(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, uploads, prior = target
    monkeypatch.setattr(restore.os, "geteuid", lambda: 0)

    def deny_nonempty(fd, _uid, _gid):
        if os.fstat(fd).st_size > 0:
            raise PermissionError("staged fchown failed")

    monkeypatch.setattr(restore.os, "fchown", deny_nonempty)
    with pytest.raises(PermissionError, match="staged fchown"):
        restore.run_restore(
            backup_dir,
            database,
            uploads,
            IMAGE_REF,
            allow_upgrade=False,
            confirm=True,
            runtime_owner="999:999",
        )
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


@pytest.mark.parametrize("bad_path", [None, 4, [], {}])
def test_manifest_upload_path_must_be_text_before_any_change(
    backup_dir: Path, target: tuple[Path, Path, bytes], bad_path
) -> None:
    database, uploads, prior = target
    manifest = restore._load_manifest(backup_dir)
    manifest["uploads"]["files"][0]["path"] = bad_path
    with pytest.raises(restore.OpsError):
        restore._expected_files(backup_dir, manifest)
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


@pytest.mark.parametrize("mounted", [True, False])
def test_restore_mount_root_rejected_and_parent_bind_child_accepted(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
    mounted: bool,
) -> None:
    database, uploads, prior = target
    monkeypatch.setattr(
        restore, "_mount_points", lambda: {uploads} if mounted else {Path("/")}
    )
    if mounted:
        with pytest.raises(restore.OpsError, match="掛載根"):
            _run(backup_dir, target, confirm=True)
    else:
        assert _run(backup_dir, target)["status"] == "CHECK_ONLY"
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def test_restore_mountinfo_preserves_bind_mount_and_escaped_names() -> None:
    text = (
        r"1 0 0:1 / / rw - rootfs rootfs rw"
        + "\n"
        + r"2 1 0:1 / /restore\040target/uploads rw - ext4 source rw"
    )
    assert restore._parse_mountinfo(text) == {
        Path("/"),
        Path("/restore target/uploads"),
    }
    for text in ("", "broken", r"1 0 0:1 / /bad\777 rw - ext4 source rw"):
        with pytest.raises(restore.OpsError):
            restore._parse_mountinfo(text)


def test_restore_unwritable_parent_is_preflight_failure(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database, uploads, prior = target
    monkeypatch.setattr(restore, "_mount_points", lambda: set())
    monkeypatch.setattr(restore.os, "access", lambda *_args: False)
    with pytest.raises(restore.OpsError, match="父目錄"):
        _run(backup_dir, target, confirm=True)
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"


def _main_arguments(
    backup_dir: Path, database: Path, uploads: Path
) -> list[str]:
    return [
        "--backup",
        str(backup_dir),
        "--database",
        str(database),
        "--uploads",
        str(uploads),
        "--current-image-ref",
        IMAGE_REF,
        "--runtime-owner",
        f"{os.geteuid()}:{os.getegid()}",
    ]


@pytest.mark.parametrize("confirm", [False, True])
def test_main_accepts_fresh_database_target_without_creating_it_on_preview(
    backup_dir: Path, target: tuple[Path, Path, bytes], confirm: bool
) -> None:
    database, uploads, _ = target
    database.unlink()
    (uploads / "prior.bin").unlink()
    source_hash = sha256_file(backup_dir / "database/inspectflow.db")
    args = _main_arguments(backup_dir, database, uploads)
    assert restore.main(args + (["--confirm"] if confirm else [])) == 0
    assert database.exists() is confirm
    assert sha256_file(backup_dir / "database/inspectflow.db") == source_hash
    if confirm:
        assert database.stat().st_uid == os.geteuid()
        assert database.stat().st_mode & 0o777 == 0o600
        assert uploads.stat().st_mode & 0o777 == 0o700
        assert restore.main(args + ["--confirm"]) == 0
        assert sha256_file(database) == source_hash
    else:
        assert list(uploads.iterdir()) == []


@pytest.mark.parametrize(
    "alias",
    [
        "db_leaf",
        "db_parent",
        "uploads_leaf",
        "uploads_parent",
        "default_db",
        "default_uploads",
    ],
)
def test_main_rejects_target_symlinks_before_touching_any_data(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    alias: str,
) -> None:
    database, uploads, prior = target
    db_arg, uploads_arg = database, uploads
    link = tmp_path / "target-link"
    if alias in {"db_leaf", "default_db"}:
        link.symlink_to(database)
        db_arg = link
    elif alias == "db_parent":
        link.symlink_to(database.parent, target_is_directory=True)
        db_arg = link / database.name
    elif alias in {"uploads_leaf", "default_uploads"}:
        link.symlink_to(uploads, target_is_directory=True)
        uploads_arg = link
    else:
        link.symlink_to(uploads.parent, target_is_directory=True)
        uploads_arg = link / uploads.name
    args = _main_arguments(backup_dir, db_arg, uploads_arg)
    if alias == "default_db":
        del args[args.index("--database") : args.index("--database") + 2]
        monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{link}")
    if alias == "default_uploads":
        del args[args.index("--uploads") : args.index("--uploads") + 2]
        monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(link))
    before = {
        str(path): sha256_file(path)
        for path in backup_dir.rglob("*")
        if path.is_file()
    }
    assert restore.main(args + ["--confirm"]) == 2
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert before == {
        str(path): sha256_file(path)
        for path in backup_dir.rglob("*")
        if path.is_file()
    }


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://user:private-secret@localhost/db",
        "sqlite://",
        "sqlite:///:memory:",
        "sqlite:///file:demo?mode=memory&uri=true",
        "sqlite://user:private-secret@host:invalid/db",
    ],
)
def test_main_rejects_unsupported_database_config_even_with_explicit_target(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    url: str,
) -> None:
    database, uploads, prior = target
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", url)
    assert (
        restore.main(
            _main_arguments(backup_dir, database, uploads) + ["--confirm"]
        )
        == 2
    )
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert "private-secret" not in capsys.readouterr().err


def test_main_existing_target_check_and_repeat_restore_control(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    database, uploads, prior = target
    args = _main_arguments(backup_dir, database, uploads)
    assert restore.main(args) == 0
    assert database.read_bytes() == prior
    for _ in range(2):
        assert restore.main(args + ["--confirm"]) == 0
    assert sha256_file(database) == sha256_file(
        backup_dir / "database/inspectflow.db"
    )


def test_restore_verified_phase_recovery_is_reentrant(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """已驗證階段被中止後，復原本身再被中止，仍可重入完成。"""
    database, uploads, _ = target
    journal = _required_journal_path(database)
    real_unlink = Path.unlink
    real_write_json = restore._write_json

    def fail_to_remove_journal(self: Path, *args, **kwargs) -> None:
        if self == journal:
            raise OSError("process stopped after verified")
        real_unlink(self, *args, **kwargs)

    def killed_before_phase_update(path: Path, value: dict) -> None:
        if value.get("phase") == "rolling_back":
            raise KeyboardInterrupt("process killed before rollback")
        real_write_json(path, value)

    monkeypatch.setattr(Path, "unlink", fail_to_remove_journal)
    monkeypatch.setattr(restore, "_write_json", killed_before_phase_update)
    with pytest.raises(KeyboardInterrupt):
        _run(backup_dir, target, confirm=True)
    monkeypatch.setattr(Path, "unlink", real_unlink)
    monkeypatch.setattr(restore, "_write_json", real_write_json)
    assert json.loads(journal.read_text())["phase"] == "verified"

    real_write = restore._write_json
    interrupted = False

    def interrupt_recovery(path: Path, value: dict) -> None:
        nonlocal interrupted
        if not interrupted:
            interrupted = True
            raise KeyboardInterrupt("process killed during recovery")
        real_write(path, value)

    monkeypatch.setattr(restore, "_write_json", interrupt_recovery)
    with pytest.raises(KeyboardInterrupt):
        _run(backup_dir, target, confirm=True)
    monkeypatch.setattr(restore, "_write_json", real_write)
    assert journal.is_file()

    result = _run(backup_dir, target, confirm=True)
    assert result["status"] == "RECOVERED"
    assert not journal.exists()
    with sqlite3.connect(database) as connection:
        assert connection.execute("SELECT 1 FROM projects").fetchone()
    assert not (uploads / "prior.bin").exists()


@pytest.fixture
def orphan_backup_dir(world: World, backup_dir: Path, tmp_path: Path) -> Path:
    """來源上傳區多一個孤兒檔時做的備份（備份指令視為警告）。"""
    orphan = world.uploads / "00000000-0000-4000-8000-000000000001"
    orphan.write_bytes(b"left behind by a rolled back upload")
    output = tmp_path / "orphan-backups"
    assert (
        backup.main(
            [
                "--output",
                str(output),
                "--image",
                IMAGE,
                "--image-digest",
                DIGEST,
                "--keep-forever",
            ]
        )
        == 0
    )
    return next(output.glob("inspectflow-backup-*-keep"))


def test_restore_lists_backup_warnings_but_does_not_block(
    orphan_backup_dir: Path,
    target: tuple[Path, Path, bytes],
    capsys: pytest.CaptureFixture[str],
) -> None:
    """備份手冊視孤兒檔為正常；還原只擋錯誤，警告列出後繼續。"""
    database, uploads, _ = target
    arguments = [
        "--backup",
        str(orphan_backup_dir),
        "--current-image-ref",
        IMAGE_REF,
        "--database",
        str(database),
        "--uploads",
        str(uploads),
    ]
    assert restore.main(arguments) == 0
    assert "警告（不影響還原）" in capsys.readouterr().out
    assert restore.main([*arguments, "--confirm"]) == 0
    assert "警告（不影響還原）" in capsys.readouterr().out
    with sqlite3.connect(database) as connection:
        assert connection.execute("SELECT 1 FROM projects").fetchone()


_KILLED_RESTORE_SCRIPT = """
import os
import sys
from pathlib import Path

from app.cli import restore

restore._open_file_probe = lambda paths: None
restore._mount_points = lambda: set()


def hook(phase):
    if phase == "database_swapped":
        os._exit(137)


backup, database, uploads, image_ref = sys.argv[1:5]
restore.run_restore(
    Path(backup),
    Path(database),
    Path(uploads),
    image_ref,
    allow_upgrade=False,
    confirm=True,
    _hook=hook,
)
"""


def test_killed_restore_blocks_services_until_confirm_finishes_it(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    capsys: pytest.CaptureFixture[str],
) -> None:
    """真的中止行程後：服務與 migrate 不得動資料；第一次 --confirm
    只復原到還原前並回非 0，第二次才完成還原。"""
    import subprocess
    import sys

    from alembic.config import Config

    from alembic import command
    from app.cli import ensure_initial_setup
    from app.storage.lock import restore_start_guard

    database, uploads, prior_database = target
    completed = subprocess.run(
        [
            sys.executable,
            "-c",
            _KILLED_RESTORE_SCRIPT,
            str(backup_dir),
            str(database),
            str(uploads),
            IMAGE_REF,
        ],
        cwd=Path(__file__).resolve().parents[2],
        check=False,
        capture_output=True,
    )
    assert completed.returncode == 137, completed.stderr.decode()
    journal = _required_journal_path(database)
    assert journal.is_file()
    swapped_database = database.read_bytes()
    assert swapped_database != prior_database

    with pytest.raises(RuntimeError, match="unfinished restore"):
        with restore_start_guard("app"):
            raise AssertionError("app must not start")
    with pytest.raises(RuntimeError, match="unfinished restore"):
        command.upgrade(
            Config(str(Path(__file__).resolve().parents[2] / "alembic.ini")),
            "head",
        )
    with pytest.raises(RuntimeError, match="unfinished restore"):
        ensure_initial_setup.guarded_main()
    assert database.read_bytes() == swapped_database

    arguments = [
        "--backup",
        str(backup_dir),
        "--current-image-ref",
        IMAGE_REF,
        "--database",
        str(database),
        "--uploads",
        str(uploads),
        "--confirm",
    ]
    capsys.readouterr()
    assert restore.main(arguments) == 1
    assert "尚未還原" in capsys.readouterr().err
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not journal.exists()

    assert restore.main(arguments) == 0
    assert database.read_bytes() != prior_database
    assert not (uploads / "prior.bin").exists()


def test_restore_same_version_other_digest_needs_allow_upgrade(
    backup_dir: Path, target: tuple[Path, Path, bytes]
) -> None:
    """同版本重建的 image（digest 不同）加 --allow-upgrade 可還原；
    digest 相同時多加反而拒絕。"""
    database, uploads, prior_database = target
    other_ref = f"{IMAGE}@sha256:" + "cd" * 32
    with pytest.raises(restore.OpsError, match="--allow-upgrade"):
        restore.run_restore(
            backup_dir,
            database,
            uploads,
            other_ref,
            allow_upgrade=False,
            confirm=True,
        )
    assert database.read_bytes() == prior_database
    with pytest.raises(restore.OpsError, match="不需要"):
        restore.run_restore(
            backup_dir,
            database,
            uploads,
            IMAGE_REF,
            allow_upgrade=True,
            confirm=True,
        )
    assert database.read_bytes() == prior_database
    result = restore.run_restore(
        backup_dir,
        database,
        uploads,
        other_ref,
        allow_upgrade=True,
        confirm=True,
    )
    assert result["status"] == "RESTORED"


@pytest.mark.usefixtures("real_restore_environment")
def test_proc_locks_waiter_lines_are_not_misread(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """/proc/locks 的等待者行（-> 開頭）欄位位移，不可誤判為持有鎖。"""
    from app.cli.restore import OpsError

    data = tmp_path / "x.db"
    data.write_bytes(b"x")
    info = data.stat()
    device = f"{os.major(info.st_dev):02x}:{os.minor(info.st_dev):02x}"
    holder = f"1: FLOCK  ADVISORY  WRITE 99 {device}:{info.st_ino} 0 EOF"
    waiter = f"1: -> FLOCK  ADVISORY  WRITE 98 {device}:{info.st_ino} 0 EOF"
    other = "2: FLOCK  ADVISORY  WRITE 5 00:00:1 0 EOF"
    real_read = Path.read_text

    def fake(self: Path, *args, **kwargs):
        if str(self) == "/proc/locks":
            return fake.content
        return real_read(self, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", fake)
    monkeypatch.setattr(Path, "is_dir", lambda self: True)
    monkeypatch.setattr(Path, "is_file", lambda self: True)
    monkeypatch.setattr(Path, "iterdir", lambda self: iter(()))
    fake.content = f"{other}\n{waiter}\n"
    restore._open_file_probe({data})
    fake.content = f"{other}\n{holder}\n"
    with pytest.raises(OpsError, match="核心檔案鎖"):
        restore._open_file_probe({data})


def test_restore_rollback_after_verified_phase_is_reentrant(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """已驗證後外部紀錄寫入失敗（磁碟滿）而開始復原，復原又在中途被
    中止：journal 已改成 rolling_back，再 --confirm 必須能完成復原。"""
    database, uploads, prior_database = target
    journal = _required_journal_path(database)
    real_write = restore._write_json
    failed = False

    def record_write_fails_after_verified(path: Path, value: dict) -> None:
        nonlocal failed
        if (
            not failed
            and value.get("phase") == "verified"
            and str(path) == value.get("record")
        ):
            failed = True
            raise OSError(28, "No space left on device")
        real_write(path, value)

    def stop_after_first_restore(phase: str) -> None:
        if phase == "rollback_after_restore_0":
            raise KeyboardInterrupt("process stopped during rollback")

    monkeypatch.setattr(
        restore, "_write_json", record_write_fails_after_verified
    )
    with pytest.raises(KeyboardInterrupt):
        _run(backup_dir, target, confirm=True, hook=stop_after_first_restore)
    monkeypatch.setattr(restore, "_write_json", real_write)
    assert failed
    assert json.loads(journal.read_text())["phase"] == "rolling_back"

    recovered = _run(backup_dir, target, confirm=True)
    assert recovered["status"] == "ROLLED_BACK"
    assert database.read_bytes() == prior_database
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert not journal.exists()

    assert _run(backup_dir, target, confirm=True)["status"] == "RESTORED"


def test_restore_keeps_verified_result_when_phase_update_fails(
    backup_dir: Path,
    target: tuple[Path, Path, bytes],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """標示 rolling_back 失敗時不開始復原：資料維持完整的還原結果，
    journal 仍是 verified，下次 --confirm 驗證後完成。"""
    database, uploads, prior_database = target
    journal = _required_journal_path(database)
    real_write = restore._write_json

    def fail_record_then_phase(path: Path, value: dict) -> None:
        if value.get("phase") == "verified" and str(path) == value.get(
            "record"
        ):
            raise OSError(28, "No space left on device")
        if value.get("phase") == "rolling_back":
            raise OSError(28, "No space left on device")
        real_write(path, value)

    monkeypatch.setattr(restore, "_write_json", fail_record_then_phase)
    with pytest.raises(OSError):
        _run(backup_dir, target, confirm=True)
    monkeypatch.setattr(restore, "_write_json", real_write)
    assert json.loads(journal.read_text())["phase"] == "verified"
    assert database.read_bytes() != prior_database
    assert not (uploads / "prior.bin").exists()

    assert _run(backup_dir, target, confirm=True)["status"] == "RECOVERED"
    assert not journal.exists()


@pytest.mark.parametrize(
    "fault",
    [
        "mkdir",
        "copy_db",
        "copy_uploads",
        "hash",
        "verify",
        "fsync",
        "metadata",
        "record",
        "journal",
    ],
)
def test_prejournal_failure_removes_only_owned_staging(
    backup_dir, target, monkeypatch, fault
):
    """PDP-R25：建 journal 前任一步失敗，清掉本次 stage，原件不動。"""
    database, uploads, prior = target
    sentinel = database.parent / ".inspectflow-restore-stage-db-unrelated"
    sentinel.mkdir()
    (sentinel / "keep").write_bytes(b"unrelated")
    original_mkdtemp = restore.tempfile.mkdtemp
    original_copy = restore.shutil.copyfile
    original_hash = restore.sha256_file
    original_write = restore._write_json

    def fail(*args, **kwargs):
        raise OSError("injected prejournal failure")

    def mkdir(*args, **kwargs):
        if kwargs.get("prefix") == restore._STAGE_UPLOADS_PREFIX:
            fail()
        return original_mkdtemp(*args, **kwargs)

    def copy(source, destination, *args, **kwargs):
        if (
            fault == "copy_db"
            and restore._STAGE_DATABASE_PREFIX in str(destination)
            or fault == "copy_uploads"
            and restore._STAGE_UPLOADS_PREFIX in str(destination)
        ):
            Path(destination).write_bytes(b"partial")
            fail()
        return original_copy(source, destination, *args, **kwargs)

    def digest(path):
        if restore._STAGE_DATABASE_PREFIX in str(path):
            fail()
        return original_hash(path)

    def write(path, value):
        if (fault == "journal") == (path == _required_journal_path(database)):
            fail()
        original_write(path, value)

    if fault == "mkdir":
        monkeypatch.setattr(restore.tempfile, "mkdtemp", mkdir)
    elif fault in {"copy_db", "copy_uploads"}:
        monkeypatch.setattr(restore.shutil, "copyfile", copy)
    elif fault == "hash":
        monkeypatch.setattr(restore, "sha256_file", digest)
    elif fault == "verify":
        original_verify = restore._verify_report

        def verify(db, up, manifest):
            if restore._STAGE_DATABASE_PREFIX in str(db):
                fail()
            return original_verify(db, up, manifest)

        monkeypatch.setattr(restore, "_verify_report", verify)
    elif fault == "fsync":
        monkeypatch.setattr(restore, "_fsync_tree", fail)
    elif fault == "metadata":
        monkeypatch.setattr(restore, "_prepare_runtime_metadata", fail)
    else:
        monkeypatch.setattr(restore, "_write_json", write)
    with pytest.raises(OSError, match="injected prejournal"):
        _run(backup_dir, target, confirm=True)
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert (sentinel / "keep").read_bytes() == b"unrelated"
    assert set(database.parent.glob(".inspectflow-restore-stage-*")) == {
        sentinel
    }
    assert not list(uploads.parent.glob(".inspectflow-restore-stage-*"))
    assert not _required_journal_path(database).exists()
    if fault == "journal":
        records = list(
            backup_dir.parent.glob(".inspectflow-restore-records/*.json")
        )
        assert len(records) == 1
        assert json.loads(records[0].read_text())["status"] == "failed"


def test_journal_write_ack_failure_preserves_stage_for_recovery(
    backup_dir, target, monkeypatch
):
    """journal 已寫出才報錯時，保留復原所需的 stage，重試可安全回復。"""
    database, uploads, prior = target
    original = restore._write_json
    journal_path = _required_journal_path(database)

    def written_then_failed(path, value):
        original(path, value)
        if path == journal_path:
            raise OSError("injected journal acknowledgement lost")

    with monkeypatch.context() as patch:
        patch.setattr(restore, "_write_json", written_then_failed)
        with pytest.raises(OSError, match="acknowledgement lost"):
            _run(backup_dir, target, confirm=True)
    assert journal_path.is_file()
    journal = json.loads(journal_path.read_text())
    record_path = Path(journal["record"])
    assert json.loads(record_path.read_text())["status"] == "recovery_required"
    for item in journal["items"]:
        if item["stage"]:
            assert Path(item["stage"]).exists()
    assert database.read_bytes() == prior
    assert (uploads / "prior.bin").read_bytes() == b"old upload"
    assert _run(backup_dir, target, confirm=True)["status"] == "ROLLED_BACK"
    assert database.read_bytes() == prior
    assert not journal_path.exists()
    assert not list(database.parent.glob(".inspectflow-restore-stage-*"))
    assert not list(uploads.parent.glob(".inspectflow-restore-stage-*"))


def test_failed_terminal_record_write_removes_stale_in_progress_record(
    backup_dir, target, monkeypatch
):
    database, _, _ = target
    journal_path = _required_journal_path(database)
    original = restore._write_json

    def fail_terminal_record(path: Path, value: dict) -> None:
        if path == journal_path:
            raise OSError("injected journal write failure")
        if value.get("status") == "failed":
            raise OSError("injected terminal record write failure")
        original(path, value)

    monkeypatch.setattr(restore, "_write_json", fail_terminal_record)
    with pytest.raises(OSError, match="journal write failure"):
        _run(backup_dir, target, confirm=True)
    records = list(
        backup_dir.parent.glob(".inspectflow-restore-records/*.json")
    )
    assert records == []
