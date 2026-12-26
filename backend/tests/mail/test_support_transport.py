"""SUP-R49：回報 DATA 的完成邊界與有界傳送時間。"""

import smtplib
from email.message import EmailMessage
from unittest.mock import Mock

import pytest

from app.mail import transport
from app.mail.settings import MailSettings


def send(monkeypatch, smtp):
    """只用本機替身，不連線任何郵件服務。"""
    monkeypatch.setattr(transport.smtplib, "SMTP", lambda *a, **k: smtp)
    message = EmailMessage()
    message.set_content("DEMO\n.\nDEMO")
    transport.send_smtp(
        message,
        MailSettings(sender="system@example.test", tls="none"),
        "demo@example.test",
        support_report=True,
    )


@pytest.fixture
def smtp():
    target = Mock()
    target.mail.return_value = (250, b"OK")
    target.rcpt.return_value = (250, b"OK")
    target.docmd.return_value = (354, b"Continue")
    target.getreply.return_value = (250, b"Accepted")
    return target


def test_report_uses_separate_data_deadline_and_completion(monkeypatch, smtp):
    send(monkeypatch, smtp)
    smtp.docmd.assert_called_once_with("DATA")
    chunks = [call.args[0] for call in smtp.send.call_args_list]
    assert b"\r\n..\r\n" in b"".join(chunks[:-1])
    assert chunks[-1] == b".\r\n"
    assert smtp.sock.settimeout.call_args_list[0].args[0] > 10
    smtp.getreply.assert_called_once()
    smtp.close.assert_called_once()


@pytest.mark.parametrize("phase", ["command", "body", "terminator", "reply"])
def test_only_unfinished_reports_retry(monkeypatch, smtp, phase):
    if phase == "command":
        smtp.docmd.side_effect = smtplib.SMTPServerDisconnected()
    elif phase == "reply":
        smtp.getreply.side_effect = TimeoutError()
    else:

        def interrupted(chunk):
            if (chunk == b".\r\n") == (phase == "terminator"):
                raise TimeoutError()

        smtp.send.side_effect = interrupted
    with pytest.raises(transport.DeliveryError) as caught:
        send(monkeypatch, smtp)
    assert caught.value.retryable is (phase in {"command", "body"})
    smtp.close.assert_called_once()


def test_encoding_concurrency_is_bounded(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Lock
    from time import sleep

    from app.mail import support_input

    active = 0
    peak = 0
    lock = Lock()

    def encode(*args):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        try:
            sleep(0.01)
            return b"DEMO", 0
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(support_input, "_encode_images", encode)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(
            pool.map(lambda _: support_input.encode_images([], 1), range(8))
        )
    assert len(results) == 8
    assert 1 <= peak <= support_input.IMAGE_CONCURRENCY
