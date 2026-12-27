"""#1271：線上備份與報告刪檔（核發、捨棄、重新產生）互斥。

真後端、真檔案：這三個動作提交後都會刪掉舊預覽檔。備份取得資料庫
快照後若舊預覽被刪，快照仍引用它，備份就缺檔、被標為不完整。
重現做法與 DPL-AC18 相同：在備份「快照之後、複製之前」或「刪檔進行中」
插入報告動作，檢查先後兩種順序備份都完整，且報告動作失敗時不留殘檔。
"""

import json
import os
import sqlite3
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from app.cli import backup
from app.models import Report
from app.storage import LocalStorage
from tests.api import test_report_issuance as _issuance

# 重用核發測試的「有預覽的待核發報告」fixture 與核對識別輔助函式。
pending = _issuance.pending
_reviewed = _issuance._reviewed

IMAGE = "registry.example/inspectflow"
DIGEST = "sha256:" + "ef" * 32


def _options(root: Path, out: Path) -> backup.BackupOptions:
    return backup.BackupOptions(
        database=Path(
            os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
        ),
        uploads=root,
        output=out,
        lock_file=out / ".maintenance.lock",
        image=IMAGE,
        image_digest=DIGEST,
    )


def _run(options: backup.BackupOptions, **kwargs: Any):
    """跑備份並回傳（目錄, manifest）。

    測試用的合成資料本身有幾筆不屬於報告預覽的缺漏（假儲存鍵），備份
    因此會被標為不完整；這裡照樣取回 manifest，由呼叫端與「動作前的
    基準備份」比較，只看報告動作有沒有多造成缺檔。
    """
    try:
        path, manifest, _ = backup.run_backup(options, **kwargs)
    except backup.BackupIncompleteError as exc:
        path = exc.path
        manifest = json.loads((path / "manifest.json").read_text("utf-8"))
    return path, manifest


def _counts(manifest: dict) -> tuple[int, int]:
    return (
        manifest["verification"]["errors"],
        manifest["consistency"]["referenced_files_missing"],
    )


def _scenario(name: str, pending, db_session):
    """回傳（呼叫、舊預覽鍵、成功狀態碼、儲存根目錄）。"""
    world, _user, client, base, report_id = pending
    reviewed = _reviewed(client, base)

    def preview_keys() -> set[str]:
        db_session.expire_all()
        report = db_session.get(Report, report_id)
        return {
            key
            for key in (
                report.preview_docx_storage_key,
                report.preview_pdf_storage_key,
            )
            if key
        }

    calls: dict[str, Callable[[], Any]] = {
        "discard": lambda: client.post(base + ":discard"),
        "regenerate": lambda: client.post(base + ":generate"),
        "issue": lambda: client.post(base + ":issue", json=reviewed),
    }
    root = Path(os.environ["INSPECTFLOW_EVIDENCE_STORAGE_ROOT"])
    return calls[name], preview_keys, root


def _files(root: Path) -> set[str]:
    return {entry.name for entry in root.iterdir() if entry.is_file()}


ACTIONS = ["discard", "regenerate", "issue"]


@pytest.mark.parametrize("action", ACTIONS)
def test_report_change_waits_while_backup_holds_the_storage_lock(
    action,
    pending,
    db_session,
    monkeypatch,
    tmp_path,
):
    """備份持排他鎖（快照後、複製前）：報告動作回可重試的 503，
    舊預覽檔與資料庫引用都不動，也不留新產物；備份完整。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "0.3")
    call, preview_keys, root = _scenario(action, pending, db_session)
    old = preview_keys()
    assert old
    base_path, base = _run(_options(root, tmp_path / "base"))
    files_before = _files(root)
    seen: list = []

    def hook(phase: str) -> None:
        if phase == "after_snapshot":
            seen.append(call())

    path, manifest = _run(_options(root, tmp_path / "bk"), _hook=hook)
    response = seen[0]
    assert response.status_code == 503, response.text
    assert response.json()["error"]["code"] == (
        "server.temporarily_unavailable"
    )
    # 不得先刪檔後失敗：引用、檔案與備份都完整，沒有新產物殘留。
    assert preview_keys() == old
    assert _files(root) == files_before
    for key in old:
        assert (path / "uploads" / key).exists()
    assert _counts(manifest) == _counts(base)


def test_removing_unreferenced_new_file_during_backup_is_safe(
    pending, db_session, tmp_path
):
    """備份持排他鎖時，直接刪掉從未被提交引用的新檔：備份仍完整。

    備份只複製目錄裡實際存在的檔案，引用檔案的缺漏另外驗證；
    未被引用的檔案中途消失不影響引用的完整性。
    """
    from app.services.storage_cleanup import cleanup_new_files

    _call, _keys, root = _scenario("issue", pending, db_session)
    base_path, base = _run(_options(root, tmp_path / "base"))
    storage = LocalStorage(root)
    stray = storage.save(BytesIO(b"DEMO unreferenced new file"))
    removed: list[bool] = []

    def hook(phase: str) -> None:
        if phase == "after_snapshot":
            cleanup_new_files(
                db_session, storage, [stray], commit_attempted=False
            )
            removed.append(not (root / str(stray)).exists())

    path, manifest = _run(_options(root, tmp_path / "bk"), _hook=hook)
    assert removed == [True]
    assert not (path / "uploads" / str(stray)).exists()
    assert _counts(manifest) == _counts(base)


@pytest.mark.parametrize("action", ACTIONS)
def test_report_change_succeeds_after_backup_and_removes_old_files(
    action,
    pending,
    db_session,
    monkeypatch,
    tmp_path,
):
    """備份結束、鎖釋放後重試成功，舊預覽檔才被清掉（排程清理不漏）。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "0.3")
    call, preview_keys, root = _scenario(action, pending, db_session)
    old = preview_keys()
    _run(
        _options(root, tmp_path / "bk"),
        _hook=lambda phase: call() if phase == "after_snapshot" else None,
    )
    retried = call()
    assert retried.status_code == 200, retried.text
    for key in old:
        assert not (root / key).exists()


@pytest.mark.parametrize("action", ACTIONS)
def test_backup_waits_for_report_change_deleting_old_files(
    action,
    pending,
    db_session,
    monkeypatch,
    tmp_path,
):
    """報告動作已提交、正在刪舊檔時，備份不得取快照（結束碼 3），
    等動作完成後的備份完整且不含舊預覽。"""
    call, preview_keys, root = _scenario(action, pending, db_session)
    old = preview_keys()
    _, base = _run(_options(root, tmp_path / "base"))
    started, release = threading.Event(), threading.Event()
    original = LocalStorage.delete

    def slow_delete(self: LocalStorage, key: UUID) -> None:
        started.set()
        assert release.wait(20)
        original(self, key)

    monkeypatch.setattr(LocalStorage, "delete", slow_delete)
    results: list = []
    worker = threading.Thread(target=lambda: results.append(call()))
    worker.start()
    out = tmp_path / "bk"
    try:
        assert started.wait(20), "the change never reached the deletion"
        options = replace(_options(root, out), storage_lock_timeout=0.3)
        with pytest.raises(backup.LockBusyError):
            backup.run_backup(options)
        # 失敗不留半套備份。
        assert not [
            p
            for p in out.iterdir()
            if p.name.startswith("inspectflow-backup-")
        ]
    finally:
        release.set()
        worker.join(30)
    assert results[0].status_code == 200, results[0].text
    monkeypatch.setattr(LocalStorage, "delete", original)
    path, manifest = _run(_options(root, out))
    assert _counts(manifest) == _counts(base)
    for key in old:
        assert not (path / "uploads" / key).exists()


def test_issue_503_does_not_record_a_failed_issuance(
    pending,
    db_session,
    monkeypatch,
    tmp_path,
):
    """搶不到儲存鎖只是暫時忙碌：不寫失敗紀錄、預覽仍可直接再核發。"""
    from app.models import ReportGenerationAttempt

    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "0.3")
    call, _keys, root = _scenario("issue", pending, db_session)
    _, _, _, _, report_id = pending
    before = len(
        db_session.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id
            )
        ).all()
    )
    seen: list = []
    _run(
        _options(root, tmp_path / "bk"),
        _hook=lambda phase: (
            seen.append(call()) if phase == "after_snapshot" else None
        ),
    )
    assert seen[0].status_code == 503
    db_session.expire_all()
    after = len(
        db_session.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id
            )
        ).all()
    )
    assert after == before
    report = db_session.get(Report, report_id)
    assert report.status == "PENDING_ISSUE" and not report.preview_stale
    assert call().status_code == 200


def _write_while_waiting(call, root: Path, out: Path) -> dict[str, Any]:
    """備份持鎖時，另一個請求在等儲存鎖；此時別的連線必須仍能寫入。

    SQLite 只有一把寫鎖：等鎖的請求若還開著寫入交易，全系統的寫入
    （含每個請求更新最後使用時間）都會被它擋住。
    """
    database = Path(
        os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
    )
    outcome: dict[str, Any] = {}

    def hook(phase: str) -> None:
        if phase != "after_snapshot":
            return
        worker = threading.Thread(
            target=lambda: outcome.setdefault("response", call())
        )
        worker.start()
        # 讓請求走到等鎖（含登入檢查與專案守門的寫入）。
        time.sleep(1.5)
        connection = sqlite3.connect(database, timeout=1.0)
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("UPDATE projects SET updated_at = updated_at")
            connection.commit()
            outcome["write"] = "ok"
        except sqlite3.OperationalError as exc:
            outcome["write"] = str(exc)
        finally:
            connection.close()
        worker.join(15)

    _run(_options(root, out), _hook=hook)
    return outcome


@pytest.mark.parametrize("action", ACTIONS)
def test_waiting_for_backup_does_not_hold_the_sqlite_write_lock(
    action,
    pending,
    db_session,
    monkeypatch,
    tmp_path,
):
    """等備份的儲存鎖時，請求不占著 SQLite 寫鎖：其他人照常寫入。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "4")
    call, _keys, root = _scenario(action, pending, db_session)
    outcome = _write_while_waiting(call, root, tmp_path / "bk")
    assert outcome["write"] == "ok", outcome["write"]
    assert outcome["response"].status_code == 503


def test_discard_rechecks_project_state_after_waiting_for_the_lock(
    pending, db_session, monkeypatch, tmp_path
):
    """等鎖期間專案被封存：進鎖後重新檢查，捨棄被拒、預覽原封不動。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "30")
    call, preview_keys, root = _scenario("discard", pending, db_session)
    old = preview_keys()
    database = Path(
        os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
    )
    outcome: dict[str, Any] = {}
    workers: list[threading.Thread] = []

    def hook(phase: str) -> None:
        if phase != "after_snapshot":
            return
        worker = threading.Thread(
            target=lambda: outcome.setdefault("response", call())
        )
        worker.start()
        workers.append(worker)
        time.sleep(1.5)
        connection = sqlite3.connect(database, timeout=5.0)
        try:
            connection.execute(
                "UPDATE projects SET lifecycle_state = 'ARCHIVED'"
            )
            connection.commit()
        finally:
            connection.close()

    _run(_options(root, tmp_path / "bk"), _hook=hook)
    workers[0].join(30)
    response = outcome["response"]
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "project.archived"
    assert preview_keys() == old
    assert all((root / key).exists() for key in old)
    db_session.expire_all()
    assert db_session.get(Report, pending[4]).status == "PENDING_ISSUE"
