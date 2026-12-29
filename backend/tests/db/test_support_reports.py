"""SUP-R49：SQLite／PostgreSQL 共用的併發、重試與清理證據。"""

import io
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path

import pytest
from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.db import clock
from app.db.engine import create_engine_from_settings
from app.mail import support
from app.mail.service import MailWorker
from app.mail.settings import MailSettings
from app.mail.support_input import encode_images
from app.mail.support_settings import SupportSettings
from app.mail.transport import DeliveryError
from app.models import (
    MailDelivery,
    SupportContent,
    SupportGate,
    SupportReceipt,
)


@pytest.fixture
def factory(db_url, monkeypatch, tmp_path):
    """每個案例跑實際 migration，不用 create_all 掩蓋 schema 問題。"""
    monkeypatch.setenv(
        "INSPECTFLOW_SUPPORT_STORAGE_ROOT", str(tmp_path / "support")
    )
    command.upgrade(
        Config(str(Path(__file__).parents[2] / "alembic.ini")), "head"
    )
    engine = create_engine_from_settings(db_url)
    yield sessionmaker(engine, expire_on_commit=False)
    engine.dispose()


def queue(
    factory,
    index=0,
    *,
    limits=None,
    email="demo@example.test",
    mode="on",
    images=None,
    ip=None,
):
    """每個並發呼叫使用獨立連線與交易。"""
    archive, used = encode_images(images or [], 15 * 1024 * 1024)
    with factory.begin() as db:
        return support.queue_report(
            db,
            dict(
                category="other",
                description=f"DEMO {index}",
                email=email,
                name="",
                page="/sheets",
                retry="",
            ),
            archive,
            used,
            MailSettings(mode=mode),
            limits or SupportSettings(),
            ip=ip,
            agent="Chrome/120",
            site_code="DEMO-01",
        )


def test_new_support_tables_are_empty_before_first_use(factory):
    """PDP-R16：migration 不預填資料；首次進入才建立 gate。"""
    with factory() as db:
        for model in (SupportGate, SupportReceipt, SupportContent):
            assert list(db.scalars(select(model))) == []
    queue(factory)
    with factory() as db:
        assert len(list(db.scalars(select(SupportGate)))) == 1


def test_concurrent_ip_limit_never_overbooks(factory):
    def send(index):
        try:
            queue(factory, index, limits=SupportSettings(ip_per_hour=3))
            return "queued"
        except support.SupportLimitError:
            return "limited"

    with ThreadPoolExecutor(max_workers=4) as pool:
        result = list(pool.map(send, range(8)))
    assert result.count("queued") == 3
    assert result.count("limited") == 5
    with factory() as db:
        assert len(list(db.scalars(select(MailDelivery)))) == 3


def test_concurrent_duplicate_attached_content_sends_once(factory):
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (20, 20)).save(buffer, format="PNG")
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(
            pool.map(
                lambda _: queue(factory, images=[buffer.getvalue()]), range(6)
            )
        )
    assert len({row["number"] for row in results}) == 1
    with factory() as db:
        assert len(list(db.scalars(select(MailDelivery)))) == 1
        assert len(list(db.scalars(select(SupportContent)))) == 1


def test_ipv6_and_unknown_ip_share_expected_buckets():
    assert support.source_ip(None) == "unknown"
    assert support.source_ip("not an ip") == "unknown"
    assert support.source_ip("2001:db8::1") == support.source_ip("2001:db8::2")
    assert support.source_ip("2001:db8:1::1") != support.source_ip(
        "2001:db8::1"
    )


def test_report_retries_beyond_common_age_and_attempt_limit(
    factory, monkeypatch
):
    queue(factory)
    now = clock.utc_now()
    with factory.begin() as db:
        row = db.scalar(select(MailDelivery))
        identifier = row.id
        row.created_at = now - timedelta(hours=2)
        row.attempts = 4
    calls = []

    def failed(*args, **kwargs):
        calls.append(1)
        raise DeliveryError("connection_failed")

    monkeypatch.setattr("app.mail.service.send_smtp", failed)
    worker = MailWorker(
        MailSettings(mode="on", sender="system@example.test"), factory
    )
    assert worker.once(identifier)
    assert calls == [1]
    with factory() as db:
        row = db.get(MailDelivery, identifier)
        assert row.status == "queued"
        assert row.attempts == 5
        assert row.next_attempt_at > now
        assert db.scalar(select(SupportContent)) is not None


def test_cancel_and_failed_72_hour_cleanup_off_start(factory):
    queue(factory)
    with factory.begin() as db:
        row = db.scalar(select(MailDelivery))
        row.status = "cancelled"
    MailWorker(MailSettings(), factory).cleanup_support_on_start()
    with factory() as db:
        assert db.scalar(select(SupportContent)) is None
    queue(factory, 1)
    with factory.begin() as db:
        row = db.scalars(
            select(MailDelivery).order_by(MailDelivery.created_at.desc())
        ).first()
        row.status = "failed"
        content = db.scalar(select(SupportContent))
        content.created_at = clock.utc_now() - timedelta(hours=71)
    MailWorker(MailSettings(), factory).cleanup_support_on_start()
    with factory() as db:
        assert db.scalar(select(SupportContent)) is not None
    with factory.begin() as db:
        content = db.scalar(select(SupportContent))
        content.created_at = clock.utc_now() - timedelta(hours=73)
    MailWorker(MailSettings(), factory).cleanup_support_on_start()
    with factory() as db:
        assert db.scalar(select(SupportContent)) is None


def test_mail_reset_clears_content_and_receipts(factory, monkeypatch):
    from app.cli.mail_test import reset

    queue(factory)
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://demo.example.test"
    )
    monkeypatch.setattr(
        "app.cli.mail_test.get_session_factory", lambda: factory
    )
    assert reset([]) == 0
    with factory() as db:
        assert db.scalar(select(SupportContent)) is None
        assert db.scalar(select(SupportReceipt)) is None
        assert db.scalar(select(MailDelivery)).status == "cancelled"


def test_contract_recipient_matches_frontend():
    source = (
        Path(__file__).parents[3] / "frontend/src/support.ts"
    ).read_text()
    assert f"'{support.RECIPIENT}'" in source


def test_global_capacity_concurrency_is_atomic(factory):
    from PIL import Image

    output = io.BytesIO()
    Image.new("RGB", (20, 20)).save(output, format="PNG")
    images = [output.getvalue()]
    archive, _ = encode_images(images, 100000)
    size = len(archive)
    limits = SupportSettings(pending_limit=size * 2, ip_per_hour=100)

    def send(index):
        try:
            queue(factory, index, limits=limits, images=images)
            return True
        except support.SupportCapacityError:
            return False

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(send, range(6)))
    assert sum(results) == 2
    with factory() as db:
        assert (
            sum(row.image_bytes for row in db.scalars(select(SupportContent)))
            == size * 2
        )


def test_each_source_has_its_own_image_capacity(factory):
    """SUP-R49：單一來源有自己的圖片容量上限，其他來源與純文字不受影響。"""
    from PIL import Image

    output = io.BytesIO()
    Image.new("RGB", (20, 20)).save(output, format="PNG")
    images = [output.getvalue()]
    archive, _ = encode_images(images, 100000)
    size = len(archive)
    limits = SupportSettings(
        pending_limit=size * 10,
        ip_image_bytes_per_hour=size * 2,
        ip_per_hour=100,
    )
    first, second = "203.0.113.10", "203.0.113.20"

    for index in range(2):
        queue(factory, index, limits=limits, images=images, ip=first)
    with pytest.raises(support.SupportLimitError) as refused:
        queue(factory, 2, limits=limits, images=images, ip=first)
    assert 0 < refused.value.seconds <= 3600
    # 被拒絕的請求不留下內容與占額。
    with factory() as db:
        assert len(list(db.scalars(select(SupportContent)))) == 2
    # 其他來源與同來源的純文字回報照常受理。
    assert (
        queue(factory, 3, limits=limits, images=images, ip=second)["status"]
        == "queued"
    )
    assert queue(factory, 4, limits=limits, ip=first)["status"] == "queued"


def test_account_mail_rate_does_not_consume_report_quota(factory):
    from app.mail.limits import _take

    with factory.begin() as db:
        assert _take(db, "ip:unknown", 3600, 1)
        assert not _take(db, "ip:unknown", 3600, 1)
        assert _take(
            db, "rcpt:" + support.fingerprint(support.RECIPIENT), 86400, 1
        )
    assert queue(factory)["status"] == "queued"


def test_storage_rollback_and_orphan_cleanup(factory):
    from app.mail import support_storage

    with pytest.raises(RuntimeError):
        with factory.begin() as db:
            support_storage.save(db, b"DEMO")
            raise RuntimeError("rollback")
    assert list(support_storage.storage().iter_keys()) == []
    orphan = support_storage.storage().save(io.BytesIO(b"DEMO"))
    assert orphan in set(support_storage.storage().iter_keys())
    MailWorker(MailSettings(), factory).cleanup_support_on_start()
    assert list(support_storage.storage().iter_keys()) == []


def test_support_deployment_settings_are_exposed_consistently():
    root = Path(__file__).parents[3]
    names = (
        "SUPPORT_IMAGE_BYTES",
        "SUPPORT_PENDING_BYTES",
        "SUPPORT_IP_PER_HOUR",
        "SUPPORT_GLOBAL_PER_DAY",
        "SUPPORT_STORAGE_ROOT",
    )
    for relative in ("compose.yaml", ".env.example", "deploy/.env.example"):
        source = (root / relative).read_text()
        for name in names:
            assert f"INSPECTFLOW_{name}" in source


def test_expired_report_lease_fails_and_logs_number_once(factory, caplog):
    import logging

    received = queue(factory)
    with factory.begin() as db:
        row = db.scalar(select(MailDelivery))
        identifier = row.id
        row.status = "sending"
        row.lease_until = clock.utc_now() - timedelta(seconds=1)
    worker = MailWorker(MailSettings(), factory)
    with caplog.at_level(logging.WARNING, logger="app.mail.support"):
        worker.cleanup_support_on_start()
        worker.cleanup_support_on_start()
    with factory() as db:
        assert db.get(MailDelivery, identifier).status == "failed"
        assert db.scalar(select(SupportContent)) is not None
    assert caplog.text.count(received["number"]) == 1
    assert "DEMO 0" not in caplog.text


def test_off_worker_periodically_removes_expired_content(factory):
    queue(factory)
    worker = MailWorker(MailSettings(mode="off"), factory)
    assert worker.once() is False
    with factory.begin() as db:
        content = db.scalar(select(SupportContent))
        content.created_at = clock.utc_now() - timedelta(hours=73)
    worker.next_cleanup = 0
    assert worker.once() is False
    with factory() as db:
        assert db.scalar(select(SupportContent)) is None


def test_cleanup_ignores_unknown_storage_entries(factory, caplog):
    from app.mail import support_storage

    queue(factory)
    root = support_storage.storage().root
    (root / "DEMO-unmanaged").mkdir()
    worker = MailWorker(MailSettings(mode="off"), factory)
    worker.cleanup_support_on_start()
    assert (root / "DEMO-unmanaged").is_dir()
    assert "cleanup_pending" in caplog.text


def test_storage_enumeration_failure_does_not_block_other_mail(
    factory, monkeypatch, caplog
):
    from app.mail import support_storage
    from app.mail.service import queue_test

    queue(factory)

    def unreadable(*args):
        raise PermissionError("DEMO private path")

    monkeypatch.setattr(support_storage.LocalStorage, "iter_keys", unreadable)
    worker = MailWorker(MailSettings(mode="dry-run"), factory)
    worker.cleanup_support_on_start()
    with factory.begin() as db:
        identifier = queue_test(db, "demo@example.test", worker.settings).id
    assert worker.once(identifier)
    with factory() as db:
        assert db.get(MailDelivery, identifier).status == "dry-run"
    assert "cleanup_pending" in caplog.text
    assert "DEMO private path" not in caplog.text


def test_mapped_ipv4_uses_native_source_bucket():
    assert support.source_ip("::ffff:192.0.2.1") == support.source_ip(
        "192.0.2.1"
    )
    assert support.source_ip("::ffff:192.0.2.1") != support.source_ip(
        "::ffff:192.0.2.2"
    )


def test_report_lease_covers_data_deadline_and_sent_log(
    factory, monkeypatch, caplog
):
    import logging

    from app.mail.support_settings import DATA_TIMEOUT_SECONDS

    receipt = queue(factory)
    seen = []
    worker = MailWorker(
        MailSettings(mode="on", sender="system@example.test"), factory
    )

    def delivered(message, settings, recipient, **kwargs):
        assert kwargs == {"support_report": True}
        with factory() as db:
            row = db.scalar(select(MailDelivery))
            assert row.status == "sending"
            assert row.lease_until > clock.utc_now() + timedelta(
                seconds=DATA_TIMEOUT_SECONDS
            )
        seen.append(True)

    monkeypatch.setattr("app.mail.service.send_smtp", delivered)
    with caplog.at_level(logging.INFO, logger="app.mail.service"):
        assert worker.once()
    assert seen == [True]
    assert receipt["number"] in caplog.text
    assert "status=sent" in caplog.text
    assert "DEMO 0" not in caplog.text


def test_off_worker_starts_cleanup_thread(factory):
    from threading import Event

    worker = MailWorker(MailSettings(mode="off"), factory)
    ran = Event()
    worker.cleanup_support_on_start = ran.set
    try:
        worker.start()
        assert ran.wait(2)
        assert worker.thread is not None and worker.thread.is_alive()
    finally:
        worker.stop()
    assert not worker.thread.is_alive()


def test_report_delivery_uses_local_smtp_sink(factory):
    from tests.db.test_mail_delivery import settings, smtp_sink

    receipt = queue(factory)
    with smtp_sink() as sink:
        worker = MailWorker(settings(sink), factory)
        assert worker.once()
        assert len(sink.messages) == 1
        assert b"Auto-Submitted: auto-generated" in sink.messages[0]
        assert receipt["number"].encode() in sink.messages[0]
        with factory() as db:
            assert db.scalar(select(MailDelivery)).status == "sent"
            assert db.scalar(select(SupportContent)) is None


def test_failed_file_cleanup_is_retried_without_blocking_mail(
    factory, monkeypatch, caplog
):
    from app.mail import support_storage
    from app.mail.service import queue_test

    queue(factory)
    original = support_storage.LocalStorage.delete

    def unavailable(*args):
        raise PermissionError("DEMO private path")

    monkeypatch.setattr(support_storage.LocalStorage, "delete", unavailable)
    worker = MailWorker(MailSettings(mode="dry-run"), factory)
    with factory.begin() as db:
        content = db.scalar(select(SupportContent))
        content.created_at = clock.utc_now() - timedelta(hours=73)
        identifier = queue_test(db, "demo@example.test", worker.settings).id
    worker.cleanup_support_on_start()
    assert worker.once(identifier)
    with factory() as db:
        assert db.scalar(select(SupportContent)) is None
        assert db.get(MailDelivery, identifier).status == "dry-run"
    assert list(support_storage.storage().iter_keys())
    monkeypatch.setattr(support_storage.LocalStorage, "delete", original)
    worker.cleanup_support_on_start()
    assert list(support_storage.storage().iter_keys()) == []
    assert "cleanup_pending" in caplog.text
    assert "DEMO private path" not in caplog.text


def test_frontend_image_count_matches_parser_contract():
    from app.mail.support_input import MAX_IMAGES

    source = (
        Path(__file__).parents[3] / "frontend/src/support/reportApi.ts"
    ).read_text()
    assert f"IMAGE_COUNT_LIMIT = {MAX_IMAGES}" in source
