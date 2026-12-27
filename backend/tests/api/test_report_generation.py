"""R2 一次產製、失敗稽核及預覽下載 API 驗收。"""

from __future__ import annotations

from datetime import timedelta
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event, select, update
from sqlalchemy.orm import Session

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.cli.integrity_report import build_report as build_integrity_report
from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Project,
    Report,
    ReportGenerationAttempt,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
)
from app.services import report_generation as generation
from app.services import report_generation_limits as limits
from app.services.report_pdf import PdfConversionError
from app.services.report_selection import save_report_selections
from app.services.report_state import create_draft, start_preview
from app.services.report_templates import (
    activate_template_version,
    create_template_version,
    read_global_template_docx,
)
from app.storage import LocalStorage
from tests.db.conftest import create_root_user_with_company
from tests.services.test_report_selection import _world


def _make_client(make_client, db_session, user) -> TestClient:
    _, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _selections(world, *, include_photo: bool = False) -> list[dict]:
    selections = [
        {
            "selection_type": "inspection_item",
            "source_record_id": str(world["task_item"].id),
            "selected": True,
        },
        {
            "selection_type": "inspection_point",
            "source_record_id": str(world["point"].id),
            "selected": True,
        },
        {
            "selection_type": "result",
            "source_record_id": str(world["result"].id),
            "selected": True,
        },
        {
            "selection_type": "measurement",
            "source_record_id": str(world["measurement"].id),
            "selected": True,
        },
    ]
    if include_photo:
        selections.extend(
            [
                {
                    "selection_type": "evidence",
                    "source_record_id": str(world["overview"].id),
                    "selected": True,
                }
            ]
        )
    return selections


def _preview_pdf(_docx: bytes, *, preview: bool) -> bytes:
    """驗證產生流程使用預覽模式並回傳測試 PDF。"""
    assert preview is True
    return b"%PDF-1.7\nsynthetic\n%%EOF"


def _project_template_pdf(_docx: bytes, *, preview: bool) -> bytes:
    """保留專案範本測試原本的 PDF 內容。"""
    assert preview is True
    return b"%PDF-1.7\nproject-template\n%%EOF"


def _install_output_stubs(monkeypatch) -> None:
    """只驗證 T2 orchestration；不代表 T6 renderer 整合通過。"""
    monkeypatch.setattr(
        generation,
        "render_report",
        lambda view_model, **kwargs: b"synthetic-rendered-docx",
    )
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )


def test_project_template_docx_is_read_from_its_project_scope(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """RPT-R02：同專案啟用樣板可產製，外專案與停用版本仍拒絕。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2PROJTEMPLATE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    content = (
        Path(__file__).parents[2]
        / "tests"
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    storage = LocalStorage(storage_root)
    template = ReportTemplate(
        project_id=world["project"].id,
        name="DEMO same-project template",
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(template)
    db_session.flush()
    template_key = storage.save(BytesIO(content))
    version = ReportTemplateVersion(
        template_id=template.id,
        version=1,
        docx_storage_key=str(template_key),
        mapping_json={},
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(version)
    db_session.flush()
    template.active_version_id = version.id
    report = create_draft(
        db_session,
        project_id=world["project"].id,
        template_version_id=version.id,
        actor_id=user.id,
    )
    save_report_selections(
        db_session,
        report.id,
        user.id,
        _selections(world),
    )
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/{report.id}:generate"
    )

    template.active_version_id = None
    db_session.commit()
    disabled = client.post(url)
    assert disabled.status_code == 422
    assert disabled.json()["error"]["fields"] == [
        {"path": "/report_id", "code": "TEMPLATE_NOT_ACTIVE"}
    ]

    other_project = Project(
        project_code="R2FOREIGNTEMPLATE",
        name="DEMO foreign project",
        client_name="DEMO client",
        site_location="DEMO site",
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(other_project)
    db_session.flush()
    foreign_template = ReportTemplate(
        project_id=other_project.id,
        name="DEMO foreign template",
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(foreign_template)
    db_session.flush()
    foreign_version = ReportTemplateVersion(
        template_id=foreign_template.id,
        version=1,
        docx_storage_key=str(uuid4()),
        mapping_json={},
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(foreign_version)
    db_session.flush()
    foreign_template.active_version_id = foreign_version.id
    template.active_version_id = version.id
    report.template_version_id = foreign_version.id
    db_session.commit()
    cross_project = client.post(url)
    assert cross_project.status_code == 422
    assert cross_project.json()["error"]["fields"] == [
        {"path": "/report_id", "code": "TEMPLATE_NOT_ACTIVE"}
    ]

    report.template_version_id = version.id
    db_session.commit()
    used_templates: list[bytes] = []
    monkeypatch.setattr(
        generation,
        "render_report",
        lambda _view_model, *, template_docx, **_kwargs: (
            used_templates.append(template_docx) or b"project-template-docx"
        ),
    )
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _project_template_pdf,
    )

    generated = client.post(url)
    assert generated.status_code == 200, generated.text
    assert used_templates == [content]
    assert generated.json()["status"] == "PENDING_ISSUE"


def test_builtin_demo_template_is_generated_with_stable_semantics():
    first = generation._canonicalize_demo_template(
        generation.build_mvp_template()
    )
    second = generation._canonicalize_demo_template(
        generation.build_mvp_template()
    )

    def xml_parts(content: bytes) -> dict[str, str]:
        with ZipFile(BytesIO(content)) as archive:
            return {
                name: archive.read(name).decode("utf-8")
                for name in archive.namelist()
                if name.endswith(".xml")
            }

    first_text = xml_parts(first)
    second_text = xml_parts(second)
    assert first_text == second_text
    assert "DEMO 自主檢查表" in first_text["docProps/core.xml"]
    assert "{{標準}}" in first_text["word/document.xml"]
    assert "{{結果}}" in first_text["word/document.xml"]
    assert "{{照片}}" in first_text["word/document.xml"]

    with ZipFile(BytesIO(first)) as archive:
        names = archive.namelist()
        assert "word/document.xml" in names
        assert all(
            entry.date_time == generation._DEMO_TEMPLATE_ZIP_TIMESTAMP
            for entry in archive.infolist()
        )
        assert not any(name.startswith("word/media/") for name in names)


def test_builtin_template_upgrade_preserves_legacy_version_and_existing_report(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENLEGACY")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    storage = LocalStorage(storage_root)
    legacy_document = Document(BytesIO(generation.build_mvp_template()))
    legacy_document.core_properties.identifier = "inspectflow:report-mvp:v1"
    legacy_content_buffer = BytesIO()
    legacy_document.save(legacy_content_buffer)
    legacy_content = legacy_content_buffer.getvalue()
    template, legacy_version = create_template_version(
        db_session,
        storage,
        name="InspectFlow R2 demonstration",
        content=legacy_content,
        # 升級後由 migration 標記；名稱可以改，不再用來辨識內建樣板。
        is_builtin=True,
        actor_id=user.id,
    )
    activate_template_version(
        db_session,
        template_id=template.id,
        version_id=legacy_version.id,
        actor_id=user.id,
    )
    world["report"].template_version_id = legacy_version.id
    old_bytes = read_global_template_docx(
        db_session,
        storage,
        template_id=template.id,
        version_id=legacy_version.id,
    )
    old_sha256 = sha256(old_bytes).hexdigest()
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )

    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 201, response.text
    report = db_session.get(Report, UUID(response.json()["report_id"]))
    assert report.preview_docx_storage_key is not None
    with storage.open(UUID(report.preview_docx_storage_key)) as stream:
        rendered_docx = stream.read()
    rendered_document = Document(BytesIO(rendered_docx))
    frozen = db_session.get(ReportSnapshot, report.snapshot_id)
    assert frozen is not None
    checklist_name = frozen.data_snapshot_json["inspection_items"][0]["sheet"][
        "checklist_name"
    ]
    assert any(
        paragraph.text == checklist_name
        for paragraph in rendered_document.paragraphs
    )
    assert all(
        len(table.columns) == 6
        for table in rendered_document.tables
        if table.rows[0].cells[0].text == "序號"
    )
    assert any(
        table.rows[0].cells[0].text == "序號"
        for table in rendered_document.tables
    )
    preview_header = rendered_document.sections[0].header.tables[0].cell(0, 1)
    assert "A" in preview_header.text
    assert "（預覽）" not in preview_header.text
    assert "／PREVIEW" not in preview_header.text
    assert "預覽 PREVIEW" in rendered_document.sections[0].header._element.xml
    assert report.template_version_id != legacy_version.id
    assert world["report"].template_version_id == legacy_version.id
    db_session.refresh(template)
    db_session.refresh(legacy_version)
    # 新版面加在同一份內建樣板並啟用；舊版本保留、沒有移除。
    assert template.active_version_id == report.template_version_id
    assert legacy_version.removed_at is None
    upgraded = db_session.get(
        ReportTemplateVersion, report.template_version_id
    )
    assert upgraded is not None and upgraded.id != legacy_version.id
    upgraded_template = db_session.get(ReportTemplate, upgraded.template_id)
    assert upgraded_template is not None
    assert upgraded_template.active_version_id == upgraded.id
    assert upgraded_template.id == template.id
    assert (legacy_version.version, upgraded.version) == (1, 2)
    assert db_session.get(ReportTemplateVersion, legacy_version.id) is not None
    assert (
        sha256(
            read_global_template_docx(
                db_session,
                storage,
                template_id=template.id,
                version_id=legacy_version.id,
            )
        ).hexdigest()
        == old_sha256
    )
    template_count = len(
        db_session.scalars(
            select(ReportTemplate).where(ReportTemplate.is_builtin.is_(True))
        ).all()
    )
    assert template_count == 1
    repeated = generation._demo_template(db_session, storage, user.id)
    assert repeated.id == upgraded.id
    assert (
        len(
            db_session.scalars(
                select(ReportTemplate).where(
                    ReportTemplate.is_builtin.is_(True)
                )
            ).all()
        )
        == template_count
    )
    assert (
        db_session.scalar(
            select(ReportTemplate.id).where(
                ReportTemplate.is_builtin.is_(True)
            )
        )
        == template.id
    )


def _store_synthetic_photo(world, storage_root: Path) -> bytes:
    """寫入一張生成式圖片，供 API 實際呼叫 #903 renderer。"""
    image = BytesIO()
    Image.new("RGB", (80, 50), "green").save(image, format="JPEG")
    content = image.getvalue()
    storage = LocalStorage(storage_root)
    key = storage.save(BytesIO(content))
    variant = next(
        item
        for item in world["variants"]
        if item.evidence_id == world["overview"].id
    )
    variant.storage_key = key
    variant.sha256 = sha256(content).hexdigest()
    variant.byte_size = len(content)
    variant.content_type = "image/jpeg"
    return content


def test_generate_creates_fresh_report_attempt_and_downloads_both_files(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENOK")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    outsider = create_root_user_with_company(db_session, "R2GENOUTSIDE")
    outsider.is_admin = False
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    unauthenticated = make_client().post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )
    outsider_client = _make_client(make_client, db_session, outsider)
    unauthorized = outsider_client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )
    assert unauthenticated.status_code == 401
    assert unauthorized.status_code == 403
    url = f"/api/v1/projects/{world['project'].id}/reports:generate"
    body = {"selections": _selections(world)}

    first = client.post(url, json=body)
    second = client.post(url, json=body)

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    first_data = first.json()
    second_data = second.json()
    assert first_data["report_id"] != second_data["report_id"]
    assert first_data["attempt_id"] != second_data["attempt_id"]
    assert first_data["status"] == "PENDING_ISSUE"
    assert first_data["downloads"] == {
        "docx": (
            f"/api/v1/projects/{world['project'].id}/reports/"
            f"{first_data['report_id']}/preview.docx"
        ),
        "pdf": (
            f"/api/v1/projects/{world['project'].id}/reports/"
            f"{first_data['report_id']}/preview.pdf"
        ),
    }
    assert first_data["snapshot_sha256"]
    assert first_data["source_revision_hash"]

    docx_response = client.get(first_data["downloads"]["docx"])
    pdf_response = client.get(first_data["downloads"]["pdf"])
    cross_project = client.get(
        first_data["downloads"]["docx"].replace(
            f"/projects/{world['project'].id}/",
            f"/projects/{UUID(int=0)}/",
        )
    )
    assert docx_response.status_code == 200
    assert docx_response.headers["x-content-type-options"] == "nosniff"
    assert pdf_response.headers["x-content-type-options"] == "nosniff"
    assert docx_response.content == b"synthetic-rendered-docx"
    assert docx_response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml"
    )
    assert pdf_response.status_code == 200
    assert pdf_response.content == b"%PDF-1.7\nsynthetic\n%%EOF"
    assert pdf_response.headers["content-type"] == "application/pdf"
    assert cross_project.status_code == 404

    db_session.expire_all()
    report = db_session.get(Report, UUID(first_data["report_id"]))
    attempt = db_session.get(
        ReportGenerationAttempt, UUID(first_data["attempt_id"])
    )
    snapshot = db_session.get(ReportSnapshot, report.snapshot_id)
    assert report.status == "PENDING_ISSUE"
    assert attempt.status == "SUCCEEDED"
    assert attempt.snapshot_id == report.snapshot_id
    assert snapshot.snapshot_sha256 == first_data["snapshot_sha256"]
    assert snapshot.data_snapshot_json["report"]["snapshot_id"] == str(
        snapshot.id
    )
    assert not db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed"
        )
    ).all()


def test_builtin_template_skips_malformed_active_candidate(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENBADZIP")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    storage = LocalStorage(storage_root)
    custom_docx = (
        Path(__file__).parents[2]
        / "tests"
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    candidate, candidate_version = create_template_version(
        db_session,
        storage,
        name="InspectFlow R2 demonstration",
        content=custom_docx,
        is_builtin=True,
        actor_id=user.id,
    )
    activate_template_version(
        db_session,
        template_id=candidate.id,
        version_id=candidate_version.id,
        actor_id=user.id,
    )
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    _install_output_stubs(monkeypatch)
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"not a DOCX package",
    )

    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 201, response.text
    report = db_session.get(Report, UUID(response.json()["report_id"]))
    active_version = db_session.get(
        ReportTemplateVersion, report.template_version_id
    )
    assert active_version.id != candidate_version.id
    # 系統版面讀不出來時，在同一份內建樣板重新登錄一版並改用它。
    db_session.refresh(candidate)
    db_session.refresh(candidate_version)
    assert active_version.template_id == candidate.id
    assert candidate.active_version_id == active_version.id
    assert candidate_version.removed_at is None


def test_builtin_template_identity_survives_name_collision_and_active_change(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENTEMPLATE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    storage = LocalStorage(storage_root)
    custom_docx = (
        Path(__file__).parents[2]
        / "tests"
        / "fixtures"
        / "report_templates"
        / "demo.docx"
    ).read_bytes()
    collision, collision_version = create_template_version(
        db_session,
        storage,
        name="InspectFlow R2 demonstration",
        content=custom_docx,
        actor_id=user.id,
    )
    activate_template_version(
        db_session,
        template_id=collision.id,
        version_id=collision_version.id,
        actor_id=user.id,
    )
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )
    url = f"/api/v1/projects/{world['project'].id}/reports:generate"
    body = {"selections": _selections(world)}

    first = client.post(url, json=body)
    second = client.post(url, json=body)
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    first_report = db_session.get(Report, UUID(first.json()["report_id"]))
    first_version = db_session.get(
        ReportTemplateVersion, first_report.template_version_id
    )
    first_template = db_session.get(ReportTemplate, first_version.template_id)
    assert first_template.id != collision.id
    assert "通用自主檢查表" in first_template.name
    assert first_template.active_version_id == first_version.id
    assert collision.active_version_id == collision_version.id
    first_snapshot = db_session.get(ReportSnapshot, first_report.snapshot_id)
    assert first_snapshot is not None
    frozen_template = first_snapshot.data_snapshot_json["template_version"]
    assert frozen_template["template_name"] == first_template.name
    assert frozen_template["is_builtin"] is True
    renamed = client.patch(
        f"/api/v1/reports/templates/{first_template.id}",
        json={
            "name": "管理員改名的通用表",
            "description": "新說明",
            "expected_revision": 1,
        },
    )
    assert renamed.status_code == 200, renamed.text
    db_session.refresh(first_template)
    assert frozen_template["template_name"] == "通用自主檢查表"
    assert frozen_template["is_builtin"] is True

    changed_version = create_template_version(
        db_session,
        storage,
        name=first_template.name,
        template_id=first_template.id,
        content=custom_docx,
        actor_id=user.id,
    )[1]
    activate_template_version(
        db_session,
        template_id=first_template.id,
        version_id=changed_version.id,
        actor_id=user.id,
    )
    db_session.commit()

    third = client.post(url, json=body)
    fourth = client.post(url, json=body)
    assert third.status_code == 201, third.text
    assert fourth.status_code == 201, fourth.text
    third_report = db_session.get(Report, UUID(third.json()["report_id"]))
    fourth_report = db_session.get(Report, UUID(fourth.json()["report_id"]))
    third_version = db_session.get(
        ReportTemplateVersion, third_report.template_version_id
    )
    fourth_version = db_session.get(
        ReportTemplateVersion, fourth_report.template_version_id
    )
    fallback_template = db_session.get(
        ReportTemplate, third_version.template_id
    )
    assert fallback_template.id == first_template.id
    assert fallback_template.active_version_id == changed_version.id
    assert third_version.id == changed_version.id
    assert third_version.id == fourth_version.id
    assert first_template.active_version_id == changed_version.id

    with storage.open(UUID(first_version.docx_storage_key)) as source:
        generated_builtin = source.read()
    with ZipFile(BytesIO(generated_builtin)) as archive:
        assert all(
            entry.date_time == generation._DEMO_TEMPLATE_ZIP_TIMESTAMP
            for entry in archive.infolist()
        )
        assert not any(
            name.startswith("word/media/") for name in archive.namelist()
        )

    with storage.open(UUID(third_version.docx_storage_key)) as source:
        stored_template = source.read()
    assert sha256(stored_template).digest() == sha256(custom_docx).digest()
    template_document = Document(BytesIO(stored_template))
    paragraphs = [paragraph.text for paragraph in template_document.paragraphs]
    assert paragraphs[0] == "示範公司｜自主檢查表"
    assert "{{工程名稱}}" in paragraphs[1]
    assert "{{文件編號}}" in paragraphs[1]
    assert "{{照片註記}}" in template_document.tables[1].cell(0, 0).text
    assert "{{#項次}}{{項次}} {{結果}}" in (
        template_document.tables[0].cell(0, 0).text
    )
    assert "{{/項次}}" in template_document.tables[0].cell(0, 1).text
    with ZipFile(BytesIO(stored_template)) as archive:
        assert not any(
            name.startswith("word/media/") for name in archive.namelist()
        )

    rendered = client.get(fourth.json()["downloads"]["docx"])
    assert rendered.status_code == 200
    with ZipFile(BytesIO(rendered.content)) as archive:
        xml = "\n".join(
            archive.read(name).decode("utf-8")
            for name in archive.namelist()
            if name.endswith(".xml")
        )
    assert "合成工程" in xml
    assert "符合" in xml
    assert "{{工程名稱}}" not in xml
    assert "{{文件編號}}" not in xml
    assert (
        db_session.scalar(
            select(ReportTemplate.id).where(
                ReportTemplate.name == fallback_template.name
            )
        )
        == fallback_template.id
    )


def test_missing_photo_returns_422_and_commits_failed_attempt_and_audit(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENPHOTO")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )

    assert response.status_code == 422
    assert response.json()["error"] == {
        "code": "request.validation_failed",
        "details": {
            "code": "PHOTO_UNAVAILABLE",
            "photo_ids": [str(world["overview"].id)],
            # 逐張說明所屬項目與位置，畫面才能條列給使用者。
            "photos": [
                {
                    "id": str(world["overview"].id),
                    "label": "合成查核項目：總覽照片",
                }
            ],
        },
    }
    reports = db_session.scalars(
        select(Report).where(Report.project_id == world["project"].id)
    ).all()
    failed = [row for row in reports if row.id != world["report"].id]
    assert len(failed) == 1
    report = failed[0]
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.preview_docx_storage_key is None
    assert attempt.status == "FAILED"
    assert attempt.error_code == "PHOTO_UNAVAILABLE"
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed",
            AuditLog.entity_id == report.id,
        )
    ).all()
    assert len(events) == 1
    assert events[0].project_id == world["project"].id
    assert events[0].created_by == user.id
    assert events[0].before is None
    assert events[0].after == {
        "attempt_id": str(attempt.id),
        "error_code": "PHOTO_UNAVAILABLE",
        "photo_ids": [str(world["overview"].id)],
    }
    # 只保留 DB 中不可變的內建樣板；失敗產製未發布任何檔案。
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_real_renderer_uses_snapshot_photo_and_converter_receives_same_docx(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENREAL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    photo = _store_synthetic_photo(world, storage_root)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    converted: list[bytes] = []
    builtin_modes: list[bool] = []
    render = generation.render_report

    def render_selected_template(view_model, **kwargs):
        builtin_modes.append(kwargs["builtin_template"])
        return render(view_model, **kwargs)

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        converted.append(docx)
        return b"%PDF-1.7\nsynthetic\n%%EOF"

    monkeypatch.setattr(generation, "render_report", render_selected_template)
    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )

    assert response.status_code == 201, response.text
    assert builtin_modes == [True]
    data = response.json()
    docx_response = client.get(data["downloads"]["docx"])
    pdf_response = client.get(data["downloads"]["pdf"])
    assert docx_response.status_code == 200
    assert pdf_response.status_code == 200
    assert converted == [docx_response.content]
    Document(BytesIO(docx_response.content))
    with ZipFile(BytesIO(docx_response.content)) as archive:
        xml = "\n".join(
            archive.read(name).decode("utf-8")
            for name in archive.namelist()
            if name.endswith(".xml")
        )
        image_blobs = [
            archive.read(name)
            for name in archive.namelist()
            if name.startswith("word/media/")
        ]
    snapshot_record = db_session.get(Report, UUID(data["report_id"]))
    assert snapshot_record is not None
    frozen = db_session.get(ReportSnapshot, snapshot_record.snapshot_id)
    assert frozen is not None
    checklist_name = frozen.data_snapshot_json["inspection_items"][0]["sheet"][
        "checklist_name"
    ]
    assert checklist_name in xml
    assert "自主檢查表" not in xml
    point_table = next(
        t
        for t in Document(BytesIO(docx_response.content)).tables
        if t.rows[0].cells[0].text == "序號"
    )
    assert len(point_table.columns) == 6
    assert "合成查核項目" in xml
    assert "符合" in xml
    assert "12.5" in xml
    assert len(image_blobs) == 1
    with Image.open(BytesIO(image_blobs[0])) as embedded:
        assert embedded.size == (80, 50)
        embedded_pixels = embedded.convert("RGB").tobytes()
    with Image.open(BytesIO(photo)) as original:
        assert embedded_pixels == original.convert("RGB").tobytes()
    db_session.expire_all()
    report = db_session.get(Report, UUID(data["report_id"]))
    attempt = db_session.get(ReportGenerationAttempt, UUID(data["attempt_id"]))
    snapshot = db_session.get(ReportSnapshot, report.snapshot_id)
    assert attempt.snapshot_id == report.snapshot_id
    assert snapshot.snapshot_sha256 == data["snapshot_sha256"]
    snapshot_digests = {
        item_photo["office_sha256"]
        for item in snapshot.data_snapshot_json["inspection_items"]
        for item_photo in item["photos"]
    }
    assert sha256(photo).hexdigest() in snapshot_digests
    docx_sha256 = sha256(docx_response.content).hexdigest()
    pdf_sha256 = sha256(pdf_response.content).hexdigest()
    assert report.preview_docx_sha256 == docx_sha256
    assert report.preview_pdf_sha256 == pdf_sha256
    assert report.preview_docx_byte_size == len(docx_response.content)
    assert report.preview_pdf_byte_size == len(pdf_response.content)


@pytest.mark.parametrize(
    ("reason", "code", "advice"),
    [
        ("conversion", "PDF_CONVERSION_FAILED", "可以再試一次"),
        ("timeout", "PDF_CONVERSION_TIMEOUT", "請減少照片"),
    ],
)
def test_pdf_conversion_failure_commits_failed_attempt_and_audit(
    db_session, make_client, monkeypatch, tmp_path: Path, reason, code, advice
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENPDF")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)

    def fail_conversion(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        raise PdfConversionError(reason)

    monkeypatch.setattr(
        generation,
        "render_report",
        lambda *args, **kwargs: b"docx",
    )
    monkeypatch.setattr(generation, "convert_docx_to_pdf", fail_conversion)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json()["error"] == {
        "code": "server.temporarily_unavailable",
        "details": {"code": code},
    }
    report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert attempt.status == "FAILED"
    # 之後回來看報告詳情，仍看得到原因與該怎麼做。
    detail = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{report.id}"
    ).json()
    assert advice in detail["last_attempt"]["advice"]
    assert (
        db_session.scalar(
            select(AuditLog.id).where(
                AuditLog.event_type == "report.generation_failed",
                AuditLog.entity_id == report.id,
            )
        )
        is not None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1
    assert report.preview_docx_storage_key is None
    assert report.preview_pdf_storage_key is None

    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    assert report.snapshot_id is None
    assert (
        count_unreported_completed_tasks(db_session, world["project"].id) == 1
    )


def test_view_model_failure_commits_failed_attempt_and_audit(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENVMFAIL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    view_model_calls = 0

    def fail_view_model(*args, **kwargs):
        nonlocal view_model_calls
        view_model_calls += 1
        raise generation.ReportGenerationError("GENERATION_FAILED")

    monkeypatch.setattr(generation, "build_report_view_model", fail_view_model)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert view_model_calls == 1
    assert response.json()["error"]["details"] == {"code": "GENERATION_FAILED"}
    report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.snapshot_id is None
    assert attempt.status == "FAILED"
    assert attempt.snapshot_id is None
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed",
            AuditLog.entity_id == report.id,
        )
    ).all()
    assert len(events) == 1
    assert events[0].after == {
        "attempt_id": str(attempt.id),
        "error_code": "GENERATION_FAILED",
    }
    assert (
        db_session.scalar(
            select(ReportSnapshot.id).where(
                ReportSnapshot.report_id == report.id
            )
        )
        is None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_snapshot_serialization_failure_commits_failed_attempt_and_audit(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENJSONFAIL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    original_builder = generation.build_report_view_model

    def unserializable_snapshot(*args, **kwargs):
        view_model = original_builder(*args, **kwargs)
        view_model["unexpected"] = object()
        return view_model

    monkeypatch.setattr(
        generation, "build_report_view_model", unserializable_snapshot
    )
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json()["error"]["details"] == {"code": "GENERATION_FAILED"}
    report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert attempt.status == "FAILED"
    assert attempt.snapshot_id is None
    assert report.snapshot_id is None
    assert (
        len(
            db_session.scalars(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.generation_failed",
                    AuditLog.entity_id == report.id,
                )
            ).all()
        )
        == 1
    )
    assert (
        db_session.scalar(
            select(ReportSnapshot.id).where(
                ReportSnapshot.report_id == report.id
            )
        )
        is None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_snapshot_check_failure_keeps_outer_session_usable(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENCHECKFAIL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)

    def violate_snapshot_check(session, flush_context, instances):
        for snapshot in session.new:
            if isinstance(snapshot, ReportSnapshot):
                snapshot.form_revision = 0

    event.listen(Session, "before_flush", violate_snapshot_check)
    try:
        response = client.post(
            f"/api/v1/projects/{world['project'].id}/reports:generate",
            json={"selections": _selections(world)},
        )
    finally:
        event.remove(Session, "before_flush", violate_snapshot_check)

    assert response.status_code == 503
    assert response.json()["error"]["details"] == {"code": "GENERATION_FAILED"}
    report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.snapshot_id is None
    assert attempt.status == "FAILED"
    assert attempt.snapshot_id is None
    assert (
        len(
            db_session.scalars(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.generation_failed",
                    AuditLog.entity_id == report.id,
                )
            ).all()
        )
        == 1
    )
    assert (
        db_session.scalar(
            select(ReportSnapshot.id).where(
                ReportSnapshot.report_id == report.id
            )
        )
        is None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_corrupt_photo_returns_problem_id_and_commits_audit(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENCORRUPT")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    storage = LocalStorage(storage_root)
    photo_key = world["variants"][0].storage_key
    storage.save(BytesIO(b"not an image"))
    world["variants"][0].sha256 = sha256(b"not an image").hexdigest()
    world["variants"][0].storage_key = next(
        key
        for key in storage.iter_keys()
        if key != world["variants"][1].storage_key
    )
    db_session.commit()
    storage.delete(photo_key)
    client = _make_client(make_client, db_session, user)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )

    assert response.status_code == 422
    assert response.json()["error"]["details"] == {
        "code": "PHOTO_UNAVAILABLE",
        "photo_ids": [str(world["overview"].id)],
        "photos": [
            {
                "id": str(world["overview"].id),
                "label": "合成查核項目：總覽照片",
            }
        ],
    }
    event_row = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed",
            AuditLog.entity_id != world["report"].id,
        )
    )
    assert event_row is not None
    assert event_row.after["photo_ids"] == [str(world["overview"].id)]
    failed_report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    assert failed_report.status == "DRAFT"
    assert failed_report.preview_docx_storage_key is None
    assert failed_report.preview_pdf_storage_key is None
    assert len(list(storage.iter_keys())) == 2


def test_storage_failure_cleans_generated_docx_and_commits_failure(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENSTORAGE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    original_save = LocalStorage.save
    calls = 0

    def fail_pdf(self, source):
        nonlocal calls
        calls += 1
        if calls == 3:
            raise OSError("synthetic storage failure")
        return original_save(self, source)

    monkeypatch.setattr(LocalStorage, "save", fail_pdf)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json()["error"]["details"] == {
        "code": "STORAGE_UNAVAILABLE"
    }
    failed_report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    assert failed_report.status == "DRAFT"
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == failed_report.id
        )
    )
    assert attempt.status == "FAILED"
    assert (
        db_session.scalar(
            select(AuditLog.id).where(
                AuditLog.event_type == "report.generation_failed",
                AuditLog.entity_id == failed_report.id,
            )
        )
        is not None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_pdf_save_and_artifact_delete_failure_still_commits_audit(
    db_session, make_client, monkeypatch, tmp_path: Path, caplog
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENCLEANFAIL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    original_save = LocalStorage.save
    saved_keys = []
    deleted_keys = []
    calls = 0

    def fail_pdf(self, source):
        nonlocal calls
        calls += 1
        if calls == 3:
            raise OSError("synthetic PDF save failure")
        key = original_save(self, source)
        saved_keys.append(key)
        return key

    def fail_delete(self, key):
        deleted_keys.append(key)
        raise OSError("synthetic artifact delete failure")

    monkeypatch.setattr(LocalStorage, "save", fail_pdf)
    monkeypatch.setattr(LocalStorage, "delete", fail_delete)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert calls == 3
    assert response.json()["error"]["details"] == {
        "code": "STORAGE_UNAVAILABLE"
    }
    report = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert attempt.status == "FAILED"
    assert (
        len(
            db_session.scalars(
                select(AuditLog.id).where(
                    AuditLog.event_type == "report.generation_failed",
                    AuditLog.entity_id == report.id,
                )
            ).all()
        )
        == 1
    )
    assert len(saved_keys) == 2
    assert set(LocalStorage(storage_root).iter_keys()) == set(saved_keys)
    orphan_key = saved_keys[-1]
    assert deleted_keys == [orphan_key]
    assert str(orphan_key) in caplog.text
    assert (storage_root / str(orphan_key)).is_file()
    assert report.preview_docx_storage_key is None
    assert report.preview_pdf_storage_key is None
    database_path = Path(str(db_session.get_bind().url.database))
    integrity = build_integrity_report(database_path, storage_root)
    assert str(orphan_key) in {
        item["key"] for item in integrity["orphans"]["files"]
    }


def test_builtin_template_storage_failure_returns_503_before_attempt(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENTEMPLATEIO")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)

    def fail_template_save(self, source):
        raise OSError("synthetic initial template storage failure")

    monkeypatch.setattr(LocalStorage, "save", fail_template_save)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json() == {
        "error": {
            "code": "server.temporarily_unavailable",
            "details": {"code": "STORAGE_UNAVAILABLE"},
        }
    }
    reports = db_session.scalars(
        select(Report).where(Report.project_id == world["project"].id)
    ).all()
    assert [report.id for report in reports] == [world["report"].id]
    assert (
        db_session.scalar(
            select(ReportGenerationAttempt.id).where(
                ReportGenerationAttempt.report_id == world["report"].id
            )
        )
        is None
    )
    assert (
        db_session.scalar(
            select(AuditLog.id).where(
                AuditLog.event_type == "report.generation_failed"
            )
        )
        is None
    )
    assert not db_session.scalars(
        select(ReportTemplate.id).where(ReportTemplate.is_builtin.is_(True))
    ).all()
    assert list(LocalStorage(storage_root).iter_keys()) == []


def test_audit_failure_leaves_running_attempt_for_lease_recovery(
    db_session, monkeypatch, tmp_path: Path
):
    """F1：RUNNING attempt 在檔案 I/O 前已提交；失敗紀錄是另一個交易。

    稽核寫入失敗時，失敗 attempt 與稽核事件仍一起回滾（不會只留一半），
    但已提交的 Report／attempt 維持 RUNNING，交由 lease 到期回收。
    """
    from fastapi.testclient import TestClient

    from app.main import create_app

    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENAUDIT")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    _, token = create_session(db_session, user)
    db_session.commit()

    def reject_audit(*args, **kwargs):
        raise RuntimeError("audit writer unavailable")

    monkeypatch.setattr(generation, "record_audit_event", reject_audit)
    client = TestClient(
        create_app(),
        base_url="https://testserver",
        raise_server_exceptions=False,
    )
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )
    assert response.status_code == 500
    assert response.json() == {"error": {"code": "server.internal_error"}}
    db_session.expire_all()
    stuck = db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )
    assert stuck.status == "GENERATING"
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == stuck.id
        )
    )
    assert attempt.status == "RUNNING"
    assert attempt.error_code is None
    assert attempt.lease_expires_at > attempt.started_at
    assert not db_session.scalars(
        select(AuditLog.id).where(
            AuditLog.event_type == "report.generation_failed"
        )
    ).all()
    # 只剩已提交的內建樣板；產製失敗沒有發布任何預覽檔。
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1
    assert stuck.preview_docx_storage_key is None


_PDF = b"%PDF-1.7\nsynthetic\n%%EOF"


def _new_report(db_session, world) -> Report:
    db_session.expire_all()
    return db_session.scalar(
        select(Report).where(
            Report.project_id == world["project"].id,
            Report.id != world["report"].id,
        )
    )


def test_other_writes_succeed_while_generation_converts_pdf(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """F1：轉 PDF 期間不得持有寫鎖，否則其他請求會 database is locked。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENLOCK")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    other_client = _make_client(make_client, db_session, user)
    # 0.5 秒逾時：若產製仍占著寫鎖，觀察者的寫入會很快失敗而不是等 5 秒。
    observer = create_engine(
        db_session.get_bind().url, connect_args={"timeout": 0.5}
    )
    monkeypatch.setattr(
        generation, "render_report", lambda view_model, **kw: b"docx"
    )
    seen: dict[str, Any] = {}

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        # 例外要吞下並記錄；直接 assert 會被產製流程當成失敗而掩蓋原因。
        try:
            with Session(observer) as other:
                other.execute(
                    update(Project)
                    .where(Project.id == world["project"].id)
                    .values(updated_at=Project.updated_at)
                )
                other.commit()
                seen["wrote"] = True
                report = other.scalar(
                    select(Report).where(
                        Report.project_id == world["project"].id,
                        Report.id != world["report"].id,
                    )
                )
                assert report is not None
                attempt = other.scalar(
                    select(ReportGenerationAttempt).where(
                        ReportGenerationAttempt.report_id == report.id
                    )
                )
                assert attempt is not None
                seen["states"] = (
                    report.status,
                    attempt.status,
                    attempt.snapshot_id is not None,
                )
            # 每個已認證請求都會寫 last_seen_at，是實際被卡住的寫入。
            seen["me"] = other_client.get("/api/v1/auth/me").status_code
        except Exception as exc:
            seen["error"] = repr(exc)
        return _PDF

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    try:
        response = client.post(
            f"/api/v1/projects/{world['project'].id}/reports:generate",
            json={"selections": _selections(world)},
        )
    finally:
        observer.dispose()

    assert response.status_code == 201, response.text
    assert seen == {
        "wrote": True,
        # RUNNING attempt 與快照在檔案 I/O 之前已提交。
        "states": ("GENERATING", "RUNNING", True),
        "me": 200,
    }
    report = _new_report(db_session, world)
    assert report.status == "PENDING_ISSUE"
    # 提交後清理佇列已放掉：預覽檔必須留在 Storage。
    stored = set(LocalStorage(storage_root).iter_keys())
    assert {
        UUID(report.preview_docx_storage_key),
        UUID(report.preview_pdf_storage_key),
    } <= stored


def test_unexpected_renderer_error_records_failed_attempt_and_audit(
    db_session, make_client, monkeypatch, tmp_path: Path, caplog
):
    """F2：renderer 的非預期例外也要留下失敗紀錄，且不洩漏例外內文。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENUNEXPECTED")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)

    def explode(view_model, **kwargs):
        raise ValueError("private-source-text")

    monkeypatch.setattr(generation, "render_report", explode)
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json()["error"]["details"] == {"code": "GENERATION_FAILED"}
    report = _new_report(db_session, world)
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.preview_stale is True
    assert attempt.status == "FAILED"
    assert attempt.error_code == "GENERATION_FAILED"
    assert attempt.snapshot_id is not None
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed",
            AuditLog.entity_id == report.id,
        )
    ).all()
    assert [event.after["error_code"] for event in events] == [
        "GENERATION_FAILED"
    ]
    assert "private-source-text" not in caplog.text
    assert "ValueError" in caplog.text
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_xml_illegal_characters_in_source_text_are_stripped(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """F2：資料庫可存 \\x0b／\\x0c，輸出 DOCX 前須清掉，產製不可失敗。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENCONTROL")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    world["result"].comment = "前段\x0b後段\x0c結尾"
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )

    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 201, response.text
    docx = client.get(response.json()["downloads"]["docx"]).content
    with ZipFile(BytesIO(docx)) as archive:
        xml = archive.read("word/document.xml").decode("utf-8")
    assert "前段後段結尾" in xml
    db_session.expire_all()
    # 來源紀錄不改：清理只發生在輸出。
    assert world["result"].comment == "前段\x0b後段\x0c結尾"


def test_failure_after_files_saved_deletes_them_and_records_failure(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """F1：完成預覽的短交易失敗時，兩個已存檔案要清掉並留失敗紀錄。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENCOMPLETE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)

    def stale(*args, **kwargs):
        raise generation.ReportStateError("STALE_PREVIEW")

    monkeypatch.setattr(generation, "complete_preview", stale)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 503
    assert response.json()["error"]["details"] == {"code": "GENERATION_FAILED"}
    report = _new_report(db_session, world)
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.preview_docx_storage_key is None
    assert attempt.status == "FAILED"
    assert (
        db_session.scalar(
            select(AuditLog.id).where(
                AuditLog.event_type == "report.generation_failed",
                AuditLog.entity_id == report.id,
            )
        )
        is not None
    )
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_generation_limits_reject_with_429_and_release_slots(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """F3：同一使用者與全站各有並行上限；被擋的請求不建立草稿。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENBUSY")
    user.is_admin = True
    second_user = create_root_user_with_company(db_session, "R2GENBUSY2")
    second_user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    same_user = _make_client(make_client, db_session, user)
    other_user = _make_client(make_client, db_session, second_user)
    monkeypatch.setattr(limits, "MAX_CONCURRENT_GENERATIONS", 1)
    monkeypatch.setattr(
        generation, "render_report", lambda view_model, **kw: b"docx"
    )
    url = f"/api/v1/projects/{world['project'].id}/reports:generate"
    body = {"selections": _selections(world)}
    blocked: dict[str, Any] = {}

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        try:
            blocked["user"] = same_user.post(url, json=body)
            blocked["server"] = other_user.post(url, json=body)
        except Exception as exc:
            blocked["error"] = repr(exc)
        return _PDF

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    first = client.post(url, json=body)

    assert first.status_code == 201, first.text
    assert "error" not in blocked
    for scope in ("user", "server"):
        rejected = blocked[scope]
        assert rejected.status_code == 429
        assert rejected.json() == {
            "error": {
                "code": "report.generation_busy",
                "details": {"code": "GENERATION_BUSY", "scope": scope},
            }
        }
        assert rejected.headers["retry-after"] == str(
            limits.RETRY_AFTER_SECONDS
        )
    db_session.expire_all()
    # 兩個被擋的請求沒有留下 Report；只有範例報告與成功的那一份。
    assert (
        len(
            db_session.scalars(
                select(Report).where(Report.project_id == world["project"].id)
            ).all()
        )
        == 2
    )
    # 名額已歸還：成功後同一使用者可再產製一次。
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )
    assert client.post(url, json=body).status_code == 201

    # 失敗路徑同樣歸還名額。
    def boom(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        raise PdfConversionError("conversion")

    monkeypatch.setattr(generation, "convert_docx_to_pdf", boom)
    assert client.post(url, json=body).status_code == 503
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        _preview_pdf,
    )
    assert client.post(url, json=body).status_code == 201


def test_generate_rejects_oversized_selection_list(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """F3：selections 超過上限時在驗證層回 422，不碰資料庫。"""
    from app.api.v1.report_generation import MAX_SELECTIONS

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    user = create_root_user_with_company(db_session, "R2GENBIG")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    entry = _selections(world)[0]

    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": [entry] * (MAX_SELECTIONS + 1)},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "request.validation_failed"
    assert response.json()["error"]["fields"] == [
        {"path": "/selections", "code": "field.too_long"}
    ]
    db_session.expire_all()
    assert db_session.scalars(
        select(Report.id).where(Report.project_id == world["project"].id)
    ).all() == [world["report"].id]


def _stuck_report(db_session, storage_root: Path, world, user, *, lease):
    """模擬程序中斷後留下的 GENERATING 報告與 RUNNING attempt。"""
    version = generation._demo_template(
        db_session, LocalStorage(storage_root), user.id
    )
    report = create_draft(
        db_session,
        project_id=world["project"].id,
        template_version_id=version.id,
        actor_id=user.id,
    )
    now = utc_now()
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key=str(uuid4()),
        snapshot_id=None,
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now - timedelta(minutes=30),
        finished_at=None,
        error_code=None,
        lease_expires_at=now + lease,
        worker_heartbeat_at=now - timedelta(minutes=30),
        created_by=user.id,
        updated_by=user.id,
    )
    db_session.add(attempt)
    db_session.flush()
    start_preview(report, attempt)
    db_session.commit()
    return report.id, attempt.id


def _lease_events(db_session, report_id) -> list[dict]:
    """回傳該報告 `report.generation_failed` 稽核事件的 after 內容。"""
    db_session.expire_all()
    rows = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.generation_failed",
            AuditLog.entity_id == report_id,
        )
    )
    return [row.after or {} for row in rows]


def test_stale_running_attempt_is_expired_on_next_generate(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """過 lease 的 RUNNING 在下次產製時回收（回起始狀態、留稽核），且冪等。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENSTALE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    stuck_id, attempt_id = _stuck_report(
        db_session,
        storage_root,
        world,
        user,
        lease=timedelta(minutes=-1),
    )
    client = _make_client(make_client, db_session, user)
    url = f"/api/v1/projects/{world['project'].id}/reports:generate"
    body = {"selections": _selections(world)}

    first = client.post(url, json=body)
    second = client.post(url, json=body)

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    db_session.expire_all()
    stuck = db_session.get(Report, stuck_id)
    attempt = db_session.get(ReportGenerationAttempt, attempt_id)
    assert stuck.status == "DRAFT"
    assert stuck.preview_stale is True
    assert attempt.status == "FAILED"
    assert attempt.error_code == "LEASE_EXPIRED"
    assert attempt.finished_at is not None
    events = _lease_events(db_session, stuck_id)
    # 第二次產製不會重複回收：只有一筆稽核。
    assert [event["error_code"] for event in events] == ["LEASE_EXPIRED"]
    assert events[0]["attempt_id"] == str(attempt_id)
    assert (
        db_session.get(Report, UUID(first.json()["report_id"])).status
        == "PENDING_ISSUE"
    )


def test_unexpired_running_attempt_is_left_alone(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    _install_output_stubs(monkeypatch)
    user = create_root_user_with_company(db_session, "R2GENFRESH")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    stuck_id, attempt_id = _stuck_report(
        db_session,
        storage_root,
        world,
        user,
        lease=timedelta(minutes=5),
    )
    client = _make_client(make_client, db_session, user)

    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world)},
    )

    assert response.status_code == 201, response.text
    db_session.expire_all()
    assert db_session.get(Report, stuck_id).status == "GENERATING"
    assert db_session.get(ReportGenerationAttempt, attempt_id).status == (
        "RUNNING"
    )
    assert _lease_events(db_session, stuck_id) == []


def test_preview_read_expires_stale_attempt(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENREADSTALE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    stale_id, stale_attempt_id = _stuck_report(
        db_session, storage_root, world, user, lease=timedelta(minutes=-1)
    )
    client = _make_client(make_client, db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/{stale_id}"
        "/preview.docx"
    )

    first = client.get(url)
    second = client.get(url)

    # 沒有預覽可下載，但卡死的產製已被回收且 404 沒有把回收回滾。
    assert first.status_code == second.status_code == 404
    db_session.expire_all()
    assert db_session.get(Report, stale_id).status == "DRAFT"
    assert db_session.get(
        ReportGenerationAttempt, stale_attempt_id
    ).status == ("FAILED")
    assert len(_lease_events(db_session, stale_id)) == 1


def test_source_change_during_conversion_rejects_stale_output(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """RPT-R12：轉檔期間來源被改，提交時要重算修訂並拒絕過期產物。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENSRC")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    observer = create_engine(
        db_session.get_bind().url, connect_args={"timeout": 0.5}
    )
    monkeypatch.setattr(
        generation, "render_report", lambda view_model, **kw: b"docx"
    )
    result_type = type(world["result"])
    result_id = world["result"].id
    changed: dict[str, Any] = {}

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        try:
            with Session(observer) as other:
                row = other.get(result_type, result_id)
                assert row is not None
                row.comment = "轉檔期間更新"
                other.commit()
                changed["ok"] = True
        except Exception as exc:
            changed["error"] = repr(exc)
        return _PDF

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    try:
        response = client.post(
            f"/api/v1/projects/{world['project'].id}/reports:generate",
            json={"selections": _selections(world)},
        )
    finally:
        observer.dispose()

    assert changed == {"ok": True}
    assert response.status_code == 409
    assert response.json() == {
        "error": {
            "code": "report.source_changed",
            "details": {"code": "SOURCE_CHANGED"},
        }
    }
    report = _new_report(db_session, world)
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert report.status == "DRAFT"
    assert report.preview_stale is True
    assert report.preview_docx_storage_key is None
    assert attempt.status == "FAILED"
    assert attempt.error_code == "SOURCE_CHANGED"
    assert [e["error_code"] for e in _lease_events(db_session, report.id)] == [
        "SOURCE_CHANGED"
    ]
    # 過期產物已刪除，只剩內建樣板。
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_late_worker_cannot_overwrite_recovered_attempt(
    db_session, make_client, monkeypatch, tmp_path: Path
):
    """RPT-AC23：lease 被回收後，晚到的 worker 不能把 attempt 寫成成功。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENLATE")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    db_session.commit()
    client = _make_client(make_client, db_session, user)
    other_client = _make_client(make_client, db_session, user)
    observer = create_engine(
        db_session.get_bind().url, connect_args={"timeout": 0.5}
    )
    monkeypatch.setattr(
        generation, "render_report", lambda view_model, **kw: b"docx"
    )
    seen: dict[str, Any] = {}

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        # worker 已載入並開始轉檔；此時 lease 到期，另一個請求讀預覽而回收。
        try:
            with Session(observer) as other:
                report = other.scalar(
                    select(Report).where(
                        Report.project_id == world["project"].id,
                        Report.id != world["report"].id,
                    )
                )
                assert report is not None
                attempt = other.scalar(
                    select(ReportGenerationAttempt).where(
                        ReportGenerationAttempt.report_id == report.id
                    )
                )
                assert attempt is not None
                attempt.lease_expires_at = utc_now() - timedelta(minutes=1)
                other.commit()
                seen["report_id"] = report.id
            seen["read"] = other_client.get(
                f"/api/v1/projects/{world['project'].id}/reports/"
                f"{seen['report_id']}/preview.docx"
            ).status_code
        except Exception as exc:
            seen["error"] = repr(exc)
        return _PDF

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    try:
        response = client.post(
            f"/api/v1/projects/{world['project'].id}/reports:generate",
            json={"selections": _selections(world)},
        )
    finally:
        observer.dispose()

    assert seen["read"] == 404, seen
    assert response.status_code == 409
    assert response.json() == {
        "error": {
            "code": "report.attempt_superseded",
            "details": {"code": "ATTEMPT_SUPERSEDED"},
        }
    }
    db_session.expire_all()
    report = db_session.get(Report, seen["report_id"])
    attempt = db_session.scalar(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == report.id
        )
    )
    assert attempt.status == "FAILED"
    assert attempt.error_code == "LEASE_EXPIRED"
    assert report.status == "DRAFT"
    assert report.preview_docx_storage_key is None
    # 只有回收留下的一筆稽核；晚到的 worker 不補寫失敗紀錄。
    assert [e["error_code"] for e in _lease_events(db_session, report.id)] == [
        "LEASE_EXPIRED"
    ]
    assert len(list(LocalStorage(storage_root).iter_keys())) == 1


def test_attempt_claim_is_won_by_exactly_one_side(
    db_session, monkeypatch, tmp_path: Path
):
    """RPT-AC23：完成、失敗與回收共用同一個條件式搶占，輸家拿到 False。"""
    storage_root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(storage_root))
    user = create_root_user_with_company(db_session, "R2GENCLAIM")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    _, attempt_id = _stuck_report(
        db_session, storage_root, world, user, lease=timedelta(minutes=5)
    )
    claim = generation._claim_running_attempt

    # 未過 lease：回收程序（帶 expired_before）搶不到，worker 搶得到。
    assert claim(db_session, attempt_id, expired_before=utc_now()) is False
    assert claim(db_session, attempt_id) is True
    db_session.rollback()

    # 回收程序先把 attempt 結案：晚到的 worker 之後搶不到。
    db_session.execute(
        update(ReportGenerationAttempt)
        .where(ReportGenerationAttempt.id == attempt_id)
        .values(status="FAILED", finished_at=utc_now())
    )
    db_session.commit()
    assert claim(db_session, attempt_id) is False
    assert claim(db_session, attempt_id, expired_before=utc_now()) is False
