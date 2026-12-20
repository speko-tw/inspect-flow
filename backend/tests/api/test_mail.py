"""PDP-R42：Admin、自身收件者、限流與回滾的真實 HTTP 測試。"""

from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import AuditLog, MailDelivery
from tests.db.conftest import create_root_user_with_company


def _client(db, make_client, *, admin=True):
    user = create_root_user_with_company(db, "MAIL-TEST")
    user.is_admin = admin
    user.email = "operator@example.test"
    db.flush()
    _, token = create_session(db, user)
    db.commit()
    assert user.is_admin == admin
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client, user


def test_admin_queues_self_and_rate_limits(
    db_session, make_client, monkeypatch
):
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://inspect.example.test/sub"
    )
    client, user = _client(db_session, make_client)
    current = client.get("/api/v1/auth/me")
    assert current.status_code == 200, current.text
    assert current.json()["is_admin"] is True
    baseline = list(db_session.scalars(select(AuditLog.id)))
    response = client.post("/api/v1/admin/mail/test")
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "queued"
    assert "example.test" not in response.text
    assert client.post("/api/v1/admin/mail/test").status_code == 429
    db_session.expire_all()
    rows = list(db_session.scalars(select(MailDelivery)))
    assert len(rows) == 1
    assert rows[0].recipient == user.email
    assert rows[0].user_id == user.id
    assert list(db_session.scalars(select(AuditLog.id))) == baseline


def test_non_admin_and_anonymous_rejected(db_session, make_client):
    client, _ = _client(db_session, make_client, admin=False)
    assert client.post("/api/v1/admin/mail/test").status_code == 403
    client.cookies.clear()
    assert client.post("/api/v1/admin/mail/test").status_code == 401
    assert list(db_session.scalars(select(MailDelivery))) == []


def test_off_does_not_queue(db_session, make_client):
    client, _ = _client(db_session, make_client)
    assert client.post("/api/v1/admin/mail/test").status_code == 503
    assert list(db_session.scalars(select(MailDelivery))) == []
