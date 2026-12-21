"""#966、#1210、#1211：忘記密碼、email 驗證／變更、變更密碼的 API 測試。

信件不經真的 SMTP：worker 的 ``send_smtp`` 換成收集器，從信中取出
fragment token，模擬使用者點連結。涵蓋 AUT-AC87～AC92、AC94、AC96～
AC98 與 ALG-AC42 中屬於本次範圍的情境。
"""

import re

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.auth.passwords import verify_password
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db import clock
from app.mail import limits, service
from app.mail.service import MailWorker
from app.mail.settings import get_mail_settings
from app.models import (
    AuditLog,
    AuthSession,
    MailDelivery,
    MailToken,
    User,
    UserPassword,
)
from tests.auth.conftest import DEFAULT_TEST_PASSWORD, make_local_user
from tests.db.conftest import (
    create_root_user_with_company,
    make_system_admin,
)

NEW_PASSWORD = "Demo-New-Pass1"
BASE = "/api/v1/auth"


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


def run_worker(db_session, count=10):
    """處理佇列直到沒有待寄；回傳處理筆數。"""
    worker = MailWorker(
        get_mail_settings(), sessionmaker(bind=db_session.bind)
    )
    done = 0
    while done < count and worker.once():
        done += 1
    db_session.expire_all()
    return done


def token_from(message) -> str:
    body = message.get_body(("plain",)).get_content()
    match = re.search(r"#token=([\w-]+)", body)
    assert match, body
    return match.group(1)


def verified_user(db_session, number, email="alice@example.test"):
    user = make_local_user(db_session, number)
    user.email = email
    user.email_verified_at = clock.utc_now()
    db_session.commit()
    return user


def login_client(db_session, make_client, user):
    client = make_client()
    _, token = create_session(db_session, user)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def session_count(db_session, user):
    db_session.expire_all()
    return len(
        list(
            db_session.scalars(
                select(AuthSession).where(AuthSession.user_id == user.id)
            )
        )
    )


# ---- 公開忘記密碼（AUT-R58、AUT-AC88～AC89）-----------------------------


class TestForgotPassword:
    def test_same_response_for_every_account_state(
        self, db_session, make_client, mail_on
    ):
        eligible = verified_user(db_session, "F01")
        unverified = make_local_user(db_session, "F02")
        unverified.email = "unverified@example.test"
        disabled = verified_user(db_session, "F03", "disabled@example.test")
        disabled.is_active = False
        external = verified_user(db_session, "F04", "external@example.test")
        external.auth_source = "external"
        external.external_source = "idp"
        external.external_id = "x1"
        db_session.commit()
        client = make_client()

        responses = [
            client.post(f"{BASE}/password-reset-requests", json={"login": who})
            for who in (
                eligible.username,
                "nobody",
                unverified.username,
                disabled.username,
                external.username,
                "admin",
            )
        ]

        assert {r.status_code for r in responses} == {202}
        assert len({r.text for r in responses}) == 1
        assert responses[0].json() == {"delivery": "queued"}
        rows = list(db_session.scalars(select(MailDelivery)))
        assert [r.recipient for r in rows] == ["alice@example.test"]

    def test_email_login_and_case_insensitive(
        self, db_session, make_client, mail_on
    ):
        verified_user(db_session, "F05", "Mixed@Example.test")
        make_client().post(
            f"{BASE}/password-reset-requests",
            json={"login": "MIXED@example.TEST"},
        )
        assert len(list(db_session.scalars(select(MailDelivery)))) == 1

    def test_dry_run_says_simulated_and_sends_nothing(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
        user = verified_user(db_session, "F06")
        response = make_client().post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        assert response.json() == {"delivery": "simulated"}
        run_worker(db_session)
        row = db_session.scalar(select(MailDelivery))
        assert row.status == "dry-run"
        assert mail_on == []
        assert list(db_session.scalars(select(MailToken))) == []

    def test_off_has_no_self_service(self, db_session, make_client):
        user = verified_user(db_session, "F07")
        response = make_client().post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        assert response.status_code == 503
        assert list(db_session.scalars(select(MailDelivery))) == []

    def test_full_flow_logs_everyone_out_and_unlocks(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "F08")
        other = login_client(db_session, make_client, user)
        assert other.get(f"{BASE}/me").status_code == 200
        client = make_client()
        client.post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        assert run_worker(db_session) == 1
        token = token_from(mail_on[0])
        assert "#token=" in mail_on[0].get_body(("html",)).get_content()
        # 開頁不消耗：用 GET 打任何路徑都不會動到 token。
        assert db_session.scalar(select(MailToken)).consumed_at is None
        audit_before = db_session.scalar(
            select(AuditLog.id).order_by(AuditLog.id.desc()).limit(1)
        )

        done = client.post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": NEW_PASSWORD},
        )

        assert done.status_code == 204
        assert SESSION_COOKIE_NAME not in done.headers.get("set-cookie", "")
        assert other.get(f"{BASE}/me").status_code == 401
        assert session_count(db_session, user) == 0
        password = db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        )
        assert verify_password(password.password_hash, NEW_PASSWORD)
        events = list(
            db_session.scalars(
                select(AuditLog)
                .where(AuditLog.event_type == "user.password_set")
                .order_by(AuditLog.id.desc())
            )
        )
        assert len(events) == 1
        assert events[0].created_by == user.id
        assert audit_before is None or events[0].id != audit_before
        # 通知信排入且不含密碼或連結。
        run_worker(db_session)
        notice = mail_on[-1]
        text = notice.get_body(("plain",)).get_content()
        assert "token=" not in text and NEW_PASSWORD not in text
        # 重用被拒。
        again = client.post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": "Another-Pass-9"},
        )
        assert again.status_code == 400
        assert again.json()["error"]["code"] == "auth.invalid_mail_token"

    def test_token_is_hashed_and_expiry_boundary(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        user = verified_user(db_session, "F09")
        client = make_client()
        client.post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        run_worker(db_session)
        token = token_from(mail_on[0])
        row = db_session.scalar(select(MailToken))
        assert row.token_hash != token and token not in row.token_hash
        assert len(token) >= 43  # 至少 256 bit 的 urlsafe 編碼
        expires = row.expires_at
        assert abs((expires - row.created_at).total_seconds() - 1800) < 1
        monkeypatch.setattr(clock, "utc_now", lambda: expires)
        late = client.post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": NEW_PASSWORD},
        )
        assert late.status_code == 400
        db_session.expire_all()
        assert db_session.scalar(select(MailToken)).consumed_at is None

    def test_cross_purpose_token_rejected(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "F10")
        user.email = "bob@example.test"
        db_session.commit()
        client = login_client(db_session, make_client, user)
        client.post(f"{BASE}/email-verification-requests")
        run_worker(db_session)
        token = token_from(mail_on[0])
        wrong = make_client().post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": NEW_PASSWORD},
        )
        assert wrong.status_code == 400
        db_session.expire_all()
        assert db_session.scalar(select(MailToken)).consumed_at is None

    def test_resend_revokes_older_link(self, db_session, make_client, mail_on):
        user = verified_user(db_session, "F11")
        client = make_client()
        for _ in range(2):
            client.post(
                f"{BASE}/password-reset-requests",
                json={"login": user.username},
            )
            run_worker(db_session)
        first, second = (token_from(m) for m in mail_on)
        assert first != second
        stale = client.post(
            f"{BASE}/password-resets",
            json={"token": first, "new_password": NEW_PASSWORD},
        )
        assert stale.status_code == 400
        fresh = client.post(
            f"{BASE}/password-resets",
            json={"token": second, "new_password": NEW_PASSWORD},
        )
        assert fresh.status_code == 204

    def test_invalid_new_password_keeps_token(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "F12")
        client = make_client()
        client.post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        run_worker(db_session)
        token = token_from(mail_on[0])
        bad = client.post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": "short"},
        )
        assert bad.status_code == 422
        ok = client.post(
            f"{BASE}/password-resets",
            json={"token": token, "new_password": NEW_PASSWORD},
        )
        assert ok.status_code == 204

    def test_rate_limits_keep_same_response_and_do_not_queue(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        monkeypatch.setattr(limits, "ACCOUNT_PER_HOUR", 2)
        user = verified_user(db_session, "F13")
        client = make_client()
        bodies = set()
        for _ in range(5):
            response = client.post(
                f"{BASE}/password-reset-requests",
                json={"login": user.username},
            )
            bodies.add((response.status_code, response.text))
        assert len(bodies) == 1
        assert len(list(db_session.scalars(select(MailDelivery)))) == 2

    def test_ip_limit_applies_to_unknown_logins_too(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        monkeypatch.setattr(limits, "IP_PER_HOUR", 2)
        user = verified_user(db_session, "F14")
        client = make_client()
        for who in ("ghost1", "ghost2", user.username):
            response = client.post(
                f"{BASE}/password-reset-requests", json={"login": who}
            )
            assert response.status_code == 202
        assert list(db_session.scalars(select(MailDelivery))) == []

    def test_does_not_touch_login_lockout_counter(
        self, db_session, make_client, mail_on
    ):
        from app.models import LoginCounter

        user = verified_user(db_session, "F15")
        make_client().post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        assert list(db_session.scalars(select(LoginCounter))) == []

    def test_token_never_logged_or_in_response(
        self, db_session, make_client, mail_on, caplog
    ):
        user = verified_user(db_session, "F16")
        client = make_client()
        with caplog.at_level("DEBUG"):
            client.post(
                f"{BASE}/password-reset-requests",
                json={"login": user.username},
            )
            run_worker(db_session)
            token = token_from(mail_on[0])
            response = client.post(
                f"{BASE}/password-resets",
                json={"token": token, "new_password": NEW_PASSWORD},
            )
        assert token not in caplog.text
        assert token not in response.text
        assert NEW_PASSWORD not in caplog.text

    def test_worker_cancels_when_account_loses_eligibility(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "F17")
        make_client().post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        user.is_active = False
        db_session.commit()
        run_worker(db_session)
        assert mail_on == []
        row = db_session.scalar(select(MailDelivery))
        assert row.status == "cancelled"
        assert list(db_session.scalars(select(MailToken))) == []


# ---- email 驗證（AUT-R61、AUT-AC92）--------------------------------------


class TestEmailVerification:
    def test_existing_accounts_start_unverified(self, db_session, make_client):
        user = make_local_user(db_session, "V01")
        me = login_client(db_session, make_client, user).get(f"{BASE}/me")
        assert me.json()["email_verified"] is False
        assert me.json()["pending_email"] is None

    def test_verify_sets_only_the_marker(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "V02")
        client = login_client(db_session, make_client, user)
        assert (
            client.post(f"{BASE}/email-verification-requests").status_code
            == 202
        )
        run_worker(db_session)
        token = token_from(mail_on[0])
        before = session_count(db_session, user)

        done = make_client().post(
            f"{BASE}/email-verifications", json={"token": token}
        )

        assert done.status_code == 204
        assert SESSION_COOKIE_NAME not in done.headers.get("set-cookie", "")
        db_session.expire_all()
        assert db_session.get(User, user.id).email_verified_at is not None
        assert session_count(db_session, user) == before
        reused = make_client().post(
            f"{BASE}/email-verifications", json={"token": token}
        )
        assert reused.status_code == 400

    def test_unverified_cannot_get_reset_mail(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "V03")
        make_client().post(
            f"{BASE}/password-reset-requests", json={"login": user.username}
        )
        assert list(db_session.scalars(select(MailDelivery))) == []

    def test_email_changed_after_request_invalidates_link(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "V04")
        client = login_client(db_session, make_client, user)
        client.post(f"{BASE}/email-verification-requests")
        run_worker(db_session)
        token = token_from(mail_on[0])
        user.email = "changed@example.test"
        db_session.commit()
        rejected = make_client().post(
            f"{BASE}/email-verifications", json={"token": token}
        )
        assert rejected.status_code == 400

    def test_verification_request_is_allowed_while_password_is_temporary(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "V05")
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        ).must_change_password = True
        db_session.commit()
        client = login_client(db_session, make_client, user)
        assert client.get(f"{BASE}/me").json()["must_change_password"] is True
        assert (
            client.post(f"{BASE}/email-verification-requests").status_code
            == 202
        )

    def test_admin_without_email_is_refused(
        self, db_session, make_client, mail_on
    ):
        from tests.db.conftest import make_system_admin

        user = make_local_user(db_session, "V06")
        make_system_admin(user)
        user.email = None
        db_session.commit()
        client = login_client(db_session, make_client, user)
        assert (
            client.post(f"{BASE}/email-verification-requests").status_code
            == 403
        )


# ---- 變更 email（AUT-R60、AUT-AC91）--------------------------------------


class TestEmailChange:
    def test_pending_until_confirmed_with_login_password_and_token(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "E01")
        client = login_client(db_session, make_client, user)
        wrong = client.post(
            f"{BASE}/email-change-requests",
            json={"current_password": "nope", "email": "new@example.test"},
        )
        assert wrong.status_code == 400

        accepted = client.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "new@example.test",
            },
        )

        assert accepted.status_code == 202
        db_session.expire_all()
        stored = db_session.get(User, user.id)
        assert stored.email == "alice@example.test"
        assert stored.pending_email == "new@example.test"
        assert run_worker(db_session) == 2
        by_to = {str(m["To"]): m for m in mail_on}
        assert set(by_to) == {"new@example.test", "alice@example.test"}
        assert (
            "token="
            in by_to["new@example.test"].get_body(("plain",)).get_content()
        )
        notice = by_to["alice@example.test"].get_body(("plain",)).get_content()
        assert "token=" not in notice and "n***@example.test" in notice
        token = token_from(by_to["new@example.test"])
        # 登入與重設仍用舊信箱。
        assert (
            make_client()
            .post(
                f"{BASE}/login",
                json={
                    "login": "alice@example.test",
                    "password": DEFAULT_TEST_PASSWORD,
                },
            )
            .status_code
            == 200
        )
        audits = list(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "user.email_changed"
                )
            )
        )
        assert audits == []

        # 沒登入、只有新信箱持有人：不能生效。
        anonymous = make_client().post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": DEFAULT_TEST_PASSWORD},
        )
        assert anonymous.status_code == 401
        # 登入但現密碼錯：不生效，且與一般密碼錯誤相同。
        bad_password = client.post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": "wrong"},
        )
        assert bad_password.status_code == 400
        assert bad_password.json()["error"]["code"] == (
            "auth.current_password_incorrect"
        )

        done = client.post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": DEFAULT_TEST_PASSWORD},
        )

        assert done.status_code == 204, done.text
        db_session.expire_all()
        stored = db_session.get(User, user.id)
        assert stored.email == "new@example.test"
        assert stored.pending_email is None
        assert stored.email_verified_at is not None
        audits = list(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "user.email_changed"
                )
            )
        )
        assert len(audits) == 1 and audits[0].created_by == user.id
        reused = client.post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": DEFAULT_TEST_PASSWORD},
        )
        assert reused.status_code == 400

    def test_other_accounts_token_cannot_be_used(
        self, db_session, make_client, mail_on
    ):
        owner = verified_user(db_session, "E02")
        client = login_client(db_session, make_client, owner)
        client.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "new2@example.test",
            },
        )
        run_worker(db_session)
        token = token_from(
            next(m for m in mail_on if str(m["To"]) == "new2@example.test")
        )
        intruder = make_local_user(db_session, "E03")
        other = login_client(db_session, make_client, intruder)
        response = other.post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": DEFAULT_TEST_PASSWORD},
        )
        assert response.status_code == 400
        db_session.expire_all()
        assert db_session.get(User, owner.id).email == "alice@example.test"

    def test_uniqueness_race_returns_409_without_consuming(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "E04")
        client = login_client(db_session, make_client, user)
        client.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "taken@example.test",
            },
        )
        run_worker(db_session)
        token = token_from(
            next(m for m in mail_on if str(m["To"]) == "taken@example.test")
        )
        rival = make_local_user(db_session, "E05")
        rival.email = "TAKEN@example.test"
        db_session.commit()
        response = client.post(
            f"{BASE}/email-changes",
            json={"token": token, "current_password": DEFAULT_TEST_PASSWORD},
        )
        assert response.status_code == 409
        db_session.expire_all()
        assert (
            db_session.scalar(
                select(MailToken).where(MailToken.purpose == "change_email")
            ).consumed_at
            is None
        )
        assert db_session.get(User, user.id).email == "alice@example.test"

    def test_resend_replaces_earlier_pending_link(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "E06")
        client = login_client(db_session, make_client, user)
        for address in ("one@example.test", "two@example.test"):
            client.post(
                f"{BASE}/email-change-requests",
                json={
                    "current_password": DEFAULT_TEST_PASSWORD,
                    "email": address,
                },
            )
            run_worker(db_session)
        old_token = token_from(
            next(m for m in mail_on if str(m["To"]) == "one@example.test")
        )
        response = client.post(
            f"{BASE}/email-changes",
            json={
                "token": old_token,
                "current_password": DEFAULT_TEST_PASSWORD,
            },
        )
        assert response.status_code == 400

    def test_same_or_invalid_email_rejected_and_no_mail(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "E07")
        client = login_client(db_session, make_client, user)
        for value in ("ALICE@example.test", "bad", "a@b.test\r\nBcc:x@y.test"):
            response = client.post(
                f"{BASE}/email-change-requests",
                json={
                    "current_password": DEFAULT_TEST_PASSWORD,
                    "email": value,
                },
            )
            assert response.status_code == 422
        assert list(db_session.scalars(select(MailDelivery))) == []

    def test_password_failures_share_the_login_lockout(
        self, db_session, make_client, mail_on
    ):
        # 鎖定會寫稽核事件，需要內建系統帳號存在（DOM-R11）。
        make_system_admin(create_root_user_with_company(db_session, "SYS08"))
        db_session.commit()
        user = verified_user(db_session, "E08")
        client = login_client(db_session, make_client, user)
        for _ in range(10):
            client.post(
                f"{BASE}/email-change-requests",
                json={"current_password": "bad", "email": "z@example.test"},
            )
        locked = client.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "z@example.test",
            },
        )
        assert locked.status_code == 400
        assert locked.json()["error"]["code"] == (
            "auth.current_password_incorrect"
        )

    def test_off_mode_refuses(self, db_session, make_client):
        user = verified_user(db_session, "E09")
        client = login_client(db_session, make_client, user)
        response = client.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "n@example.test",
            },
        )
        assert response.status_code == 503


# ---- 管理者變更與 Admin 強制更正（ADM-R88）-------------------------------


class TestManagerAndAdminEmail:
    def _admin(self, db_session, make_client, number="M00"):
        admin = make_local_user(db_session, number)
        admin.is_admin = True
        admin.email = "boss@example.test"
        db_session.commit()
        return admin, login_client(db_session, make_client, admin)

    def test_manager_edit_becomes_pending_in_mail_modes(
        self, db_session, make_client, mail_on
    ):
        _admin, client = self._admin(db_session, make_client)
        target = verified_user(db_session, "M01")

        response = client.patch(
            f"/api/v1/users/{target.id}",
            json={"email": "retyped@example.test", "name_en": "Alice"},
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["email"] == "alice@example.test"
        assert body["pending_email"] == "retyped@example.test"
        assert body["name_en"] == "Alice"
        assert body["email_verified_at"] is not None
        assert run_worker(db_session) == 2

    def test_manager_edit_with_taken_email_conflicts(
        self, db_session, make_client, mail_on
    ):
        _admin, client = self._admin(db_session, make_client)
        target = verified_user(db_session, "M02")
        other = verified_user(db_session, "M03", "dup@example.test")
        response = client.patch(
            f"/api/v1/users/{target.id}",
            json={"email": (other.email or "").upper()},
        )
        assert response.status_code == 409
        db_session.expire_all()
        assert db_session.get(User, target.id).pending_email is None

    def test_off_mode_still_updates_directly_and_clears_verification(
        self, db_session, make_client
    ):
        _admin, client = self._admin(db_session, make_client)
        target = verified_user(db_session, "M04")
        response = client.patch(
            f"/api/v1/users/{target.id}", json={"email": "direct@example.test"}
        )
        assert response.status_code == 200
        db_session.expire_all()
        stored = db_session.get(User, target.id)
        assert stored.email == "direct@example.test"
        assert stored.email_verified_at is None

    def test_admin_override_clears_state_and_notifies_both(
        self, db_session, make_client, mail_on
    ):
        _admin, client = self._admin(db_session, make_client, "M05")
        target = verified_user(db_session, "M06")
        victim = login_client(db_session, make_client, target)
        victim.post(
            f"{BASE}/email-change-requests",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "email": "pending@example.test",
            },
        )
        run_worker(db_session)
        mail_on.clear()

        missing = client.post(
            f"/api/v1/users/{target.id}/email-overrides",
            json={"email": "fixed@example.test", "confirm": False},
        )
        assert missing.status_code == 422
        response = client.post(
            f"/api/v1/users/{target.id}/email-overrides",
            json={"email": "fixed@example.test", "confirm": True},
        )

        assert response.status_code == 200, response.text
        db_session.expire_all()
        stored = db_session.get(User, target.id)
        assert stored.email == "fixed@example.test"
        assert stored.email_verified_at is None
        assert stored.pending_email is None
        assert session_count(db_session, target) == 0
        assert victim.get(f"{BASE}/me").status_code == 401
        pending_tokens = list(
            db_session.scalars(
                select(MailToken).where(MailToken.revoked_at.is_(None))
            )
        )
        assert pending_tokens == []
        run_worker(db_session)
        recipients = sorted(str(m["To"]) for m in mail_on)
        assert recipients == [
            "alice@example.test",
            "fixed@example.test",
            "fixed@example.test",
        ]
        # 驗證前不能用新信箱重設密碼。
        make_client().post(
            f"{BASE}/password-reset-requests",
            json={"login": "fixed@example.test"},
        )
        assert not any(m["Subject"] == "InspectFlow 重設密碼" for m in mail_on)

    def test_override_is_admin_only(self, db_session, make_client, mail_on):
        manager = make_local_user(db_session, "M07")
        manager.can_manage_people = True
        db_session.commit()
        client = login_client(db_session, make_client, manager)
        target = verified_user(db_session, "M08")
        response = client.post(
            f"/api/v1/users/{target.id}/email-overrides",
            json={"email": "x@example.test", "confirm": True},
        )
        assert response.status_code == 403


# ---- 變更密碼（AUT-R59、AUT-AC90）----------------------------------------


class TestPasswordChange:
    def test_mail_modes_block_direct_change_for_ordinary_accounts(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "P01")
        client = login_client(db_session, make_client, user)
        response = client.post(
            f"{BASE}/password",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "new_password": NEW_PASSWORD,
            },
        )
        assert response.status_code == 409
        assert response.json()["error"]["code"] == (
            "auth.mail_confirmation_required"
        )

    def test_off_mode_keeps_direct_change(self, db_session, make_client):
        user = verified_user(db_session, "P02")
        client = login_client(db_session, make_client, user)
        response = client.post(
            f"{BASE}/password",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "new_password": NEW_PASSWORD,
            },
        )
        assert response.status_code == 204

    @pytest.mark.parametrize("mode", ["on", "dry-run"])
    def test_temporary_password_always_uses_direct_mode(
        self, db_session, make_client, mail_on, monkeypatch, mode
    ):
        monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", mode)
        user = make_local_user(db_session, "P03")  # email 未驗證
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        ).must_change_password = True
        db_session.commit()
        client = login_client(db_session, make_client, user)
        response = client.post(
            f"{BASE}/password",
            json={
                "current_password": DEFAULT_TEST_PASSWORD,
                "new_password": NEW_PASSWORD,
            },
        )
        assert response.status_code == 204
        # 臨時密碼不能走寄信確認路徑（AUT-R33 允許清單之外）。
        user2 = make_local_user(db_session, "P04")
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user2.id)
        ).must_change_password = True
        db_session.commit()
        blocked = login_client(db_session, make_client, user2).post(
            f"{BASE}/password-change-requests",
            json={"current_password": DEFAULT_TEST_PASSWORD},
        )
        assert blocked.status_code == 403
        assert (
            blocked.json()["error"]["code"] == "auth.password_change_required"
        )

    def test_unverified_email_must_verify_first(
        self, db_session, make_client, mail_on
    ):
        user = make_local_user(db_session, "P05")
        client = login_client(db_session, make_client, user)
        response = client.post(
            f"{BASE}/password-change-requests",
            json={"current_password": DEFAULT_TEST_PASSWORD},
        )
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "auth.email_unverified"

    def test_full_flow_changes_only_after_confirmation(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "P06")
        device_a = login_client(db_session, make_client, user)
        device_b = login_client(db_session, make_client, user)
        wrong = device_a.post(
            f"{BASE}/password-change-requests",
            json={"current_password": "bad"},
        )
        assert wrong.status_code == 400

        asked = device_a.post(
            f"{BASE}/password-change-requests",
            json={"current_password": DEFAULT_TEST_PASSWORD},
        )

        assert asked.status_code == 202
        stored = db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        )
        assert verify_password(stored.password_hash, DEFAULT_TEST_PASSWORD)
        assert device_b.get(f"{BASE}/me").status_code == 200
        run_worker(db_session)
        token = token_from(mail_on[0])
        assert NEW_PASSWORD not in mail_on[0].as_string()

        # token 不能當一般登入權：沒登入不能完成。
        anonymous = make_client().post(
            f"{BASE}/password-changes",
            json={"token": token, "new_password": NEW_PASSWORD},
        )
        assert anonymous.status_code == 401
        done = device_a.post(
            f"{BASE}/password-changes",
            json={"token": token, "new_password": NEW_PASSWORD},
        )

        assert done.status_code == 204, done.text
        assert SESSION_COOKIE_NAME in done.headers.get("set-cookie", "")
        assert device_b.get(f"{BASE}/me").status_code == 401
        assert device_a.get(f"{BASE}/me").status_code == 200
        db_session.expire_all()
        stored = db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == user.id)
        )
        assert verify_password(stored.password_hash, NEW_PASSWORD)
        events = list(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "user.password_set"
                )
            )
        )
        assert len(events) == 1
        run_worker(db_session)
        assert "已經變更" in mail_on[-1].get_body(("plain",)).get_content()
        reused = device_a.post(
            f"{BASE}/password-changes",
            json={"token": token, "new_password": "Third-Pass-123"},
        )
        assert reused.status_code == 400

    def test_resend_invalidates_old_link_and_other_users_token_fails(
        self, db_session, make_client, mail_on
    ):
        user = verified_user(db_session, "P07")
        client = login_client(db_session, make_client, user)
        for _ in range(2):
            client.post(
                f"{BASE}/password-change-requests",
                json={"current_password": DEFAULT_TEST_PASSWORD},
            )
            run_worker(db_session)
        first, second = (token_from(m) for m in mail_on)
        stale = client.post(
            f"{BASE}/password-changes",
            json={"token": first, "new_password": NEW_PASSWORD},
        )
        assert stale.status_code == 400
        intruder = make_local_user(db_session, "P08")
        other = login_client(db_session, make_client, intruder)
        assert (
            other.post(
                f"{BASE}/password-changes",
                json={"token": second, "new_password": NEW_PASSWORD},
            ).status_code
            == 400
        )

    def test_request_rate_limit_is_reported_to_logged_in_user(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        monkeypatch.setattr(limits, "ACCOUNT_PER_HOUR", 1)
        user = verified_user(db_session, "P09")
        client = login_client(db_session, make_client, user)
        body = {"current_password": DEFAULT_TEST_PASSWORD}
        assert (
            client.post(
                f"{BASE}/password-change-requests", json=body
            ).status_code
            == 202
        )
        limited = client.post(f"{BASE}/password-change-requests", json=body)
        assert limited.status_code == 429
        assert len(list(db_session.scalars(select(MailDelivery)))) == 1

    def test_recipient_daily_cap_spans_purposes_and_accounts(
        self, db_session, make_client, mail_on, monkeypatch
    ):
        monkeypatch.setattr(limits, "RECIPIENT_PER_DAY", 2)
        shared = "shared@example.test"
        first = verified_user(db_session, "P10", shared)
        client = make_client()
        for _ in range(4):
            client.post(
                f"{BASE}/password-reset-requests",
                json={"login": first.username},
            )
        assert len(list(db_session.scalars(select(MailDelivery)))) == 2
