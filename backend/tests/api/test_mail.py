"""PDP-R42：Admin 指定收件者、限流與回滾的真實 HTTP 測試。"""

from datetime import UTC

import pytest
from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import AuditLog, MailDelivery
from tests.db.conftest import create_root_user_with_company, make_system_admin


def _client(
    db, make_client, *, admin=True, email: str | None = "operator@example.test"
):
    user = create_root_user_with_company(db, "MAIL-TEST")
    if email is None:
        make_system_admin(user)
    user.is_admin = admin
    user.email = email
    db.flush()
    _, token = create_session(db, user)
    db.commit()
    assert user.is_admin == admin
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client, user


def test_admin_without_email_queues_recipient_and_rate_limits(
    db_session, make_client, monkeypatch
):
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    client, user = _client(db_session, make_client, email=None)
    current = client.get("/api/v1/auth/me")
    assert current.status_code == 200, current.text
    assert current.json()["is_admin"] is True
    baseline = list(db_session.scalars(select(AuditLog.id)))
    response = client.post(
        "/api/v1/admin/mail/test",
        json={"recipient": "recipient@example.test"},
    )
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "queued"
    assert "example.test" not in response.text
    limited = client.post(
        "/api/v1/admin/mail/test",
        json={"recipient": "different@example.test"},
    )
    assert limited.status_code == 429
    assert int(limited.headers["Retry-After"]) > 0
    db_session.expire_all()
    rows = list(db_session.scalars(select(MailDelivery)))
    assert len(rows) == 1
    assert rows[0].recipient == "recipient@example.test"
    assert rows[0].user_id == user.id
    assert list(db_session.scalars(select(AuditLog.id))) == baseline


def test_non_admin_and_anonymous_rejected(db_session, make_client):
    client, _ = _client(db_session, make_client, admin=False)
    payload = {"recipient": "recipient@example.test"}
    assert (
        client.post("/api/v1/admin/mail/test", json=payload).status_code == 403
    )
    client.cookies.clear()
    assert (
        client.post("/api/v1/admin/mail/test", json=payload).status_code == 401
    )
    assert list(db_session.scalars(select(MailDelivery))) == []


def test_off_does_not_queue(db_session, make_client):
    client, _ = _client(db_session, make_client)
    assert (
        client.post(
            "/api/v1/admin/mail/test",
            json={"recipient": "recipient@example.test"},
        ).status_code
        == 503
    )
    assert list(db_session.scalars(select(MailDelivery))) == []


@pytest.mark.parametrize(
    "recipient",
    [
        "",
        "invalid",
        "a@example.test,b@example.test",
        "a@example.test\r\nBcc:x",
    ],
)
def test_invalid_recipient_does_not_queue_or_consume_limit(
    db_session, make_client, monkeypatch, recipient
):
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    client, _ = _client(db_session, make_client, email=None)
    rejected = client.post(
        "/api/v1/admin/mail/test", json={"recipient": recipient}
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["code"] == "mail.address_invalid"
    assert list(db_session.scalars(select(MailDelivery))) == []
    accepted = client.post(
        "/api/v1/admin/mail/test",
        json={"recipient": "recipient@example.test"},
    )
    assert accepted.status_code == 202


@pytest.mark.parametrize("mode", ["on", "dry-run"])
@pytest.mark.parametrize("email", [None, "admin@example.test"])
def test_api_queue_reaches_worker_for_explicit_recipient(
    db_session, make_client, monkeypatch, mode, email
):
    """API 接受不代表已寄；實際 worker 必須接受內建與自填收件者。"""
    from sqlalchemy.orm import sessionmaker

    from app.mail.service import MailWorker
    from app.mail.settings import get_mail_settings
    from tests.db.test_mail_delivery import smtp_sink

    with smtp_sink() as sink:
        for name, value in {
            "MAIL_MODE": mode,
            "PUBLIC_BASE_URL": "https://inspect.example.test",
            "SMTP_HOST": "127.0.0.1",
            "SMTP_PORT": str(sink.server_address[1]),
            "SMTP_TLS_MODE": "none",
            "SMTP_FROM_ADDRESS": "service@example.test",
        }.items():
            monkeypatch.setenv("INSPECTFLOW_" + name, value)
        client, _ = _client(db_session, make_client, email=email)
        result = client.post(
            "/api/v1/admin/mail/test",
            json={"recipient": "different@example.test"},
        )
        assert result.status_code == 202, result.text
        worker = MailWorker(
            get_mail_settings(), sessionmaker(bind=db_session.bind)
        )
        assert worker.once()
        db_session.expire_all()
        row = db_session.scalar(select(MailDelivery))
        assert row.status == ("sent" if mode == "on" else "dry-run")
        assert len(sink.messages) == (1 if mode == "on" else 0)


@pytest.mark.parametrize("change", ["demoted", "deleted", "inactive"])
def test_worker_cancels_admin_who_lost_eligibility(
    db_session, make_client, monkeypatch, change
):
    """管理員排入後失去資格，不得由背景 worker 繼續寄出。"""
    from sqlalchemy.orm import sessionmaker

    from app.db import clock
    from app.mail.service import MailWorker
    from app.mail.settings import get_mail_settings

    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test"
    )
    client, user = _client(db_session, make_client)
    result = client.post(
        "/api/v1/admin/mail/test",
        json={"recipient": "different@example.test"},
    )
    assert result.status_code == 202
    if change == "demoted":
        user.is_admin = False
    elif change == "deleted":
        user.deleted_at = clock.utc_now()
        user.is_active = False
    else:
        user.is_active = False
    db_session.commit()
    assert MailWorker(
        get_mail_settings(), sessionmaker(bind=db_session.bind)
    ).once()
    db_session.expire_all()
    row = db_session.scalar(select(MailDelivery))
    assert row.status == "cancelled"
    assert row.error_category == "ineligible"


def test_global_hourly_cap_and_next_hour(db_session, make_client, monkeypatch):
    """即使每帳號時窗已重設，也不能越過全域每小時 20 封。"""
    from datetime import datetime, timedelta

    from app.db import clock

    now = datetime(2026, 1, 1, 12, tzinfo=UTC)
    monkeypatch.setattr(clock, "utc_now", lambda: now)
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test"
    )
    client, user = _client(db_session, make_client, email=None)
    for minute in range(20):
        now = now.replace(minute=minute)
        response = client.post(
            "/api/v1/admin/mail/test",
            json={"recipient": "recipient@example.test"},
        )
        assert response.status_code == 202, response.text
    now = now.replace(minute=30)
    response = client.post(
        "/api/v1/admin/mail/test",
        json={"recipient": "other@example.test"},
    )
    assert response.status_code == 429
    assert response.headers["Retry-After"] == "1800"
    assert len(list(db_session.scalars(select(MailDelivery)))) == 20
    now += timedelta(hours=1)
    # 時間跨過閒置期限後重新登入，驗證的是限額時窗而非 session 到期。
    _, token = create_session(db_session, user)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    assert (
        client.post(
            "/api/v1/admin/mail/test", json={"recipient": "other@example.test"}
        ).status_code
        == 202
    )


def test_unrelated_integrity_error_is_not_rate_limited(
    db_session, make_client, monkeypatch
):
    """不能把 FK／NOT NULL 等完整性錯誤偽裝成使用者寄太快。"""
    from uuid import uuid4

    from sqlalchemy.exc import IntegrityError

    from app.api.v1 import mail

    original = mail.queue_test

    def broken(*args, **kwargs):
        kwargs["user_id"] = uuid4()
        return original(*args, **kwargs)

    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test"
    )
    monkeypatch.setattr(mail, "queue_test", broken)
    client, _ = _client(db_session, make_client, email=None)
    with pytest.raises(IntegrityError):
        client.post(
            "/api/v1/admin/mail/test", json={"recipient": "other@example.test"}
        )
