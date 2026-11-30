"""DOM-AC79～AC81：真實 HTTP、儲存、稽核與失敗交易的回歸。"""

from io import BytesIO
from shutil import copytree
from uuid import UUID

import pytest
from PIL import Image
from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.cli.check_evidence_storage import orphan_keys
from app.models import AuditLog, Company
from app.services.company_profile import LOGO_MAX_BYTES, PROFILE_LIMITS
from app.storage import LocalStorage
from tests.db.conftest import create_root_user_with_company


def image_bytes(fmt="PNG", color="navy"):
    """圖片完全由程式產生，避免真實公司資料進入測試。"""
    out = BytesIO()
    Image.new("RGB", (24, 16), color).save(out, fmt)
    return out.getvalue()


@pytest.fixture
def company_api(db_session, make_client, tmp_path, monkeypatch):
    admin = create_root_user_with_company(db_session, "DEMO873ADMIN")
    admin.is_admin = True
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
    assert client.patch(path + "/report-profile", json={}).status_code == 200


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
    response = client.put(
        path + "/logo",
        content=image_bytes(fmt),
        headers={"Content-Type": "text/plain"},
    )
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
    replaced = client.put(path + "/logo", content=image_bytes(color="gold"))
    assert replaced.status_code == 200
    assert len(list(root.iterdir())) == 1
    assert client.get(path + "/logo").content != original.content
    assert client.delete(path + "/logo").status_code == 200
    assert client.get(path + "/report-profile").json()["has_logo"] is False
    assert client.get(path + "/logo").status_code == 404
    assert list(root.iterdir()) == []
    assert client.delete(path + "/logo").status_code == 200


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
    assert client.put(path + "/logo", content=image_bytes()).status_code == 200
    previous = client.get(path + "/logo").content
    rejected = client.put(
        path + "/logo", content=content, headers={"Content-Type": "image/png"}
    )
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
        ("put", "/logo", {"content": image_bytes()}),
        ("delete", "/logo", {}),
    ):
        assert (
            getattr(client, method)(path + suffix, **kwargs).status_code == 403
        )
    assert not root.exists()


def test_logo_commit_failure_keeps_old_file(company_api, monkeypatch):
    client, path, root, _ = company_api
    assert client.put(path + "/logo", content=image_bytes()).status_code == 200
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
            client.put(path + "/logo", content=image_bytes(color="gold"))
    assert client.get(path + "/logo").content == previous
    assert len(list(root.iterdir())) == 1


def test_logo_pixel_limit_animation_and_metadata(company_api):
    """限制解碼用量並移除附加資訊，不能只驗 Content-Type。"""
    from PIL.PngImagePlugin import PngInfo

    client, path, _, _ = company_api
    oversized = BytesIO()
    Image.new("RGB", (2001, 2000)).save(oversized, "PNG")
    assert (
        client.put(path + "/logo", content=oversized.getvalue()).status_code
        == 422
    )
    animated = BytesIO()
    Image.new("RGB", (10, 10), "navy").save(
        animated,
        "WEBP",
        save_all=True,
        append_images=[Image.new("RGB", (10, 10), "gold")],
        duration=100,
    )
    assert (
        client.put(path + "/logo", content=animated.getvalue()).status_code
        == 422
    )
    metadata = PngInfo()
    metadata.add_text("Comment", "demonstration metadata")
    original = BytesIO()
    Image.new("RGB", (10, 10)).save(original, "PNG", pnginfo=metadata)
    assert (
        client.put(path + "/logo", content=original.getvalue()).status_code
        == 200
    )
    with Image.open(BytesIO(client.get(path + "/logo").content)) as restored:
        assert restored.info == {}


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
