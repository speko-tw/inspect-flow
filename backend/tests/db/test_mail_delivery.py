"""PDP-R39～R42：真實本機 SMTP sink 與跨資料庫寄送整合驗收。"""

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

    def __init__(self, *, disconnect=False, tls_context=None, uncertain=False):
        self.messages = []
        self.connections = 0
        self.disconnect = disconnect
        self.tls_context = tls_context
        self.uncertain = uncertain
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
            elif verb in {"MAIL", "RCPT", "RSET"}:
                self.wfile.write(b"250 OK\r\n")
            elif verb == "DATA":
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


def test_cli_dry_run_and_restore_cancel(factory, monkeypatch, capsys):
    from app.cli.mail_test import main, reset

    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    assert main(["--to", "operator@example.test"]) == 0
    assert "status=dry-run" in capsys.readouterr().out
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


def test_off_worker_does_not_initialize_database(monkeypatch):
    """預設關閉時，啟動不得因郵件底座新增 DB／目錄初始化副作用。"""
    from app.mail import service

    def forbidden_factory():
        pytest.fail("off must not initialize the database")

    monkeypatch.setattr(service, "get_session_factory", forbidden_factory)
    worker = MailWorker(MailSettings())
    worker.start()
    assert worker.once() is False
    worker.stop()

    from app.cli import mail_test

    monkeypatch.setattr(mail_test, "get_session_factory", forbidden_factory)
    monkeypatch.setattr(mail_test, "get_mail_settings", lambda: MailSettings())
    assert mail_test.main(["--to", "operator@example.test"]) == 2
