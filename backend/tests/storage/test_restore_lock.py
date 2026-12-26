"""還原活動鎖與服務啟動保護。"""

import asyncio
from pathlib import Path

import pytest

from app import main
from app.storage.lock import (
    StorageLockTimeoutError,
    restore_active_lock,
    restore_active_lock_path,
)


def test_restore_lock_excludes_active_application(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    database = tmp_path / "inspectflow.db"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{database}")

    with restore_active_lock(exclusive=False):
        with pytest.raises(StorageLockTimeoutError):
            with restore_active_lock(exclusive=True):
                raise AssertionError(
                    "restore must not enter while app is active"
                )

    with restore_active_lock(exclusive=True):
        assert restore_active_lock_path() == tmp_path / ".restore-active.lock"


@pytest.mark.parametrize(
    "database_url",
    ["postgresql+psycopg://user:password@db/inspectflow", "sqlite://"],
)
def test_app_startup_does_not_apply_restore_guard_to_non_file_sqlite(
    database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    class FakeWorker:
        def __init__(self, *args: object, **kwargs: object) -> None:
            pass

        def start(self) -> None:
            pass

        def stop(self) -> None:
            pass

    class FakeScheduler(FakeWorker):
        pass

    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", database_url)
    monkeypatch.setattr(main, "validate_auth_settings", lambda: None)
    monkeypatch.setattr(main, "get_mail_settings", lambda: object())
    monkeypatch.setattr(
        main, "warn_if_permission_cutover_pending", lambda: None
    )
    monkeypatch.setattr(main, "release_identity", lambda: "test")
    monkeypatch.setattr(main, "MailWorker", FakeWorker)
    monkeypatch.setattr(main, "OverdueDigestScheduler", FakeScheduler)
    app = main.create_app()

    async def start_and_stop() -> None:
        async with app.router.lifespan_context(app):
            pass

    asyncio.run(start_and_stop())


def test_restore_lock_rejects_symlink_and_preserves_external_file(
    tmp_path: Path,
) -> None:
    database = tmp_path / "live.db"
    victim = tmp_path / "unrelated"
    victim.write_bytes(b"unrelated")
    before = victim.stat()
    path = restore_active_lock_path(database)
    assert path is not None
    path.symlink_to(victim)
    with pytest.raises(OSError):
        with restore_active_lock(
            exclusive=True, database=database, runtime_owner=(999, 999)
        ):
            raise AssertionError("symlink lock must not enter")
    assert victim.read_bytes() == b"unrelated"
    assert victim.stat().st_mode == before.st_mode
    assert victim.stat().st_uid == before.st_uid


def test_restore_lock_sets_owner_on_held_fd(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os

    import app.storage.lock as locks

    calls = []

    def record(fd, uid, gid):
        calls.append((os.fstat(fd).st_mode & 0o777, uid, gid))

    monkeypatch.setattr(locks.os, "fchown", record)
    with restore_active_lock(
        exclusive=True, database=tmp_path / "live.db", runtime_owner=(999, 999)
    ):
        assert calls == [(0o600, 999, 999)]


@pytest.mark.parametrize("operation", ["fchmod", "fchown"])
@pytest.mark.parametrize("existing", [False, True])
def test_failed_lock_metadata_removes_only_new_lock(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    operation: str,
    existing: bool,
) -> None:
    import app.storage.lock as locks

    database = tmp_path / "db"
    path = restore_active_lock_path(database)
    assert path is not None
    if existing:
        path.write_bytes(b"existing")

    def denied(*_args):
        raise PermissionError("metadata denied")

    monkeypatch.setattr(locks.os, operation, denied)
    with pytest.raises(PermissionError, match="metadata denied"):
        with restore_active_lock(
            exclusive=True, database=database, runtime_owner=(999, 999)
        ):
            raise AssertionError("failed metadata must not enter")
    assert path.exists() is existing
    if existing:
        assert path.read_bytes() == b"existing"


def test_failed_lock_initialization_does_not_unlink_replacement(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.storage.lock as locks

    database = tmp_path / "db"
    path = restore_active_lock_path(database)
    assert path is not None

    def replace_then_fail(*_args):
        path.unlink()
        path.write_bytes(b"replacement")
        raise PermissionError("replacement probe")

    monkeypatch.setattr(locks.os, "fchown", replace_then_fail)
    with pytest.raises(PermissionError, match="replacement probe"):
        with restore_active_lock(
            exclusive=True, database=database, runtime_owner=(999, 999)
        ):
            raise AssertionError("must not enter")
    assert path.read_bytes() == b"replacement"
