"""app、migrate、initialize 的還原啟動防護（PDP-R25）。

原則：只有「還原交易記錄存在」或「排他鎖被持有」才拒絕；其他任何
無法檢查的情況都照常啟動，防護不得擋住原本正常的站台。
"""

import asyncio
import os
from pathlib import Path

import pytest
from alembic.config import Config

from alembic import command
from app import main
from app.cli import ensure_initial_setup
from app.storage.lock import (
    RESTORE_JOURNAL_NAME,
    restore_active_lock,
    restore_start_guard,
)

_BACKEND = Path(__file__).resolve().parents[2]


@pytest.fixture
def data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    directory = tmp_path / "data"
    directory.mkdir()
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL", f"sqlite:///{directory / 'app.db'}"
    )
    return directory


def _start_app(monkeypatch: pytest.MonkeyPatch) -> None:
    """用假的背景工作啟動並關閉 app；被防護拒絕時丟 RuntimeError。"""

    class FakeWorker:
        def __init__(self, *args: object, **kwargs: object) -> None:
            pass

        def start(self) -> None:
            pass

        def stop(self) -> None:
            pass

    monkeypatch.setattr(main, "validate_auth_settings", lambda: None)
    monkeypatch.setattr(main, "get_mail_settings", lambda: object())
    monkeypatch.setattr(
        main, "warn_if_permission_cutover_pending", lambda: None
    )
    monkeypatch.setattr(main, "release_identity", lambda: "test")
    monkeypatch.setattr(
        main, "initialize_report_template_routes", lambda: None
    )
    monkeypatch.setattr(main, "MailWorker", FakeWorker)
    monkeypatch.setattr(main, "OverdueDigestScheduler", FakeWorker)
    app = main.create_app()

    async def start_and_stop() -> None:
        async with app.router.lifespan_context(app):
            pass

    asyncio.run(start_and_stop())


def test_app_refuses_to_start_with_unfinished_restore(
    data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (data_dir / RESTORE_JOURNAL_NAME).write_text("{}")
    with pytest.raises(RuntimeError, match="unfinished restore"):
        _start_app(monkeypatch)


def test_app_refuses_to_start_while_restore_holds_lock(
    data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with restore_active_lock(exclusive=True, database=data_dir / "app.db"):
        with pytest.raises(RuntimeError, match="restore is running"):
            _start_app(monkeypatch)
    _start_app(monkeypatch)


def test_app_starts_through_symlinked_and_dotdot_paths(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = tmp_path / "real"
    real.mkdir()
    (tmp_path / "link").symlink_to(real)
    (tmp_path / "other").mkdir()
    for url_path in (
        tmp_path / "link" / "app.db",
        tmp_path / "other" / ".." / "real" / "app.db",
    ):
        monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{url_path}")
        _start_app(monkeypatch)


def test_symlinked_path_still_sees_unfinished_restore(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = tmp_path / "real"
    real.mkdir()
    (real / RESTORE_JOURNAL_NAME).write_text("{}")
    (tmp_path / "link").symlink_to(real)
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL", f"sqlite:///{tmp_path / 'link' / 'a.db'}"
    )
    with pytest.raises(RuntimeError, match="unfinished restore"):
        _start_app(monkeypatch)


def test_app_starts_when_lock_file_is_a_hardlink_snapshot(
    data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``cp -al`` 快照讓鎖檔有兩個連結；仍須能啟動。"""
    lock = data_dir / ".restore-active.lock"
    lock.write_bytes(b"")
    os.link(lock, data_dir / "snapshot.lock")
    _start_app(monkeypatch)


def test_app_starts_when_lock_file_cannot_be_opened(
    data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """鎖檔擁有者不符（開檔被拒）只記警告。"""
    import app.storage.lock as locks

    real_open = locks.os.open

    def denied(path, flags, *args, **kwargs):
        if str(path) == ".restore-active.lock":
            raise PermissionError("owned by another user")
        return real_open(path, flags, *args, **kwargs)

    monkeypatch.setattr(locks.os, "open", denied)
    _start_app(monkeypatch)


@pytest.mark.skipif(os.geteuid() == 0, reason="root 不受唯讀權限限制")
def test_app_starts_on_read_only_data_directory(
    data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir.chmod(0o500)
    try:
        _start_app(monkeypatch)
    finally:
        data_dir.chmod(0o700)


def test_app_starts_when_data_directory_does_not_exist(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL",
        f"sqlite:///{tmp_path / 'missing' / 'a.db'}",
    )
    _start_app(monkeypatch)


def _alembic_config() -> Config:
    return Config(str(_BACKEND / "alembic.ini"))


def test_migrate_refuses_while_restore_is_unfinished(
    data_dir: Path,
) -> None:
    (data_dir / RESTORE_JOURNAL_NAME).write_text("{}")
    with pytest.raises(RuntimeError, match="migrate: an unfinished restore"):
        command.upgrade(_alembic_config(), "head")
    assert not (data_dir / "app.db").exists()


def test_migrate_refuses_while_restore_holds_lock(data_dir: Path) -> None:
    with restore_active_lock(exclusive=True, database=data_dir / "app.db"):
        with pytest.raises(
            RuntimeError, match="migrate: a restore is running"
        ):
            command.upgrade(_alembic_config(), "head")
    assert not (data_dir / "app.db").exists()


def test_initialize_refuses_while_restore_is_unfinished(
    data_dir: Path,
) -> None:
    (data_dir / RESTORE_JOURNAL_NAME).write_text("{}")
    with pytest.raises(RuntimeError, match="initialize: an unfinished"):
        ensure_initial_setup.guarded_main()
    assert not (data_dir / "app.db").exists()


def test_guard_is_a_noop_for_non_file_database(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", "sqlite://")
    with restore_start_guard("app"):
        pass
