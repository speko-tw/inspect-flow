"""SUP-R49：公開回報的輸入、模式、配額與內容隔離。"""

import io
import warnings
from datetime import timedelta

import pytest
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.api.v1 import support_reports
from app.db import clock
from app.mail import support
from app.mail.service import MailWorker
from app.mail.settings import MailSettings
from app.models import MailDelivery, SupportContent

URL = "/api/v1/support/reports"
SECRET = "DEMO sensitive <script>\n第二行"


def body(**changes):
    """固定資料避免任何真實個資進入測試。"""
    return dict(
        category="upload",
        description=SECRET,
        email="demo@example.test",
        page="/projects/:projectId",
        **changes,
    )


def png():
    """刻意含中繼資料，附件需重新編碼才能移除。"""
    output = io.BytesIO()
    image = Image.new("RGB", (24, 20), "red")
    exif = Image.Exif()
    exif[270] = "DEMO private metadata"
    image.save(output, format="PNG", exif=exif)
    return output.getvalue()


@pytest.fixture(autouse=True)
def _fresh_request_state(monkeypatch):
    """請求層的節流與在途計數是行程狀態，不能跨測試殘留。"""
    monkeypatch.setattr(support_reports, "_next_cleanup", 0.0)
    monkeypatch.setattr(support_reports, "_image_inflight", 0)


def post(client, values=None, images=(), **kwargs):
    """所有文字也使用 multipart，覆蓋沒有圖片的真實表單。"""
    fields = [
        (key, (None, value)) for key, value in (values or body()).items()
    ]
    fields += [
        ("images", ("untrusted.png", data, "image/png")) for data in images
    ]
    return client.post(URL, files=fields, **kwargs)


@pytest.fixture
def client(make_client, monkeypatch, tmp_path):
    monkeypatch.setenv(
        "INSPECTFLOW_SUPPORT_STORAGE_ROOT", str(tmp_path / "support")
    )
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "on")
    monkeypatch.setenv("INSPECTFLOW_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("INSPECTFLOW_SMTP_FROM_ADDRESS", "system@example.test")
    monkeypatch.setenv(
        "INSPECTFLOW_PUBLIC_BASE_URL", "https://demo.example.test/sub"
    )
    return make_client()


def test_queue_worker_fixed_recipient_reply_and_cleanup(
    client, engine, db_session, monkeypatch
):
    sent = []
    monkeypatch.setattr(
        "app.mail.service.send_smtp",
        lambda message, settings, recipient, **kw: sent.append(
            (message, recipient)
        ),
    )
    response = post(
        client,
        images=[png()] * 5,
        headers={"User-Agent": "Mobile Version/18.2 Safari/600"},
    )
    assert response.status_code == 202, response.text
    result = response.json()
    assert result["status"] == "queued"
    assert SECRET not in response.text
    row = db_session.scalar(select(MailDelivery))
    assert row.recipient == support.RECIPIENT
    assert row.purpose == support.PURPOSE
    assert row.user_id is None
    worker = MailWorker(
        MailSettings(
            mode="on",
            sender="system@example.test",
            reply_to="deployment@example.test",
            generation="initial",
        ),
        sessionmaker(engine),
    )
    assert worker.once(row.id)
    assert len(sent) == 1
    message, recipient = sent[0]
    assert recipient == support.RECIPIENT
    assert message.get_all("Reply-To") == ["demo@example.test"]
    assert message["To"] == support.RECIPIENT
    assert message["Auto-Submitted"] == "auto-generated"
    assert result["number"] in str(message["Subject"])
    assert SECRET in message.get_body(preferencelist=("plain",)).get_content()
    html = message.get_body(preferencelist=("html",)).get_content()
    assert "&lt;script&gt;<br>" in html
    assert "demo.example.test/sub" in html
    assert "Safari 18" in html
    attachments = list(message.iter_attachments())
    assert len(attachments) == 5
    for attachment in attachments:
        with Image.open(
            io.BytesIO(attachment.get_payload(decode=True))
        ) as image:
            assert image.format == "JPEG"
            assert not image.getexif()
    db_session.expire_all()
    assert db_session.get(MailDelivery, row.id).status == "sent"
    assert db_session.scalar(select(SupportContent)) is None
    from app.mail import support_storage

    assert list(support_storage.storage().iter_keys()) == []


@pytest.mark.parametrize(
    "key,value",
    [
        ("description", ""),
        ("description", "x" * 2001),
        ("description", "secret\x00"),
        ("description", "secret\u202e"),
        ("email", "demo@example.test\r\nBcc:other@example.test"),
        ("email", "Name <demo@example.test>"),
        ("email", "demo@example.test;evil"),
        ("email", "demo@example.test,evil"),
        ("email", "x" * 255),
        ("email", "demo@example.test,other@example.test"),
        ("name", "x" * 101),
        ("name", "DEMO\nName"),
        ("category", "invalid"),
        ("recipient", "other@example.test"),
    ],
)
def test_invalid_input_never_echoed(client, db_session, key, value, caplog):
    values = body()
    values[key] = value
    response = post(client, values)
    assert response.status_code == 422
    assert SECRET not in response.text
    assert "other@example.test" not in response.text
    assert SECRET not in caplog.text
    assert db_session.scalar(select(SupportContent)) is None


@pytest.mark.parametrize(
    "page",
    [
        "/projects/123",
        "/projects/123e4567-e89b-12d3-a456-426614174000",
        "/sheets?token=DEMO",
        "/sheets#DEMO",
        "https://example.test",
    ],
)
def test_unmatched_page_is_redacted(client, db_session, page):
    values = body()
    values["page"] = page
    assert post(client, values).status_code == 202
    content = db_session.scalar(select(SupportContent))
    assert "頁面：未對應頁面" in content.text
    assert page not in content.text


@pytest.mark.parametrize(
    "mode,status,state",
    [
        ("off", 503, None),
        ("dry-run", 202, "simulated"),
    ],
)
def test_modes_do_not_store_content(
    client, monkeypatch, db_session, mode, status, state
):
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", mode)
    response = post(client, images=[png()])
    assert response.status_code == status
    if state:
        assert response.json()["status"] == state
    assert db_session.scalar(select(SupportContent)) is None
    assert db_session.scalar(select(MailDelivery)) is None


def test_duplicate_email_change_and_invalid_retry(client, db_session):
    first = post(client).json()
    same = post(client).json()
    assert same["number"] == first["number"]
    assert len(list(db_session.scalars(select(MailDelivery)))) == 1
    values = body()
    values.update(email="second@example.test", retry=first["retry"])
    changed = post(client, values).json()
    assert changed["number"] == first["number"]
    assert len(list(db_session.scalars(select(MailDelivery)))) == 2
    assert post(client).json()["number"] == first["number"]
    assert len(list(db_session.scalars(select(MailDelivery)))) == 2
    values.update(email="third@example.test", retry="x" * 43)
    assert post(client, values).status_code == 422


def test_limits_are_independent_and_dry_run_counts(client, monkeypatch):
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IP_PER_HOUR", "2")
    for _ in range(2):
        assert post(client).status_code == 202
    response = post(client)
    assert response.status_code == 429
    expected = 3600 - int(clock.utc_now().timestamp()) % 3600
    assert abs(int(response.headers["Retry-After"]) - expected) <= 1


def test_global_limit_and_pending_capacity(client, monkeypatch, db_session):
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_GLOBAL_PER_DAY", "1")
    assert post(client).status_code == 202
    values = body()
    values["description"] = "DEMO another issue"
    response = post(client, values)
    assert response.status_code == 429
    assert int(response.headers["Retry-After"]) <= 86400
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_GLOBAL_PER_DAY", "50")
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_PENDING_BYTES", "1")
    unavailable = post(client, values, images=[png()])
    assert unavailable.status_code == 503
    assert "Retry-After" not in unavailable.headers
    assert len(list(db_session.scalars(select(MailDelivery)))) == 1


@pytest.mark.parametrize("data", [b"not png", b"GIF89a", b"<svg></svg>"])
def test_reject_disguised_images(client, data):
    assert post(client, images=[data]).status_code == 422


def test_text_and_request_size_rejected(client, monkeypatch):
    values = body()
    values["description"] = "界" * 6000
    assert post(client, values).status_code == 422
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IMAGE_BYTES", "1")
    assert post(client, images=[b"x" * (256 * 1024 + 1)]).status_code == 422


def test_cross_site_and_invalid_cookie(client):
    assert (
        post(
            client, headers={"Origin": "https://evil.example.test"}
        ).status_code
        == 403
    )
    first = post(client).json()
    client.cookies.set("__Host-inspectflow_session", "invalid")
    assert post(client).json()["number"] == first["number"]


def test_build_failure_leaves_failed_not_sending(
    client, engine, db_session, monkeypatch, caplog
):
    post(client)
    row = db_session.scalar(select(MailDelivery))

    def broken(*args):
        raise ValueError(SECRET)

    monkeypatch.setattr(support, "build_message", broken)
    worker = MailWorker(MailSettings(mode="on"), sessionmaker(engine))
    assert worker.once(row.id)
    db_session.expire_all()
    assert db_session.get(MailDelivery, row.id).status == "failed"
    assert SECRET not in caplog.text


def test_failed_retention_cleaned_on_off_request(
    client, db_session, monkeypatch
):
    post(client, images=[png()])
    row = db_session.scalar(select(SupportContent))
    row.created_at = clock.utc_now() - timedelta(hours=73)
    db_session.commit()
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "off")
    # 請求路徑的清理已節流；此處模擬距上次清理已過間隔。
    monkeypatch.setattr(support_reports, "_next_cleanup", 0.0)
    assert post(client).status_code == 503
    db_session.expire_all()
    assert db_session.scalar(select(SupportContent)) is None


def test_sql_exception_content_never_logged(client, monkeypatch, caplog):
    from sqlalchemy.exc import StatementError

    def broken(*args, **kwargs):
        raise StatementError("DEMO", "INSERT", {"text": SECRET}, ValueError())

    monkeypatch.setattr(support, "queue_report", broken)
    response = post(client)
    assert response.status_code == 503
    assert SECRET not in response.text
    assert SECRET not in caplog.text


def test_reencoded_image_limit_and_pixel_limit(client, monkeypatch):
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IMAGE_BYTES", "1")
    assert post(client, images=[png()]).status_code == 422
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IMAGE_BYTES", "15728640")
    output = io.BytesIO()
    Image.new("1", (5000, 4001)).save(output, format="PNG")
    assert post(client, images=[output.getvalue()]).status_code == 422


def test_duplicate_text_fields_and_incomplete_multipart(client):
    fields = [(key, (None, value)) for key, value in body().items()]
    fields.append(("email", (None, "second@example.test")))
    assert client.post(URL, files=fields).status_code == 422
    response = client.post(
        URL,
        content=b"--demo\r\n",
        headers={
            "Content-Type": "multipart/form-data; boundary=demo",
        },
    )
    assert response.status_code == 422


def test_duplicate_images_deduplicate_across_timestamp(client, db_session):
    first = post(client, images=[png()]).json()
    second = post(client, images=[png()]).json()
    assert first["number"] == second["number"]
    assert len(list(db_session.scalars(select(MailDelivery)))) == 1


def test_dry_run_after_on_never_claims_queued(client, monkeypatch):
    assert post(client).json()["status"] == "queued"
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    assert post(client).json()["status"] == "simulated"


def test_authenticated_and_guest_content_is_identical(client, db_session):
    from app.auth.sessions import SESSION_COOKIE_NAME, create_session
    from tests.db.conftest import create_root_user_with_company

    first = post(client).json()
    user = create_root_user_with_company(db_session, "DEMO-REPORT")
    _, token = create_session(db_session, user)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    second = post(client).json()
    assert second["number"] == first["number"]
    deliveries = list(db_session.scalars(select(MailDelivery)))
    assert len(deliveries) == 1
    assert deliveries[0].user_id is None


def test_received_time_and_website_are_server_owned(
    client, db_session, monkeypatch
):
    from datetime import UTC, datetime

    import app.api.v1.support_reports as endpoint

    received = datetime(2026, 12, 26, 0, 0, tzinfo=UTC)
    later = received + timedelta(minutes=5)
    monkeypatch.setattr(clock, "_clock_source", lambda: received)
    original = endpoint.read_report

    async def slow_read(*args):
        result = await original(*args)
        monkeypatch.setattr(clock, "_clock_source", lambda: later)
        return result

    monkeypatch.setattr(endpoint, "read_report", slow_read)
    response = post(client, headers={"Host": "untrusted.example.test"})
    assert response.status_code == 202
    content = db_session.scalar(select(SupportContent))
    assert f"時間（UTC）：{received.isoformat()}" in content.text
    assert "網站：demo.example.test/sub" in content.text
    assert "untrusted.example.test" not in content.text


def test_exhausted_quota_does_not_read_body(client, monkeypatch):
    from starlette.requests import Request

    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "dry-run")
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IP_PER_HOUR", "1")
    assert post(client).status_code == 202

    async def forbidden(*args):
        pytest.fail("limited request must not read the body")
        yield b""

    monkeypatch.setattr(Request, "stream", forbidden)
    assert post(client).status_code == 429


def test_failed_content_can_be_submitted_again(client, db_session):
    first = post(client).json()
    delivery = db_session.scalar(select(MailDelivery))
    delivery.status = "failed"
    db_session.commit()
    second = post(client).json()
    assert second["status"] == "queued"
    assert second["number"] != first["number"]
    assert len(list(db_session.scalars(select(MailDelivery)))) == 2


@pytest.mark.parametrize("key", ["name", "email"])
@pytest.mark.parametrize(
    "separator", ["\r", "\n", "\v", "\f", "\x85", "\u2028", "\u2029"]
)
def test_header_fields_reject_all_line_breaks(client, key, separator):
    values = body()
    values[key] = separator + values.get(key, "DEMO")
    assert post(client, values).status_code == 422


def test_description_accepts_input_method_and_joined_emoji(client):
    values = body()
    values["description"] = "DEMO 👩🏽‍💻 家庭👨‍👩‍👧 中文\u200b輸入\u200c法"
    assert post(client, values).status_code == 202


def test_multipart_parts_are_bounded(client):
    from app.mail.support_multipart import MAX_PARTS

    assert post(client).status_code == 202
    assert post(client, images=[b""] * MAX_PARTS).status_code == 422


def test_total_image_pixels_are_bounded(client, monkeypatch):
    from app.mail import support_input

    monkeypatch.setattr(support_input, "MAX_TOTAL_PIXELS", 24 * 20)
    assert post(client, images=[png()]).status_code == 202
    assert post(client, images=[png(), png()]).status_code == 422


def test_attempts_count_failures_and_replays_before_encoding(
    client, monkeypatch
):
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR", "3")
    invalid = body()
    invalid["category"] = "unknown"
    assert post(client, invalid).status_code == 422
    assert post(client).status_code == 202
    assert post(client).status_code == 202

    def refuse(*args, **kwargs):
        raise AssertionError("image work started after attempts ran out")

    monkeypatch.setattr(support_reports, "encode_images", refuse)
    response = post(client, images=[png()])
    assert response.status_code == 429
    assert 0 < int(response.headers["Retry-After"]) <= 3600


def test_default_attempt_quota_covers_normal_retries(client):
    from app.mail.support_settings import get_support_settings

    limits = get_support_settings()
    assert limits.attempt_per_hour == 3 * limits.ip_per_hour
    invalid = body()
    invalid["category"] = "unknown"
    for index in range(limits.ip_per_hour):
        assert post(client, invalid).status_code == 422
        values = dict(body(), description=f"DEMO issue {index}")
        assert post(client, values).status_code == 202


def test_image_queue_is_bounded_and_slot_is_released(client, monkeypatch):
    monkeypatch.setattr(
        support_reports, "_image_inflight", support_reports.IMAGE_QUEUE_LIMIT
    )
    full = post(client, images=[png()])
    assert full.status_code == 503
    assert "Retry-After" in full.headers
    assert post(client).status_code == 202
    monkeypatch.setattr(support_reports, "_image_inflight", 0)
    assert post(client, images=[png()]).status_code == 202
    assert support_reports._image_inflight == 0
    assert post(client, images=[b"not png"]).status_code == 422
    assert support_reports._image_inflight == 0


def test_request_cleanup_is_throttled(client, monkeypatch):
    calls = []
    real = support.cleanup

    def counted(db, settings):
        calls.append(1)
        return real(db, settings)

    monkeypatch.setattr(support, "cleanup", counted)
    monkeypatch.setenv("INSPECTFLOW_MAIL_MODE", "off")
    for _ in range(3):
        assert post(client).status_code == 503
    assert len(calls) == 1
    monkeypatch.setattr(support_reports, "_next_cleanup", 0.0)
    assert post(client).status_code == 503
    assert len(calls) == 2


def test_image_encoding_leaves_global_warning_state_alone(monkeypatch):
    from app.mail import support_input

    def forbidden(*args, **kwargs):
        raise AssertionError("process-wide warning state touched")

    monkeypatch.setattr(warnings, "catch_warnings", forbidden)
    assert support_input.encode_images([png()], 15 * 1024 * 1024)[1] > 0
    huge = io.BytesIO()
    Image.new("1", (9500, 9500)).save(huge, format="PNG")
    with pytest.raises(ValueError):
        support_input.encode_images([huge.getvalue()], 15 * 1024 * 1024)
