"""DPL-R13／DPL-AC14：線上備份的一致性、manifest、互斥與保留份數。"""

import fcntl
import hashlib
import json
import os
import sqlite3
import stat
import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy.orm import Session, sessionmaker

from app.cli import backup, integrity_report, ops_common
from app.cli.ops_common import alembic_heads, open_readonly, sha256_file
from app.storage.lock import (
    StorageLockTimeoutError,
    hold_lock,
    shared_deletion_lock,
)
from tests.cli.ops_support import (
    Photo,
    World,
    add_photo,
    add_shared_report_photo_references,
    build_world,
    database_file,
    raw_execute,
)


@pytest.fixture
def world(
    migrated_url: str,
    session_factory: sessionmaker[Session],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> World:
    uploads = tmp_path / "uploads"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(uploads))
    return build_world(session_factory, uploads)


@pytest.fixture
def out(tmp_path: Path) -> Path:
    return tmp_path / "backups"


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """讓每次取時間都前進一秒，避免同一秒的備份目錄名稱相撞。"""
    moments = iter(
        datetime(2026, 12, 13, 1, 0, 0, tzinfo=UTC) + timedelta(seconds=n)
        for n in range(10_000)
    )
    monkeypatch.setattr(backup, "utc_now", lambda: next(moments))


IMAGE = "registry.example/inspectflow"
DIGEST = "sha256:" + "ab" * 32


def _backup(out: Path, *extra: str) -> int:
    return backup.main(
        [
            "--output",
            str(out),
            "--image",
            IMAGE,
            "--image-digest",
            DIGEST,
            *extra,
        ]
    )


def _finished(out: Path) -> list[str]:
    return sorted(
        p.name
        for p in out.iterdir()
        if p.name.startswith("inspectflow-backup-")
    )


def _manifest(path: Path) -> dict:
    return json.loads((path / "manifest.json").read_text(encoding="utf-8"))


def test_dpl_ac14_backup_writes_consistent_snapshot_and_manifest(
    world: World,
    migrated_url: str,
    out: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    photos = [add_photo(world) for _ in range(3)]
    assert _backup(out) == 0
    (path,) = [out / n for n in _finished(out)]
    manifest = _manifest(path)

    assert manifest["schema"] == 1 and manifest["kind"] == "inspectflow-backup"
    assert manifest["alembic"] == {
        "revision": alembic_heads()[0],
        "head": alembic_heads()[0],
        "matches_head": True,
    }
    assert manifest["app"]["version"]
    snapshot = path / "database" / "inspectflow.db"
    assert manifest["database"]["sha256"] == sha256_file(snapshot)
    assert manifest["database"]["integrity_check"] is True
    assert manifest["database"]["foreign_key_check"] is True
    assert manifest["tables"]["evidence_variants"] == 3
    assert manifest["photos"]["variant_count"] == 3
    uploads = manifest["uploads"]
    assert uploads["file_count"] == 3
    assert uploads["total_bytes"] == sum(len(p.content) for p in photos)
    by_name = {Path(f["path"]).name: f for f in uploads["files"]}
    for photo in photos:
        entry = by_name[str(photo.key)]
        assert entry["sha256"] == photo.sha256
        assert entry["size"] == len(photo.content)
        assert (path / entry["path"]).read_bytes() == photo.content
    assert manifest["verification"]["status"] == "ok"
    assert manifest["consistency"]["referenced_files_missing"] == 0

    # 快照是自足的單檔，且與來源筆數一致。
    reader = open_readonly(snapshot)
    try:
        assert reader.execute("PRAGMA journal_mode").fetchone()[0] == "delete"
        assert reader.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    finally:
        reader.close()
    # 部署端用 sha256sum -c 即可驗證整份備份。
    for line in (path / "SHA256SUMS").read_text().splitlines():
        digest, _, name = line.partition("  ")
        assert sha256_file(path / name) == digest
    # 權限：目錄 0700、檔案 0600（異地傳送前不得被他人讀取）。
    assert stat.S_IMODE(path.stat().st_mode) == 0o700
    assert stat.S_IMODE(out.stat().st_mode) == 0o700
    for name in ("manifest.json", "SHA256SUMS", "database/inspectflow.db"):
        assert stat.S_IMODE((path / name).stat().st_mode) == 0o600
    assert "backup:" in capsys.readouterr().out
    # 來源資料沒有被動到。
    assert database_file(migrated_url).exists()


def _options(
    world: World, out: Path, **changes: object
) -> backup.BackupOptions:
    values: dict = {
        "database": Path(
            os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
        ),
        "uploads": world.uploads,
        "output": out,
        "lock_file": out / ".maintenance.lock",
        "image": IMAGE,
        "image_digest": DIGEST,
    }
    values.update(changes)
    return backup.BackupOptions(**values)


def test_dpl_ac14_writes_after_snapshot_stay_out_of_the_backup(
    world: World, out: Path
) -> None:
    """快照後新上傳的照片不在快照；備份仍一致（新上傳不受鎖影響）。"""
    add_photo(world)
    late: list[Photo] = []

    def hook(phase: str) -> None:
        if phase == "after_snapshot":
            late.append(add_photo(world))  # 新上傳不取儲存鎖

    path, manifest, _ = backup.run_backup(_options(world, out), _hook=hook)
    assert manifest["tables"]["evidence_variants"] == 1
    assert manifest["verification"]["status"] in {"ok", "warn"}
    assert manifest["verification"]["errors"] == 0
    assert manifest["consistency"]["referenced_files_missing"] == 0
    # 快照後的照片檔若被一併複製，也只是多出的孤兒檔。
    assert manifest["consistency"]["extra_files_not_in_snapshot"] == (
        1 if (path / "uploads" / str(late[0].key)).exists() else 0
    )


def test_dpl_ac14_manifest_records_image_name_and_digest(
    world: World, out: Path
) -> None:
    add_photo(world)
    assert _backup(out) == 0
    manifest = _manifest(out / _finished(out)[0])
    assert manifest["image"] == {"name": IMAGE, "digest": DIGEST}


@pytest.mark.parametrize(
    "args",
    [
        ["--image", IMAGE],
        ["--image-digest", DIGEST],
        ["--image", IMAGE, "--image-digest", "sha256:abc"],
    ],
)
def test_dpl_ac14_backup_without_valid_image_digest_is_refused(
    world: World,
    out: Path,
    args: list[str],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.delenv("INSPECTFLOW_IMAGE", raising=False)
    monkeypatch.delenv("INSPECTFLOW_IMAGE_DIGEST", raising=False)
    assert backup.main(["--output", str(out), *args]) == 2
    assert "digest" in capsys.readouterr().err
    assert not out.exists() or _finished(out) == []


def test_dpl_ac14_image_can_come_from_environment(
    world: World, out: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("INSPECTFLOW_IMAGE", IMAGE)
    monkeypatch.setenv(
        "INSPECTFLOW_IMAGE_DIGEST", DIGEST.removeprefix("sha256:")
    )
    assert backup.main(["--output", str(out)]) == 0
    manifest = _manifest(out / _finished(out)[0])
    assert manifest["image"]["digest"] == DIGEST


def test_dpl_ac14_backup_waits_for_deletion_in_flight(
    world: World, out: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """進行中的刪檔寫入持共用鎖：備份取不到排他鎖就不快照（結束碼 3）。"""
    add_photo(world)
    with shared_deletion_lock(timeout=1):
        assert _backup(out, "--storage-lock-timeout", "0.2") == 3
    assert "storage lock" in capsys.readouterr().err
    assert _finished(out) == []
    # 刪檔寫入結束後備份即可進行。
    assert _backup(out, "--storage-lock-timeout", "0.2") == 0


def test_dpl_ac14_deletions_wait_while_backup_holds_the_lock(
    world: World, out: Path
) -> None:
    """備份持排他鎖期間，想刪檔的寫入拿不到鎖（逾時前不得動檔案）。"""
    add_photo(world)
    outcomes: list[str] = []

    def hook(phase: str) -> None:
        if phase == "after_snapshot":
            try:
                with shared_deletion_lock(timeout=0.2):
                    outcomes.append("entered")
            except StorageLockTimeoutError:
                outcomes.append("blocked")

    backup.run_backup(_options(world, out), _hook=hook)
    assert outcomes == ["blocked"]
    # 備份結束後鎖已釋放。
    with shared_deletion_lock(timeout=0.2):
        pass


def test_dpl_ac14_storage_lock_path_is_configurable(
    world: World, out: Path, tmp_path: Path
) -> None:
    custom = tmp_path / "locks" / "storage.lock"
    add_photo(world)
    with hold_lock(custom, exclusive=False, timeout=1):
        assert (
            _backup(
                out,
                "--storage-lock",
                str(custom),
                "--storage-lock-timeout",
                "0.1",
            )
            == 3
        )
        # 另一把鎖（預設路徑）不受影響。
        assert _backup(out, "--storage-lock-timeout", "0.1") == 0


def test_dpl_ac14_missing_referenced_file_fails_without_retry(
    world: World, out: Path
) -> None:
    add_photo(world)
    add_photo(world, write_file=False)
    with pytest.raises(backup.BackupIncompleteError) as raised:
        backup.run_backup(_options(world, out))
    manifest = _manifest(raised.value.path)
    assert manifest["verification"]["status"] == "fail"
    assert manifest["consistency"]["referenced_files_missing"] == 1


def test_dpl_ac14_snapshot_stays_consistent_under_concurrent_writer(
    world: World,
    migrated_url: str,
    out: Path,
    clock: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_file = database_file(migrated_url)
    raw_execute(db_file, "CREATE TABLE probe (id INTEGER PRIMARY KEY, v TEXT)")
    stop = threading.Event()
    failures: list[BaseException] = []
    request = threading.Event()
    committed = threading.Event()
    commits = []
    overlaps = []
    snapshot_counts = []
    original_readonly = backup.open_readonly

    class SourceDriver:
        def __init__(self, driver):
            self.driver = driver

        def backup(self, target, **options):
            original_progress = options["progress"]
            triggered = False

            def progress(status, remaining, total):
                nonlocal triggered
                original_progress(status, remaining, total)
                if 0 < remaining < total and not triggered:
                    triggered = True
                    committed.clear()
                    request.set()
                    assert committed.wait(5)
                    overlaps.append((remaining, total, len(commits)))

            options["progress"] = progress
            return self.driver.backup(target, **options)

    class SourceReader:
        def __init__(self, reader):
            self.reader = reader
            self.driver_connection = SourceDriver(reader.driver_connection)

        def __getattr__(self, name):
            return getattr(self.reader, name)

    def observe_readonly(path):
        reader = original_readonly(path)
        return (
            SourceReader(reader)
            if path.resolve() == db_file.resolve()
            else reader
        )

    # 每份快照的第一段仍有剩餘頁時才提交另一連線的成對交易，
    # 保證真交錯；有限工作量不讓來源無界增長而永久重啟快照。
    monkeypatch.setattr(backup, "_SNAPSHOT_PAGES", 1)
    monkeypatch.setattr(backup, "open_readonly", observe_readonly)

    def writer() -> None:
        connection = None
        try:
            connection = sqlite3.connect(db_file, timeout=1)
            connection.execute("PRAGMA journal_mode=WAL")
            for index in range(3):
                if not request.wait(5):
                    raise AssertionError("快照進度未要求並行交易")
                request.clear()
                if stop.is_set():
                    return
                with connection:
                    # 同一個交易寫兩列：快照要嘛都有、要嘛都沒有。
                    connection.execute("INSERT INTO probe(v) VALUES ('a')")
                    connection.execute("INSERT INTO probe(v) VALUES ('b')")
                commits.append(index + 1)
                committed.set()
        except BaseException as error:  # noqa: BLE001
            failures.append(error)
        finally:
            if connection is not None:
                connection.close()

    thread = threading.Thread(target=writer)
    thread.start()
    try:
        for _ in range(3):
            assert _backup(out, "--full") == 0
            names = _finished(out)
            assert names
            reader = open_readonly(
                out / names[-1] / "database" / "inspectflow.db"
            )
            try:
                count = reader.execute(
                    "SELECT count(*) FROM probe"
                ).fetchone()[0]
                snapshot_counts.append(count)
            finally:
                reader.close()
    finally:
        stop.set()
        request.set()
        thread.join(timeout=5)
    assert not thread.is_alive()
    assert len(overlaps) == len(commits) == 3
    assert [commit for _, _, commit in overlaps] == [1, 2, 3]
    assert all(0 < remaining < total for remaining, total, _ in overlaps)
    assert not failures
    assert len(snapshot_counts) == 3
    assert max(snapshot_counts) >= 4
    names = [n for n in _finished(out) if not n.endswith("-incomplete")]
    assert names
    assert len(names) == 3
    for name in names:
        reader = open_readonly(out / name / "database" / "inspectflow.db")
        try:
            # CI 負載高時，快照可能早於寫入者的第一個交易；空表的
            # max(id) 是 NULL，以 0 計才能同樣檢查「成對且無缺號」。
            count, highest = reader.execute(
                "SELECT count(*), coalesce(max(id), 0) FROM probe"
            ).fetchone()
            assert count == highest and count % 2 == 0
            assert (
                reader.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            )
        finally:
            reader.close()


def test_dpl_ac14_missing_referenced_file_makes_backup_incomplete(
    world: World, out: Path, capsys: pytest.CaptureFixture[str], clock: None
) -> None:
    add_photo(world)
    assert _backup(out) == 0
    gone = add_photo(world, write_file=False)
    assert _backup(out, "--keep", "1") == 4
    err = capsys.readouterr().err
    assert "incomplete" in err
    names = _finished(out)
    # 失敗的備份保留現場，且不得因輪替刪掉先前良好的備份。
    assert len(names) == 2
    assert names[-1].endswith("-incomplete")
    manifest = _manifest(out / names[-1])
    assert manifest["verification"]["status"] == "fail"
    assert manifest["consistency"]["referenced_files_missing"] == 1
    assert gone.key


def test_dpl_ac14_lock_excludes_concurrent_maintenance(
    world: World,
    out: Path,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    clock: None,
) -> None:
    add_photo(world)
    out.mkdir(mode=0o700)
    lock = out / ".maintenance.lock"
    holder = os.open(lock, os.O_RDWR | os.O_CREAT, 0o600)
    fcntl.flock(holder, fcntl.LOCK_EX)  # 模擬升級／還原腳本持有鎖
    try:
        assert _backup(out) == 3
        assert "maintenance lock" in capsys.readouterr().err
        assert _finished(out) == []
        # 自訂鎖路徑：另一把鎖不受影響，備份可以進行。
        assert _backup(out, "--lock-file", str(tmp_path / "other.lock")) == 0
    finally:
        fcntl.flock(holder, fcntl.LOCK_UN)
        os.close(holder)
    assert _backup(out, "--lock-file", str(lock)) == 0


def test_dpl_ac14_lock_path_can_come_from_environment(
    world: World,
    out: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    clock: None,
) -> None:
    lock = tmp_path / "shared" / "maintenance.lock"
    monkeypatch.setenv("INSPECTFLOW_MAINTENANCE_LOCK", str(lock))
    monkeypatch.setenv("INSPECTFLOW_BACKUP_DIR", str(out))
    monkeypatch.setenv("INSPECTFLOW_IMAGE", IMAGE)
    monkeypatch.setenv("INSPECTFLOW_IMAGE_DIGEST", DIGEST)
    assert backup.main([]) == 0
    assert lock.exists()
    assert not (out / ".maintenance.lock").exists()


def test_dpl_ac14_rotation_keeps_newest_and_spares_keep_and_incomplete(
    world: World, out: Path, clock: None
) -> None:
    add_photo(world)
    assert _backup(out, "--keep-forever") == 0
    for _ in range(4):
        assert _backup(out, "--keep", "2") == 0
    (out / "inspectflow-backup-20200101T000000Z-incomplete").mkdir()
    (out / "unrelated-directory").mkdir()
    assert _backup(out, "--keep", "2") == 0
    names = _finished(out)
    rotating = [
        n for n in names if n.count("-") == 2 and not n.endswith("-keep")
    ]
    assert len(rotating) == 2
    assert any(n.endswith("-keep") for n in names)
    assert "inspectflow-backup-20200101T000000Z-incomplete" in names
    assert (out / "unrelated-directory").is_dir()
    # --keep 0 不清理。
    assert _backup(out, "--keep", "0") == 0
    assert len([n for n in _finished(out) if n.count("-") == 2]) == 3


def test_dpl_ac14_retention_defaults_to_environment(
    world: World,
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
    clock: None,
) -> None:
    monkeypatch.setenv("INSPECTFLOW_BACKUP_KEEP", "1")
    for _ in range(3):
        assert _backup(out) == 0
    assert len(_finished(out)) == 1


def test_dpl_ac14_unchanged_photos_are_hard_linked_unless_full(
    world: World, out: Path, clock: None
) -> None:
    photo = add_photo(world)
    assert _backup(out) == 0
    assert _backup(out) == 0
    first, second = [out / n for n in _finished(out)]
    one = first / "uploads" / str(photo.key)
    two = second / "uploads" / str(photo.key)
    assert one.stat().st_ino == two.stat().st_ino
    entry = _manifest(second)["uploads"]["files"][0]
    assert entry["linked"] is True and entry["sha256"] == photo.sha256
    assert _backup(out, "--full") == 0
    third = out / _finished(out)[-1]
    assert (third / "uploads" / str(photo.key)).stat().st_ino != (
        one.stat().st_ino
    )
    assert _manifest(third)["uploads"]["files"][0]["linked"] is False


def _vanish_after_previous_hash(monkeypatch, victim: Path) -> None:
    """讓 ``victim`` 在增量備份讀完上一份的雜湊後消失（lstat 之後）。"""
    original = backup.sha256_file

    def hashed(path, check=None):
        digest = original(path, check)
        if path.parent.name == backup.BACKUP_UPLOADS and path.name == (
            victim.name
        ):
            victim.unlink(missing_ok=True)
        return digest

    monkeypatch.setattr(backup, "sha256_file", hashed)


def test_incremental_backup_skips_orphan_that_vanishes_mid_copy(
    world: World, out: Path, clock: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """未被引用的新檔清理可能發生在 lstat 之後：記為略過，備份照常完成。"""
    add_photo(world)
    orphan = world.uploads / str(uuid4())
    orphan.write_bytes(b"DEMO orphan")
    assert _backup(out) == 0
    _vanish_after_previous_hash(monkeypatch, orphan)
    assert _backup(out) == 0
    latest = out / _finished(out)[-1]
    manifest = _manifest(latest)
    assert manifest["verification"]["status"] == "ok"
    assert not orphan.exists()
    assert not (latest / "uploads" / orphan.name).exists()
    assert {"name": orphan.name, "reason": "unstable"} in manifest["uploads"][
        "skipped"
    ]


def test_incremental_backup_still_fails_when_referenced_file_is_missing(
    world: World, out: Path, clock: None
) -> None:
    """被引用的檔案缺失仍要讓備份失敗；放寬的只有未引用檔。"""
    photo = add_photo(world)
    assert _backup(out) == 0
    (world.uploads / str(photo.key)).unlink()
    with pytest.raises(backup.BackupIncompleteError) as raised:
        backup.run_backup(_options(world, out))
    manifest = _manifest(raised.value.path)
    assert manifest["verification"]["status"] == "fail"
    assert manifest["consistency"]["referenced_files_missing"] == 1


def test_dpl_ac14_refuses_unsafe_output_locations(
    world: World,
    out: Path,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert _backup(world.uploads / "backups") == 2
    assert "inside uploads" in capsys.readouterr().err
    repo = tmp_path / "work-tree"
    (repo / ".git").mkdir(parents=True)
    assert _backup(repo / "backups") == 2
    assert "git work tree" in capsys.readouterr().err
    assert not (world.uploads / "backups").exists()
    assert not (repo / "backups").exists()


def test_dpl_ac14_refuses_static_directory_as_output(
    world: World,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    static = tmp_path / "static"
    static.mkdir()
    monkeypatch.setenv("INSPECTFLOW_STATIC_DIR", str(static))
    assert _backup(static / "b") == 2
    assert "public path" in capsys.readouterr().err


def test_dpl_ac14_stale_partial_directory_is_cleaned(
    world: World, out: Path
) -> None:
    stale = out / ".inspectflow-backup-20200101T000000Z.part"
    (stale / "uploads").mkdir(parents=True)
    out.chmod(0o700)
    assert _backup(out) == 0
    assert not stale.exists()


def test_dpl_ac14_time_limit_aborts_and_leaves_no_partial_backup(
    world: World, out: Path
) -> None:
    add_photo(world)
    assert _backup(out, "--timeout", "0.000001") == 5
    assert [
        p.name for p in out.iterdir() if p.name != ".maintenance.lock"
    ] == []


def test_dpl_ac14_requires_output_and_sqlite(
    world: World,
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.delenv("INSPECTFLOW_BACKUP_DIR", raising=False)
    assert backup.main([]) == 2
    assert "--output" in capsys.readouterr().err
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", "postgresql://x/y")
    assert _backup(out) == 2
    assert "SQLite" in capsys.readouterr().err


def test_report_blob_shared_uuid_is_backed_up_once_and_verified(
    world: World, out: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    photos = [
        add_photo(world, content=b"shared-report-photo"),
        add_photo(world, content=b"shared-report-photo"),
    ]
    key = add_shared_report_photo_references(world, photos)

    assert _backup(out) == 0
    path = out / _finished(out)[0]
    manifest = _manifest(path)
    copies = [
        entry
        for entry in manifest["uploads"]["files"]
        if entry["path"].endswith(str(key))
    ]
    assert len(copies) == 1
    assert manifest["tables"]["report_photo_blobs"] == 1
    assert manifest["tables"]["report_photo_references"] == 2
    assert manifest["verification"]["status"] == "ok"

    capsys.readouterr()
    assert integrity_report.main(["--backup", str(path), "--json"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["manifest"]["problems"] == 0


def test_dpl_ac15_report_verifies_a_backup_and_detects_tampering(
    world: World, out: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    photo = add_photo(world)
    assert _backup(out) == 0
    path = out / _finished(out)[0]
    capsys.readouterr()
    assert integrity_report.main(["--backup", str(path), "--json"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["manifest"]["problems"] == 0
    # 備份內的照片被竄改（大小不變）：以 manifest 雜湊抓出。
    target = path / "uploads" / str(photo.key)
    target.chmod(0o600)
    original = target.read_bytes()
    target.write_bytes(bytes(b ^ 0xFF for b in original))
    assert integrity_report.main(["--backup", str(path), "--json"]) == 1
    report = json.loads(capsys.readouterr().out)
    assert report["manifest"]["problems"] >= 1
    target.write_bytes(original)
    # 資料庫檔被竄改：sha256 與 manifest 不符。
    database = path / "database" / "inspectflow.db"
    digest_before = hashlib.sha256(database.read_bytes()).hexdigest()
    raw_execute(database, "CREATE TABLE tamper (x)")
    assert hashlib.sha256(database.read_bytes()).hexdigest() != digest_before
    assert integrity_report.main(["--backup", str(path), "--json"]) == 1


def _corrupt_same_size(path: Path) -> None:
    original = path.read_bytes()
    path.chmod(0o600)
    path.write_bytes(bytes(b ^ 0xFF for b in original))


def test_dpl_ac14_reuse_verifies_old_backup_content_not_the_manifest(
    world: World, out: Path, clock: None
) -> None:
    """舊備份的檔案同大小但已損毀：不得硬連結重用，要從來源重新複製。"""
    photo = add_photo(world)
    orphan = world.uploads / "11111111-2222-3333-4444-555555555555"
    orphan.write_bytes(b"orphan-bytes-0123456789")
    assert _backup(out) == 0
    first = out / _finished(out)[0]
    _corrupt_same_size(first / "uploads" / str(photo.key))
    _corrupt_same_size(first / "uploads" / orphan.name)
    assert _backup(out) == 0
    second = out / _finished(out)[-1]
    files = {
        Path(f["path"]).name: f for f in _manifest(second)["uploads"]["files"]
    }
    assert files[str(photo.key)]["linked"] is False
    assert files[orphan.name]["linked"] is False
    assert (second / "uploads" / str(photo.key)).read_bytes() == photo.content
    assert (second / "uploads" / orphan.name).read_bytes() == (
        b"orphan-bytes-0123456789"
    )
    assert _manifest(second)["verification"]["status"] in {"ok", "warn"}
    assert integrity_report.main(["--backup", str(second)]) in {0}


def test_dpl_ac14_source_file_differing_from_database_hash_is_incomplete(
    world: World, out: Path
) -> None:
    """來源檔本身與資料庫記錄的雜湊不符：重新複製仍不符，備份不完整。"""
    photo = add_photo(world)
    _corrupt_same_size(world.uploads / str(photo.key))
    assert _backup(out) == 4
    manifest = _manifest(out / _finished(out)[0])
    assert manifest["verification"]["status"] == "fail"
    assert manifest["consistency"]["referenced_files_mismatched"] == 1


class _Clock:
    """可控的整體時限時鐘：``arm`` 之後每次讀取前進 ``step`` 秒。"""

    def __init__(self) -> None:
        self.now = 1000.0
        self.step = 0.0

    def __call__(self) -> float:
        self.now += self.step
        return self.now


@pytest.fixture
def fake_clock(monkeypatch: pytest.MonkeyPatch) -> _Clock:
    fake = _Clock()
    monkeypatch.setattr(backup, "_monotonic", fake)
    return fake


def test_dpl_ac15_time_limit_covers_the_snapshot_phase(
    world: World,
    out: Path,
    fake_clock: _Clock,
    monkeypatch: pytest.MonkeyPatch,
    clock: None,
) -> None:
    add_photo(world)
    assert _backup(out) == 0  # 先有一份舊備份：逾時不得輪替掉它
    monkeypatch.setattr(backup, "_SNAPSHOT_PAGES", 4)
    seen: list[str] = []

    def hook(phase: str) -> None:
        seen.append(phase)
        if phase == "after_lock":
            fake_clock.step = 10.0  # 快照分段的每次進度回呼都會讓時限逼近

    options = _options(world, out, timeout=100.0, keep=1)
    with pytest.raises(backup.BackupTimeoutError):
        backup.run_backup(options, _hook=hook)
    assert "after_snapshot" not in seen
    assert len(_finished(out)) == 1
    assert not [p for p in out.iterdir() if p.name.endswith(".part")]
    # 鎖已釋放：之後的備份可以再取得鎖。
    fake_clock.step = 0.0
    assert _backup(out, "--keep", "5") == 0


def test_dpl_ac15_time_limit_covers_the_verification_phase(
    world: World,
    out: Path,
    fake_clock: _Clock,
    clock: None,
) -> None:
    for _ in range(12):
        add_photo(world)
    assert _backup(out) == 0
    seen: list[str] = []

    def hook(phase: str) -> None:
        seen.append(phase)
        if phase == "after_copy":
            fake_clock.step = 10.0  # 驗證時逐檔檢查，很快就超過

    options = _options(world, out, timeout=100.0, keep=1)
    with pytest.raises(backup.BackupTimeoutError):
        backup.run_backup(options, _hook=hook)
    assert "after_copy" in seen
    assert len(_finished(out)) == 1  # 沒有新備份、舊備份沒被輪替
    assert not [p for p in out.iterdir() if p.name.endswith(".part")]


def test_dpl_ac15_time_limit_also_caps_the_wait_for_the_lock(
    world: World,
    out: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    add_photo(world)
    out.mkdir(mode=0o700)
    holder = os.open(out / ".maintenance.lock", os.O_RDWR | os.O_CREAT, 0o600)
    fcntl.flock(holder, fcntl.LOCK_EX)
    try:
        started = time.monotonic()
        code = _backup(out, "--lock-timeout", "60", "--timeout", "0.3")
        assert code == 5
        assert time.monotonic() - started < 10
    finally:
        fcntl.flock(holder, fcntl.LOCK_UN)
        os.close(holder)
    assert "time limit" in capsys.readouterr().err


class _CountingClock(_Clock):
    """同 ``_Clock``，另記錄被讀取的次數，用來證明沒有讀完整個檔案。"""

    def __init__(self) -> None:
        super().__init__()
        self.calls = 0

    def __call__(self) -> float:
        self.calls += 1
        return super().__call__()


@pytest.mark.parametrize("phase", ["copy", "reuse", "verify"])
def test_dpl_ac15_time_limit_interrupts_a_single_large_file(
    world: World,
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
    clock: None,
    phase: str,
) -> None:
    """單一大檔處理到一半時限到了：不讀完整檔就中止（不再持鎖到檔案結束）。"""
    chunks = 400
    monkeypatch.setattr(backup, "_CHUNK", 1024)
    monkeypatch.setattr(ops_common, "_CHUNK", 1024)
    add_photo(world, content=bytes(range(256)) * 4 * chunks)
    assert _backup(out) == 0  # 舊備份：逾時不得輪替掉它
    fake = _CountingClock()
    monkeypatch.setattr(backup, "_monotonic", fake)
    # copy：不重用舊檔（--full）；reuse：重用前要讀舊檔驗證；verify：驗證階段。
    arm_at = "after_copy" if phase == "verify" else "after_snapshot"
    armed = []

    def hook(phase_name: str) -> None:
        if phase_name == arm_at:
            fake.step = 0.5  # 約 200 次檢查才到期：只有逐塊檢查才可能湊到
            armed.append(fake.calls)

    options = _options(world, out, timeout=100.0, keep=1, full=phase == "copy")
    with pytest.raises(backup.BackupTimeoutError):
        backup.run_backup(options, _hook=hook)
    # 約 200 次檢查後到期：其他階段的檢查加起來遠不到這個數，所以到期一定
    # 發生在檔案中途（整個檔案有 400 塊），而不是處理完才檢查。
    ticks = fake.calls - armed[0]
    assert 150 <= ticks < chunks
    assert len(_finished(out)) == 1
    assert not [p for p in out.iterdir() if p.name.endswith(".part")]
    fake.step = 0.0  # 鎖已釋放：再備份一次可以成功
    assert _backup(out, "--keep", "5") == 0
