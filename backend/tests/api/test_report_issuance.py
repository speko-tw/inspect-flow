"""R4：核發原子性、正式下載、版次歷史與權限。"""

import os
import re
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from docx import Document
from sqlalchemy import Engine, create_engine, event, select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.pagination import encode_page_cursor
from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    Report,
    ReportGenerationAttempt,
    ReportSelection,
)
from app.services import report_generation as generation
from app.services import report_issuance as issuance
from app.services.report_pdf import PdfConversionError
from app.storage import LocalStorage, get_storage_settings
from tests.api.test_report_generation import (
    _make_client,
    _selections,
    _store_synthetic_photo,
)
from tests.db.conftest import create_root_user_with_company
from tests.services.test_report_selection import _world


@pytest.fixture
def pending(db_session, make_client, monkeypatch, tmp_path):
    """真實 renderer／Storage，僅 PDF 轉換以合成輸出替代。"""
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )
    user = create_root_user_with_company(db_session, "R4DEMO")
    user.is_admin = True
    db_session.flush()
    world = _world(db_session, user)
    _store_synthetic_photo(world, tmp_path / "storage")
    client = _make_client(make_client, db_session, user)

    def pdf(*args, **kwargs):
        return b"%PDF-1.7\nDEMO\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", pdf)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", pdf)
    response = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )
    assert response.status_code == 201, response.text
    report_id = response.json()["report_id"]
    base = f"/api/v1/projects/{world['project'].id}/reports/{report_id}"
    return world, user, client, base, UUID(report_id)


def test_issue_revision_history_and_immutable_files(pending, db_session):
    world, user, client, base, report_id = pending
    assert client.get(base + "/issued.docx").status_code == 404
    issued = client.post(base + ":issue")
    assert issued.status_code == 200, issued.text
    docx = client.get(base + "/issued.docx")
    assert docx.status_code == 200
    assert "_A.docx" in docx.headers["content-disposition"]
    report = db_session.get(Report, report_id)
    db_session.refresh(report)
    assert sha256(docx.content).hexdigest() == report.issued_docx_sha256
    assert report.preview_docx_storage_key is None
    assert client.post(base + ":issue").status_code == 409
    revision = client.post(
        base + ":revise", json={"revision_note": "DEMO 更正說明"}
    )
    assert revision.status_code == 201, revision.text
    next_id = UUID(revision.json()["report_id"])
    selections = list(
        db_session.scalars(
            select(ReportSelection).where(ReportSelection.report_id == next_id)
        )
    )
    assert selections
    assert client.post(base + ":revise", json={}).status_code == 409
    next_base = base.rsplit("/", 1)[0] + f"/{next_id}"
    assert client.post(next_base + ":generate").status_code == 200
    assert client.post(next_base + ":issue").status_code == 200
    assert client.get(base + "/issued.docx").content == docx.content
    history = client.get(base + "/history")
    assert history.status_code == 200, history.text
    rows = history.json()["items"]
    assert [row["status"] for row in rows] == ["ISSUED", "SUPERSEDED"]
    assert rows[0]["revision_note"] == "DEMO 更正說明"
    assert rows[0]["is_current"] is True
    assert rows[1]["issued_by_name"] == user.name_zh
    assert re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", rows[0]["issued_at"]
    )
    first_page = client.get(base + "/history", params={"limit": 1})
    assert len(first_page.json()["items"]) == 1
    cursor = first_page.json()["next_cursor"]
    assert cursor
    next_page = client.get(
        base + "/history", params={"limit": 1, "cursor": cursor}
    )
    assert next_page.status_code == 200
    assert next_page.json()["items"][0]["report_id"] == str(report_id)
    assert next_page.json()["next_cursor"] is None
    assert (
        client.get(base + "/history", params={"cursor": "invalid"}).status_code
        == 422
    )
    events = list(
        db_session.scalars(
            select(AuditLog.event_type).where(
                AuditLog.entity_id.in_([report_id, next_id])
            )
        )
    )
    assert events.count("report.issued") == 2
    assert events.count("report.revision_created") == 1
    assert events.count("report.superseded") == 1


@pytest.mark.parametrize("failure", ["pdf", "corrupt", "source", "form"])
def test_issuance_failure_is_retryable_and_cleans_files(
    pending, db_session, monkeypatch, failure
):
    world, user, client, base, report_id = pending
    storage = LocalStorage(get_storage_settings().root)
    before = set(storage.root.iterdir())
    original = issuance.convert_docx_to_pdf

    def fail(docx, **kwargs):
        if failure == "pdf":
            raise PdfConversionError("conversion")
        if failure == "corrupt":
            return b"broken"
        if failure == "source":
            world["project"].name = "DEMO 來源異動"
        else:
            report = db_session.get(Report, report_id)
            report.form_revision += 1
        db_session.commit()
        return original(docx, **kwargs)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", fail)
    response = client.post(base + ":issue")
    assert response.status_code == (
        409 if failure in {"source", "form"} else 503
    ), response.text
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "PENDING_ISSUE"
    assert report.issued_at is None
    assert report.issued_docx_storage_key is None
    attempts = list(
        db_session.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id,
                ReportGenerationAttempt.status == "FAILED",
            )
        )
    )
    assert len(attempts) == 1
    assert set(storage.root.iterdir()) == before
    assert client.get(base + "/issued.pdf").status_code == 404
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", original)
    if failure in {"source", "form"}:
        assert report.preview_stale is True
        assert client.post(base + ":generate").status_code == 200
    assert client.post(base + ":issue").status_code == 200


@pytest.mark.parametrize(
    "role,can_issue,can_history",
    [
        ("viewer", False, False),
        ("inspector", False, True),
        ("engineer", False, True),
        ("manager", True, True),
    ],
)
def test_issuance_role_matrix(
    pending, db_session, make_client, role, can_issue, can_history
):
    world, admin, client, base, report_id = pending
    user = create_root_user_with_company(db_session, "R4" + role)
    db_session.add(
        ProjectMember(
            project_id=world["project"].id,
            user_id=user.id,
            role=role,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db_session.commit()
    member_client = _make_client(make_client, db_session, user)
    response = member_client.post(base + ":issue")
    assert response.status_code == (200 if can_issue else 403)
    if not can_issue:
        assert client.post(base + ":issue").status_code == 200
    assert member_client.get(base + "/issued.docx").status_code == 200
    assert member_client.get(base + "/history").status_code == (
        200 if can_history else 403
    )
    revised = member_client.post(base + ":revise", json={})
    assert revised.status_code == (201 if can_issue else 403)
    if not can_issue:
        revised = client.post(base + ":revise", json={})
    assert revised.status_code == 201
    next_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(next_base + ":generate").status_code == 200
    assert client.post(next_base + ":issue").status_code == 200
    assert member_client.get(base + "/issued.pdf").status_code == (
        200 if can_history else 403
    )


def test_pure_management_and_cross_project_denied(
    pending, db_session, make_client
):
    world, admin, client, base, report_id = pending
    user = create_root_user_with_company(db_session, "R4PURE")
    user.can_manage_templates = True
    user.can_manage_people = True
    user.can_manage_all_projects = True
    db_session.commit()
    outsider = _make_client(make_client, db_session, user)
    assert outsider.post(base + ":issue").status_code == 403
    assert outsider.post(base + ":revise", json={}).status_code == 403
    assert outsider.get(base + "/history").status_code == 403
    assert client.post(base + ":issue").status_code == 200
    assert outsider.get(base + "/issued.pdf").status_code == 403
    foreign = base.replace(str(world["project"].id), str(uuid4()))
    assert client.get(foreign + "/issued.docx").status_code == 404
    assert client.post(foreign + ":issue").status_code == 404


def test_history_cursor_scope_and_page_bounds(pending):
    """另一文件系列的游標不能跨進本報告，分頁大小有界。"""
    world, admin, client, base, report_id = pending
    foreign = world["report"]
    cursor = encode_page_cursor(foreign.created_at, foreign.id)
    assert (
        client.get(base + "/history", params={"cursor": cursor}).status_code
        == 422
    )
    for limit in (0, 201):
        assert (
            client.get(base + "/history", params={"limit": limit}).status_code
            == 422
        )


def test_storage_readback_corruption_rejects_issuance(
    pending, db_session, monkeypatch
):
    """正式檔讀回與 SHA 不符即拒絕，清除兩檔與新照片副本。"""
    world, admin, client, base, report_id = pending
    storage = LocalStorage(get_storage_settings().root)
    before = set(storage.iter_keys())
    original = LocalStorage.open
    probes = []

    def corrupt(self, key):
        stream = original(self, key)
        content = stream.read()
        stream.close()
        if content.startswith(b"%PDF-"):
            probes.append(key)
            return BytesIO(b"corrupted after save")
        return BytesIO(content)

    monkeypatch.setattr(LocalStorage, "open", corrupt)
    response = client.post(base + ":issue")
    assert response.status_code == 409, response.text
    assert probes
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "PENDING_ISSUE" and report.preview_stale
    assert report.issued_at is None
    assert set(storage.iter_keys()) == before


def test_two_issuers_only_publish_once(
    pending, db_session, make_client, monkeypatch
):
    """兩個獨立請求同時完成轉檔，CAS 僅發布一組正式檔。"""
    world, admin, first, base, report_id = pending
    other = create_root_user_with_company(db_session, "R4OTHER")
    other.is_admin = True
    db_session.commit()
    second = _make_client(make_client, db_session, other)
    barrier = Barrier(2)

    def converting(docx, *, preview):
        assert preview is False
        barrier.wait(timeout=15)
        return b"%PDF-1.7\nDEMO concurrent\n%%EOF"

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", converting)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [
            pool.submit(client.post, base + ":issue")
            for client in (first, second)
        ]
        responses = [future.result(timeout=30) for future in futures]
    assert sorted(row.status_code for row in responses) == [200, 409], [
        row.text for row in responses
    ]
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "ISSUED"
    assert report.preview_stale is False
    assert (
        len(
            list(
                db_session.scalars(
                    select(AuditLog).where(
                        AuditLog.entity_id == report_id,
                        AuditLog.event_type == "report.issued",
                    )
                )
            )
        )
        == 1
    )


def test_no_storage_io_in_write_transaction(pending, engine, monkeypatch):
    """追蹤真 SQL 與 Storage 呼叫；正向探針確保兩種事件都有執行。"""
    world, admin, client, base, report_id = pending
    active = set()
    observed = {"writes": 0, "io": 0}

    def sql(connection, cursor, statement, parameters, context, many):
        if (
            statement.lstrip()
            .upper()
            .startswith(("INSERT", "UPDATE", "DELETE"))
        ):
            active.add(id(connection))
            observed["writes"] += 1

    def ended(connection):
        active.discard(id(connection))

    # API 的 get_engine 與 fixture engine 共用 URL，卻是不同實例；
    # 類別層監聽才能實際觀察到請求連線，而非得到假陰性。
    event.listen(Engine, "before_cursor_execute", sql)
    event.listen(Engine, "commit", ended)
    event.listen(Engine, "rollback", ended)
    for method in ("open", "save", "delete"):
        original = getattr(LocalStorage, method)

        def checking(self, *args, _original=original, **kwargs):
            assert not active, "Storage I/O while holding a write transaction"
            observed["io"] += 1
            return _original(self, *args, **kwargs)

        monkeypatch.setattr(LocalStorage, method, checking)
    try:
        response = client.post(base + ":issue")
        assert response.status_code == 200, response.text
        assert observed["writes"] > 0
        assert observed["io"] > 0
    finally:
        event.remove(Engine, "before_cursor_execute", sql)
        event.remove(Engine, "commit", ended)
        event.remove(Engine, "rollback", ended)


def test_issuance_holds_source_lock_until_commit(
    pending, engine, db_session, monkeypatch
):
    """實機第二連線先能寫，核發提交前被擋，提交後恢復可寫。"""
    world, admin, client, base, report_id = pending
    project_id = world["project"].id
    db_session.rollback()
    probe_engine = create_engine(engine.url, connect_args={"timeout": 0.1})

    def writer():
        with Session(probe_engine) as writer_session:
            writer_session.execute(
                update(Project)
                .where(Project.id == project_id)
                .values(updated_at=Project.updated_at)
            )
            writer_session.commit()

    original = issuance.issue_verified_report
    blocked = []

    def verifying(*args, **kwargs):
        with pytest.raises(OperationalError, match="locked"):
            writer()
        blocked.append(True)
        return original(*args, **kwargs)

    try:
        writer()
        monkeypatch.setattr(issuance, "issue_verified_report", verifying)
        response = client.post(base + ":issue")
        assert response.status_code == 200, response.text
        assert blocked == [True]
        writer()
    finally:
        probe_engine.dispose()


@pytest.mark.skipif(
    os.environ.get("INSPECTFLOW_TEST_REPORT_REAL_PDF") != "1",
    reason="需明確啟用本機 LibreOffice 整合驗收",
)
def test_real_libreoffice_issuance(pending, monkeypatch):
    """同一後端流程使用真正 renderer／LibreOffice／Storage。"""
    from app.services.report_pdf import convert_docx_to_pdf

    world, admin, client, base, report_id = pending
    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert_docx_to_pdf)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", convert_docx_to_pdf)
    generated = client.post(base + ":generate")
    assert generated.status_code == 200, generated.text
    response = client.post(base + ":issue")
    assert response.status_code == 200, response.text
    pdf = client.get(base + "/issued.pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
    docx = client.get(base + "/issued.docx")
    document = Document(BytesIO(docx.content))
    assert "預覽" not in document.sections[0].header.tables[0].cell(0, 1).text
