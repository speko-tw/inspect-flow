"""SUP-R49：回報暫存清理是附屬功能，不得擋住或延遲系統啟動。"""

import threading

import pytest
from fastapi.testclient import TestClient

from app.mail import service
from app.mail.service import MailWorker
from app.mail.settings import InvalidMailSettingError, MailSettings
from app.main import create_app


def test_lifespan_never_runs_support_cleanup_itself(monkeypatch, tmp_path):
    """啟動流程不碰回報暫存：清理交給背景工作，lifespan 內不呼叫。"""
    monkeypatch.setenv(
        "INSPECTFLOW_DATABASE_URL", f"sqlite:///{tmp_path / 'data.db'}"
    )

    def forbidden(self):
        raise AssertionError("lifespan 不得執行回報暫存清理")

    monkeypatch.setattr(MailWorker, "cleanup_support_on_start", forbidden)
    # 背景執行緒另有測試；這裡讓它不跑，才看得出 lifespan 本身有沒有呼叫。
    monkeypatch.setattr(MailWorker, "start", lambda self: None)
    with TestClient(create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200


def test_background_cleanup_failure_is_logged_and_retried_later(
    monkeypatch, caplog
):
    """清理失敗只記 log；執行緒不死，也不會每秒重試。"""
    calls = []
    called = threading.Event()

    def broken(self):
        calls.append(1)
        called.set()
        raise OSError("DEMO database unavailable")

    monkeypatch.setattr(MailWorker, "cleanup_support_on_start", broken)
    monkeypatch.setattr(service.time, "monotonic", lambda: 1000.0)
    worker = MailWorker(MailSettings(mode="off"), factory=None)
    worker.start()
    try:
        assert called.wait(5)
        # 下一輪在 60 秒後；時間不前進時不會再呼叫。
        worker.stop_event.wait(1.5)
        assert len(calls) == 1
        assert worker.thread is not None and worker.thread.is_alive()
        assert worker.next_cleanup == pytest.approx(1060.0)
    finally:
        worker.stop()
    assert "mail worker error=OSError" in caplog.text


def test_invalid_support_limit_still_refuses_to_start(monkeypatch):
    """上限屬行為設定，與郵件模式一樣：非法值直接擋啟動（PDP-AC35）。"""
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IMAGE_BYTES", "0")
    with pytest.raises(InvalidMailSettingError, match="SUPPORT_IMAGE_BYTES"):
        create_app()
