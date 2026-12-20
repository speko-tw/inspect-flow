"""PDP-R42：Admin 指定收件者、限流與回滾的真實 HTTP 測試。"""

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
