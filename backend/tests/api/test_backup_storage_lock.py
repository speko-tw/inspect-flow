"""DPL-AC18：備份與會刪檔的寫入（內業編修、更正取代、Logo 更換）互斥。

真後端、真檔案：備份持排他鎖時，刪檔寫入回可重試的 503 且不動任何檔案；
刪檔寫入進行中（已持共用鎖、檔案尚未刪完）時，備份不會取快照。
"""

import io
import os
import sqlite3
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from PIL import Image
from sqlalchemy import select

from app.cli import backup
from app.models import Company, Evidence, EvidenceVariant
from app.storage import LocalStorage
from tests.api import test_company_profile as _company_tests
from tests.api.test_evidence_office import _office_world
from tests.api.test_result_corrections import _replacement, _world

# 重用公司 Logo 測試的 fixture 與上傳輔助函式。
company_api = _company_tests.company_api
upload_logo = _company_tests.upload_logo

IMAGE = "registry.example/inspectflow"
DIGEST = "sha256:" + "cd" * 32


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


def _check_blocked_while_backup_runs(
    call: Callable[[], Any],
    key_of: Callable[[], UUID],
    root: Path,
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "0.3")
    before = key_of()
    seen: list = []

    def hook(phase: str) -> None:
        if phase == "after_snapshot":
            seen.append(call())

    path, manifest, _ = backup.run_backup(_options(root, out), _hook=hook)
    response = seen[0]
    assert response.status_code == 503, response.text
    assert response.headers["retry-after"]
    assert response.json()["error"]["code"] == (
        "server.temporarily_unavailable"
    )
    # 不得先刪檔後失敗：檔案與資料庫引用都沒動，備份也完整。
    assert key_of() == before
    assert (root / str(before)).exists()
    assert (path / "uploads" / str(before)).exists()
    assert manifest["verification"]["errors"] == 0
    assert manifest["consistency"]["referenced_files_missing"] == 0
    # 備份結束、鎖釋放後，同一個請求重試成功並完成換檔。
    retried = call()
    assert retried.status_code == 200, retried.text
    assert key_of() != before
    assert not (root / str(before)).exists()


def _check_backup_waits_for_deletion(
    call: Callable[[], Any],
    key_of: Callable[[], UUID],
    root: Path,
    out: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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
    try:
        assert started.wait(20), "the write never reached the file deletion"
        # 寫入正在刪檔（已持共用鎖、資料庫尚未或剛提交）：備份不得開始快照。
        options = replace(_options(root, out), storage_lock_timeout=0.3)
        with pytest.raises(backup.LockBusyError):
            backup.run_backup(options)
        assert not [p for p in out.iterdir() if "backup" in p.name]
    finally:
        release.set()
        worker.join(30)
    assert results[0].status_code == 200, results[0].text
    monkeypatch.setattr(LocalStorage, "delete", original)
    path, manifest, _ = backup.run_backup(_options(root, out))
    assert manifest["verification"]["errors"] == 0
    assert manifest["consistency"]["referenced_files_missing"] == 0
    assert (path / "uploads" / str(key_of())).exists()


def _office_scenario(db_session, make_client, monkeypatch, tmp_path):
    world = _office_world(db_session, make_client, monkeypatch, tmp_path)
    edit = {"rotation": 90, "brightness": -50}

    def call():
        return world["admin"].put(world["url"], json=edit)

    def key_of() -> UUID:
        db_session.expire_all()
        return db_session.scalars(
            select(EvidenceVariant.storage_key).where(
                EvidenceVariant.evidence_id == world["photo_id"],
                EvidenceVariant.variant_type == "OFFICE",
            )
        ).one()

    return call, key_of, world["root"]


def _correction_scenario(db_session, make_client, monkeypatch, tmp_path):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    out = io.BytesIO()
    Image.new("RGB", (1200, 800), (10, 90, 160)).save(out, "JPEG")
    content = out.getvalue()

    def call():
        return _replacement(w, content=content)

    def key_of() -> UUID:
        db_session.expire_all()
        evidence = db_session.get(Evidence, UUID(w["photo"]["id"]))
        assert evidence is not None
        return db_session.scalars(
            select(EvidenceVariant.storage_key).where(
                EvidenceVariant.evidence_id == evidence.id,
                EvidenceVariant.variant_type == "FIELD",
            )
        ).one()

    return call, key_of, Path(os.environ["INSPECTFLOW_EVIDENCE_STORAGE_ROOT"])


def _logo_scenario(company_api, db_session):
    client, path, root, _ = company_api
    first = io.BytesIO()
    Image.new("RGB", (24, 16), "navy").save(first, "PNG")
    assert upload_logo(client, path, first.getvalue()).status_code == 200
    second = io.BytesIO()
    Image.new("RGB", (24, 16), "gold").save(second, "PNG")

    def call():
        return upload_logo(client, path, second.getvalue())

    def key_of() -> UUID:
        db_session.expire_all()
        key = db_session.scalars(
            select(Company.logo_key).where(Company.logo_key.is_not(None))
        ).one()
        assert key is not None
        return key

    return call, key_of, root


def test_dpl_ac18_office_edit_is_blocked_while_backup_runs(
    db_session, make_client, monkeypatch, tmp_path
):
    call, key_of, root = _office_scenario(
        db_session, make_client, monkeypatch, tmp_path
    )
    _check_blocked_while_backup_runs(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_dpl_ac18_backup_waits_for_office_edit_deleting_old_file(
    db_session, make_client, monkeypatch, tmp_path
):
    call, key_of, root = _office_scenario(
        db_session, make_client, monkeypatch, tmp_path
    )
    _check_backup_waits_for_deletion(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_dpl_ac18_correction_replacement_is_blocked_while_backup_runs(
    db_session, make_client, monkeypatch, tmp_path
):
    call, key_of, root = _correction_scenario(
        db_session, make_client, monkeypatch, tmp_path
    )
    _check_blocked_while_backup_runs(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_dpl_ac18_backup_waits_for_correction_deleting_old_files(
    db_session, make_client, monkeypatch, tmp_path
):
    call, key_of, root = _correction_scenario(
        db_session, make_client, monkeypatch, tmp_path
    )
    _check_backup_waits_for_deletion(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_dpl_ac18_logo_replacement_is_blocked_while_backup_runs(
    company_api,
    db_session,
    tmp_path,
    monkeypatch,
):
    call, key_of, root = _logo_scenario(company_api, db_session)
    _check_blocked_while_backup_runs(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_dpl_ac18_backup_waits_for_logo_old_file_cleanup(
    company_api,
    db_session,
    tmp_path,
    monkeypatch,
):
    call, key_of, root = _logo_scenario(company_api, db_session)
    _check_backup_waits_for_deletion(
        call, key_of, root, tmp_path / "bk", monkeypatch
    )


def test_logo_replacement_waiting_for_backup_keeps_sqlite_writable(
    company_api,
    db_session,
    tmp_path,
    monkeypatch,
):
    """等備份的儲存鎖時不占著 SQLite 寫鎖：其他連線照常寫入（#1271）。"""
    monkeypatch.setenv("INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS", "4")
    call, key_of, root = _logo_scenario(company_api, db_session)
    database = Path(
        os.environ["INSPECTFLOW_DATABASE_URL"].removeprefix("sqlite:///")
    )
    before = key_of()
    outcome: dict[str, Any] = {}

    def hook(phase: str) -> None:
        if phase != "after_snapshot":
            return
        worker = threading.Thread(
            target=lambda: outcome.setdefault("response", call())
        )
        worker.start()
        time.sleep(1.5)
        connection = sqlite3.connect(database, timeout=1.0)
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("UPDATE companies SET updated_at = updated_at")
            connection.commit()
            outcome["write"] = "ok"
        except sqlite3.OperationalError as exc:
            outcome["write"] = str(exc)
        finally:
            connection.close()
        worker.join(15)

    backup.run_backup(_options(root, tmp_path / "bk"), _hook=hook)
    assert outcome["write"] == "ok", outcome["write"]
    assert outcome["response"].status_code == 503
    assert key_of() == before
