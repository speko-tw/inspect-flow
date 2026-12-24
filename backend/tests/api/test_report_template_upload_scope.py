"""RPT-AC06：模板 upload 走正式登入與檔案 SQLite。"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event, Lock
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.passwords import hash_password
from app.db.engine import get_session_factory
from app.models import UserPassword
from app.models.reports import (
    ReportTemplate,
    ReportTemplateLease,
    ReportTemplateVersion,
)
from app.services.report_templates import (
    ReportTemplateError,
    list_global_templates,
    remove_template_version,
)
from app.storage import LocalStorage
from tests.db.conftest import create_root_user_with_company, make_system_admin


def _login_template_admin(db_session: Session, make_client):
    user = create_root_user_with_company(db_session, "TPLSCOPE908")
    make_system_admin(user)
    db_session.add(
        UserPassword(
            user_id=user.id,
            password_hash=hash_password("ScopeTestPassword!908"),
            created_by=user.id,
            updated_by=user.id,
        )
    )
    db_session.commit()
    client = make_client()
    login = client.post(
        "/api/v1/auth/login",
        json={"login": "admin", "password": "ScopeTestPassword!908"},
    )
    assert login.status_code == 200, login.text
    assert client.get("/api/v1/auth/me").status_code == 200
    return user, client


def test_authenticated_upload_commits_and_is_visible_to_new_session(
    db_session: Session, make_client, monkeypatch, tmp_path: Path
):
    """auth 與 upload 共用 request Session，提交後另一 request 可讀取。"""
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    _user, client = _login_template_admin(db_session, make_client)

    content = (
        Path(__file__).parents[1]
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    response = client.post(
        "/api/v1/reports/templates",
        data={"name": "scope integration template", "description": "test"},
        files={
            "file": (
                "demo.docx",
                content,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert response.status_code == 201, response.text
    template_id = response.json()["template_id"]
    version_id = response.json()["version_id"]
    template_uuid = UUID(template_id)
    version_uuid = UUID(version_id)

    listed = client.get("/api/v1/reports/templates")
    assert listed.status_code == 200, listed.text
    listed_template = next(
        item for item in listed.json()["items"] if item["id"] == template_id
    )
    assert listed_template["name"] == "scope integration template"
    assert "is_builtin" in listed_template

    with get_session_factory()() as verify_session:
        assert verify_session.get(ReportTemplate, template_uuid) is not None
        assert (
            verify_session.get(ReportTemplateVersion, version_uuid) is not None
        )
        assert any(
            item["id"] == template_uuid
            for item in list_global_templates(verify_session)
        )


def test_preview_does_not_hold_auth_write_lock_during_conversion(
    db_session: Session, make_client, monkeypatch, tmp_path: Path
):
    """樣板租約先提交，轉檔時登入檢查仍可完成。"""
    from app.api.v1 import report_templates as api
    from app.services.report_generation_limits import GenerationBusyError

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    _user, client = _login_template_admin(db_session, make_client)
    content = (
        Path(__file__).parents[1]
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    uploaded = client.post(
        "/api/v1/reports/templates",
        data={"name": "preview lease integration"},
        files={"file": ("demo.docx", content, "application/docx")},
    )
    assert uploaded.status_code == 201, uploaded.text
    template_id = uploaded.json()["template_id"]
    version_id = uploaded.json()["version_id"]
    preview_url = (
        f"/api/v1/reports/templates/{template_id}/versions/"
        f"{version_id}/preview"
    )
    entered = Event()
    release = Event()
    calls = 0
    calls_lock = Lock()

    def gated_converter(_docx: bytes, *, preview: bool) -> bytes:
        nonlocal calls
        assert preview is True
        with calls_lock:
            calls += 1
            call_number = calls
        if call_number == 1:
            entered.set()
            assert release.wait(15)
            return b"%PDF-first-preview"
        raise GenerationBusyError("user")

    monkeypatch.setattr(api, "convert_docx_to_pdf", gated_converter)
    with ThreadPoolExecutor(max_workers=1) as executor:
        first = executor.submit(client.get, preview_url)
        assert entered.wait(15)
        assert client.get("/api/v1/auth/me").status_code == 200
        versions = client.get(
            f"/api/v1/reports/templates/{template_id}/versions"
        )
        assert versions.status_code == 200, versions.text
        second = client.get(preview_url)
        assert second.status_code == 429, second.text
        release.set()
        first_response = first.result(timeout=15)
    assert first_response.status_code == 200, first_response.text


def test_template_read_lease_covers_storage_only_and_releases_on_error(
    db_session: Session, make_client, monkeypatch, tmp_path: Path
):
    """Storage 讀取期間有租約但無長交易，成功/失敗都釋放租約。"""
    from app.api.v1 import report_template_routes as routes
    from app.api.v1 import report_templates as api

    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    entered = Event()
    release = Event()
    gate_enabled = False
    fail_read = False

    class GatedStorage(LocalStorage):
        def open(self, key):
            if gate_enabled:
                entered.set()
                assert release.wait(15)
                if fail_read:
                    raise FileNotFoundError(key)
            return super().open(key)

    monkeypatch.setattr(routes, "LocalStorage", GatedStorage)
    _user, client = _login_template_admin(db_session, make_client)
    content = (
        Path(__file__).parents[1]
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    uploaded = client.post(
        "/api/v1/reports/templates",
        data={"name": "storage lease integration"},
        files={"file": ("demo.docx", content, "application/docx")},
    )
    assert uploaded.status_code == 201, uploaded.text
    template_id = UUID(uploaded.json()["template_id"])
    version_id = UUID(uploaded.json()["version_id"])
    preview_url = (
        f"/api/v1/reports/templates/{template_id}/versions/"
        f"{version_id}/preview"
    )
    monkeypatch.setattr(
        api,
        "convert_docx_to_pdf",
        lambda _docx, *, preview: b"%PDF-storage-gated" if preview else b"",
    )
    gate_enabled = True
    with ThreadPoolExecutor(max_workers=1) as executor:
        first = executor.submit(client.get, preview_url)
        assert entered.wait(15)
        with get_session_factory()() as observer:
            leases = observer.scalars(
                select(ReportTemplateLease).where(
                    ReportTemplateLease.version_id == version_id
                )
            ).all()
            assert len(leases) == 1
            template = observer.get(ReportTemplate, template_id)
            assert template is not None
            template.description = "寫入期間 Storage read"
            observer.commit()
            with pytest.raises(ReportTemplateError) as error:
                remove_template_version(
                    observer,
                    GatedStorage(storage_root),
                    template_id=template_id,
                    version_id=version_id,
                    actor_id=template.created_by,
                )
            assert error.value.code == "TEMPLATE_VERSION_BUSY"
            observer.rollback()
        release.set()
        response = first.result(timeout=15)
    assert response.status_code == 200, response.text
    with get_session_factory()() as verify:
        assert verify.scalar(select(ReportTemplateLease.id)) is None

    entered.clear()
    release.set()
    fail_read = True
    failed = client.get(preview_url)
    assert failed.status_code == 404, failed.text
    with get_session_factory()() as verify:
        assert verify.scalar(select(ReportTemplateLease.id)) is None
