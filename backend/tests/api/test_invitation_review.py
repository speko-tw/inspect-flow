"""AUT-R57／R62：已領取舊信、可信 IP 與雙連線接受的回歸。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
from uuid import UUID

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.api.errors import APIError
from app.auth import invitations
from app.db import clock
from app.mail import limits, service, tokens
from app.mail.service import MailWorker, queue_mail
from app.mail.settings import get_mail_settings
from app.models import AuditLog, MailDelivery, User
from tests.api.test_account_mail import token_from, verified_user
from tests.api.test_user_invitations import (
    NEW_PASSWORD,
    USERS,
    admin_client,
    invite,
    new_person,
)
from tests.api.test_user_invitations import (
    mail_on as mail_on,
)


@pytest.mark.parametrize(
    "purpose, revoke",
    [("invitation", False), ("invitation", True)]
    + [
        (p, False)
        for p in (
            "reset_password",
            "verify_email",
            "change_email",
            "change_password",
        )
    ],
)
def test_claimed_old_delivery_never_replaces_new_link(
    db_session, make_client, mail_on, monkeypatch, purpose, revoke
):
    """兩個 worker 交錯：最新信先寄出，舊 sending 不得再簽發。"""
    _admin, client = admin_client(db_session, make_client)
    if purpose == "invitation":
        uid = UUID(new_person(client).json()["id"])
        old = db_session.scalar(select(MailDelivery))
    else:
        user = verified_user(db_session, "LINK", "link@example.test")
        assert user is not None
        user.email_verified_at = (
            None if purpose == "verify_email" else clock.utc_now()
        )
        user.pending_email = "next@example.test"
        db_session.flush()
        old = queue_mail(
            db_session,
            purpose,
            user,
            (user.pending_email if purpose == "change_email" else user.email)
            or "",
            get_mail_settings(),
        )
        uid = user.id
    old_id = old.id
    fixed = clock.utc_now()
    old.created_at = fixed
    db_session.commit()
    factory = sessionmaker(bind=db_session.bind)
    claimed, resume = Event(), Event()
    original = service.prepare

    def pause_old(db, row, settings, *, mint):
        if row.id == old_id:
            claimed.set()
            assert resume.wait(15), "old worker was not released"
        return original(db, row, settings, mint=mint)

    monkeypatch.setattr(service, "prepare", pause_old)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(
            MailWorker(get_mail_settings(), factory).once, old_id
        )
        try:
            assert claimed.wait(15), "old delivery was not claimed"
            if purpose == "invitation":
                if revoke:
                    assert (
                        client.delete(f"{USERS}/{uid}/invitations").status_code
                        == 204
                    )
                assert (
                    client.post(f"{USERS}/{uid}/invitations").status_code
                    == 202
                )
            else:
                with factory.begin() as db:
                    user = db.get(User, uid)
                    assert user is not None
                    queue_mail(
                        db,
                        purpose,
                        user,
                        (
                            user.pending_email
                            if purpose == "change_email"
                            else user.email
                        )
                        or "",
                        get_mail_settings(),
                    )
            with factory.begin() as db:
                newest = db.scalar(
                    select(MailDelivery).order_by(MailDelivery.id.desc())
                )
                assert newest is not None
                assert newest.id != old_id
                newest.created_at = fixed
                new_id = newest.id
            assert MailWorker(get_mail_settings(), factory).once(new_id)
            assert len(mail_on) == 1
            raw = token_from(mail_on[0])
        finally:
            resume.set()
        assert future.result(timeout=15)
    with factory() as db:
        retired = db.get(MailDelivery, old_id)
        assert retired is not None
        assert retired.status == "cancelled"
        assert tokens.find_valid(db, raw, purpose) is not None
    assert len(mail_on) == 1


def test_invitation_ip_limit_preserves_people_and_isolates_public_requests(
    db_session, make_client, mail_on, monkeypatch
):
    """來源 IP 不能靠偽造標頭輪替，也不能占用辦公室的公開重設名額。"""
    monkeypatch.setattr(limits, "INVITATION_IP_PER_HOUR", 1, raising=False)
    monkeypatch.setattr(limits, "IP_PER_HOUR", 2)
    target = verified_user(db_session, "RESET", "reset@example.test")
    _admin, client = admin_client(db_session, make_client)
    reset = "/api/v1/auth/password-reset-requests"
    assert (
        client.post(reset, json={"login": target.username}).status_code == 202
    )
    first = new_person(client, "first", "first@example.test")
    assert first.status_code == 201
    assert first.json()["invitation"]["state"] == "queued"
    second = new_person(client, "second", "second@example.test")
    assert second.status_code == 201
    assert second.json()["account_activation"] == "pending_invitation"
    assert second.json()["invitation"]["failure_category"] == "rate_limited"
    second_id = second.json()["id"]
    assert client.get(f"{USERS}/{second_id}").status_code == 200
    # 真正不同的連線來源仍有自己的名額；X-Forwarded-For 則不可信。
    from fastapi.testclient import TestClient

    from app.main import create_app

    peer = TestClient(
        create_app(),
        base_url="https://testserver",
        client=("192.0.2.99", 1234),
    )
    peer.cookies.update(client.cookies)
    assert (
        new_person(peer, "third", "third@example.test").json()["invitation"][
            "state"
        ]
        == "queued"
    )
    for forwarded in ("192.0.2.10", "192.0.2.20"):
        response = client.post(
            f"{USERS}/{second_id}/invitations",
            headers={"X-Forwarded-For": forwarded},
        )
        assert response.status_code == 429
    changed = client.patch(
        f"{USERS}/{second_id}",
        json={"email": "corrected@example.test"},
        headers={"X-Forwarded-For": "192.0.2.30"},
    )
    assert changed.status_code == 429
    assert (
        client.get(f"{USERS}/{second_id}").json()["email"]
        == "second@example.test"
    )
    assert (
        client.post(reset, json={"login": target.username}).status_code == 202
    )
    db_session.expire_all()
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(MailDelivery)
            .where(MailDelivery.purpose == "reset_password")
        )
        == 2
    )


def test_two_connections_accept_invitation_only_once(
    db_session, make_client, mail_on, monkeypatch
):
    """兩條真實連線都讀到有效 token，再競爭同一帳號鎖，只能成功一次。"""
    _client, uid, raw = invite(db_session, make_client, mail_on)
    factory = sessionmaker(bind=db_session.bind)
    barrier = Barrier(2)
    original = invitations.lock_user_for_mutation

    def together(db, user):
        barrier.wait(timeout=15)
        return original(db, user)

    monkeypatch.setattr(invitations, "lock_user_for_mutation", together)
    db_session.rollback()

    def accept(_):
        connection_id = None
        try:
            with factory.begin() as db:
                connection_id = id(
                    db.connection().connection.driver_connection
                )
                invitations.accept_invitation(db, raw, NEW_PASSWORD)
            return connection_id, 204
        except APIError as error:
            return connection_id, error.status_code

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(accept, range(2)))
    assert len({row[0] for row in results}) == 2
    assert sorted(row[1] for row in results) == [204, 400]
    with factory() as db:
        accepted = db.get(User, UUID(str(uid)))
        assert accepted is not None
        assert accepted.account_activation == "ready"
        assert (
            db.scalar(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.event_type == "user.invitation_accepted")
            )
            == 1
        )
