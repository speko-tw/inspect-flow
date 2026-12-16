"""DOM-AC79～AC81：真實 HTTP、儲存、稽核與失敗交易的回歸。"""

import asyncio
from io import BytesIO
from shutil import copytree
from uuid import UUID

import pytest
from PIL import Image
from sqlalchemy import select

from app.api.errors import APIError
from app.api.v1.companies import LOGO_MULTIPART_OVERHEAD_MAX
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.cli.check_evidence_storage import orphan_keys
from app.models import AuditLog, Company, User
from app.services.company_profile import LOGO_MAX_BYTES, PROFILE_LIMITS
from app.storage import LocalStorage
from tests.db.conftest import create_root_user_with_company


def image_bytes(fmt="PNG", color="navy"):
    """圖片完全由程式產生，避免真實公司資料進入測試。"""
    out = BytesIO()
    Image.new("RGB", (24, 16), color).save(out, fmt)
    return out.getvalue()


def upload_logo(client, path, content):
    return client.put(
        path + "/logo",
        files={"file": ("logo.bin", content, "application/octet-stream")},
    )


@pytest.fixture
def company_api(db_session, make_client, tmp_path, monkeypatch):
    admin = create_root_user_with_company(db_session, "DEMO873ADMIN")
    admin.is_admin = True
    db_session.flush()
    _, token = create_session(db_session, admin)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    root = tmp_path / "uploads"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    response = client.post("/api/v1/companies", json={"name": "示範公司"})
    assert response.status_code == 201
    path = f"/api/v1/companies/{response.json()['id']}"
    return client, path, root, admin


def test_profile_optional_clear_partial_and_audit(company_api, db_session):
    client, path, _, admin = company_api
    empty = client.get(path + "/report-profile").json()
    assert empty == dict.fromkeys(PROFILE_LIMITS) | {"has_logo": False}
    values = {name: " 示範資料 " for name in PROFILE_LIMITS}
    values["tax_id"] = "12345678"
    saved = client.patch(path + "/report-profile", json=values)
    assert saved.status_code == 200
    assert saved.json()["report_name"] == "示範資料"
    assert client.get(path).json()["name"] == "示範公司"
    response = client.patch(path + "/report-profile", json={"phone": "  "})
    assert response.json()["phone"] is None
    assert response.json()["address"] == "示範資料"
    company = db_session.get(Company, UUID(path.rsplit("/", 1)[1]))
    assert company.updated_by == admin.id
    logs = list(
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.entity_id == company.id,
                AuditLog.event_type == "company.report_profile_updated",
            )
        )
    )
    assert len(logs) == 2
    assert logs[0].before == dict.fromkeys(PROFILE_LIMITS)
    expected = {name: "示範資料" for name in PROFILE_LIMITS}
    expected["tax_id"] = "12345678"
    assert logs[0].after == expected
    assert client.patch(path + "/report-profile", json={}).status_code == 200
    db_session.expire_all()
    assert (
        len(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.entity_id == company.id,
                    AuditLog.event_type == "company.report_profile_updated",
                )
            ).all()
        )
        == 2
    )


@pytest.mark.parametrize("name,limit", PROFILE_LIMITS.items())
def test_service_limits_and_field_errors(company_api, name, limit):
    client, path, _, _ = company_api
    assert (
        client.patch(
            path + "/report-profile",
            json={
                name: ("1" if name == "tax_id" else "示") * limit,
            },
        ).status_code
        == 200
    )
    rejected = client.patch(
        path + "/report-profile",
        json={
            name: "示" * (limit + 1),
        },
    )
    assert rejected.status_code == 422
    assert {"path": f"/{name}", "code": "field.too_long"} in (
        rejected.json()["error"]["fields"]
    )


@pytest.mark.parametrize("fmt", ["PNG", "JPEG", "WEBP"])
def test_logo_roundtrip_replace_remove_and_restore(
    company_api,
    db_session,
    tmp_path,
    monkeypatch,
    fmt,
):
    client, path, root, _ = company_api
    # Content-Type 故意偽稱 text/plain，伺服器仍以影像內容辨識。
    response = upload_logo(client, path, image_bytes(fmt))
    assert response.status_code == 200
    assert response.json()["has_logo"] is True
    original = client.get(path + "/logo")
    assert original.status_code == 200
    assert original.headers["cache-control"] == "no-store"
    assert original.headers["content-type"] == "image/png"
    assert len(list(root.iterdir())) == 1
    assert list(orphan_keys(db_session, LocalStorage(root))) == []
    # 同一備份根目錄的還原副本可直接配對既有資料庫引用。
    restored = tmp_path / "restored"
    copytree(root, restored)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(restored))
    assert client.get(path + "/logo").content == original.content
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    replaced = upload_logo(client, path, image_bytes(color="gold"))
    assert replaced.status_code == 200
    assert len(list(root.iterdir())) == 1
    assert client.get(path + "/logo").content != original.content
    assert client.delete(path + "/logo").status_code == 200
    assert client.get(path + "/report-profile").json()["has_logo"] is False
    assert client.get(path + "/logo").status_code == 404
    assert list(root.iterdir()) == []
    assert client.delete(path + "/logo").status_code == 200


def test_logo_noop_preserves_updated_fields_and_audit(company_api, db_session):
    client, path, _, _ = company_api
    content = image_bytes()
    assert upload_logo(client, path, content).status_code == 200
    company_id = UUID(path.rsplit("/", 1)[1])
    company = db_session.get(Company, company_id)
    db_session.refresh(company)
    updated_at, updated_by = company.updated_at, company.updated_by
    first = db_session.scalar(
        select(AuditLog).where(
            AuditLog.entity_id == company_id,
            AuditLog.event_type == "company.report_profile_updated",
        )
    )
    assert first.before == {"logo_digest": None}
    assert first.after == {
        "logo_digest": company.logo_digest,
    }
    assert "logo_key" not in str(first.before) + str(first.after)
    assert upload_logo(client, path, content).status_code == 200
    db_session.refresh(company)
    assert company.updated_at == updated_at
    assert company.updated_by == updated_by
    assert client.delete(path + "/logo").status_code == 200
    db_session.refresh(company)
    removed_at, removed_by = company.updated_at, company.updated_by
    assert client.delete(path + "/logo").status_code == 200
    db_session.refresh(company)
    assert company.updated_at == removed_at
    assert company.updated_by == removed_by
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.entity_id == company_id,
            AuditLog.event_type == "company.report_profile_updated",
        )
    ).all()
    assert len(events) == 2
    removed = next(
        event for event in events if event.after == {"logo_digest": None}
    )
    assert removed.before["logo_digest"] is not None
    assert "logo_key" not in str(removed.before) + str(removed.after)


def test_old_logo_delete_failure_keeps_log_and_saved_replacement(
    company_api, caplog, monkeypatch, db_session
):
    import app.services.company_profile as profiles

    client, path, root, _ = company_api
    company_id = UUID(path.rsplit("/", 1)[1])
    assert upload_logo(client, path, image_bytes()).status_code == 200
    original_storage = profiles.company_storage()

    class FailingDeleteStorage:
        def save(self, source):
            return original_storage.save(source)

        def open(self, key):
            return original_storage.open(key)

        def delete(self, key):
            raise OSError("simulated old-logo cleanup failure")

    monkeypatch.setattr(
        profiles, "company_storage", lambda: FailingDeleteStorage()
    )
    response = upload_logo(client, path, image_bytes(color="gold"))
    assert response.status_code == 200
    assert len(list(root.iterdir())) == 2
    assert "Company logo cleanup failed" in caplog.text
    assert client.get(path + "/report-profile").json()["has_logo"] is True
    assert (
        len(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.entity_id == company_id,
                    AuditLog.event_type == "company.report_profile_updated",
                )
            ).all()
        )
        == 2
    )


@pytest.mark.parametrize(
    "content",
    [
        b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
        b"GIF89a",
        b"\x89PNG\r\n\x1a\ntruncated",
        b"",
        b"x" * (LOGO_MAX_BYTES + 1),
    ],
)
def test_invalid_logo_preserves_existing(company_api, content):
    client, path, root, _ = company_api
    assert upload_logo(client, path, image_bytes()).status_code == 200
    previous = client.get(path + "/logo").content
    rejected = upload_logo(client, path, content)
    assert rejected.status_code == 422
    assert rejected.json()["error"]["fields"][0]["path"] == "/logo"
    assert client.get(path + "/logo").content == previous
    assert len(list(root.iterdir())) == 1


def test_non_admin_cannot_read_or_write(company_api, db_session, make_client):
    _, path, root, _ = company_api
    user = create_root_user_with_company(db_session, "DEMO873")
    user.is_admin = False
    user.is_system = False
    _, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    for method, suffix, kwargs in (
        ("get", "/report-profile", {}),
        ("patch", "/report-profile", {"json": {"address": "示範"}}),
        ("get", "/logo", {}),
        (
            "put",
            "/logo",
            {"files": {"file": ("logo.png", image_bytes(), "image/png")}},
        ),
        ("delete", "/logo", {}),
    ):
        assert (
            getattr(client, method)(path + suffix, **kwargs).status_code == 403
        )
    assert not root.exists()


def test_upload_rechecks_admin_after_body_is_read(
    company_api, db_session, monkeypatch
):
    from starlette.datastructures import UploadFile as StarletteUploadFile

    import app.api.v1.companies as companies_api

    client, path, root, admin = company_api
    body_read = False
    original_read = StarletteUploadFile.read

    async def tracked_read(file, size=-1):
        nonlocal body_read
        content = await original_read(file, size)
        if content:
            body_read = True
        return content

    def revoked_operator(session):
        assert body_read
        user = session.get(User, admin.id)
        user.is_admin = False
        session.commit()
        return user

    monkeypatch.setattr(StarletteUploadFile, "read", tracked_read)
    monkeypatch.setattr(
        companies_api, "get_current_operator", revoked_operator
    )
    response = upload_logo(client, path, image_bytes())
    assert response.status_code == 403
    assert body_read
    assert not root.exists()


def test_logo_commit_failure_keeps_old_file(company_api, monkeypatch):
    client, path, root, _ = company_api
    assert upload_logo(client, path, image_bytes()).status_code == 200
    previous = client.get(path + "/logo").content
    import app.services.company_profile as profiles

    original = profiles.record_audit_event

    def reject_commit(session, *args, **kwargs):
        result = original(session, *args, **kwargs)

        def fail():
            raise RuntimeError("simulated commit failure")

        monkeypatch.setattr(session, "commit", fail)
        return result

    with monkeypatch.context() as patch:
        patch.setattr(profiles, "record_audit_event", reject_commit)
        with pytest.raises(RuntimeError, match="simulated commit"):
            upload_logo(client, path, image_bytes(color="gold"))
    assert client.get(path + "/logo").content == previous
    assert len(list(root.iterdir())) == 1


def test_logo_pixel_limit_animation_and_metadata(company_api):
    """限制解碼用量並移除附加資訊，不能只驗 Content-Type。"""
    from PIL.PngImagePlugin import PngInfo

    client, path, _, _ = company_api
    oversized = BytesIO()
    Image.new("RGB", (2001, 2000)).save(oversized, "PNG")
    assert upload_logo(client, path, oversized.getvalue()).status_code == 422
    animated = BytesIO()
    Image.new("RGB", (10, 10), "navy").save(
        animated,
        "WEBP",
        save_all=True,
        append_images=[Image.new("RGB", (10, 10), "gold")],
        duration=100,
    )
    assert upload_logo(client, path, animated.getvalue()).status_code == 422
    metadata = PngInfo()
    metadata.add_text("Comment", "demonstration metadata")
    original = BytesIO()
    Image.new("RGB", (10, 10)).save(original, "PNG", pnginfo=metadata)
    assert upload_logo(client, path, original.getvalue()).status_code == 200
    with Image.open(BytesIO(client.get(path + "/logo").content)) as restored:
        assert restored.info == {}


def test_logo_normalization_removes_trailing_data_and_concatenated_image(
    company_api,
):
    client, path, _, _ = company_api
    first = image_bytes(color="navy")
    appended = (
        first + b"private trailing payload" + image_bytes("JPEG", "gold")
    )
    response = upload_logo(client, path, appended)
    assert response.status_code == 200
    normalized = client.get(path + "/logo").content
    assert b"private trailing payload" not in normalized
    with Image.open(BytesIO(normalized)) as image:
        assert image.format == "PNG"
        assert image.getpixel((0, 0)) == (0, 0, 128, 255)


def test_logo_exif_orientation_16bit_and_mpo_first_frame(company_api):
    client, path, _, _ = company_api
    oriented = Image.new("RGB", (12, 7), "navy")
    exif = oriented.getexif()
    exif[274] = 6
    source = BytesIO()
    oriented.save(source, "JPEG", exif=exif)
    assert upload_logo(client, path, source.getvalue()).status_code == 200
    with Image.open(BytesIO(client.get(path + "/logo").content)) as fixed:
        assert fixed.size == (7, 12)

    gray = Image.new("I;16", (8, 8), 32768)
    source = BytesIO()
    gray.save(source, "PNG")
    assert upload_logo(client, path, source.getvalue()).status_code == 200
    with Image.open(BytesIO(client.get(path + "/logo").content)) as fixed:
        assert fixed.mode == "RGBA"

    mpo = BytesIO()
    Image.new("RGB", (8, 6), "navy").save(
        mpo,
        "MPO",
        save_all=True,
        append_images=[Image.new("RGB", (5, 4), "gold")],
    )
    with Image.open(BytesIO(mpo.getvalue())) as source_image:
        assert source_image.format == "MPO"
        assert getattr(source_image, "n_frames", 1) > 1
    assert upload_logo(client, path, mpo.getvalue()).status_code == 200
    with Image.open(BytesIO(client.get(path + "/logo").content)) as fixed:
        assert fixed.size == (8, 6)


def test_logo_exact_size_boundary_and_normalized_size_error(company_api):
    import random

    client, path, _, _ = company_api
    exact = image_bytes() + b"x" * (LOGO_MAX_BYTES - len(image_bytes()))
    assert len(exact) == LOGO_MAX_BYTES
    assert upload_logo(client, path, exact).status_code == 200

    pixels = random.Random(0).randbytes(900 * 900 * 3)
    noisy = Image.frombytes("RGB", (900, 900), pixels)
    source = BytesIO()
    noisy.save(source, "JPEG", quality=95)
    assert len(source.getvalue()) < LOGO_MAX_BYTES
    response = upload_logo(client, path, source.getvalue())
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"path": "/logo", "code": "field.processed_too_large"}
    ]


def test_logo_stream_limit_stops_consuming_before_unbounded_spool():
    from app.api.v1.companies import _read_bounded_logo_body

    first = b"x" * (LOGO_MAX_BYTES + LOGO_MULTIPART_OVERHEAD_MAX + 1)
    consumed = []

    async def receive():
        consumed.append("first")
        return {"type": "http.request", "body": first, "more_body": True}

    with pytest.raises(APIError) as raised:
        asyncio.run(_read_bounded_logo_body(receive))

    assert raised.value.status_code == 422
    assert raised.value.fields == [{"path": "/logo", "code": "field.too_long"}]
    assert consumed == ["first"]


@pytest.mark.parametrize("value", ["1234567", "abcdefgh", "１２３４５６７８"])
def test_tax_id_format_no_partial_write(company_api, value):
    client, path, _, _ = company_api
    response = client.patch(
        path + "/report-profile",
        json={
            "tax_id": value,
            "address": "不能寫入",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"][0]["path"] == "/tax_id"
    assert client.get(path + "/report-profile").json()["address"] is None


def test_tax_id_optional_clear_and_not_unique(company_api):
    client, path, _, _ = company_api
    assert (
        client.patch(
            path + "/report-profile",
            json={
                "tax_id": " 12345678 ",
            },
        ).json()["tax_id"]
        == "12345678"
    )
    second = client.post("/api/v1/companies", json={"name": "示範公司二"})
    other = f"/api/v1/companies/{second.json()['id']}/report-profile"
    assert client.patch(other, json={"tax_id": "12345678"}).status_code == 200
    assert (
        client.patch(
            path + "/report-profile",
            json={
                "tax_id": " ",
            },
        ).json()["tax_id"]
        is None
    )
    assert client.get(other).json()["tax_id"] == "12345678"
