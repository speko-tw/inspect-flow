"""R3 報告清單與詳情 API 驗收。"""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from app.api.v1 import report_generation as generation_api
from app.auth.dependencies import get_db
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.clock import utc_now
from app.main import create_app
from app.models import (
    AuditLog,
    ProjectMember,
    Report,
    ReportGenerationAttempt,
    ReportSelection,
    ReportSnapshot,
    User,
)
from app.services import report_generation as generation
from app.services.report_pdf import PdfConversionError
from app.services.report_selection import (
    current_source_revision_hashes,
    load_source_tree,
    save_report_selections,
)
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    create_draft,
    issue_verified_report,
)
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.report_snapshots import snapshot_payload
from tests.services.test_report_selection import _world


def _client(db_session, user):
    app = create_app()

    def override_db():
        return db_session

    def override_user() -> User:
        return user

    app.dependency_overrides[get_db] = override_db

    client = TestClient(app, base_url="https://testserver")
    _, token = create_session(db_session, user)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _project_member(db_session, project, actor, *, role):
    """以固定角色加入成員並回傳該人員的客戶端。"""
    member = ProjectMember(
        project_id=project.id,
        user_id=actor.id,
        created_by=actor.id,
        updated_by=actor.id,
        role=role,
    )
    db_session.add(member)
    db_session.flush()
    return _client(db_session, actor)


def test_report_list_and_detail_return_report_state(db_session):
    user = create_root_user_with_company(db_session, "R3RECORDS")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)

    listed = client.get(f"/api/v1/projects/{world['project'].id}/reports")
    assert listed.status_code == 200, listed.text
    assert len(listed.json()["items"]) == 1
    item = listed.json()["items"][0]
    assert item["id"] == str(world["report"].id)
    assert item["status"] == "DRAFT"
    assert item["document_number"] == world["report"].document_number
    assert item["revision_label"] == "A"
    assert item["last_attempt"] is None

    invalid_limit = client.get(
        f"/api/v1/projects/{world['project'].id}/reports?limit=0"
    )
    assert invalid_limit.status_code == 422
    assert invalid_limit.json()["error"] == {
        "code": "request.validation_failed",
        "details": ["limit 須為 1～200。"],
    }
    invalid_cursor = client.get(
        f"/api/v1/projects/{world['project'].id}/reports?cursor=invalid"
    )
    assert invalid_cursor.status_code == 422

    detail = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    assert detail.status_code == 200, detail.text
    payload = detail.json()
    assert payload["form_revision"] == world["report"].form_revision
    assert payload["text_fields"] == {}
    assert payload["preview_stale"] is False
    assert payload["defaults"]["header.project.name"] == world["project"].name
    assert payload["selections"] == []
    assert payload["downloads"] == {"docx": None, "pdf": None}
    preview_url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/preview"
    )
    assert client.get(f"{preview_url}.docx").status_code == 404
    assert client.get(f"{preview_url}.pdf").status_code == 404

    openapi = create_app().openapi()
    paths = openapi["paths"]
    assert paths["/api/v1/projects/{project_id}/reports"]["get"]["responses"][
        "200"
    ]["content"]["application/json"]["schema"]["$ref"].endswith(
        "ReportListResponse"
    )
    assert paths["/api/v1/projects/{project_id}/reports/{report_id}"]["get"][
        "responses"
    ]["200"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "ReportDetailResponse"
    )


def test_report_list_batches_stale_checks_and_keeps_selection_hashes(
    db_session,
):
    user = create_root_user_with_company(db_session, "R3BATCH")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    reports = [world["report"]]
    for _ in range(9):
        reports.append(
            create_draft(
                db_session,
                project_id=world["project"].id,
                template_version_id=world["report"].template_version_id,
                actor_id=user.id,
            )
        )
    for index, report in enumerate(reports):
        selections = [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": world["point"].id,
                "selected": index % 2 == 0,
            },
            {
                "selection_type": "result",
                "source_record_id": world["result"].id,
                "selected": index % 6 == 0,
            },
            {
                "selection_type": "measurement",
                "source_record_id": world["measurement"].id,
                "selected": index % 6 == 0,
            },
        ]
        if index % 2:
            selections = [selections[0], *reversed(selections[1:])]
        save_report_selections(db_session, report.id, user.id, selections)
        expected_hash = load_source_tree(
            db_session, world["project"].id, report_id=report.id
        ).revision_hash
        snapshot = ReportSnapshot(
            report_id=report.id,
            form_revision=report.form_revision,
            source_revision_hash=expected_hash,
            data_snapshot_json=snapshot_payload(),
            snapshot_sha256=f"{index + 1:064x}",
            created_by=user.id,
            updated_by=user.id,
        )
        db_session.add(snapshot)
        db_session.flush()
        report.snapshot_id = snapshot.id
        report.status = "PENDING_ISSUE"
        report.preview_stale = False
        report.preview_docx_storage_key = f"preview/{index}.docx"
        report.preview_pdf_storage_key = f"preview/{index}.pdf"
    db_session.commit()

    report_ids = [report.id for report in reports]
    batched_hashes = current_source_revision_hashes(
        db_session, world["project"].id, report_ids
    )
    assert len(set(batched_hashes.values())) > 1
    for report in reports:
        assert (
            batched_hashes[report.id]
            == load_source_tree(
                db_session, world["project"].id, report_id=report.id
            ).revision_hash
        )

    client = _client(db_session, user)
    base = f"/api/v1/projects/{world['project'].id}/reports"
    client.get(f"{base}?limit=1")
    client.get(f"{base}?limit=5")
    engine = db_session.get_bind()
    query_count = 0

    def count_selects(
        _conn, _cursor, statement, _parameters, _context, _executemany
    ):
        nonlocal query_count
        if statement.lstrip().upper().startswith("SELECT"):
            query_count += 1

    event.listen(engine, "before_cursor_execute", count_selects)
    try:
        counts = []
        for limit in (1, 5, 10):
            query_count = 0
            response = client.get(f"{base}?limit={limit}")
            assert response.status_code == 200, response.text
            assert len(response.json()["items"]) == limit
            counts.append(query_count)
    finally:
        event.remove(engine, "before_cursor_execute", count_selects)
    assert counts[0] > 0
    assert counts == [counts[0]] * 3

    changed_selection = db_session.scalar(
        select(ReportSelection).where(
            ReportSelection.report_id == reports[1].id,
            ReportSelection.selection_type == "inspection_point",
        )
    )
    assert changed_selection is not None
    changed_selection.selected = not changed_selection.selected
    db_session.commit()
    response = client.get(f"{base}?limit=10")
    assert response.status_code == 200, response.text
    statuses = {
        item["id"]: item["status"] for item in response.json()["items"]
    }
    assert statuses[str(reports[1].id)] == "EXPIRED"
    assert all(
        statuses[str(report.id)] == "PENDING_ISSUE"
        for report in [reports[0], *reports[2:]]
    )

    world["result"].comment = "共用來源異動"
    db_session.commit()
    response = client.get(f"{base}?limit=10")
    assert response.status_code == 200, response.text
    # #1145：共用來源異動只讓「有勾選該項次」的報告過期。
    statuses = {
        item["id"]: item["status"] for item in response.json()["items"]
    }
    for index, report in enumerate(reports):
        expected = "EXPIRED" if index % 2 == 0 else "PENDING_ISSUE"
        if index == 1:
            # 這份稍早被改過勾選，已是過期。
            expected = "EXPIRED"
        assert statuses[str(report.id)] == expected, index


def test_report_list_and_detail_enforce_project_access(db_session):
    owner = create_root_user_with_company(db_session, "R3OWNER")
    make_system_admin(owner)
    db_session.flush()
    world = _world(db_session, owner)
    outsider = create_root_user_with_company(db_session, "R3OUTSIDER")
    db_session.flush()
    client = _client(db_session, outsider)

    listed = client.get(f"/api/v1/projects/{world['project'].id}/reports")
    detail = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    assert listed.status_code == 403
    assert detail.status_code == 403


def test_report_endpoints_require_member_and_edit_permission(
    db_session, monkeypatch
):
    owner = create_root_user_with_company(db_session, "R3AUTHOWNER")
    make_system_admin(owner)
    db_session.flush()
    world = _world(db_session, owner)
    editor = create_root_user_with_company(db_session, "R3AUTHEDITOR")
    viewer = create_root_user_with_company(db_session, "R3AUTHVIEWER")
    inspector = create_root_user_with_company(db_session, "R3AUTHINSPECTOR")
    db_session.flush()
    # 報告：專案工程師以上可建立、修改與產生（report.generate）；
    # 查核人員可讀紀錄（report.read_history）；查閱人員只讀已核發報告。
    editor_client = _project_member(
        db_session, world["project"], editor, role="engineer"
    )
    denied_client = _project_member(
        db_session, world["project"], viewer, role="viewer"
    )
    reader_client = _project_member(
        db_session, world["project"], inspector, role="inspector"
    )
    outsider = create_root_user_with_company(db_session, "R3AUTHOUTSIDER")
    db_session.flush()
    outsider_client = _client(db_session, outsider)
    monkeypatch.setattr(
        "app.api.v1.report_generation.regenerate_report",
        lambda *args, **kwargs: {
            "report_id": world["report"].id,
            "attempt_id": world["report"].id,
            "status": "PENDING_ISSUE",
            "snapshot_sha256": "a" * 64,
            "source_revision_hash": "b" * 64,
            "downloads": {"docx": "preview.docx", "pdf": "preview.pdf"},
        },
    )
    base = f"/api/v1/projects/{world['project'].id}/reports"
    report_url = f"{base}/{world['report'].id}"
    operations = [
        ("get", base, None),
        ("get", report_url, None),
        (
            "post",
            base,
            {"template_version_id": str(world["report"].template_version_id)},
        ),
        (
            "patch",
            f"{report_url}/form",
            {
                "name": "Auth",
                "text_fields": {},
                "expected_form_revision": world["report"].form_revision,
            },
        ),
        (
            "patch",
            f"{report_url}/document-number",
            {"document_number": "AUTH-1"},
        ),
        ("post", f"{report_url}:generate", None),
    ]

    def call(client, method, url, body):
        request = getattr(client, method)
        return request(url) if method == "get" else request(url, json=body)

    for method, url, body in operations:
        response = call(editor_client, method, url, body)
        assert response.status_code in {200, 201}, (
            f"{method.upper()} {url}: {response.text}"
        )
        expected = 200 if method == "get" and url == base else 403
        denied = call(denied_client, method, url, body)
        assert denied.status_code == expected
        if expected == 200:
            assert denied.json()["items"] == []
        assert call(outsider_client, method, url, body).status_code == 403
        reader_response = call(reader_client, method, url, body)
        # 查核人員讀得到紀錄，但不能建立、修改或產生。
        assert reader_response.status_code == (200 if method == "get" else 403)

    invalid_bodies = [
        ("post", base, {}),
        ("patch", f"{report_url}/form", {"unexpected": True}),
    ]
    for unauthorized_client in (denied_client, reader_client, outsider_client):
        for method, url, body in invalid_bodies:
            response = getattr(unauthorized_client, method)(url, json=body)
            assert response.status_code == 403, response.text


def test_report_detail_hides_cross_project_and_unknown_reports(db_session):
    user = create_root_user_with_company(db_session, "R3MISSING")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)

    response = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/"
        "00000000-0000-0000-0000-000000000001"
    )
    assert response.status_code == 404


def test_report_detail_marks_stale_preview(db_session):
    user = create_root_user_with_company(db_session, "R3STALE")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    world["report"].preview_stale = True
    world["report"].preview_docx_storage_key = "preview.docx"
    db_session.flush()
    client = _client(db_session, user)

    response = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "EXPIRED"
    assert response.json()["preview_stale"] is True
    assert response.json()["downloads"]["docx"] is not None
    assert response.json()["downloads"]["pdf"] is None
    assert (
        client.get(
            f"/api/v1/projects/{world['project'].id}/reports/"
            f"{world['report'].id}/preview.pdf"
        ).status_code
        == 404
    )


def test_create_draft_defaults_number_and_conflict_is_field_scoped(db_session):
    user = create_root_user_with_company(db_session, "R3CREATE")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    body = {"template_version_id": str(world["report"].template_version_id)}

    created = client.post(
        f"/api/v1/projects/{world['project'].id}/reports", json=body
    )
    assert created.status_code == 201, created.text
    assert created.json()["document_number"] == "RPT-000002"

    conflict = client.post(
        f"/api/v1/projects/{world['project'].id}/reports",
        json={**body, "document_number": world["report"].document_number},
    )
    assert conflict.status_code == 409
    assert (
        conflict.json()["error"]["code"] == "report.document_number_conflict"
    )
    assert conflict.json()["error"]["details"]["path"] == "document_number"

    blank_number = client.post(
        f"/api/v1/projects/{world['project'].id}/reports",
        json={**body, "document_number": " "},
    )
    assert blank_number.status_code == 422
    assert blank_number.json()["error"]["fields"][0]["path"] == (
        "/document_number"
    )

    missing_template = client.post(
        f"/api/v1/projects/{world['project'].id}/reports",
        json={"template_version_id": str(uuid4())},
    )
    assert missing_template.status_code == 422
    template_error = missing_template.json()["error"]["fields"][0]
    assert template_error["path"] == "/template_version_id"
    assert template_error["code"] == "TEMPLATE_NOT_ACTIVE"


def test_form_update_audits_text_and_rejects_source_fields(db_session):
    user = create_root_user_with_company(db_session, "R3FORM")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/form"
    )

    updated = client.patch(
        url,
        json={
            "expected_form_revision": world["report"].form_revision,
            "name": "本次報告",
            "text_fields": {"header.project.name": "報告工程"},
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["form_revision"] == 2
    event = db_session.scalar(
        select(AuditLog).where(AuditLog.event_type == "report.form_updated")
    )
    assert event is not None
    assert event.after["name"] == "本次報告"

    rejected = client.patch(
        url,
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {"form.measurement.value": "不可改"},
        },
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"] == {
        "code": "request.validation_failed",
        "details": ["查核結果、實測值與照片不可透過報告文字欄位修改。"],
        "fields": [{"path": "/text_fields", "code": "field.invalid"}],
    }

    invalid_namespace = client.patch(
        url,
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {"unsupported.field": "不可改"},
        },
    )
    assert invalid_namespace.status_code == 422
    assert invalid_namespace.json()["error"] == {
        "code": "request.validation_failed",
        "details": [
            "文字覆寫欄位須是報告可編輯的欄位"
            "（header、form、cover 或 application 區段）。"
        ],
        "fields": [{"path": "/text_fields", "code": "field.invalid"}],
    }


def _form_audit_count(db_session) -> int:
    return len(
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "report.form_updated"
            )
        ).all()
    )


def test_form_update_without_change_returns_current_revision(db_session):
    """空表單首次儲存與原樣重送都不該 500，也不留稽核與版次。"""
    user = create_root_user_with_company(db_session, "R3SAME")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/form"
    )
    revision = world["report"].form_revision

    empty = client.patch(
        url,
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {},
        },
    )
    assert empty.status_code == 200, empty.text
    assert empty.json() == {"form_revision": revision}
    assert _form_audit_count(db_session) == 0

    body = {
        "name": "本次報告",
        "text_fields": {"header.project.name": "報告工程"},
    }
    body["expected_form_revision"] = revision
    first = client.patch(url, json=body)
    assert first.status_code == 200, first.text
    assert first.json() == {"form_revision": revision + 1}
    assert _form_audit_count(db_session) == 1

    body["expected_form_revision"] = revision + 1
    resend = client.patch(url, json=body)
    assert resend.status_code == 200, resend.text
    assert resend.json() == {"form_revision": revision + 1}
    assert _form_audit_count(db_session) == 1


def test_form_update_without_change_still_rejects_locked_report(db_session):
    """內容沒變也不能繞過狀態限制：產製中等不可編輯狀態仍回 409。"""
    user = create_root_user_with_company(db_session, "R3LOCK")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    world["report"].status = "GENERATING"
    db_session.flush()
    client = _client(db_session, user)

    response = client.patch(
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/form",
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {},
        },
    )

    assert response.status_code == 409, response.text


def test_report_defaults_can_be_sent_back_as_text_fields(db_session):
    """defaults 的鍵都在可編輯欄位目錄內，原樣回送 PATCH form 要成功。"""
    from app.services.report_selection import EDITABLE_TEXT_KEYS

    user = create_root_user_with_company(db_session, "R3DEFAULTS")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    base = (
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )

    defaults = client.get(base).json()["defaults"]
    assert set(defaults) <= EDITABLE_TEXT_KEYS
    sent = {key: value or "" for key, value in defaults.items()}
    saved = client.patch(
        f"{base}/form",
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": sent,
        },
    )

    assert saved.status_code == 200, saved.text
    assert client.get(base).json()["text_fields"] == sent


def test_form_update_rejects_unbounded_text_fields(db_session):
    """鍵須在欄位目錄內，且鍵數與值長有上限，超過回 422。"""
    from app.services.report_selection import (
        MAX_TEXT_OVERRIDE_KEYS,
        MAX_TEXT_OVERRIDE_VALUE_LENGTH,
    )

    user = create_root_user_with_company(db_session, "R3LIMIT")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/form"
    )
    revision = world["report"].form_revision

    cases = [
        {"header.project.name": "x" * (MAX_TEXT_OVERRIDE_VALUE_LENGTH + 1)},
        {"header.not_in_catalog": "x"},
        {"header.project.name" + "x" * 500: "x"},
        {f"header.k{i}": "x" for i in range(MAX_TEXT_OVERRIDE_KEYS + 1)},
    ]
    for text_fields in cases:
        response = client.patch(
            url,
            json={
                "expected_form_revision": world["report"].form_revision,
                "text_fields": text_fields,
            },
        )
        assert response.status_code == 422, response.text
        assert response.json()["error"]["fields"] == [
            {"path": "/text_fields", "code": "field.invalid"}
        ]

    at_limit = client.patch(
        url,
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {
                "header.project.name": "x" * MAX_TEXT_OVERRIDE_VALUE_LENGTH
            },
        },
    )
    assert at_limit.status_code == 200, at_limit.text
    assert at_limit.json() == {"form_revision": revision + 1}
    assert _form_audit_count(db_session) == 1


def test_regenerate_keeps_report_and_form_revision(
    db_session, monkeypatch, tmp_path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"synthetic-template",
    )
    monkeypatch.setattr(
        generation,
        "render_report",
        lambda *args, **kwargs: b"synthetic-docx",
    )

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        return b"%PDF-1.7\nsynthetic\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    user = create_root_user_with_company(db_session, "R3REGEN")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    save_report_selections(
        db_session,
        world["report"].id,
        user.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": world["point"].id,
                "selected": True,
            },
            {
                "selection_type": "result",
                "source_record_id": world["result"].id,
                "selected": True,
            },
        ],
    )
    db_session.commit()
    client = _client(db_session, user)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}:generate"
    )
    assert response.status_code == 200, response.text
    assert response.json()["report_id"] == str(world["report"].id)
    assert world["report"].form_revision == 2
    assert world["report"].status == "PENDING_ISSUE"
    base = (
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    detail = client.get(base)
    assert detail.status_code == 200, detail.text
    assert detail.json()["downloads"]["docx"]
    assert detail.json()["downloads"]["pdf"]
    assert client.get(f"{base}/preview.docx").status_code == 200
    assert client.get(f"{base}/preview.pdf").status_code == 200

    world["result"].comment = "來源異動後必須使預覽過期"
    db_session.commit()
    stale = client.get(base)
    assert stale.status_code == 200, stale.text
    assert stale.json()["status"] == "EXPIRED"
    assert stale.json()["preview_stale"] is True
    assert stale.json()["downloads"] == detail.json()["downloads"]
    assert client.get(f"{base}/preview.docx").content == b"synthetic-docx"
    assert (
        client.get(f"{base}/preview.pdf").content
        == b"%PDF-1.7\nsynthetic\n%%EOF"
    )


def test_failed_regeneration_keeps_previous_preview_downloadable(
    db_session, monkeypatch, tmp_path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"synthetic-template",
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"old-docx"
    )
    conversions = 0

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        nonlocal conversions
        conversions += 1
        if conversions == 1:
            return b"%PDF-1.7\nold-preview\n%%EOF"
        raise PdfConversionError("conversion")

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    user = create_root_user_with_company(db_session, "R3OLDPREVIEW")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    save_report_selections(
        db_session,
        world["report"].id,
        user.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": world["point"].id,
                "selected": True,
            },
            {
                "selection_type": "result",
                "source_record_id": world["result"].id,
                "selected": True,
            },
        ],
    )
    db_session.commit()
    client = _client(db_session, user)
    base = (
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    generated = client.post(f"{base}:generate")
    assert generated.status_code == 200, generated.text
    first_detail = client.get(base)
    assert first_detail.status_code == 200, first_detail.text
    old_downloads = first_detail.json()["downloads"]
    old_report = db_session.get(Report, world["report"].id)
    assert old_report is not None
    old_metadata = {
        "snapshot_id": old_report.snapshot_id,
        "docx_key": old_report.preview_docx_storage_key,
        "pdf_key": old_report.preview_pdf_storage_key,
        "docx_sha256": old_report.preview_docx_sha256,
        "pdf_sha256": old_report.preview_pdf_sha256,
        "docx_size": old_report.preview_docx_byte_size,
        "pdf_size": old_report.preview_pdf_byte_size,
    }
    old_docx = client.get(old_downloads["docx"]).content
    old_pdf = client.get(old_downloads["pdf"]).content
    assert old_docx == b"old-docx"
    assert old_pdf == b"%PDF-1.7\nold-preview\n%%EOF"

    world["result"].comment = "來源變更後重產失敗，保留前次檔案"
    db_session.commit()
    failed = client.post(f"{base}:generate")
    assert failed.status_code == 503
    db_session.expire_all()
    refreshed = db_session.get(Report, world["report"].id)
    assert refreshed.status == "PENDING_ISSUE"
    assert refreshed.preview_stale is True
    assert {
        "snapshot_id": refreshed.snapshot_id,
        "docx_key": refreshed.preview_docx_storage_key,
        "pdf_key": refreshed.preview_pdf_storage_key,
        "docx_sha256": refreshed.preview_docx_sha256,
        "pdf_sha256": refreshed.preview_pdf_sha256,
        "docx_size": refreshed.preview_docx_byte_size,
        "pdf_size": refreshed.preview_pdf_byte_size,
    } == old_metadata
    attempts = db_session.scalars(
        select(ReportGenerationAttempt)
        .where(ReportGenerationAttempt.report_id == refreshed.id)
        .order_by(ReportGenerationAttempt.started_at)
    ).all()
    assert [attempt.status for attempt in attempts] == ["SUCCEEDED", "FAILED"]
    assert attempts[-1].snapshot_id != refreshed.snapshot_id

    detail = client.get(base)
    assert detail.status_code == 200, detail.text
    assert detail.json()["status"] == "EXPIRED"
    assert detail.json()["downloads"] == old_downloads
    assert client.get(old_downloads["docx"]).content == old_docx
    assert client.get(old_downloads["pdf"]).content == old_pdf


def test_form_edit_failed_regeneration_keeps_draft_preview_downloadable(
    db_session, monkeypatch, tmp_path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"synthetic-template",
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"old-docx"
    )
    conversions = 0

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        nonlocal conversions
        conversions += 1
        if conversions == 1:
            return b"%PDF-1.7\nold-preview\n%%EOF"
        raise PdfConversionError("conversion")

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    user = create_root_user_with_company(db_session, "R3DRFOLDPREV")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    save_report_selections(
        db_session,
        world["report"].id,
        user.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": world["point"].id,
                "selected": True,
            },
            {
                "selection_type": "result",
                "source_record_id": world["result"].id,
                "selected": True,
            },
        ],
    )
    db_session.commit()
    client = _client(db_session, user)
    base = (
        f"/api/v1/projects/{world['project'].id}/reports/{world['report'].id}"
    )
    generated = client.post(f"{base}:generate")
    assert generated.status_code == 200, generated.text
    previous_detail = client.get(base)
    assert previous_detail.status_code == 200, previous_detail.text
    old_downloads = previous_detail.json()["downloads"]
    revision_before_edit = previous_detail.json()["form_revision"]
    old_report = db_session.get(Report, world["report"].id)
    assert old_report is not None
    old_metadata = {
        "snapshot_id": old_report.snapshot_id,
        "docx_key": old_report.preview_docx_storage_key,
        "pdf_key": old_report.preview_pdf_storage_key,
        "docx_sha256": old_report.preview_docx_sha256,
        "pdf_sha256": old_report.preview_pdf_sha256,
        "docx_size": old_report.preview_docx_byte_size,
        "pdf_size": old_report.preview_pdf_byte_size,
    }
    old_docx = client.get(old_downloads["docx"]).content
    old_pdf = client.get(old_downloads["pdf"]).content

    patched = client.patch(
        f"{base}/form",
        json={
            "expected_form_revision": world["report"].form_revision,
            "name": "編輯後草稿",
            "text_fields": {},
        },
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["form_revision"] == revision_before_edit + 1
    db_session.refresh(world["report"])
    assert world["report"].status == "DRAFT"
    assert world["report"].preview_stale is True
    assert world["report"].form_revision == revision_before_edit + 1

    stale_detail = client.get(base)
    assert stale_detail.status_code == 200, stale_detail.text
    assert stale_detail.json()["status"] == "EXPIRED"
    assert stale_detail.json()["preview_stale"] is True
    assert stale_detail.json()["downloads"] == old_downloads
    assert client.get(old_downloads["docx"]).content == old_docx
    assert client.get(old_downloads["pdf"]).content == old_pdf

    failed = client.post(f"{base}:generate")
    assert failed.status_code == 503
    db_session.expire_all()
    refreshed = db_session.get(Report, world["report"].id)
    assert refreshed.status == "DRAFT"
    assert refreshed.preview_stale is True
    assert {
        "snapshot_id": refreshed.snapshot_id,
        "docx_key": refreshed.preview_docx_storage_key,
        "pdf_key": refreshed.preview_pdf_storage_key,
        "docx_sha256": refreshed.preview_docx_sha256,
        "pdf_sha256": refreshed.preview_pdf_sha256,
        "docx_size": refreshed.preview_docx_byte_size,
        "pdf_size": refreshed.preview_pdf_byte_size,
    } == old_metadata
    attempts = db_session.scalars(
        select(ReportGenerationAttempt)
        .where(ReportGenerationAttempt.report_id == refreshed.id)
        .order_by(ReportGenerationAttempt.started_at)
    ).all()
    assert [attempt.status for attempt in attempts] == ["SUCCEEDED", "FAILED"]
    assert attempts[-1].snapshot_id != refreshed.snapshot_id

    failed_snapshot = db_session.get(ReportSnapshot, attempts[-1].snapshot_id)
    assert failed_snapshot is not None
    assert failed_snapshot.report_id == refreshed.id
    assert failed_snapshot.form_revision == revision_before_edit + 1
    snapshot = db_session.get(ReportSnapshot, refreshed.snapshot_id)
    assert snapshot is not None
    assert refreshed.preview_docx_storage_key is not None
    assert refreshed.preview_pdf_storage_key is not None
    assert refreshed.preview_docx_sha256 is not None
    assert refreshed.preview_pdf_sha256 is not None
    assert refreshed.preview_docx_byte_size is not None
    assert refreshed.preview_pdf_byte_size is not None
    with pytest.raises(ReportStateError):
        issue_verified_report(
            refreshed,
            snapshot,
            VerifiedReportFiles(
                refreshed.preview_docx_storage_key,
                refreshed.preview_pdf_storage_key,
                refreshed.preview_docx_sha256,
                refreshed.preview_pdf_sha256,
                refreshed.preview_docx_byte_size,
                refreshed.preview_pdf_byte_size,
            ),
            source_revision_hash=snapshot.source_revision_hash,
            actor_id=user.id,
            now=utc_now(),
        )

    detail = client.get(base)
    assert detail.status_code == 200, detail.text
    assert detail.json()["downloads"] == old_downloads
    assert client.get(old_downloads["docx"]).content == old_docx
    assert client.get(old_downloads["pdf"]).content == old_pdf


def test_regenerate_failure_keeps_report_retryable(
    db_session, monkeypatch, tmp_path
):
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"synthetic-template",
    )
    monkeypatch.setattr(
        generation,
        "render_report",
        lambda *args, **kwargs: b"synthetic-docx",
    )
    calls = 0

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        nonlocal calls
        calls += 1
        if calls == 1:
            raise PdfConversionError("conversion")
        return b"%PDF-1.7\nsynthetic\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    user = create_root_user_with_company(db_session, "R3RETRY")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    save_report_selections(
        db_session,
        world["report"].id,
        user.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_point",
                "source_record_id": world["point"].id,
                "selected": True,
            },
            {
                "selection_type": "result",
                "source_record_id": world["result"].id,
                "selected": True,
            },
        ],
    )
    db_session.commit()
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}:generate"
    )

    failed = client.post(url)
    assert failed.status_code == 503
    assert world["report"].status == "DRAFT"
    attempts = db_session.scalars(
        select(ReportGenerationAttempt).where(
            ReportGenerationAttempt.report_id == world["report"].id
        )
    ).all()
    assert len(attempts) == 1
    assert attempts[0].status == "FAILED"
    retried = client.post(url)
    assert retried.status_code == 200, retried.text
    assert retried.json()["report_id"] == str(world["report"].id)
    assert world["report"].status == "PENDING_ISSUE"


def test_regenerate_maps_report_state_errors_to_api_status(
    db_session, monkeypatch
):
    user = create_root_user_with_company(db_session, "R3INVALIDSTATE")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}:generate"
    )
    from app.services.report_state import ReportStateError

    for code, status in (("INVALID_STATE", 409), ("TEMPLATE_NOT_ACTIVE", 422)):

        def fail_regeneration(*args, _code=code, **kwargs):
            raise ReportStateError(_code)

        monkeypatch.setattr(
            generation_api, "regenerate_report", fail_regeneration
        )
        response = client.post(url)
        assert response.status_code == status, response.text
        if status == 409:
            assert response.json()["error"]["details"] == {
                "path": "report_id",
                "code": code,
            }
        else:
            field = response.json()["error"]["fields"][0]
            assert field == {"path": "/report_id", "code": code}


def test_document_number_update_audits_and_conflict_is_field_scoped(
    db_session,
):
    user = create_root_user_with_company(db_session, "R3NUMBER")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    from app.services.report_state import create_draft

    second = create_draft(
        db_session,
        project_id=world["project"].id,
        template_version_id=world["report"].template_version_id,
        actor_id=user.id,
    )
    client = _client(db_session, user)
    base = f"/api/v1/projects/{world['project'].id}/reports"

    updated = client.patch(
        f"{base}/{world['report'].id}/document-number",
        json={"document_number": "SPEC-2026-1"},
    )
    assert updated.status_code == 200, updated.text
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "report.document_number_updated"
        )
    )
    assert event is not None

    conflict = client.patch(
        f"{base}/{second.id}/document-number",
        json={"document_number": "SPEC-2026-1"},
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["details"]["path"] == "document_number"


def test_document_number_update_with_same_value_skips_audit(db_session):
    """同值文件編號不該 500：直接回目前值，不寫稽核、不動版次。"""
    user = create_root_user_with_company(db_session, "R3SAMENUM")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    client = _client(db_session, user)
    url = (
        f"/api/v1/projects/{world['project'].id}/reports/"
        f"{world['report'].id}/document-number"
    )
    current = world["report"].series.document_number
    revision = world["report"].form_revision

    same = client.patch(url, json={"document_number": current})
    assert same.status_code == 200, same.text
    assert same.json() == {
        "document_number": current,
        "form_revision": revision,
    }
    db_session.refresh(world["report"])
    assert world["report"].form_revision == revision

    changed = client.patch(url, json={"document_number": "SPEC-2026-7"})
    assert changed.status_code == 200, changed.text
    resend = client.patch(url, json={"document_number": "SPEC-2026-7"})
    assert resend.status_code == 200, resend.text
    assert resend.json() == {
        "document_number": "SPEC-2026-7",
        "form_revision": revision + 1,
    }
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "report.document_number_updated"
        )
    ).all()
    assert len(events) == 1


def test_workflow_hint_clears_when_same_report_is_regenerated(
    db_session, monkeypatch, tmp_path
):
    """#1248：重查後成功重產使用新快照，選取列時間不變也會消除提示。"""
    from datetime import timedelta

    from app.db import clock
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"DEMO-template",
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"DEMO-docx"
    )
    monkeypatch.setattr(
        generation,
        "convert_docx_to_pdf",
        lambda *args, **kwargs: b"%PDF-1.7\nDEMO\n%%EOF",
    )
    now = utc_now()
    clock.set_clock(lambda: now)
    try:
        user = create_root_user_with_company(db_session, "DEMO-R1-REGEN")
        make_system_admin(user)
        db_session.flush()
        world = _world(db_session, user)
        report = world["report"]
        save_report_selections(
            db_session,
            report.id,
            user.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": True,
                }
            ],
        )
        db_session.commit()
        client = _client(db_session, user)
        path = (
            f"/api/v1/projects/{world['project'].id}/reports/"
            f"{report.id}:generate"
        )
        selected_at = db_session.scalar(
            select(ReportSelection.updated_at).where(
                ReportSelection.report_id == report.id
            )
        )
        first = client.post(path)
        assert first.status_code == 200, first.text
        first_snapshot = report.snapshot_id
        assert (
            count_unreported_completed_tasks(db_session, world["project"].id)
            == 0
        )
        now += timedelta(minutes=1)
        world["task"].completed_at = now
        db_session.commit()
        assert (
            count_unreported_completed_tasks(db_session, world["project"].id)
            == 1
        )
        now += timedelta(seconds=1)
        second = client.post(path)
        assert second.status_code == 200, second.text
        assert second.json()["report_id"] == str(report.id)
        assert report.snapshot_id != first_snapshot
        assert (
            db_session.scalar(
                select(ReportSelection.updated_at).where(
                    ReportSelection.report_id == report.id
                )
            )
            == selected_at
        )
        assert (
            count_unreported_completed_tasks(db_session, world["project"].id)
            == 0
        )
    finally:
        clock.reset_clock()


def test_workflow_hint_tracks_successful_contents_after_selection_edits(
    db_session, monkeypatch, tmp_path
):
    """#1248：草稿增刪與失敗重產均不能改寫已成功輸出的納入範圍。"""
    from app.models import (
        TaskInspectionItem,
        TaskRequirementSnapshot,
    )
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )
    from tests.sheet_fixtures import make_sheet_task

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    monkeypatch.setattr(
        generation,
        "read_global_template_docx",
        lambda *args, **kwargs: b"DEMO-template",
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"DEMO-docx"
    )
    fail_conversion = False

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        if fail_conversion:
            raise PdfConversionError("conversion")
        return b"%PDF-1.7\nDEMO\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    user = create_root_user_with_company(db_session, "DEMO-R2-CONTENTS")
    make_system_admin(user)
    db_session.flush()
    world = _world(db_session, user)
    report = world["report"]
    project_id = world["project"].id
    items = [world["task_item"]]
    audit = {"created_by": user.id, "updated_by": user.id}
    for _ in range(2):
        task = make_sheet_task(
            project_id=project_id,
            name="DEMO 報告查驗單",
            status="COMPLETED",
            completed_at=world["task"].completed_at,
            completed_by=user.id,
            **audit,
        )
        db_session.add(task)
        db_session.flush()
        item = TaskInspectionItem(
            task_id=task.id,
            project_id=project_id,
            project_inspection_item_id=(
                world["task_item"].project_inspection_item_id
            ),
            item_status="COMPLETED",
            **audit,
        )
        db_session.add(item)
        db_session.flush()
        db_session.add(
            TaskRequirementSnapshot(
                task_inspection_item_id=item.id,
                revision=1,
                source_standard_revision=1,
                title="DEMO",
                instruction="",
                **audit,
            )
        )
        items.append(item)
    db_session.flush()

    def save(selected_items):
        save_report_selections(
            db_session,
            report.id,
            user.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": item.id,
                    "selected": True,
                }
                for item in selected_items
            ],
        )
        db_session.commit()

    def count():
        return count_unreported_completed_tasks(db_session, project_id)

    def contents():
        snapshot = db_session.get(ReportSnapshot, report.snapshot_id)
        return {
            item["id"]
            for item in snapshot.data_snapshot_json["inspection_items"]
        }

    save(items[:1])
    client = _client(db_session, user)
    base = f"/api/v1/projects/{project_id}/reports/{report.id}"
    first = client.post(f"{base}:generate")
    assert first.status_code == 200, first.text
    first_snapshot = report.snapshot_id
    assert contents() == {str(items[0].id)}
    assert count() == 2

    # 儲存會重建所有選取列；相同勾選及只改名稱仍沿用成功內容。
    first_selection = db_session.scalar(
        select(ReportSelection.id).where(
            ReportSelection.report_id == report.id
        )
    )
    save(items[:1])
    assert (
        db_session.scalar(
            select(ReportSelection.id).where(
                ReportSelection.report_id == report.id
            )
        )
        != first_selection
    )
    assert count() == 2
    renamed = client.patch(
        f"{base}/form",
        json={
            "expected_form_revision": report.form_revision,
            "name": "DEMO 改名報告",
            "text_fields": {},
        },
    )
    assert renamed.status_code == 200, renamed.text
    assert report.snapshot_id == first_snapshot
    assert count() == 2

    save(items)
    assert report.snapshot_id == first_snapshot
    assert contents() == {str(items[0].id)}
    assert count() == 2
    fail_conversion = True
    failed = client.post(f"{base}:generate")
    assert failed.status_code == 503, failed.text
    assert report.snapshot_id == first_snapshot
    assert contents() == {str(items[0].id)}
    assert count() == 2

    fail_conversion = False
    succeeded = client.post(f"{base}:generate")
    assert succeeded.status_code == 200, succeeded.text
    assert report.snapshot_id != first_snapshot
    assert contents() == {str(item.id) for item in items}
    assert count() == 0
    save(items[:1])
    assert count() == 0
    # 取消勾選要等下一次成功輸出後才改變實際納入範圍。
    reduced = client.post(f"{base}:generate")
    assert reduced.status_code == 200, reduced.text
    assert contents() == {str(items[0].id)}
    assert count() == 2


def test_unreported_hint_for_viewer_ignores_unissued_reports(db_session):
    """SHT-R58：查閱人員的「尚未收進報告」只看已核發，不隨草稿與待核發變動。

    查核人員以上看得到未核發報告，數量維持原口徑（草稿成功輸出就算收進）。
    """
    from app.services.report_selection import save_report_selections
    from tests.services.test_report_selection import (
        _workflow_generated_snapshot,
    )

    admin = create_root_user_with_company(db_session, "R-HINT-ADMIN")
    make_system_admin(admin)
    db_session.flush()
    world = _world(db_session, admin)
    project, report = world["project"], world["report"]
    clients = {}
    for role in ("viewer", "inspector", "engineer", "manager"):
        actor = create_root_user_with_company(db_session, f"R-HINT-{role}")
        clients[role] = _project_member(db_session, project, actor, role=role)
    db_session.commit()
    summary = f"/api/v1/projects/{project.id}/workflow-summary"

    def waiting() -> dict[str, int]:
        result = {}
        for role, client in clients.items():
            response = client.get(summary)
            assert response.status_code == 200, response.text
            steps = response.json()["next_steps"]
            result[role] = next(
                step["count"]
                for step in steps
                if step["code"] == "create_report"
            )
        return result

    # 還沒有任何報告輸出：四個角色看到同一個數字。
    assert waiting() == {
        "viewer": 1,
        "inspector": 1,
        "engineer": 1,
        "manager": 1,
    }
    save_report_selections(
        db_session,
        report.id,
        admin.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            }
        ],
    )
    _workflow_generated_snapshot(db_session, report, admin)
    db_session.commit()
    # 草稿已成功輸出：只有看得到草稿的角色數字下降。
    draft = {"viewer": 1, "inspector": 0, "engineer": 0, "manager": 0}
    assert report.status == "DRAFT"
    assert waiting() == draft
    # 待核發同樣不影響查閱人員。
    report.status = "PENDING_ISSUE"
    db_session.commit()
    assert waiting() == draft
    # 核發後四個角色一致。
    with db_session.no_autoflush:
        report.status = "ISSUED"
        report.issued_at = utc_now()
        report.issued_by = admin.id
        report.issued_by_name = "示範經理"
        report.issued_docx_storage_key = "demo/issued.docx"
        report.issued_pdf_storage_key = "demo/issued.pdf"
        report.issued_docx_sha256 = "c" * 64
        report.issued_pdf_sha256 = "d" * 64
    db_session.commit()
    assert waiting() == dict.fromkeys(clients, 0)
    # 舊版被取代：查閱人員只認現行已核發版，被取代版不算收進報告。
    report.status = "SUPERSEDED"
    db_session.commit()
    assert waiting() == {
        "viewer": 1,
        "inspector": 0,
        "engineer": 0,
        "manager": 0,
    }
