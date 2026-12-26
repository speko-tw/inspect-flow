"""PDP-R39～R42：真實本機 SMTP sink 與跨資料庫寄送整合驗收。"""

import json
import logging
import multiprocessing
import socketserver
import ssl
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from datetime import timedelta

import pytest
from alembic.config import Config
from sqlalchemy import inspect, update
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.db import clock
from app.db.engine import create_engine_from_settings
from app.mail.service import MailDisabledError, MailWorker, queue_test
from app.mail.settings import (
    InvalidMailSettingError,
    MailSettings,
    get_mail_settings,
)
from app.models import MailDelivery


class Sink(socketserver.ThreadingTCPServer):
    """只收本機測試郵件，不向任何外部主機轉送。"""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        *,
        disconnect=False,
        tls_context=None,
        uncertain=False,
        data_code=None,
    ):
        self.messages = []
        self.recipients = []
        self.connections = 0
        self.disconnect = disconnect
        self.tls_context = tls_context
        self.uncertain = uncertain
        self.data_code = data_code
        super().__init__(("127.0.0.1", 0), Handler)


class Handler(socketserver.StreamRequestHandler):
    """最小 SMTP 對話可控制 TLS 與 DATA 後斷線。"""

    def handle(self):
        sink = self.server
        assert isinstance(sink, Sink)
        sink.connections += 1
        if sink.disconnect:
            return
        self.wfile.write(b"220 sink.example.test\r\n")
        while line := self.rfile.readline():
            verb = line.decode().split()[0].upper()
            if verb in {"EHLO", "HELO"}:
                reply = b"250-sink.example.test\r\n250 SIZE 100000\r\n"
                if sink.tls_context:
                    reply = b"250-sink.example.test\r\n250 STARTTLS\r\n"
                self.wfile.write(reply)
            elif verb == "STARTTLS":
                self.wfile.write(b"220 Ready\r\n")
                assert sink.tls_context is not None
                try:
                    connection = sink.tls_context.wrap_socket(
                        self.connection, server_side=True
                    )
                except ssl.SSLError:
                    return
                self.connection = connection
                self.rfile = connection.makefile("rb")
                self.wfile = connection.makefile("wb", buffering=0)
            elif verb == "RCPT":
                sink.recipients.append(line.strip())
                self.wfile.write(b"250 OK\r\n")
            elif verb in {"MAIL", "RSET"}:
                self.wfile.write(b"250 OK\r\n")
            elif verb == "DATA":
                if sink.data_code:
                    self.wfile.write(f"{sink.data_code} Rejected\r\n".encode())
                    continue
                self.wfile.write(b"354 Continue\r\n")
                lines = []
                while (part := self.rfile.readline()) not in {b".\r\n", b""}:
                    lines.append(part)
                sink.messages.append(b"".join(lines))
                if sink.uncertain:
                    return
                self.wfile.write(b"250 Accepted\r\n")
            elif verb == "QUIT":
                self.wfile.write(b"221 Bye\r\n")
                return


@contextmanager
def smtp_sink(**kwargs):
    sink = Sink(**kwargs)
    thread = threading.Thread(target=sink.serve_forever, daemon=True)
    thread.start()
    try:
        yield sink
    finally:
        sink.shutdown()
        sink.server_close()
        thread.join()


@pytest.fixture
def factory(db_url):
    """同一組測試透過 --db-backend 選 SQLite／PostgreSQL。"""
    config = Config("alembic.ini")
    command.upgrade(config, "head")
    engine = create_engine_from_settings(db_url)
    yield sessionmaker(bind=engine)
    engine.dispose()


def settings(sink=None, **kwargs):
    return replace(
        MailSettings(
            mode="on",
            host="127.0.0.1",
            port=sink.server_address[1] if sink else 25,
            tls="none",
            sender="service@example.test",
            public_base_url="https://inspect.example.test/sub",
            retry_seconds=1,
            timeout_seconds=1,
        ),
        **kwargs,
    )


def enqueue(factory, config):
    with factory.begin() as db:
        return queue_test(db, "operator@example.test", config).id


def record(factory, identity):
    with factory() as db:
        return db.get(MailDelivery, identity)


def due_now(factory, identity):
    with factory.begin() as db:
        db.execute(
            update(MailDelivery)
            .where(MailDelivery.id == identity)
            .values(next_attempt_at=clock.utc_now() - timedelta(seconds=1))
        )


def test_success_and_no_sensitive_persistence(factory, caplog):
    with smtp_sink() as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        with caplog.at_level(logging.INFO):
            assert MailWorker(config, factory, "使用單位").once()
        row = record(factory, identity)
        assert row.status == "sent" and row.attempts == 1
        assert len(sink.messages) == 1
        assert b"multipart/alternative" in sink.messages[0]
        from email import policy
        from email.parser import BytesParser
        from email.utils import parsedate_to_datetime

        message = BytesParser(policy=policy.default).parsebytes(
            sink.messages[0]
        )
        assert parsedate_to_datetime(message["Date"]) is not None
        assert str(message["Message-ID"]).endswith("@example.test>")
        assert sink.messages[0].isascii()
        assert all(
            part["Content-Transfer-Encoding"] == "quoted-printable"
            for part in message.iter_parts()
        )
        assert "operator@example.test" not in caplog.text
        assert "InspectFlow 測試信" not in caplog.text
        assert "recipient=***" in caplog.text
        with factory() as db:
            columns = {
                c["name"]
                for c in inspect(db.bind).get_columns("mail_deliveries")
            }
        assert not columns & {"body", "html", "subject", "token", "password"}
        with factory() as db:
            names = {
                item["name"]
                for item in inspect(db.bind).get_check_constraints(
                    "mail_deliveries"
                )
            }
        assert names == {
            "ck_mail_deliveries_status",
            "ck_mail_deliveries_attempts",
        }

        assert not MailWorker(config, factory).once()


def test_rollback_never_sends(factory):
    with smtp_sink() as sink:
        config = settings(sink)
        with factory() as db:
            queue_test(db, "operator@example.test", config)
            db.rollback()
        assert not MailWorker(config, factory).once()
        assert sink.connections == 0


@pytest.mark.parametrize("mode", ["off", "dry-run"])
def test_modes_never_connect(factory, mode):
    with smtp_sink() as sink:
        config = settings(sink, mode=mode)
        if mode == "off":
            with factory.begin() as db, pytest.raises(MailDisabledError):
                queue_test(db, "operator@example.test", config)
            assert not MailWorker(config, factory).once()
        else:
            identity = enqueue(factory, config)
            assert MailWorker(config, factory).once()
            assert record(factory, identity).status == "dry-run"
        assert sink.connections == 0


def test_disconnect_backoff_exhaustion_and_restart(factory, db_url):
    with smtp_sink(disconnect=True) as sink:
        config = settings(sink, retry_seconds=60)
        identity = enqueue(factory, config)
        for attempt in range(1, 4):
            # 每次以新 interpreter 啟動 worker，驗證重啟不靠程序記憶體。
            before = clock.utc_now()
            context = multiprocessing.get_context("spawn")
            results = context.Queue()
            # spawn 完成反序列化前要保留 semaphore 的父程序強引用。
            gate = context.Barrier(1)
            process = context.Process(
                target=_process_worker,
                args=(db_url, config, gate, results),
            )
            process.start()
            try:
                process.join(timeout=30)
                assert process.exitcode == 0
                assert results.get(timeout=5) is True
            finally:
                if process.is_alive():
                    process.terminate()
                    process.join(timeout=5)
                results.close()
            row = record(factory, identity)
            assert row.attempts == attempt
            assert row.error_category == "connection_failed"
            if attempt < 3:
                assert row.status == "queued"
                assert row.next_attempt_at >= before + timedelta(
                    seconds=60 * 2 ** (attempt - 1)
                )
                assert not MailWorker(config, factory).once()
                due_now(factory, identity)
        assert row.status == "failed"
        assert sink.connections == 3


def test_two_workers_single_delivery(factory):
    with smtp_sink() as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        workers = [MailWorker(config, factory), MailWorker(config, factory)]
        gate = threading.Barrier(2)

        def run(worker):
            gate.wait(timeout=5)
            return worker.once()

        with ThreadPoolExecutor(2) as pool:
            list(pool.map(run, workers))
        assert record(factory, identity).status == "sent"
        assert len(sink.messages) == 1


def test_uncertain_data_never_retried(factory):
    with smtp_sink(uncertain=True) as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        assert MailWorker(config, factory).once()
        assert record(factory, identity).error_category == "delivery_unknown"
        assert record(factory, identity).status == "failed"
        assert not MailWorker(config, factory).once()
        assert len(sink.messages) == 1


def test_restore_generation_age_and_expired_lease(factory):
    config = settings(mode="dry-run")
    generation = enqueue(factory, config)
    stale = enqueue(factory, config)
    uncertain = enqueue(factory, config)
    with factory.begin() as db:
        db.get(MailDelivery, stale).created_at = clock.utc_now() - timedelta(
            days=2
        )
        row = db.get(MailDelivery, uncertain)
        row.status = "sending"
        row.lease_until = clock.utc_now() - timedelta(seconds=1)
    worker = MailWorker(replace(config, generation="restore_002"), factory)
    assert not worker.once()
    assert record(factory, generation).status == "cancelled"
    assert record(factory, stale).status == "cancelled"
    assert record(factory, uncertain).error_category == "delivery_unknown"


@pytest.mark.parametrize(
    "tls", ["starttls-required", "starttls-opportunistic"]
)
def test_untrusted_tls_never_downgrades(factory, tmp_path, tls):
    cert, key = tmp_path / "cert.pem", tmp_path / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-subj",
            "/CN=smtp.example.test",
        ],
        check=True,
        capture_output=True,
    )
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    with smtp_sink(tls_context=context) as sink:
        config = settings(sink, tls=tls)
        identity = enqueue(factory, config)
        assert MailWorker(config, factory).once()
        assert record(factory, identity).error_category == "tls_failed"
        assert sink.messages == []
        assert sink.connections == 1


@pytest.mark.parametrize(
    "tls, expected",
    [("starttls-required", "queued"), ("starttls-opportunistic", "sent")],
)
def test_starttls_absent_policy(factory, tls, expected):
    with smtp_sink() as sink:
        config = settings(sink, tls=tls)
        identity = enqueue(factory, config)
        assert MailWorker(config, factory).once()
        assert record(factory, identity).status == expected
        assert len(sink.messages) == (1 if expected == "sent" else 0)


@pytest.mark.parametrize(
    "name,value",
    [
        ("MAIL_MODE", "invalid"),
        ("SMTP_TLS_MODE", "invalid"),
        ("SMTP_PORT", "0"),
        ("MAIL_MAX_ATTEMPTS", "0"),
        ("MAIL_RETRY_SECONDS", "-1"),
        ("SMTP_PASSWORD", "hidden-secret"),
        ("PUBLIC_BASE_URL", "https://user:pass@inspect.example.test"),
        ("PUBLIC_BASE_URL", "https://inspect.example.test?"),
        ("PUBLIC_BASE_URL", "http://inspect.example.test"),
        ("SMTP_FROM_ADDRESS", "x@example.test\r\nBcc:x@example.test"),
    ],
)
def test_settings_invalid_do_not_echo_values(monkeypatch, name, value):
    monkeypatch.setenv("INSPECTFLOW_" + name, value)
    with pytest.raises(InvalidMailSettingError) as error:
        get_mail_settings()
    assert "hidden-secret" not in str(error.value)


def test_defaults_and_isolation(monkeypatch):
    assert get_mail_settings().mode == "off"
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "on")
    monkeypatch.setenv("INSPECTFLOW_MAIL_ENVIRONMENT", "rehearsal")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    config = get_mail_settings()
    assert config.mode == "dry-run"
    assert config.tls == "starttls-required"


def _process_worker(url, config, gate, results):
    engine = create_engine_from_settings(url)
    try:
        gate.wait(timeout=20)
        results.put(MailWorker(config, sessionmaker(bind=engine)).once())
    finally:
        engine.dispose()


def test_two_processes_single_delivery(factory, db_url):
    with smtp_sink() as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        context = multiprocessing.get_context("spawn")
        gate, results = context.Barrier(2), context.Queue()
        processes = [
            context.Process(
                target=_process_worker, args=(db_url, config, gate, results)
            )
            for _ in range(2)
        ]
        try:
            for process in processes:
                process.start()
            for process in processes:
                process.join(timeout=30)
                assert process.exitcode == 0
            assert sorted([results.get(timeout=5) for _ in processes]) == [
                False,
                True,
            ]
            assert record(factory, identity).status == "sent"
            assert len(sink.messages) == 1
        finally:
            for process in processes:
                if process.is_alive():
                    process.terminate()
                    process.join(timeout=5)
            results.close()


def test_cli_dry_run_and_restore_cancel(
    factory, monkeypatch, capsys, tmp_path
):
    from app.cli.mail_test import main, reset

    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    config = tmp_path / "deployment.toml"
    config.write_text("schema_version = 1\n[identity]\ndisplay_name = 7\n")
    monkeypatch.setenv("INSPECTFLOW_DEPLOYMENT_CONFIG", str(config))
    assert main(["--to", "operator@example.test"]) == 0
    captured = capsys.readouterr()
    assert "status=dry-run" in captured.out
    records = [
        json.loads(line)
        for line in captured.out.splitlines()
        if line.startswith("{")
    ]
    assert (
        sum(
            "部署設定檔 identity.display_name" in row["message"]
            for row in records
        )
        == 1
    )
    assert "部署設定檔 identity.display_name" not in captured.err
    identity = enqueue(factory, settings(mode="dry-run"))
    assert reset([]) == 0
    assert record(factory, identity).status == "cancelled"
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "off")
    assert main(["--to", "operator@example.test"]) == 2
    assert reset([]) == 2


def test_delayed_claim_respects_new_retry_deadline(factory):
    """另一 worker 排入退避後，延遲的領取不得沿用舊的候選快照。"""
    from sqlalchemy import event

    reached, release = threading.Event(), threading.Event()
    engine = factory.kw["bind"]

    def pause_claim(_connection, _cursor, statement, *_args):
        if (
            threading.current_thread().name.startswith("delayed-mail-worker")
            and statement.lstrip().upper().startswith("UPDATE")
            and "lease_owner" in statement
            and "attempts" in statement
        ):
            reached.set()
            assert release.wait(timeout=10)

    event.listen(engine, "before_cursor_execute", pause_claim)
    try:
        with smtp_sink(disconnect=True) as sink:
            config = settings(sink, retry_seconds=60)
            identity = enqueue(factory, config)
            with ThreadPoolExecutor(
                1, thread_name_prefix="delayed-mail-worker"
            ) as pool:
                future = pool.submit(MailWorker(config, factory).once)
                try:
                    assert reached.wait(timeout=10)
                    assert MailWorker(config, factory).once()
                finally:
                    release.set()
                assert future.result(timeout=10) is False
            assert record(factory, identity).attempts == 1
            assert sink.connections == 1
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", pause_claim)


def test_off_worker_does_not_initialize_database(factory, monkeypatch):
    """off 僅清理已初始化的資料庫；不得另建全域連線或排程郵件。"""
    from app.mail import service

    def forbidden_factory():
        pytest.fail("off must not initialize another database")

    monkeypatch.setattr(service, "get_session_factory", forbidden_factory)
    worker = MailWorker(MailSettings(), factory)
    try:
        worker.start()
        assert worker.once() is False
        assert worker.thread is not None and worker.thread.is_alive()
    finally:
        worker.stop()

    from app.cli import mail_test

    monkeypatch.setattr(mail_test, "get_session_factory", forbidden_factory)
    monkeypatch.setattr(mail_test, "get_mail_settings", lambda: MailSettings())
    assert mail_test.main(["--to", "operator@example.test"]) == 2


def test_active_worker_lifecycle_survives_unexpected_error(
    factory, monkeypatch, caplog
):
    """非 DB 例外也只記類別，thread 下一輪仍可完成工作。"""
    config = settings(mode="dry-run")
    identity = enqueue(factory, config)
    worker = MailWorker(config, factory)
    original = worker.once
    finished = threading.Event()
    calls = 0

    def unstable():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ValueError("secret-recipient@example.test")
        worked = original()
        if worked:
            finished.set()
        return worked

    monkeypatch.setattr(worker, "once", unstable)
    with caplog.at_level(logging.INFO):
        worker.start()
        thread = worker.thread
        assert thread is not None
        try:
            assert finished.wait(timeout=10)
            assert thread.is_alive()
        finally:
            worker.stop()
    assert not thread.is_alive()
    assert record(factory, identity).status == "dry-run"
    assert "error=ValueError" in caplog.text
    assert "secret-recipient" not in caplog.text


def test_stop_uses_bounded_join(monkeypatch):
    """SMTP 可超過 Docker 寬限期；關閉最多等五秒，lease 留給復原。"""
    from unittest.mock import Mock

    worker = MailWorker(settings())
    thread = Mock()
    worker.thread = thread
    worker.stop()
    thread.join.assert_called_once_with(timeout=5)
    assert worker.stop_event.is_set()


def test_smtp_accepted_but_status_write_failed_never_resends(factory):
    """PDP-AC36：SMTP 已接受但寫回失敗，lease 到期後不得盲重寄。"""
    from sqlalchemy import event
    from sqlalchemy.exc import SQLAlchemyError

    engine = factory.kw["bind"]

    def fail_result_write(_connection, _cursor, statement, *_args):
        if (
            statement.lstrip().upper().startswith("UPDATE MAIL_DELIVERIES")
            and "lease_owner" in statement
            and "attempts" not in statement
        ):
            raise SQLAlchemyError("private-smtp-state")

    with smtp_sink() as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        event.listen(engine, "before_cursor_execute", fail_result_write)
        try:
            with pytest.raises(SQLAlchemyError):
                MailWorker(config, factory).once()
        finally:
            event.remove(engine, "before_cursor_execute", fail_result_write)
        assert len(sink.messages) == 1
        assert record(factory, identity).status == "sending"
        assert not MailWorker(config, factory).once()
        with factory.begin() as db:
            db.get(MailDelivery, identity).lease_until = (
                clock.utc_now() - timedelta(seconds=1)
            )
        assert not MailWorker(config, factory).once()
        row = record(factory, identity)
        assert row.status == "failed"
        assert row.error_category == "delivery_unknown"
        assert len(sink.messages) == 1


def test_idle_polling_has_no_writes_after_cleanup(factory):
    """沒有待寄時，60 秒內輪詢只有讀取，不反覆取得寫鎖。"""
    from sqlalchemy import event

    engine = factory.kw["bind"]
    writes = []

    def observe(_connection, _cursor, statement, *_args):
        if (
            statement.lstrip()
            .upper()
            .startswith(("UPDATE", "INSERT", "DELETE"))
        ):
            writes.append(statement)

    worker = MailWorker(settings(mode="dry-run"), factory)
    assert not worker.once()
    event.listen(engine, "before_cursor_execute", observe)
    try:
        for _ in range(3):
            assert not worker.once()
    finally:
        event.remove(engine, "before_cursor_execute", observe)
    assert writes == []


def test_lease_loss_does_not_log_sent(factory, monkeypatch, caplog):
    """交付期間失去 lease，不能印出未成功寫回的 sent。"""
    from uuid import uuid4

    from app.mail import service

    identity = enqueue(factory, settings())

    def lose_lease(*_args):
        with factory.begin() as db:
            db.get(MailDelivery, identity).lease_owner = uuid4()

    monkeypatch.setattr(service, "send_smtp", lose_lease)
    with caplog.at_level(logging.INFO):
        assert MailWorker(settings(), factory).once()
    assert record(factory, identity).status == "sending"
    assert "lease_lost" in caplog.text
    assert "status=sent" not in caplog.text


@pytest.mark.parametrize("terminal", ["sent", "failed"])
def test_cli_waits_for_another_worker(factory, monkeypatch, capsys, terminal):
    """app worker 先領走時，CLI 等到真正終態才決定退出碼。"""
    from sqlalchemy import select

    from app.cli import mail_test

    monkeypatch.setattr(mail_test, "get_session_factory", lambda: factory)
    monkeypatch.setattr(mail_test, "get_mail_settings", lambda: settings())

    def claimed(_worker, delivery_id):
        with factory.begin() as db:
            row = db.get(MailDelivery, delivery_id)
            if row.status == "queued":
                row.status = "sending"
        return False

    def completed(_seconds):
        with factory.begin() as db:
            row = db.scalar(select(MailDelivery))
            assert row.status == "sending"
            row.status = terminal

    monkeypatch.setattr(mail_test.MailWorker, "once", claimed)
    monkeypatch.setattr(mail_test.time, "sleep", completed)
    assert mail_test.main(["--to", "operator@example.test"]) == (
        0 if terminal == "sent" else 1
    )
    assert f"status={terminal}" in capsys.readouterr().out


def test_cli_poll_timeout_reports_current_state(factory, monkeypatch, capsys):
    """逾時保留可查的 queued 狀態，不把正在排程冒稱已交付。"""
    from app.cli import mail_test

    monkeypatch.setattr(mail_test, "get_session_factory", lambda: factory)
    monkeypatch.setattr(mail_test, "get_mail_settings", lambda: settings())
    monkeypatch.setattr(mail_test.MailWorker, "once", lambda *_args: False)
    monkeypatch.setattr(mail_test, "WAIT_SECONDS", 0)
    assert mail_test.main(["--to", "operator@example.test"]) == 1
    assert "status=queued timeout" in capsys.readouterr().out


@pytest.mark.parametrize("code, expected", [(451, "queued"), (554, "failed")])
def test_data_command_rejection_is_known_not_delivered(
    factory, code, expected
):
    """DATA 未獲 354 時沒有寄出本文，4xx 可重試、5xx 終止。"""
    with smtp_sink(data_code=code) as sink:
        config = settings(sink)
        identity = enqueue(factory, config)
        assert MailWorker(config, factory).once()
        row = record(factory, identity)
        assert row.status == expected
        assert row.error_category == "data_rejected"
        assert sink.messages == []


@pytest.mark.parametrize("error", [ValueError, UnicodeError])
def test_transport_maps_invalid_values_to_safe_category(monkeypatch, error):
    from app.mail import transport

    def broken(*_args, **_kwargs):
        raise error("secret@example.test")

    monkeypatch.setattr(transport.smtplib, "SMTP", broken)
    with pytest.raises(transport.DeliveryError) as result:
        transport.send_smtp(
            transport.test_message("operator@example.test", settings(), None),
            settings(),
            "operator@example.test",
        )
    assert result.value.category == "message_invalid"
    assert not result.value.retryable
    assert "secret" not in str(result.value)


@pytest.mark.parametrize(
    "value",
    [
        "a\x00@example.test",
        "a\x01@example.test",
        "a\x1f@example.test",
        "a\x7f@example.test",
    ],
)
def test_address_rejects_all_ascii_controls(value):
    from app.mail.settings import address

    with pytest.raises(InvalidMailSettingError):
        address(value)


@pytest.mark.parametrize(
    "host",
    [
        "smtp..example.test",
        ".example.test",
        "-smtp.example.test",
        "smtp/example.test",
    ],
)
def test_settings_reject_malformed_hostname(monkeypatch, host):
    monkeypatch.setenv("INSPECTFLOW_SMTP_HOST", host)
    with pytest.raises(InvalidMailSettingError, match="SMTP_HOST"):
        get_mail_settings()


def test_private_ca_trusts_sink_without_disabling_hostname_checks(
    factory, tmp_path, monkeypatch
):
    """私有 CA 是明確提供的信任來源，不能以關閉驗證取代。"""
    cert, key = tmp_path / "ca.pem", tmp_path / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-subj",
            "/CN=smtp.example.test",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
        ],
        check=True,
        capture_output=True,
    )
    monkeypatch.setenv("INSPECTFLOW_SMTP_CA_FILE", str(cert))
    assert get_mail_settings().ca_file == str(cert)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    with smtp_sink(tls_context=context) as sink:
        config = settings(sink, tls="starttls-required", ca_file=str(cert))
        identity = enqueue(factory, config)
        assert MailWorker(config, factory).once()
        assert record(factory, identity).status == "sent"
        assert len(sink.messages) == 1
        mismatch = enqueue(factory, config)
        assert MailWorker(replace(config, host="localhost"), factory).once()
        assert record(factory, mismatch).error_category == "tls_failed"
        assert len(sink.messages) == 1
    monkeypatch.setenv(
        "INSPECTFLOW_SMTP_CA_FILE", str(tmp_path / "absent.pem")
    )
    with pytest.raises(InvalidMailSettingError, match="SMTP_CA_FILE"):
        get_mail_settings()


def test_envelope_uses_validated_recipient_not_message_header():
    """RCPT 直接取已驗證地址，信件 To 標頭不作 envelope 來源。"""
    from app.mail import transport

    with smtp_sink() as sink:
        config = settings(sink)
        message = transport.test_message("header@example.test", config, None)
        transport.send_smtp(message, config, "envelope@example.test")
        assert len(sink.messages) == 1
        assert sink.recipients[0].endswith(b"<envelope@example.test>")
