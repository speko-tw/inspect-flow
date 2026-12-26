"""CMV-AC14／FEV-AC31：跨程序中斷與不確定提交不遺失照片。"""

import hashlib
import io
import json
import os
import signal
import subprocess
import sys
from datetime import datetime
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import EvidenceVariant, User
from app.services import evidence_office, result_corrections
from app.storage import LocalStorage
from tests.api.test_result_corrections import _world
from tests.db.commit_cut import CommitCutProxy, delayed_commit, proxied_url
from tests.db.conftest import make_system_admin
from tests.db.test_evidence_office_postgresql import migrated_url
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
)

__all__ = [
    "migrated_url",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
]


@pytest.fixture
def replacement(db_session, make_client, monkeypatch, tmp_path):
    """建立已完成的合法查核與兩版照片，共用真實服務輸入。"""
    world = _world(db_session, make_client, monkeypatch, tmp_path)
    make_system_admin(world["admin_user"])
    db_session.commit()
    image = io.BytesIO()
    Image.new("RGB", (1200, 800), (150, 60, 40)).save(image, "JPEG")
    content = image.getvalue()
    payload = {
        "task_id": world["task_id"],
        "photo_id": world["photo"]["id"],
        "user_id": str(world["field_user"].id),
        "key": str(uuid4()),
        "raw": {
            "sha256": hashlib.sha256(content).hexdigest(),
            "expected_sha256": world["photo"]["variants"]["field"]["sha256"],
            "reason": "示範照片更正",
            "capture_source": "library",
            "captured_at": "2026-01-01T00:00:00Z",
            "field_edit": {},
        },
        "content": content.hex(),
    }
    db_session.rollback()
    return world, payload


def _invoke(session, payload, operation):
    """直接使用正式替換服務，讓注入只影響最後提交。"""
    if operation == "office":
        return evidence_office.edit_office(
            session,
            task_id=UUID(payload["task_id"]),
            photo_id=UUID(payload["photo_id"]),
            operator_id=UUID(payload["user_id"]),
            raw={"rotation": 90},
        )
    user = session.get(User, UUID(payload["user_id"]))
    raw = dict(payload["raw"])
    raw["captured_at"] = datetime.fromisoformat(raw["captured_at"])
    return result_corrections.replace_field(
        session,
        UUID(payload["task_id"]),
        UUID(payload["photo_id"]),
        user,
        UUID(payload["key"]),
        raw,
        bytes.fromhex(payload["content"]),
    )


def _keys(session, payload):
    return set(
        session.scalars(
            select(EvidenceVariant.storage_key).where(
                EvidenceVariant.evidence_id == UUID(payload["photo_id"])
            )
        )
    )


def _assert_readable(session, world, payload):
    store = LocalStorage(world["root"])
    rows = session.scalars(
        select(EvidenceVariant).where(
            EvidenceVariant.evidence_id == UUID(payload["photo_id"])
        )
    ).all()
    assert {row.variant_type for row in rows} == {"FIELD", "OFFICE"}
    for row in rows:
        with store.open(row.storage_key) as source:
            content = source.read()
        assert hashlib.sha256(content).hexdigest() == row.sha256
        assert len(content) == row.byte_size


_CHILD_COMMIT_CUT = """
import json
import os
import signal
import sys
from sqlalchemy.orm import Session
from app.db.engine import create_engine_from_settings
from app.services import (
    evidence_office, result_corrections, storage_cleanup
)
from tests.db.test_photo_replace_durability import _invoke
payload, operation, drop_lock = json.load(sys.stdin)
if drop_lock:
    real = storage_cleanup.cleanup_new_files
    def without_row_lock(session, storage, keys, **kwargs):
        attempted = kwargs["commit_attempted"]
        real(session, storage, keys, commit_attempted=attempted)
    result_corrections.cleanup_new_files = without_row_lock
    evidence_office.cleanup_new_files = without_row_lock
engine = create_engine_from_settings()
try:
    with Session(engine) as session:
        try:
            _invoke(session, payload, operation)
        except Exception as error:
            print(type(error).__name__)
finally:
    engine.dispose()
"""


def _run_commit_cut(
    replacement, engine, operation, delay_seconds, *, drop_lock=False
):
    """Run one replacement through the cutting proxy in a child process."""
    world, payload = replacement
    with delayed_commit(
        engine, f"fa3_{operation}", "evidence_variants", delay_seconds
    ):
        proxy = CommitCutProxy(
            engine.url.host,
            engine.url.port,
            lambda data: b"UPDATE evidence_variants" in data,
        )
        try:
            result = subprocess.run(
                [sys.executable, "-c", _CHILD_COMMIT_CUT],
                input=json.dumps([payload, operation, drop_lock]),
                env={
                    **os.environ,
                    "INSPECTFLOW_DATABASE_URL": proxied_url(engine, proxy),
                    "INSPECTFLOW_EVIDENCE_STORAGE_ROOT": str(world["root"]),
                },
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            assert result.returncode == 0, result.stderr
            assert proxy.cut.is_set(), "proxy never saw the photo COMMIT"
            assert proxy.committed.wait(30), "PostgreSQL did not finish COMMIT"
        finally:
            proxy.close()


@pytest.mark.parametrize("operation", ["field", "office"])
@pytest.mark.parametrize("phase", ["before_commit", "after_commit"])
def test_process_exit_preserves_committed_photo_versions(
    replacement, engine, db_session, operation, phase
):
    """SIGKILL 不經例外補償；重開連線仍能讀出 DB 引用的完整兩版。"""
    world, payload = replacement
    old_keys = _keys(db_session, payload)
    _assert_readable(db_session, world, payload)
    db_session.rollback()
    code = """
import json
import os
import signal
import sys
from sqlalchemy.orm import Session
from app.db.engine import get_engine
from tests.db.test_photo_replace_durability import _invoke
payload, operation, phase = json.load(sys.stdin)
original = Session.commit
def interrupted(session):
    if phase == "after_commit":
        original(session)
    os.kill(os.getpid(), signal.SIGKILL)
Session.commit = interrupted
with Session(get_engine()) as session:
    _invoke(session, payload, operation)
raise AssertionError("fault injection did not reach commit")
"""
    result = subprocess.run(
        [sys.executable, "-c", code],
        input=json.dumps([payload, operation, phase]),
        text=True,
        capture_output=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == -signal.SIGKILL, result.stderr
    with Session(engine) as fresh:
        _assert_readable(fresh, world, payload)
        keys = _keys(fresh, payload)
        assert (keys == old_keys) is (phase == "before_commit")


@pytest.mark.parametrize("operation", ["field", "office"])
def test_lost_commit_reply_retains_published_files(
    replacement, engine, db_session, monkeypatch, operation
):
    """提交已生效後才回報斷線，不可因呼叫端收到例外而刪新檔。"""
    world, payload = replacement
    before = _keys(db_session, payload)
    db_session.rollback()
    original = Session.commit

    def lost_reply(session):
        original(session)
        raise OSError("injected commit reply lost")

    monkeypatch.setattr(Session, "commit", lost_reply)
    with pytest.raises(OSError, match="reply lost"):
        _invoke(db_session, payload, operation)
    with Session(engine) as fresh:
        assert _keys(fresh, payload) != before
        _assert_readable(fresh, world, payload)


@pytest.mark.parametrize("operation", ["field", "office"])
@pytest.mark.parametrize("delay_seconds", [0.4, 2.5])
def test_tcp_disconnect_during_postgresql_commit_keeps_files(
    replacement, engine, operation, delay_seconds
):
    """COMMIT 仍在執行時斷線：等得到鎖就看見新引用，等不到就保留。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("real TCP commit disconnect requires PostgreSQL")
    world, payload = replacement
    with Session(engine) as session:
        before = _keys(session, payload)
    _run_commit_cut(replacement, engine, operation, delay_seconds)
    with Session(engine) as fresh:
        assert _keys(fresh, payload) != before
        _assert_readable(fresh, world, payload)


@pytest.mark.parametrize("operation", ["field", "office"])
def test_commit_cut_control_without_row_lock_loses_files(
    replacement, engine, operation
):
    """對照組：略過列鎖時同一個斷線會遺失新檔，證明上面的測試有效。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("real TCP commit disconnect requires PostgreSQL")
    world, payload = replacement
    with Session(engine) as session:
        before = _keys(session, payload)
    _run_commit_cut(replacement, engine, operation, 2.5, drop_lock=True)
    with Session(engine) as fresh:
        assert _keys(fresh, payload) != before
        with pytest.raises(FileNotFoundError):
            _assert_readable(fresh, world, payload)


@pytest.mark.parametrize("operation", ["field", "office"])
@pytest.mark.parametrize("delete_then_raise", [False, True])
@pytest.mark.parametrize("error_type", [OSError, RuntimeError])
def test_old_file_cleanup_failure_keeps_success_and_can_retry(
    replacement,
    engine,
    db_session,
    monkeypatch,
    operation,
    delete_then_raise,
    error_type,
):
    """清理故障不撤銷已提交結果；重試前重新核對引用且可重複呼叫。"""
    from app.services.storage_cleanup import cleanup_unreferenced_files

    world, payload = replacement
    before = _keys(db_session, payload)
    db_session.rollback()
    original = LocalStorage.delete

    def fail_delete(store, key):
        if key in before:
            if delete_then_raise:
                original(store, key)
            raise error_type("injected old file cleanup failure")
        original(store, key)

    with monkeypatch.context() as patch:
        patch.setattr(LocalStorage, "delete", fail_delete)
        _invoke(db_session, payload, operation)
    with Session(engine) as fresh:
        current = _keys(fresh, payload)
        assert current != before
        _assert_readable(fresh, world, payload)
    # 把仍引用的鍵也放進重試清單，證明不是靠第一次排程的判斷盲刪。
    store = LocalStorage(world["root"])
    for _ in range(2):
        cleanup_unreferenced_files(db_session, store, before | current)
        assert set(store.iter_keys()) == current


@pytest.mark.parametrize("operation", ["field", "office"])
def test_uncertain_commit_and_unavailable_reference_probe_keep_new_files(
    replacement, engine, db_session, monkeypatch, operation
):
    """重新確認 DB 也失敗時寧留孤兒，不猜測提交結果。"""
    from app.services import storage_cleanup

    world, payload = replacement
    original = Session.commit

    def lost_reply(session):
        original(session)
        raise OSError("injected commit reply lost")

    def unavailable(*args):
        raise OSError("injected reference query unavailable")

    monkeypatch.setattr(Session, "commit", lost_reply)
    monkeypatch.setattr(storage_cleanup, "_key_is_referenced", unavailable)
    with pytest.raises(OSError, match="reply lost"):
        _invoke(db_session, payload, operation)
    with Session(engine) as fresh:
        _assert_readable(fresh, world, payload)


@pytest.mark.parametrize("operation", ["field", "office"])
def test_lost_commit_reply_with_failed_rollback_preserves_files(
    replacement, engine, db_session, monkeypatch, operation
):
    """連回滾也失敗時保留所有候選檔，且不遮蔽原始提交錯誤。"""
    world, payload = replacement
    original = Session.commit

    def lost_reply(session):
        original(session)
        raise OSError("injected commit reply lost")

    def failed_rollback(session):
        raise OSError("injected rollback unavailable")

    monkeypatch.setattr(Session, "commit", lost_reply)
    monkeypatch.setattr(Session, "rollback", failed_rollback)
    with pytest.raises(OSError, match="commit reply lost"):
        _invoke(db_session, payload, operation)
    with Session(engine) as fresh:
        _assert_readable(fresh, world, payload)
