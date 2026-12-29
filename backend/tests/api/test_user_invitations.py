"""#1212：以 email 邀請取代一次性密碼的 API 測試。

信件不經真的 SMTP：worker 的 ``send_smtp`` 換成收集器，從信中取出
fragment token，模擬本人點連結。涵蓋 AUT-AC93、ADM-AC89、ALG-AC43
與 DOM-AC111 中屬於本次範圍的情境。
"""

from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import select

from app.db import clock
from app.mail import limits, service
from app.models import (
    AuditLog,
    MailDelivery,
    MailToken,
    User,
    UserInvitation,
    UserPassword,
)
from tests.api.test_account_mail import (
    login_client,
    run_worker,
    token_from,
    verified_user,
)
from tests.auth.conftest import make_local_user


@pytest.fixture
def mail_on(monkeypatch):
    """on 模式並把 SMTP 換成收集器；回傳已寄出的信。"""
    for name, value in {
        "MAIL_MODE": "on",
        "PUBLIC_BASE_URL": "https://inspect.example.test/sub",
        "SMTP_HOST": "127.0.0.1",
        "SMTP_TLS_MODE": "none",
        "SMTP_FROM_ADDRESS": "service@example.test",
    }.items():
        monkeypatch.setenv("INSPECTFLOW_" + name, value)
    sent = []
    monkeypatch.setattr(
        service,
        "send_smtp",
        lambda message, settings, to: sent.append(message),
    )
    return sent


ACCEPT = "/api/v1/auth/invitation-acceptances"
USERS = "/api/v1/users"
NEW_PASSWORD = "Invited-New-Pass1"


def admin_client(db_session, make_client, number="I00"):
    admin = make_local_user(db_session, number)
    admin.is_admin = True
    admin.email = "boss@example.test"
    db_session.commit()
    return admin, login_client(db_session, make_client, admin)


def new_person(client, username="newbie", email="newbie@example.test"):
    return client.post(
        USERS,
        json={"username": username, "email": email, "name_zh": "新同仁"},
    )


def events(db_session, event_type):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AuditLog).where(AuditLog.event_type == event_type)
        )
    )


def invite(db_session, make_client, mail_on):
    """建立一位待接受人員並寄出邀請；回傳（管理者端、人員 id、token）。"""
    _admin, client = admin_client(db_session, make_client)
    created = new_person(client)
    assert created.status_code == 201, created.text
    run_worker(db_session)
    return client, created.json()["id"], token_from(mail_on[-1])


class TestCreateAndAccept:
    def test_on_creates_pending_account_without_password(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _admin, client = admin_client(db_session, make_client)

        response = new_person(client)

        assert response.status_code == 201
        body = response.json()
        assert body["temporary_password"] is None
        assert body["account_activation"] == "pending_invitation"
        assert body["invitation"]["state"] == "queued"
        assert "token" not in response.text
        assert "#" not in response.text
        user = db_session.get(User, UUID(body["id"]))
        assert (
            db_session.scalar(
                select(UserPassword).where(UserPassword.user_id == user.id)
            )
            is None
        )
        assert len(events(db_session, "user.created")) == 1
        sent = events(db_session, "user.invitation_sent")
        assert len(sent) == 1
        assert sent[0].after["state"] == "queued"
        assert "token" not in str(sent[0].after)

    def test_off_keeps_the_one_time_password(self, db_session, make_client):
        _admin, client = admin_client(db_session, make_client)
        response = new_person(client)
        body = response.json()
        assert body["account_activation"] == "ready"
        assert body["temporary_password"]
        assert body["invitation"] is None
        assert db_session.scalar(select(UserInvitation)) is None
        assert list(db_session.scalars(select(MailDelivery))) == []

    def test_worker_sends_one_link_mail_with_fragment_token(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _client, _uid, token = invite(db_session, make_client, mail_on)
        assert len(mail_on) == 1
        message = mail_on[0]
        assert message["To"] == "newbie@example.test"
        assert message["Subject"] == "InspectFlow 帳號邀請"
        assert message["Date"]
        assert message["Message-ID"]
        body = message.get_body(("plain",)).get_content()
        assert (
            f"https://inspect.example.test/sub/accept-invitation#token={token}"
            in body
        )
        stored = db_session.scalar(select(MailToken))
        assert stored.purpose == "invitation"
        assert stored.token_hash != token
        assert stored.expires_at - stored.created_at >= timedelta(days=6)

    def test_dry_run_records_only_a_simulation(
        self,
        db_session,
        make_client,
        mail_on,
        monkeypatch,
    ):
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
        _admin, client = admin_client(db_session, make_client)
        created = new_person(client).json()
        run_worker(db_session)
        assert mail_on == []
        assert list(db_session.scalars(select(MailToken))) == []
        listed = client.get(f"{USERS}/{created['id']}").json()
        assert listed["invitation"]["state"] == "dry_run"
        assert listed["invitation"]["last_sent_at"] is not None

    def test_accept_sets_password_verifies_email_and_grants_nothing(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)
        anonymous = make_client()
        # 待接受時不能用任何密碼登入。
        assert (
            anonymous.post(
                "/api/v1/auth/login",
                json={"login": "newbie", "password": NEW_PASSWORD},
            ).status_code
            == 401
        )

        done = anonymous.post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )

        assert done.status_code == 204
        assert "set-cookie" not in done.headers
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.account_activation == "ready"
        assert user.email_verified_at is not None
        assert user.can_manage_people is False
        assert user.is_admin is False
        password = db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        )
        assert password.must_change_password is False
        invitation = db_session.scalar(select(UserInvitation))
        assert invitation.state == "accepted"
        accepted = events(db_session, "user.invitation_accepted")
        assert len(accepted) == 1
        assert accepted[0].created_by == user.id
        assert accepted[0].after["account_activation"] == "ready"
        password_events = [
            event
            for event in events(db_session, "user.password_set")
            if event.entity_id == user.id
        ]
        assert [e.created_by for e in password_events] == [user.id]
        login = make_client().post(
            "/api/v1/auth/login",
            json={"login": "newbie", "password": NEW_PASSWORD},
        )
        assert login.status_code == 200

    def test_a_link_works_once(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _client, _uid, token = invite(db_session, make_client, mail_on)
        anonymous = make_client()
        first = anonymous.post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        second = anonymous.post(
            ACCEPT, json={"token": token, "password": "Another-Pass-2"}
        )
        assert first.status_code == 204
        assert second.status_code == 400
        assert second.json()["error"]["code"] == "auth.invalid_mail_token"
        assert len(events(db_session, "user.invitation_accepted")) == 1

    def test_short_password_does_not_burn_the_link(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _client, _uid, token = invite(db_session, make_client, mail_on)
        anonymous = make_client()
        bad = anonymous.post(ACCEPT, json={"token": token, "password": "x"})
        assert bad.status_code == 422
        good = anonymous.post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert good.status_code == 204

    def test_other_purpose_token_is_rejected(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _client, uid, _token = invite(db_session, make_client, mail_on)
        from app.mail import tokens

        raw = tokens.issue_token(
            db_session,
            db_session.get(User, UUID(uid)).id,
            "verify_email",
            "newbie@example.test",
        )
        db_session.commit()
        response = make_client().post(
            ACCEPT, json={"token": raw, "password": NEW_PASSWORD}
        )
        assert response.status_code == 400

    def test_acceptance_is_disabled_when_mail_is_off(
        self, db_session, make_client
    ):
        response = make_client().post(
            ACCEPT, json={"token": "x" * 20, "password": NEW_PASSWORD}
        )
        assert response.status_code == 503


class TestResendRevokeExpire:
    def test_resend_invalidates_the_old_link_and_keeps_the_invitation(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, old = invite(db_session, make_client, mail_on)
        invitation_id = db_session.scalar(select(UserInvitation)).id

        resent = client.post(f"{USERS}/{uid}/invitations")

        assert resent.status_code == 202
        assert "token" not in resent.text
        # 排隊中就已失效：還沒寄新信，舊連結立即不能用。
        stale = make_client().post(
            ACCEPT, json={"token": old, "password": NEW_PASSWORD}
        )
        assert stale.status_code == 400
        run_worker(db_session)
        fresh = token_from(mail_on[-1])
        assert fresh != old
        assert db_session.scalar(select(UserInvitation)).id == invitation_id
        assert len(events(db_session, "user.invitation_sent")) == 2
        ok = make_client().post(
            ACCEPT, json={"token": fresh, "password": NEW_PASSWORD}
        )
        assert ok.status_code == 204

    def test_resend_before_worker_runs_sends_only_one_mail(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        client.post(f"{USERS}/{uid}/invitations")
        run_worker(db_session)
        assert len(mail_on) == 1
        statuses = sorted(
            row.status for row in db_session.scalars(select(MailDelivery))
        )
        assert statuses == ["cancelled", "sent"]

    def test_revoke_kills_the_link_and_is_audited(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)

        revoked = client.delete(f"{USERS}/{uid}/invitations")

        assert revoked.status_code == 204
        rejected = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert rejected.status_code == 400
        shown = client.get(f"{USERS}/{uid}").json()
        assert shown["account_activation"] == "pending_invitation"
        assert shown["invitation"]["state"] == "revoked"
        event = events(db_session, "user.invitation_revoked")
        assert len(event) == 1
        assert event[0].before["revoked_at"] is None
        assert event[0].after["revoked_at"] is not None
        again = client.delete(f"{USERS}/{uid}/invitations")
        assert again.status_code == 409
        # 撤銷後仍可重新邀請，視為新的一筆。
        resent = client.post(f"{USERS}/{uid}/invitations")
        assert resent.status_code == 202
        assert len(list(db_session.scalars(select(UserInvitation)))) == 2

    def test_queued_invitation_is_cancelled_after_revoke(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        client.delete(f"{USERS}/{uid}/invitations")
        run_worker(db_session)
        assert mail_on == []

    def test_expired_link_is_rejected_and_listed_as_expired(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)
        stored = db_session.scalar(select(MailToken))
        stored.expires_at = clock.utc_now() - timedelta(seconds=1)
        db_session.commit()

        rejected = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )

        assert rejected.status_code == 400
        shown = client.get(f"{USERS}/{uid}").json()
        assert shown["invitation"]["state"] == "expired"
        # 過期後重寄即可。
        assert client.post(f"{USERS}/{uid}/invitations").status_code == 202

    def test_deactivated_account_cannot_accept(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)
        stopped = client.put(
            f"{USERS}/{uid}/active", json={"is_active": False}
        )
        assert stopped.status_code == 200, stopped.text
        rejected = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert rejected.status_code == 400
        assert db_session.scalar(select(MailToken)).revoked_at is not None

    def test_email_correction_supersedes_the_old_invitation(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, old = invite(db_session, make_client, mail_on)
        old_invitation = db_session.scalar(select(UserInvitation)).id

        fixed = client.patch(
            f"{USERS}/{uid}", json={"email": "right@example.test"}
        )

        assert fixed.status_code == 200, fixed.text
        # 尚未接受：誤植的信箱直接更正，不走待本人確認。
        assert fixed.json()["email"] == "right@example.test"
        assert fixed.json()["pending_email"] is None
        stale = make_client().post(
            ACCEPT, json={"token": old, "password": NEW_PASSWORD}
        )
        assert stale.status_code == 400
        run_worker(db_session)
        assert str(mail_on[-1]["To"]) == "right@example.test"
        fresh = token_from(mail_on[-1])
        rows = list(db_session.scalars(select(UserInvitation)))
        assert {row.state for row in rows} == {"revoked", "active"}
        assert old_invitation != next(
            r.id for r in rows if r.state == "active"
        )
        ok = make_client().post(
            ACCEPT, json={"token": fresh, "password": NEW_PASSWORD}
        )
        assert ok.status_code == 204

    def test_admin_override_is_refused_for_pending_accounts(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, _token = invite(db_session, make_client, mail_on)
        response = client.post(
            f"{USERS}/{uid}/email-overrides",
            json={"email": "x@example.test", "confirm": True},
        )
        assert response.status_code == 422

    def test_resend_is_rate_limited_and_does_not_queue(
        self,
        db_session,
        make_client,
        mail_on,
        monkeypatch,
    ):
        client, uid, _token = invite(db_session, make_client, mail_on)
        monkeypatch.setattr(limits, "ACCOUNT_PER_HOUR", 1)
        before = len(list(db_session.scalars(select(MailDelivery))))
        response = client.post(f"{USERS}/{uid}/invitations")
        assert response.status_code == 429
        assert len(list(db_session.scalars(select(MailDelivery)))) == before

    @pytest.mark.parametrize("mode", ["on", "dry-run"])
    def test_recipient_daily_limit_blocks_resend_without_revoking_link(
        self, db_session, make_client, mail_on, monkeypatch, mode
    ):
        """AUT-AC98：邀請屬操作信，跨用途額滿時不排程、不撤銷有效連結。"""
        client, uid, token = invite(db_session, make_client, mail_on)
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", mode)
        monkeypatch.setattr(limits, "RECIPIENT_PER_DAY", 2)
        # 另一用途占用最後一個名額；邀請不得另有可繞過的收件桶。
        assert limits.allow_send(
            db_session,
            account=None,
            ip=None,
            recipient="newbie@example.test",
        )
        db_session.commit()
        before = len(list(db_session.scalars(select(MailDelivery))))

        response = client.post(f"{USERS}/{uid}/invitations")

        assert response.status_code == 429
        assert len(list(db_session.scalars(select(MailDelivery)))) == before
        assert db_session.scalar(select(MailToken)).revoked_at is None
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "on")
        accepted = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert accepted.status_code == 204

    def test_failed_delivery_is_listed_with_a_safe_category(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        delivery = db_session.scalar(select(MailDelivery))
        delivery.status = "failed"
        delivery.error_category = "smtp_unavailable"
        db_session.commit()
        shown = client.get(f"{USERS}/{uid}").json()["invitation"]
        assert shown["state"] == "failed"
        assert shown["failure_category"] == "smtp_unavailable"
        assert "@" not in str(shown)


class TestFallback:
    def test_switch_returns_one_time_password_and_kills_the_link(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)

        response = client.post(f"{USERS}/{uid}/invitation-fallback")

        assert response.status_code == 200
        password = response.json()["temporary_password"]
        assert response.headers["cache-control"] == "no-store"
        rejected = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert rejected.status_code == 400
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.account_activation == "ready"
        stored = db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        )
        assert stored.must_change_password is True
        assert len(events(db_session, "user.invitation_revoked")) == 1
        assert any(
            event.entity_id == user.id
            for event in events(db_session, "user.password_set")
        )
        login = make_client().post(
            "/api/v1/auth/login",
            json={"login": "newbie", "password": password},
        )
        assert login.status_code == 200
        assert login.json()["must_change_password"] is True
        # 已轉 ready，不能再當成待接受邀請處理。
        assert client.post(f"{USERS}/{uid}/invitations").status_code == 409

    @pytest.mark.parametrize(
        ("status", "category"),
        [
            ("queued", None),
            ("failed", "delivery_unknown"),
            ("failed", "connection_failed"),
        ],
    )
    def test_works_for_any_delivery_status(
        self,
        db_session,
        make_client,
        mail_on,
        status,
        category,
    ):
        """AUT-AC93：不必等寄送失敗；排隊中的信改用後不得寄出。"""
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        delivery = db_session.scalar(select(MailDelivery))
        delivery.status = status
        delivery.error_category = category
        db_session.commit()

        response = client.post(f"{USERS}/{uid}/invitation-fallback")

        assert response.status_code == 200
        assert response.json()["temporary_password"]
        run_worker(db_session)
        assert mail_on == []

    def test_works_when_mail_is_dry_run_without_waiting(
        self,
        db_session,
        make_client,
        mail_on,
        monkeypatch,
    ):
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        response = client.post(f"{USERS}/{uid}/invitation-fallback")
        assert response.status_code == 200
        run_worker(db_session)
        assert mail_on == []

    def test_admin_reset_on_a_pending_account_is_the_same_switch(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, _token = invite(db_session, make_client, mail_on)
        response = client.post(f"{USERS}/{uid}/temporary-password")
        assert response.status_code == 200
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.account_activation == "ready"
        assert db_session.scalar(select(UserInvitation)).state == "revoked"

    def test_fallback_for_an_active_account_is_refused(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _admin, client = admin_client(db_session, make_client)
        target = verified_user(db_session, "I09", "ready@example.test")
        response = client.post(f"{USERS}/{target.id}/invitation-fallback")
        assert response.status_code == 409
        assert (
            client.post(f"{USERS}/{target.id}/invitations").status_code == 409
        )


class TestAuthorization:
    def test_people_manager_can_invite_but_not_touch_admin_targets(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        manager = make_local_user(db_session, "I20")
        manager.can_manage_people = True
        db_session.commit()
        client = login_client(db_session, make_client, manager)
        created = new_person(client)
        assert created.status_code == 201
        uid = created.json()["id"]
        assert client.post(f"{USERS}/{uid}/invitations").status_code == 202
        boss = make_local_user(db_session, "I21")
        boss.is_admin = True
        db_session.commit()
        assert client.post(f"{USERS}/{boss.id}/invitations").status_code == 404

    def test_ordinary_user_cannot_manage_invitations(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        _client, uid, _token = invite(db_session, make_client, mail_on)
        plain = make_local_user(db_session, "I22")
        client = login_client(db_session, make_client, plain)
        assert client.post(f"{USERS}/{uid}/invitations").status_code == 403
        assert client.delete(f"{USERS}/{uid}/invitations").status_code == 403
        assert (
            client.post(f"{USERS}/{uid}/invitation-fallback").status_code
            == 403
        )

    def test_mail_off_refuses_to_send(self, db_session, make_client):
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        # off 時建立的是 ready 帳號，邀請不適用。
        assert client.post(f"{USERS}/{uid}/invitations").status_code in (
            409,
            503,
        )


class TestDelete:
    def test_removed_pending_account_cannot_accept(
        self,
        db_session,
        make_client,
        mail_on,
    ):
        client, uid, token = invite(db_session, make_client, mail_on)
        assert (
            client.put(
                f"{USERS}/{uid}/active", json={"is_active": False}
            ).status_code
            == 200
        )
        removed = client.request(
            "DELETE",
            f"{USERS}/{uid}",
            json={"confirmation_name": "newbie"},
        )
        assert removed.status_code == 200, removed.text
        # 寄過信的帳號以保留歷史列退場，寄送紀錄不會擋住刪除。
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.deleted_at is not None
        rejected = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert rejected.status_code == 400


class TestCandidates:
    def test_pending_person_is_not_a_manager_candidate_until_ready(
        self, db_session, make_client, mail_on
    ):
        _admin, client = admin_client(db_session, make_client)
        uid = new_person(client).json()["id"]
        path = "/api/v1/projects/manager-candidates?q=newbie"

        before = client.get(path)
        assert before.status_code == 200, before.text
        assert before.json()["items"] == []

        assert (
            client.post(f"{USERS}/{uid}/invitation-fallback").status_code
            == 200
        )
        after = client.get(path).json()["items"]
        assert [item["id"] for item in after] == [uid]


RIGHTS = (
    "can_manage_people",
    "can_manage_all_projects",
    "can_manage_templates",
)


def people_manager_client(db_session, make_client, number="I30"):
    manager = make_local_user(db_session, number)
    manager.can_manage_people = True
    db_session.commit()
    return login_client(db_session, make_client, manager)


def grant(db_session, uid, right):
    user = db_session.get(User, UUID(uid))
    setattr(user, right, True)
    db_session.commit()


class TestPendingAccountWithManagementRight:
    """待接受帳號已持有管理權時，改密碼與改信箱重寄只限 Admin。"""

    @pytest.mark.parametrize("right", RIGHTS)
    def test_people_manager_cannot_switch_to_temporary_password(
        self, db_session, make_client, mail_on, right
    ):
        _admin_client, uid, token = invite(db_session, make_client, mail_on)
        grant(db_session, uid, right)
        manager = people_manager_client(db_session, make_client)

        response = manager.post(f"{USERS}/{uid}/invitation-fallback")

        assert response.status_code == 403
        assert response.json()["error"]["code"] == (
            "user.pending_management_requires_admin"
        )
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.account_activation == "pending_invitation"
        accepted = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert accepted.status_code == 204

    @pytest.mark.parametrize("right", RIGHTS)
    def test_people_manager_cannot_change_email_and_reissue(
        self, db_session, make_client, mail_on, right
    ):
        _admin_client, uid, token = invite(db_session, make_client, mail_on)
        grant(db_session, uid, right)
        manager = people_manager_client(db_session, make_client)

        response = manager.patch(
            f"{USERS}/{uid}", json={"email": "other@example.test"}
        )

        assert response.status_code == 403
        user = db_session.get(User, UUID(uid))
        db_session.refresh(user)
        assert user.email == "newbie@example.test"
        rows = list(db_session.scalars(select(UserInvitation)))
        assert {row.state for row in rows} == {"active"}
        # 舊邀請仍有效，沒有被作廢。
        accepted = make_client().post(
            ACCEPT, json={"token": token, "password": NEW_PASSWORD}
        )
        assert accepted.status_code == 204

    def test_people_manager_can_still_edit_other_fields(
        self, db_session, make_client, mail_on
    ):
        _admin_client, uid, _token = invite(db_session, make_client, mail_on)
        grant(db_session, uid, "can_manage_templates")
        manager = people_manager_client(db_session, make_client)

        same = manager.patch(
            f"{USERS}/{uid}",
            json={"email": "newbie@example.test", "name_zh": "改名"},
        )

        assert same.status_code == 200, same.text
        assert same.json()["name_zh"] == "改名"

    def test_people_manager_keeps_the_rule_for_accounts_without_rights(
        self, db_session, make_client, mail_on
    ):
        _admin_client, uid, _token = invite(db_session, make_client, mail_on)
        manager = people_manager_client(db_session, make_client)

        fixed = manager.patch(
            f"{USERS}/{uid}", json={"email": "other@example.test"}
        )
        switched = manager.post(f"{USERS}/{uid}/invitation-fallback")

        assert fixed.status_code == 200, fixed.text
        assert switched.status_code == 200, switched.text

    @pytest.mark.parametrize("right", RIGHTS)
    def test_admin_can_change_email_and_switch(
        self, db_session, make_client, mail_on, right
    ):
        admin, uid, _token = invite(db_session, make_client, mail_on)
        grant(db_session, uid, right)

        fixed = admin.patch(
            f"{USERS}/{uid}", json={"email": "other@example.test"}
        )
        switched = admin.post(f"{USERS}/{uid}/invitation-fallback")

        assert fixed.status_code == 200, fixed.text
        assert switched.status_code == 200, switched.text

    @pytest.mark.parametrize("right", RIGHTS)
    def test_admin_temporary_password_reset_is_unchanged(
        self, db_session, make_client, mail_on, right
    ):
        admin, uid, _token = invite(db_session, make_client, mail_on)
        grant(db_session, uid, right)

        response = admin.post(f"{USERS}/{uid}/temporary-password")

        assert response.status_code == 200, response.text
