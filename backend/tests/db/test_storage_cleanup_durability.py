"""#1296：新照片上傳、公司 Logo、報告樣板在提交不確定時不遺失檔案。

PostgreSQL 的案例用真的 TCP 斷線：COMMIT 轉送後切掉客戶端，並以延後
觸發器讓 COMMIT 仍在執行；對照組略過列鎖，證明測試抓得到遺失。
"""

import hashlib
from contextlib import contextmanager
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.engine import dispose_engine
from app.models import Company, Evidence, EvidenceVariant
from app.models.reports import ReportTemplateVersion
from app.services import company_profile
from app.services import evidence as evidence_service
from app.services.report_templates import create_template_version
from app.services.storage_cleanup import cleanup_new_files
from app.storage import LocalStorage
from app.storage.lock import StorageLockTimeoutError
from tests.api.test_evidence_upload import (
    _jpeg,
    _started_upload_task,
    _upload,
)
from tests.db.commit_cut import CommitCutProxy, delayed_commit, proxied_url
from tests.db.conftest import create_root_user_with_company
from tests.db.test_evidence_office_postgresql import migrated_url
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
)
from tests.services.test_report_templates import _FIXTURE

__all__ = [
    "migrated_url",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
]


def _png(color: str) -> bytes:
    out = BytesIO()
    Image.new("RGB", (24, 16), color).save(out, "PNG")
    return out.getvalue()


def _drop_row_lock(monkeypatch, module) -> None:
    """對照組：讓清理略過列鎖，等同修正前的盲目確認。"""

    def without_row_lock(session, storage, keys, **kwargs):
        cleanup_new_files(
            session,
            storage,
            keys,
            commit_attempted=kwargs["commit_attempted"],
        )

    monkeypatch.setattr(module, "cleanup_new_files", without_row_lock)


def _require_postgresql(engine) -> None:
    if engine.dialect.name != "postgresql":
        pytest.skip("real TCP commit disconnect requires PostgreSQL")


# 新照片上傳 ---------------------------------------------------------------


def _upload_through_cut(
    db_session,
    engine,
    make_client,
    monkeypatch,
    tmp_path,
    delay_seconds,
    *,
    drop_lock=False,
):
    """上傳的 COMMIT 進行中被切線；回傳同鍵重送的結果與世界。"""
    world, task_id, item, point_id, root = _started_upload_task(
        db_session, make_client, monkeypatch, tmp_path
    )
    image, key = _jpeg(), uuid4()
    direct = engine.url.render_as_string(hide_password=False)
    if drop_lock:
        _drop_row_lock(monkeypatch, evidence_service)
    with delayed_commit(
        engine, "fa3_upload", "evidence_variants", delay_seconds
    ):
        proxy = CommitCutProxy(
            engine.url.host,
            engine.url.port,
            lambda data: b"INSERT INTO evidence_variants" in data,
        )
        try:
            monkeypatch.setenv(
                "INSPECTFLOW_DATABASE_URL", proxied_url(engine, proxy)
            )
            dispose_engine()
            with pytest.raises(Exception):  # noqa: B017
                _upload(world, task_id, item.id, point_id, image, key)
            assert proxy.cut.is_set(), "proxy never saw the upload COMMIT"
            assert proxy.committed.wait(30), "COMMIT did not finish"
        finally:
            monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", direct)
            dispose_engine()
            proxy.close()
    replay = _upload(world, task_id, item.id, point_id, image, key)
    return replay, key, root


def _read_variants(engine, key, root):
    with Session(engine) as fresh:
        photo = fresh.scalar(
            select(Evidence).where(Evidence.upload_key == key)
        )
        assert photo is not None
        rows = fresh.scalars(
            select(EvidenceVariant).where(
                EvidenceVariant.evidence_id == photo.id
            )
        ).all()
    assert {row.variant_type for row in rows} == {"FIELD", "OFFICE"}
    store = LocalStorage(root)
    for row in rows:
        with store.open(row.storage_key) as stream:
            assert hashlib.sha256(stream.read()).hexdigest() == row.sha256


@pytest.mark.parametrize("delay_seconds", [0.4, 2.5])
def test_upload_commit_cut_keeps_files_and_replay_is_readable(
    db_session, engine, make_client, monkeypatch, tmp_path, delay_seconds
):
    """COMMIT 仍在執行時斷線：同鍵重送 200，兩版照片都讀得到。"""
    _require_postgresql(engine)
    replay, key, root = _upload_through_cut(
        db_session, engine, make_client, monkeypatch, tmp_path, delay_seconds
    )
    assert replay.status_code == 200, replay.text
    _read_variants(engine, key, root)


def test_upload_commit_cut_control_without_row_lock_loses_files(
    db_session, engine, make_client, monkeypatch, tmp_path
):
    """對照組：略過列鎖時同一個斷線讓重送拿到沒有檔案的照片。"""
    _require_postgresql(engine)
    replay, key, root = _upload_through_cut(
        db_session,
        engine,
        make_client,
        monkeypatch,
        tmp_path,
        2.5,
        drop_lock=True,
    )
    assert replay.status_code == 200, replay.text
    with pytest.raises(FileNotFoundError):
        _read_variants(engine, key, root)


# 公司 Logo ----------------------------------------------------------------


@pytest.fixture
def company_logo(db_session, make_client, tmp_path, monkeypatch):
    admin = create_root_user_with_company(db_session, "DEMO1296ADMIN")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    root = tmp_path / "uploads"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    created = client.post("/api/v1/companies", json={"name": "示範公司"})
    assert created.status_code == 201
    path = f"/api/v1/companies/{created.json()['id']}"
    return client, path, root, UUID(created.json()["id"])


def _put_logo(client, path, content):
    return client.put(
        path + "/logo",
        files={"file": ("logo.bin", content, "application/octet-stream")},
    )


def _logo_state(engine, company_id, root, *, expect):
    """DB 指向的 Logo 必須是 ``expect`` 且檔案完整可讀。"""
    with Session(engine) as fresh:
        company = fresh.get(Company, company_id)
        assert company is not None and company.logo_key is not None
        key, digest = company.logo_key, company.logo_digest
    assert (
        digest
        == hashlib.sha256(company_profile.normalize_logo(expect)).hexdigest()
    )
    with LocalStorage(root).open(key) as stream:
        assert hashlib.sha256(stream.read()).hexdigest() == digest
    return key


def test_logo_lost_commit_reply_keeps_new_logo(
    company_logo, engine, monkeypatch
):
    """DB 已提交、回覆遺失：新 Logo 檔留著且可讀（SQLite 與 PostgreSQL）。"""
    client, path, root, company_id = company_logo
    assert _put_logo(client, path, _png("navy")).status_code == 200
    original = Session.commit

    def audited(db, event_type, **kwargs):
        record(db, event_type, **kwargs)
        if event_type == "company.report_profile_updated":
            db.info["lose_reply"] = True

    def lost_reply(session):
        lose = session.info.pop("lose_reply", False)
        original(session)
        if lose:
            raise OSError("injected commit reply lost")

    record = company_profile.record_audit_event
    monkeypatch.setattr(company_profile, "record_audit_event", audited)
    monkeypatch.setattr(Session, "commit", lost_reply)
    with pytest.raises(OSError, match="reply lost"):
        _put_logo(client, path, _png("gold"))
    monkeypatch.setattr(Session, "commit", original)
    _logo_state(engine, company_id, root, expect=_png("gold"))


def _logo_through_cut(
    company_logo, engine, monkeypatch, delay_seconds, *, drop_lock=False
):
    client, path, root, company_id = company_logo
    assert _put_logo(client, path, _png("navy")).status_code == 200
    direct = engine.url.render_as_string(hide_password=False)
    if drop_lock:
        _drop_row_lock(monkeypatch, company_profile)
    with delayed_commit(engine, "fa3_logo", "companies", delay_seconds):
        proxy = CommitCutProxy(
            engine.url.host,
            engine.url.port,
            # 只認真正改 Logo 的 UPDATE，不是請求開頭的其他提交。
            lambda data: b"UPDATE companies" in data and b"logo_key" in data,
        )
        try:
            monkeypatch.setenv(
                "INSPECTFLOW_DATABASE_URL", proxied_url(engine, proxy)
            )
            dispose_engine()
            with pytest.raises(Exception):  # noqa: B017
                _put_logo(client, path, _png("gold"))
            assert proxy.cut.is_set(), "proxy never saw the logo COMMIT"
            assert proxy.committed.wait(30), "COMMIT did not finish"
        finally:
            monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", direct)
            dispose_engine()
            proxy.close()
    return root, company_id


@pytest.mark.parametrize("delay_seconds", [0.4, 2.5])
def test_logo_commit_cut_keeps_new_logo(
    company_logo, engine, monkeypatch, delay_seconds
):
    _require_postgresql(engine)
    root, company_id = _logo_through_cut(
        company_logo, engine, monkeypatch, delay_seconds
    )
    _logo_state(engine, company_id, root, expect=_png("gold"))


def test_logo_commit_cut_control_without_row_lock_loses_logo(
    company_logo, engine, monkeypatch
):
    _require_postgresql(engine)
    root, company_id = _logo_through_cut(
        company_logo, engine, monkeypatch, 2.5, drop_lock=True
    )
    with pytest.raises(FileNotFoundError):
        _logo_state(engine, company_id, root, expect=_png("gold"))


# 報告樣板 -----------------------------------------------------------------


@pytest.mark.parametrize("new_template", [True, False])
def test_template_lost_commit_reply_keeps_file(
    db_session, engine, tmp_path, new_template
):
    """真實 DBAPI 提交後才回報失敗，回滾時清理不得刪掉已被引用的檔。"""
    actor = create_root_user_with_company(db_session, "DEMO1296TPL")
    db_session.commit()
    storage = LocalStorage(tmp_path / "templates")
    template_id = None
    if not new_template:
        template, _ = create_template_version(
            db_session,
            storage,
            name="DEMO 樣板",
            content=_FIXTURE,
            actor_id=actor.id,
        )
        template_id = template.id
        db_session.commit()
    template, version = create_template_version(
        db_session,
        storage,
        name="DEMO 新樣板" if new_template else "DEMO 樣板",
        content=_FIXTURE,
        template_id=template_id,
        actor_id=actor.id,
        upload_request_id=uuid4(),
    )
    key = UUID(version.docx_storage_key)

    # 真的提交到資料庫，但呼叫端收到的是失敗（提交已嘗試、結果未知）。
    def lose_reply(connection):
        connection.connection.driver_connection.commit()
        raise OSError("injected commit reply lost")

    event.listen(engine, "commit", lose_reply)
    try:
        with pytest.raises(OSError, match="reply lost"):
            db_session.commit()
    finally:
        event.remove(engine, "commit", lose_reply)
    db_session.rollback()
    with Session(engine) as fresh:
        row = fresh.scalar(
            select(ReportTemplateVersion).where(
                ReportTemplateVersion.docx_storage_key == str(key)
            )
        )
        assert row is not None
    with storage.open(key) as stream:
        assert stream.read() == _FIXTURE


def test_template_rollback_before_commit_removes_unreferenced_file(
    db_session, tmp_path
):
    """對照：確定沒提交的新樣板檔仍會被清掉，不累積孤兒。"""
    actor = create_root_user_with_company(db_session, "DEMO1296RB")
    db_session.commit()
    storage = LocalStorage(tmp_path / "templates")
    _, version = create_template_version(
        db_session,
        storage,
        name="DEMO 回滾",
        content=_FIXTURE,
        actor_id=actor.id,
    )
    key = UUID(version.docx_storage_key)
    db_session.rollback()
    assert key not in set(storage.iter_keys())


# 新檔清理的分類 ------------------------------------------------------------


@contextmanager
def _storage_lock_busy():
    raise StorageLockTimeoutError("busy")
    yield  # pragma: no cover


def test_new_files_are_deleted_directly_only_before_a_commit_attempt(
    db_session, tmp_path, monkeypatch
):
    """沒嘗試過提交：不取儲存鎖直接刪；嘗試過提交：保守清理，取不到鎖就留。"""
    from app.services import storage_cleanup

    storage = LocalStorage(tmp_path / "classified")
    before_commit = storage.save(BytesIO(b"never committed"))
    after_attempt = storage.save(BytesIO(b"commit outcome unknown"))
    monkeypatch.setattr(
        storage_cleanup, "shared_deletion_lock", _storage_lock_busy
    )
    storage_cleanup.cleanup_new_files(
        db_session, storage, [before_commit], commit_attempted=False
    )
    storage_cleanup.cleanup_new_files(
        db_session, storage, [after_attempt], commit_attempted=True
    )
    assert set(storage.iter_keys()) == {after_attempt}


def test_reusing_a_session_after_lost_reply_keeps_the_committed_file(
    db_session, engine, tmp_path
):
    """提交已落地、回覆遺失，Session 未回滾就重用：後來的失敗不得刪前一檔。

    每個待清理檔各自記住自己是否已隨 commit 送出；新檔的登記不能把舊檔
    當成從未提交而直接刪除。
    """
    actor = create_root_user_with_company(db_session, "DEMO1296REUSE")
    db_session.commit()
    storage = LocalStorage(tmp_path / "templates")
    _, lost = create_template_version(
        db_session,
        storage,
        name="DEMO 回覆遺失",
        content=_FIXTURE,
        actor_id=actor.id,
    )
    lost_key = UUID(lost.docx_storage_key)

    def lose_reply(connection):
        connection.connection.driver_connection.commit()
        raise OSError("injected commit reply lost")

    event.listen(engine, "commit", lose_reply)
    try:
        with pytest.raises(OSError, match="reply lost"):
            db_session.commit()
    finally:
        event.remove(engine, "commit", lose_reply)
    with Session(engine) as fresh:
        assert fresh.scalar(
            select(ReportTemplateVersion).where(
                ReportTemplateVersion.docx_storage_key == str(lost_key)
            )
        )
    # 沒有 rollback 就重用同一個 Session 再建一個樣板，且這次會失敗。
    with pytest.raises(Exception):  # noqa: B017
        create_template_version(
            db_session,
            storage,
            name="DEMO 回覆遺失",
            content=_FIXTURE,
            actor_id=actor.id,
        )
    db_session.rollback()
    with Session(engine) as fresh:
        assert fresh.scalar(
            select(ReportTemplateVersion).where(
                ReportTemplateVersion.docx_storage_key == str(lost_key)
            )
        )
    assert lost_key in set(storage.iter_keys())


def test_pending_files_keep_their_own_commit_state(db_session, tmp_path):
    """後登記的新檔不改變先登記的檔案狀態；commit 只標記當時已登記的。"""
    from app.services.storage_cleanup import queue_pending_file

    storage = LocalStorage(tmp_path / "pending")
    owner = (Company, uuid4())
    first = queue_pending_file(
        db_session, "test_pending", storage, uuid4(), owner
    )
    db_session.commit()
    second = queue_pending_file(
        db_session, "test_pending", storage, uuid4(), owner
    )
    assert first.commit_attempted is True
    assert second.commit_attempted is False
    db_session.commit()
    assert second.commit_attempted is True
