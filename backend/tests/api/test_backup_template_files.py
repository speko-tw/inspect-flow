"""DPL-AC18（#908）：移除樣板版本與線上備份互斥。

真後端、真檔案：移除在提交後刪掉樣板的 Word 檔。備份取得資料庫快照後
若檔案被刪，快照仍引用它，備份就缺檔、被標為不完整。
"""

import os
import threading
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest

from app.cli import backup
from app.models import ReportTemplateVersion
from app.storage import LocalStorage
from tests.api.test_backup_report_files import (
    _counts,
    _files,
    _options,
    _run,
    _write_while_waiting,
)
from tests.api.test_report_template_details import _docx, _upload


@pytest.fixture
def removal(perm_world, db_session, monkeypatch, tmp_path):
    """已上傳兩版並啟用第二版；回傳（移除第一版的呼叫, 檔名, 儲存根）。"""
    root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    client = perm_world.client("template_mgr")
    first = _upload(client, content=_docx("第一版")).json()
    template_id = first["template_id"]
    second = _upload(
        client, content=_docx("第二版"), template_id=template_id
    ).json()
    base = f"/api/v1/reports/templates/{template_id}/versions"
    assert (
        client.post(f"{base}/{second['version_id']}:activate").status_code
        == 200
    )

    def call() -> Any:
        return client.request("DELETE", f"{base}/{first['version_id']}")

    def version() -> ReportTemplateVersion:
        db_session.expire_all()
        row = db_session.get(ReportTemplateVersion, UUID(first["version_id"]))
        assert row is not None
        return row

    return call, version, root


def test_removal_waits_while_backup_holds_the_storage_lock(
    removal, monkeypatch, tmp_path
):
    """備份進行中回可重試的 503：版本與檔案都不動，備份後再按就會成功。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "0.3")
    call, version, root = removal
    key = version().docx_storage_key
    _, base = _run(_options(root, tmp_path / "base"))
    before = _files(root)
    seen: list = []
    path, manifest = _run(
        _options(root, tmp_path / "bk"),
        _hook=lambda phase: (
            seen.append(call()) if phase == "after_snapshot" else None
        ),
    )
    assert seen[0].status_code == 503, seen[0].text
    assert seen[0].headers["retry-after"]
    assert seen[0].json()["error"]["code"] == "server.temporarily_unavailable"
    assert version().removed_at is None
    assert _files(root) == before
    assert (path / "uploads" / key).exists()
    assert _counts(manifest) == _counts(base)

    retried = call()
    assert retried.status_code == 200, retried.text
    assert version().removed_at is not None
    assert not (root / key).exists()


def test_backup_waits_until_the_template_file_is_deleted(
    removal, monkeypatch, tmp_path
):
    """移除已提交、正在刪檔時備份不得取快照；之後的備份不把它當缺檔。"""
    call, version, root = removal
    key = version().docx_storage_key
    _, base = _run(_options(root, tmp_path / "base"))
    started, release = threading.Event(), threading.Event()
    original = LocalStorage.delete

    def slow_delete(self: LocalStorage, target: UUID) -> None:
        started.set()
        assert release.wait(20)
        original(self, target)

    monkeypatch.setattr(LocalStorage, "delete", slow_delete)
    results: list = []
    worker = threading.Thread(target=lambda: results.append(call()))
    worker.start()
    try:
        assert started.wait(20), "移除沒有走到刪檔"
        options = replace(
            _options(root, tmp_path / "bk"), storage_lock_timeout=0.3
        )
        with pytest.raises(backup.LockBusyError):
            backup.run_backup(options)
    finally:
        release.set()
        worker.join(30)
    assert results[0].status_code == 200, results[0].text
    monkeypatch.setattr(LocalStorage, "delete", original)
    path, manifest = _run(_options(root, tmp_path / "bk"))
    assert _counts(manifest) == _counts(base)
    assert not (path / "uploads" / key).exists()


def test_waiting_for_backup_does_not_hold_the_sqlite_write_lock(
    removal, monkeypatch, tmp_path
):
    """等備份的儲存鎖時不占著 SQLite 寫鎖：其他人照常寫入。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "4")
    call, version, root = removal
    outcome = _write_while_waiting(call, root, tmp_path / "bk")
    assert outcome["write"] == "ok", outcome["write"]
    assert outcome["response"].status_code == 503
    assert version().removed_at is None


def test_backup_of_an_earlier_database_still_checks_templates(
    removal, tmp_path
):
    """升級前的資料庫沒有移除欄位，備份與盤點照樣核對樣板檔案。"""
    import sqlite3

    from app.cli.integrity_report import _collect_references

    _call, version, _root = removal
    keys = {version().docx_storage_key}
    database = Path(
        os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
    )
    copy = tmp_path / "earlier.db"
    with (
        sqlite3.connect(database) as source,
        sqlite3.connect(copy) as earlier,
    ):
        source.backup(earlier)
        earlier.execute(
            "ALTER TABLE report_template_versions DROP COLUMN removed_at"
        )
        refs, invalid = _collect_references(earlier)
    assert invalid == []
    assert keys <= {
        ref.key for ref in refs if ref.table == "report_template_versions"
    }
