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
from tests.sheet_fixtures import make_sheet_task


def _reviewed(client, base):
    """模擬畫面讀取並核對預覽；識別隨核發請求送回。"""
    detail = client.get(base)
    return {
        "expected_snapshot_id": detail.json().get("snapshot_id")
        or str(uuid4())
    }


def _issue(client, base):
    """一般成功流程使用當次核對識別；舊預覽測試自行保存原識別。"""
    return client.post(base + ":issue", json=_reviewed(client, base))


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
    issued = _issue(client, base)
    assert issued.status_code == 200, issued.text
    docx = client.get(base + "/issued.docx")
    assert docx.status_code == 200
    assert (
        "_A_%E7%AC%AC1%E6%AC%A1%E9%80%81%E5%87%BA.docx"
        in docx.headers["content-disposition"]
    )
    report = db_session.get(Report, report_id)
    db_session.refresh(report)
    assert sha256(docx.content).hexdigest() == report.issued_docx_sha256
    assert report.preview_docx_storage_key is None
    repeated = _issue(client, base)
    assert repeated.status_code == 409
    assert repeated.json()["error"]["code"] == "report.already_issued"
    revision = client.post(
        base + ":revise",
        json={"previous_sent": False, "revision_note": "DEMO 更正說明"},
    )
    assert revision.status_code == 201, revision.text
    next_id = UUID(revision.json()["report_id"])
    # #909：詳情與清單必須對同系列工作版回相同事實。
    detail = client.get(base).json()
    assert detail["has_working_revision"] is True
    assert detail["current_revision_label"] == "A"
    selections = list(
        db_session.scalars(
            select(ReportSelection).where(ReportSelection.report_id == next_id)
        )
    )
    assert selections
    repeated = client.post(base + ":revise", json={"previous_sent": False})
    assert repeated.status_code == 409
    assert repeated.json()["error"]["code"] == "report.revision_exists"
    next_base = base.rsplit("/", 1)[0] + f"/{next_id}"
    draft = _issue(client, next_base)
    assert draft.status_code == 409
    assert draft.json()["error"]["code"] == "report.invalid_state"
    assert client.post(next_base + ":generate").status_code == 200
    assert _issue(client, next_base).status_code == 200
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
    response = _issue(client, base)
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
    assert _issue(client, base).status_code == 200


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
    response = _issue(member_client, base)
    assert response.status_code == (200 if can_issue else 403)
    if not can_issue:
        assert _issue(client, base).status_code == 200
    assert member_client.get(base + "/issued.docx").status_code == 200
    assert member_client.get(base + "/history").status_code == (
        200 if can_history else 403
    )
    revised = member_client.post(
        base + ":revise", json={"previous_sent": False}
    )
    assert revised.status_code == (201 if can_issue else 403)
    if not can_issue:
        revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201
    next_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    if not can_history:
        denied = member_client.get(next_base)
        assert denied.status_code == 403
        assert denied.json()["error"] == {
            "code": "permission.denied",
            "details": {"current_report_id": str(report_id)},
        }
    assert client.post(next_base + ":generate").status_code == 200
    assert _issue(client, next_base).status_code == 200
    if not can_history:
        denied = member_client.get(base)
        assert denied.status_code == 403
        assert denied.json()["error"] == {
            "code": "permission.denied",
            "details": {"current_report_id": revised.json()["report_id"]},
        }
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
    assert _issue(outsider, base).status_code == 403
    assert (
        outsider.post(
            base + ":revise", json={"previous_sent": False}
        ).status_code
        == 403
    )
    assert outsider.get(base + "/history").status_code == 403
    assert _issue(client, base).status_code == 200
    assert outsider.get(base + "/issued.pdf").status_code == 403
    foreign = base.replace(str(world["project"].id), str(uuid4()))
    assert client.get(foreign + "/issued.docx").status_code == 404
    assert _issue(client, foreign).status_code == 404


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
    response = _issue(client, base)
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
    reviewed = _reviewed(first, base)
    barrier = Barrier(2)

    def converting(docx, *, preview):
        assert preview is False
        barrier.wait(timeout=15)
        return b"%PDF-1.7\nDEMO concurrent\n%%EOF"

    source_locks = []
    original_lock = issuance._lock_source_for_completion

    def source_locked(db, identifier):
        source_locks.append(identifier)
        return original_lock(db, identifier)

    monkeypatch.setattr(issuance, "_lock_source_for_completion", source_locked)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", converting)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [
            pool.submit(client.post, base + ":issue", json=reviewed)
            for client in (first, second)
        ]
        responses = [future.result(timeout=30) for future in futures]
    assert sorted(row.status_code for row in responses) == [200, 409], [
        row.text for row in responses
    ]
    loser = next(row for row in responses if row.status_code == 409)
    assert loser.json()["error"]["code"] == "report.already_issued"
    assert source_locks == [world["project"].id]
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
        response = _issue(client, base)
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
    if engine.dialect.name != "sqlite":
        pytest.skip("SQLite timeout／locked 探針；PG 鎖由 db 測試另驗")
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
        response = _issue(client, base)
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
    response = _issue(client, base)
    assert response.status_code == 200, response.text
    pdf = client.get(base + "/issued.pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")
    docx = client.get(base + "/issued.docx")
    document = Document(BytesIO(docx.content))
    assert "預覽" not in document.sections[0].header.tables[0].cell(0, 1).text


def test_issue_requires_reviewed_snapshot_and_rejects_old_preview(
    pending, db_session
):
    """經理核對後被別人重產，不得核發沒看過的版本或標過期。"""
    world, admin, client, base, report_id = pending
    reviewed = client.get(base).json()["snapshot_id"]
    assert reviewed
    assert client.post(base + ":issue").status_code == 422
    assert client.post(base + ":generate").status_code == 200
    current = client.get(base).json()["snapshot_id"]
    assert current != reviewed
    before = set(LocalStorage(get_storage_settings().root).iter_keys())
    attempts_before = list(
        db_session.scalars(
            select(ReportGenerationAttempt.id).where(
                ReportGenerationAttempt.report_id == report_id
            )
        )
    )
    audit_before = list(
        db_session.scalars(
            select(AuditLog.id).where(AuditLog.entity_id == report_id)
        )
    )
    response = client.post(
        base + ":issue", json={"expected_snapshot_id": reviewed}
    )
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.preview_changed"
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "PENDING_ISSUE"
    assert report.preview_stale is False
    assert report.issued_at is None
    assert set(LocalStorage(get_storage_settings().root).iter_keys()) == before
    assert (
        list(
            db_session.scalars(
                select(ReportGenerationAttempt.id).where(
                    ReportGenerationAttempt.report_id == report_id
                )
            )
        )
        == attempts_before
    )
    assert (
        list(
            db_session.scalars(
                select(AuditLog.id).where(AuditLog.entity_id == report_id)
            )
        )
        == audit_before
    )
    assert (
        client.post(
            base + ":issue", json={"expected_snapshot_id": current}
        ).status_code
        == 200
    )


def test_commit_reply_failure_preserves_referenced_files(
    pending, db_session, monkeypatch
):
    """DB 已提交卻未收到成功回覆時，正式檔與照片副本都必須保留。"""
    from app.models import ReportPhotoBlob

    world, admin, client, base, report_id = pending
    original_audit = issuance.record_audit_event
    original_commit = Session.commit
    interrupted = []

    def audited(db, event_type, **kwargs):
        original_audit(db, event_type, **kwargs)
        if event_type == "report.issued":
            db.info["interrupt_issue_reply"] = True

    def interrupted_commit(db):
        interrupt = db.info.pop("interrupt_issue_reply", False)
        original_commit(db)
        if interrupt:
            interrupted.append(True)
            raise OSError("synthetic committed reply interruption")

    monkeypatch.setattr(issuance, "record_audit_event", audited)
    monkeypatch.setattr(Session, "commit", interrupted_commit)
    response = _issue(client, base)
    assert response.status_code == 503, response.text
    assert interrupted == [True]
    db_session.expire_all()
    assert db_session.get(Report, report_id).status == "ISSUED"
    assert client.get(base + "/issued.docx").status_code == 200
    assert client.get(base + "/issued.pdf").status_code == 200
    blob = db_session.scalar(select(ReportPhotoBlob))
    storage = LocalStorage(get_storage_settings().root)
    with storage.open(blob.storage_key) as source:
        assert sha256(source.read()).hexdigest() == blob.sha256
    from app.cli.check_evidence_storage import orphan_keys

    assert list(orphan_keys(db_session, storage)) == []
    orphan = storage.save(BytesIO(b"DEMO orphan probe"))
    assert list(orphan_keys(db_session, storage)) == [orphan]


def test_missing_shared_photo_copy_is_repaired_for_new_revision(
    pending, db_session
):
    """共用副本遺失後，新版使用已驗證來源建立新鍵，避免永久卡 409。"""
    from app.models import ReportPhotoBlob

    world, admin, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    blob = db_session.scalar(select(ReportPhotoBlob))
    missing = blob.storage_key
    LocalStorage(get_storage_settings().root).delete(missing)
    revised = client.post(
        base + ":revise",
        json={"previous_sent": False, "revision_note": " \t\n "},
    )
    assert revised.status_code == 201, revised.text
    assert revised.json()["revision_note"] is None
    assert revised.json()["selection_issues"] == []
    new_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(new_base + ":generate").status_code == 200
    assert _issue(client, new_base).status_code == 200
    db_session.expire_all()
    assert db_session.get(ReportPhotoBlob, blob.id).storage_key != missing
    assert client.get(base + "/issued.docx").status_code == 200


def test_two_reports_first_issue_same_photo_can_retry_without_regeneration(
    pending, db_session, make_client, monkeypatch
):
    """兩份報告同時首次引用同照片，競態輸者只需重試，不標過期。"""
    world, admin, first, base, report_id = pending
    other = create_root_user_with_company(db_session, "R4SHARED")
    other.is_admin = True
    db_session.commit()
    second = _make_client(make_client, db_session, other)
    created = second.post(
        base.split("/reports/")[0] + "/reports:generate",
        json={"selections": _selections(world, include_photo=True)},
    )
    assert created.status_code == 201, created.text
    other_id = UUID(created.json()["report_id"])
    other_base = base.rsplit("/", 1)[0] + f"/{other_id}"
    requests = [
        (first, base, _reviewed(first, base)),
        (second, other_base, _reviewed(second, other_base)),
    ]
    barrier = Barrier(2)
    original = issuance.convert_docx_to_pdf

    def converting(docx, *, preview):
        barrier.wait(timeout=15)
        return original(docx, preview=preview)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", converting)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [
            pool.submit(client.post, url + ":issue", json=body)
            for client, url, body in requests
        ]
        responses = [future.result(timeout=30) for future in futures]
    assert sorted(row.status_code for row in responses) == [200, 409]
    failed = next(
        i for i, row in enumerate(responses) if row.status_code == 409
    )
    assert responses[failed].json()["error"]["code"] == "report.photo_retry"
    db_session.expire_all()
    loser = db_session.get(Report, (report_id, other_id)[failed])
    assert loser.status == "PENDING_ISSUE" and not loser.preview_stale
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", original)
    assert _issue(requests[failed][0], requests[failed][1]).status_code == 200


@pytest.mark.parametrize("selected", [False, True])
def test_issuance_only_checks_selected_source_changes(
    pending, db_session, selected
):
    """未勾選任務上傳照片可核發；已勾選結果改變必須重產。"""
    from app.models import (
        Evidence,
        TaskInspectionItem,
        TaskRequirementSnapshot,
    )

    world, admin, client, base, report_id = pending
    reviewed = _reviewed(client, base)
    if selected:
        world["result"].comment = "DEMO selected source changed"
    else:
        audit = {"created_by": admin.id, "updated_by": admin.id}
        task = make_sheet_task(
            project_id=world["project"].id,
            name="DEMO unrelated task",
            status="IN_PROGRESS",
            **audit,
        )
        db_session.add(task)
        db_session.flush()
        item = TaskInspectionItem(
            task_id=task.id,
            project_id=world["project"].id,
            project_inspection_item_id=(
                world["recheck_item"].project_inspection_item_id
            ),
            **audit,
        )
        db_session.add(item)
        db_session.flush()
        db_session.add(
            TaskRequirementSnapshot(
                task_inspection_item_id=item.id,
                revision=1,
                source_standard_revision=1,
                title="DEMO unrelated snapshot",
                instruction="DEMO",
                **audit,
            )
        )
        db_session.flush()
        db_session.add(
            Evidence(
                project_id=world["project"].id,
                task_id=task.id,
                task_inspection_item_id=item.id,
                snapshot_revision=1,
                upload_key=uuid4(),
                request_fingerprint="d" * 64,
                is_overview=True,
                uploader_snapshot={},
                label_source={},
                **audit,
            )
        )
    db_session.commit()
    response = client.post(base + ":issue", json=reviewed)
    assert response.status_code == (409 if selected else 200), response.text
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.preview_stale is selected
    assert report.status == ("PENDING_ISSUE" if selected else "ISSUED")


def _lifecycle(client, base, state, revision):
    """透過實際共用生命週期 API 切換，不直接改 Project 欄位。"""
    project_base = base.split("/reports/")[0]
    response = client.post(
        project_base + "/lifecycle",
        json={"state": state, "expected_revision": revision},
    )
    assert response.status_code == 200, response.text


def test_closed_project_allows_issuance_and_revision(pending):
    """RPT-R25：結案仍可核發、出新版、產製並取代前版。"""
    world, admin, client, base, report_id = pending
    _lifecycle(client, base, "CLOSED", 0)
    assert _issue(client, base).status_code == 200
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201, revised.text
    new_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(new_base + ":generate").status_code == 200
    assert _issue(client, new_base).status_code == 200
    assert client.get(base + "/issued.pdf").status_code == 200


@pytest.mark.parametrize("issued", [False, True])
def test_archived_project_blocks_issuance_and_revision(
    pending, db_session, issued
):
    """封存拒絕核發與出新版，已核發成果仍可讀取。"""
    world, admin, client, base, report_id = pending
    if issued:
        assert _issue(client, base).status_code == 200
    reviewed = _reviewed(client, base)
    _lifecycle(client, base, "CLOSED", 0)
    _lifecycle(client, base, "ARCHIVED", 1)
    storage = LocalStorage(get_storage_settings().root)
    before = set(storage.iter_keys())
    response = client.post(base + ":issue", json=reviewed)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "project.archived"
    response = client.post(base + ":revise", json={"previous_sent": False})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "project.archived"
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == ("ISSUED" if issued else "PENDING_ISSUE")
    assert report.preview_stale is False
    assert set(storage.iter_keys()) == before
    if issued:
        assert client.get(base + "/issued.pdf").status_code == 200


def test_archiving_during_issuance_prevents_final_commit(
    pending, db_session, monkeypatch
):
    """轉檔期間封存，最終提交須重取生命週期鎖並拒絕，不標過期。"""
    world, admin, client, base, report_id = pending
    storage = LocalStorage(get_storage_settings().root)
    before = set(storage.iter_keys())
    original = issuance.convert_docx_to_pdf
    archived = []

    def converting(docx, *, preview):
        _lifecycle(client, base, "CLOSED", 0)
        _lifecycle(client, base, "ARCHIVED", 1)
        archived.append(True)
        return original(docx, preview=preview)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", converting)
    response = _issue(client, base)
    assert archived == [True]
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "project.archived"
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert report.status == "PENDING_ISSUE" and not report.preview_stale
    assert report.issued_at is None
    assert set(storage.iter_keys()) == before


def test_revision_locks_both_reports_before_source_locks(pending, monkeypatch):
    """R3／R4 共用鎖序：取代前版前，舊新版報告列都必須先於來源上鎖。"""
    world, admin, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201
    next_id = UUID(revised.json()["report_id"])
    new_base = base.rsplit("/", 1)[0] + f"/{next_id}"
    assert client.post(new_base + ":generate").status_code == 200
    locks = []
    from app.services import report_events

    lock_report = report_events.lock_rows
    lock_source = issuance._lock_source_for_completion

    def report_locked(db, model, identifiers, **kwargs):
        identifiers = list(identifiers)
        if model is Report:
            locks.extend(("report", identifier) for identifier in identifiers)
        return lock_report(db, model, identifiers, **kwargs)

    def source_locked(db, identifier):
        locks.append(("source", identifier))
        return lock_source(db, identifier)

    monkeypatch.setattr(report_events, "lock_rows", report_locked)
    monkeypatch.setattr(issuance, "_lock_source_for_completion", source_locked)
    response = _issue(client, new_base)
    assert response.status_code == 200, response.text
    ordered = [
        ("report", key) for key in sorted((report_id, next_id), key=str)
    ]
    # 轉檔前及提交短交易各鎖完整系列，最後才取來源鎖。
    assert locks == [*ordered, *ordered, ("source", world["project"].id)]


def test_regeneration_during_issuance_keeps_new_preview(
    pending, db_session, make_client, monkeypatch
):
    """核發轉檔期間換預覽，仍回專用核對衝突，不能改動新預覽。"""
    world, admin, client, base, report_id = pending
    other = create_root_user_with_company(db_session, "R4REPLACED")
    other.is_admin = True
    db_session.commit()
    engineer = _make_client(make_client, db_session, other)
    original = issuance.convert_docx_to_pdf
    regenerated = []
    inner_results = []

    def replacing(docx, *, preview):
        response = engineer.post(base + ":generate")
        inner_results.append((response.status_code, response.text))
        assert response.status_code == 200, response.text
        regenerated.append(client.get(base).json()["snapshot_id"])
        return original(docx, preview=preview)

    monkeypatch.setattr(issuance, "convert_docx_to_pdf", replacing)
    response = _issue(client, base)
    assert [row[0] for row in inner_results] == [200], inner_results
    assert regenerated
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.preview_changed"
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert str(report.snapshot_id) == regenerated[0]
    assert report.status == "PENDING_ISSUE" and not report.preview_stale
    assert report.issued_at is None
    assert client.get(base + "/preview.pdf").status_code == 200
    attempts = list(
        db_session.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id
            )
        )
    )
    assert len(attempts) == 2
    assert all(attempt.status == "SUCCEEDED" for attempt in attempts)


def test_project_company_audit_preserves_reviewed_preview(pending, db_session):
    """公司集合非列印來源，其稽核事件不得誤使已核對預覽過期。"""
    world, user, client, base, report_id = pending
    reviewed = _reviewed(client, base)
    project_id = world["project"].id
    response = client.put(
        f"/api/v1/projects/{project_id}/companies",
        json={
            "expected_revision": 0,
            "items": [
                {"role_key": "owner", "company_id": str(user.company_id)}
            ],
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["revision"] == 1
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert not report.preview_stale
    assert _reviewed(client, base) == reviewed
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "project.updated",
            AuditLog.project_id == project_id,
        )
    )
    assert event is not None
    assert event.after["company_revision"] == 1
    issued = client.post(base + ":issue", json=reviewed)
    assert issued.status_code == 200, issued.text


@pytest.mark.parametrize(
    "registration_phase", ["before_request", "during_render"]
)
def test_numbering_cas_uses_frozen_preview_and_keeps_correction(
    pending, db_session, make_client, monkeypatch, registration_phase
):
    """預覽後補登前版送出，工作版值已更新仍須對快照回409正確值。"""
    world, user, client, base, report_id = pending
    assert client.get(base).json()["preview_no"] == 1
    assert _issue(client, base).status_code == 200
    revised = client.post(base + ":revise", json={"previous_sent": False})
    assert revised.status_code == 201, revised.text
    next_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(next_base + ":generate").status_code == 200
    assert client.get(next_base).json()["preview_no"] == 2
    preview = client.get(next_base + "/preview.pdf")
    assert preview.status_code == 200, preview.text
    assert "%E9%A0%90%E8%A6%BD.pdf" in preview.headers["content-disposition"]
    reviewed = _reviewed(client, next_base)
    if registration_phase == "before_request":
        sent = client.post(base + "/events", json={"kind": "SENT"})
        assert sent.status_code == 201, sent.text
    else:
        other = _make_client(make_client, db_session, user)
        convert = issuance.convert_docx_to_pdf
        registered = []

        def register_during_render(docx, **kwargs):
            if not registered:
                sent = other.post(base + "/events", json={"kind": "SENT"})
                assert sent.status_code == 201, sent.text
                registered.append(sent.json())
            return convert(docx, **kwargs)

        monkeypatch.setattr(
            issuance, "convert_docx_to_pdf", register_during_render
        )
    changed = client.post(next_base + ":issue", json=reviewed)
    assert changed.status_code == 409, changed.text
    assert changed.json()["error"]["code"] == "report.numbering_changed"
    assert changed.json()["error"]["details"] == {"letter": "A", "send_no": 2}
    db_session.expire_all()
    working = db_session.get(Report, UUID(revised.json()["report_id"]))
    assert working.status == "PENDING_ISSUE"
    assert (working.letter_index, working.send_no, working.preview_stale) == (
        1,
        2,
        True,
    )
    assert db_session.get(Report, report_id).status == "ISSUED"
    assert client.post(next_base + ":generate").status_code == 200
    issued = _issue(client, next_base)
    assert issued.status_code == 200, issued.text
    assert issued.json()["file_names"]["pdf"].endswith("_A_第2次送出.pdf")
    events = client.get(next_base + "/events", params={"audience": "INTERNAL"})
    assert events.status_code == 200, events.text
    issued_events = [
        event for event in events.json()["items"] if event["kind"] == "ISSUED"
    ]
    assert sorted(event["preview_no"] for event in issued_events) == [1, 3]
