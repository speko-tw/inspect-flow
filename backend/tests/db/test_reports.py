"""RPT-AC09、AC19、AC24：合成資料，經正式 migration 寫入雙資料庫。"""

from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import (
    ColumnDefault,
    Engine,
    Uuid,
    event,
    func,
    insert,
    inspect,
    select,
    text,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.auth.dependencies import get_db
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.clock import utc_now
from app.db.engine import create_engine_from_settings
from app.main import create_app
from app.models import (
    AuditLog,
    Evidence,
    EvidenceVariant,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    Report,
    ReportCompanyRoleMapping,
    ReportEvent,
    ReportGenerationAttempt,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportSelection,
    ReportSequence,
    ReportSeries,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from app.services import audit as audit_service
from app.services import report_generation as generation
from app.services.report_photo_assets import (
    ReportPhotoBlobError,
    acquire_report_photo_blob,
    create_issued_photo_references,
    release_report_photo_references,
    schedule_unreferenced_storage_cleanup,
)
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    cancel_draft,
    complete_preview,
    create_draft,
    create_revision,
    fail_preview,
    issue_verified_report,
    rename_document,
    start_preview,
    supersede_report,
)
from app.storage import LocalStorage
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.report_snapshots import snapshot_payload

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"
_NOW = datetime(2026, 1, 1, tzinfo=UTC)
_PRE_M1 = "d8f914a7c201"
_REPORTS_PARENT = "c879a1b2c3d4"
_PHOTO_PARENT = "2f1088c7d4a1"
_PHOTO_REVISION = "c204d5e6f7a8"
_ISSUANCE_PARENT = "b1223a0922001"
_ISSUANCE_REVISION = "c905a1e00001"
_MODELS = (
    ReportSequence,
    ReportSeries,
    Report,
    ReportSnapshot,
    ReportGenerationAttempt,
    ReportTemplate,
    ReportTemplateVersion,
    ReportSelection,
    ReportCompanyRoleMapping,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportEvent,
)


@pytest.fixture
def world(db_url):
    command.upgrade(Config(str(_CONFIG)), "head")
    engine = create_engine_from_settings(db_url)
    with Session(engine) as session:
        actor = create_root_user_with_company(session, "RPT898")
        audit = dict(created_by=actor.id, updated_by=actor.id)
        project = Project(
            project_code="RPT898",
            name="示範工程",
            client_name="示範業主",
            site_location="示範現場",
            **audit,
        )
        template = ReportTemplate(name="示範樣板", **audit)
        session.add_all([project, template])
        session.flush()
        version = ReportTemplateVersion(
            template_id=template.id,
            version=1,
            docx_storage_key="synthetic/template",
            mapping_json={},
            **audit,
        )
        session.add(version)
        session.flush()
        template.active_version_id = version.id
        session.commit()
        yield session, actor, project, template, version
    engine.dispose()


@pytest.fixture
def pre_m1_world(db_url, monkeypatch):
    """在 M1 父版建立報告資料，尚未執行 domain reset。"""
    command.upgrade(Config(str(_CONFIG)), _PRE_M1)
    engine = create_engine_from_settings(db_url)
    with Session(engine) as session:
        actor = create_root_user_with_company(session, "RPT898-HISTORY")
        from tests.db.historical_models import bind_historical_models

        historical_models: dict = {"Project": Project}
        historical_models["Report"] = Report
        bind_historical_models(historical_models, session.connection())
        historical_project = historical_models["Project"]
        historical_report = historical_models["Report"]
        historical_report.__table__.c.issued_by.type = Uuid()
        default_attribute = "default"
        setattr(
            historical_report.__table__.c.text_overrides_json,
            default_attribute,
            ColumnDefault(dict),
        )
        series_attribute = "series"
        setattr(
            historical_report,
            series_attribute,
            property(
                fset=lambda report, series: setattr(
                    report, "series_id", series.id
                )
            ),
        )
        from app.services import report_state

        monkeypatch.setattr(report_state, "Report", historical_report)
        session.info["historical_report_model"] = historical_report
        audit = dict(created_by=actor.id, updated_by=actor.id)
        project = historical_project(
            project_code="RPT898-HISTORY",
            name="示範工程",
            client_name="示範業主",
            site_location="示範現場",
            **audit,
        )
        template = ReportTemplate(name="示範樣板", **audit)
        session.add_all([project, template])
        session.flush()
        version = ReportTemplateVersion(
            template_id=template.id,
            version=1,
            docx_storage_key="synthetic/template",
            mapping_json={},
            **audit,
        )
        session.add(version)
        session.flush()
        template.active_version_id = version.id
        session.commit()
        yield session, actor, project, template, version
    engine.dispose()


def _draft(world, number=None):
    session, actor, project, _, version = world
    historical = session.info.get("historical_report_model")
    if historical is not None:
        # 升降版種子只用當時的schema；現行service依賴M3設定及事件，
        # 不能要求舊資料庫已有未來欄位或表。現行狀態測試仍走正式service。
        assert number is None
        audit = dict(created_by=actor.id, updated_by=actor.id)
        session.add(
            ReportSequence(
                project_id=project.id,
                scope_key="",
                last_sequence=1,
                **audit,
            )
        )
        series = ReportSeries(
            project_id=project.id,
            document_number="RPT-000001",
            **audit,
        )
        session.add(series)
        session.flush()
        report = historical(
            series_id=series.id,
            project_id=project.id,
            revision=1,
            template_version_id=version.id,
            status="DRAFT",
            form_revision=1,
            preview_stale=False,
            text_overrides_json={},
            **audit,
        )
        session.add(report)
        session.flush()
        return report
    return create_draft(
        session,
        project_id=project.id,
        template_version_id=version.id,
        actor_id=actor.id,
        document_number=number,
    )


def _report_client(session, actor, *, raise_server_exceptions=True):
    app = create_app()

    def override_db():
        return session

    app.dependency_overrides[get_db] = override_db
    client = TestClient(
        app,
        base_url="https://testserver",
        raise_server_exceptions=raise_server_exceptions,
    )
    _, token = create_session(session, actor)
    session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _seed_running_attempt(session, report, actor, *, generating):
    now = utc_now()
    snapshot_id = uuid4()
    source_hash = "a" * 64
    payload = snapshot_payload(
        report={"id": str(report.id), "snapshot_id": str(snapshot_id)},
        source_revision_hash=source_hash,
    )
    snapshot = ReportSnapshot(
        id=snapshot_id,
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash=source_hash,
        data_snapshot_json=payload,
        snapshot_sha256=generation._snapshot_hash(payload),
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(snapshot)
    session.flush()
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        idempotency_key=uuid4().hex,
        snapshot_id=snapshot.id,
        status="RUNNING",
        origin_status="DRAFT",
        started_at=now,
        finished_at=None,
        error_code=None,
        lease_expires_at=now + timedelta(minutes=10),
        worker_heartbeat_at=now,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(attempt)
    session.flush()
    if generating:
        start_preview(report, attempt)
    session.commit()
    return attempt.id, snapshot.id


def _verify_running_attempt(bind, report_id, attempt_id, snapshot_id):
    with Session(bind) as verify:
        report = verify.get(Report, report_id)
        attempt = verify.get(ReportGenerationAttempt, attempt_id)
        snapshot = verify.get(ReportSnapshot, snapshot_id)
        assert report is not None
        assert report.status == "GENERATING"
        assert report.snapshot_id is None
        assert report.preview_docx_storage_key is None
        assert report.preview_pdf_storage_key is None
        assert report.preview_docx_sha256 is None
        assert report.preview_pdf_sha256 is None
        assert report.preview_docx_byte_size is None
        assert report.preview_pdf_byte_size is None
        assert attempt is not None
        assert attempt.status == "RUNNING"
        assert attempt.snapshot_id == snapshot_id
        assert snapshot is not None
        assert snapshot.report_id == report_id
        assert snapshot.data_snapshot_json["source_revision_hash"] == "a" * 64


def _preview(world, report):
    session, actor, *_ = world
    audit = dict(created_by=actor.id, updated_by=actor.id)
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash="a" * 64,
        data_snapshot_json=snapshot_payload(synthetic=True),
        snapshot_sha256=uuid4().hex * 2,
        **audit,
    )
    session.add(snapshot)
    session.flush()
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        snapshot_id=snapshot.id,
        idempotency_key=uuid4().hex,
        status="RUNNING",
        origin_status=report.status,
        started_at=_NOW,
        lease_expires_at=_NOW + timedelta(minutes=5),
        worker_heartbeat_at=_NOW,
        **audit,
    )
    session.add(attempt)
    session.flush()
    start_preview(report, attempt)
    files = VerifiedReportFiles(
        f"{attempt.id}/preview.docx",
        f"{attempt.id}/preview.pdf",
        "b" * 64,
        "c" * 64,
        123,
        456,
    )
    complete_preview(
        report,
        attempt,
        snapshot,
        files,
        source_revision_hash="a" * 64,
        now=_NOW,
    )
    session.flush()
    return snapshot, attempt


def _issue(world, report, previous=None):
    session, actor, *_ = world
    snapshot, attempt = _preview(world, report)
    files = VerifiedReportFiles(
        f"{attempt.id}/issued.docx",
        f"{attempt.id}/issued.pdf",
        "d" * 64,
        "e" * 64,
        789,
        1011,
    )
    issue_verified_report(
        report,
        snapshot,
        files,
        source_revision_hash="a" * 64,
        actor_id=actor.id,
        now=_NOW,
    )
    if previous is not None:
        supersede_report(previous, report)
        # RPT-R15：同交易先釋放現行版索引，再登記新版。
        session.flush([previous])
    session.flush()


def _report_generation_world(session, actor):
    from tests.services.test_report_selection import _world as selection_world

    return selection_world(session, actor)


def _report_generation_selections(world):
    return [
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
        {
            "selection_type": "measurement",
            "source_record_id": world["measurement"].id,
            "selected": True,
        },
    ]


def _assert_report_generation_failure(
    session, project_id, source_report_id, *, error_code, snapshot_expected
):
    session.commit()
    engine = session.get_bind()
    with Session(engine) as verify:
        reports = verify.scalars(
            select(Report).where(
                Report.project_id == project_id,
                Report.id != source_report_id,
            )
        ).all()
        assert len(reports) == 1
        report = reports[0]
        attempts = verify.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report.id
            )
        ).all()
        assert len(attempts) == 1
        attempt = attempts[0]
        events = verify.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "report.generation_failed",
                AuditLog.entity_id == report.id,
            )
        ).all()
        assert len(events) == 1
        assert events[0].project_id == project_id
        assert events[0].created_by == report.created_by
        assert events[0].before is None
        assert events[0].after == {
            "attempt_id": str(attempt.id),
            "error_code": error_code,
        }
        assert report.status == "DRAFT"
        assert report.preview_docx_storage_key is None
        assert report.preview_pdf_storage_key is None
        assert report.snapshot_id is None
        assert attempt.status == "FAILED"
        assert attempt.error_code == error_code
        if snapshot_expected:
            assert attempt.snapshot_id is not None
            snapshot = verify.get(ReportSnapshot, attempt.snapshot_id)
            assert snapshot is not None
            assert snapshot.report_id == report.id
            assert snapshot.form_revision == report.form_revision
            assert snapshot.data_snapshot_json
            assert snapshot.snapshot_sha256 == generation._snapshot_hash(
                snapshot.data_snapshot_json
            )
        else:
            assert attempt.snapshot_id is None
            assert (
                verify.scalar(
                    select(ReportSnapshot.id).where(
                        ReportSnapshot.report_id == report.id
                    )
                )
                is None
            )
        return report.id


def test_report_generation_view_model_failure_persists_on_database_backend(
    world, tmp_path, monkeypatch
):
    session, actor, *_ = world
    selections = _report_generation_world(session, actor)
    storage = LocalStorage(tmp_path / "uploads")
    view_model_calls = 0
    monkeypatch.setattr(
        audit_service, "get_current_operator", lambda _session: actor
    )

    def fail_view_model(*args, **kwargs):
        nonlocal view_model_calls
        view_model_calls += 1
        raise generation.ReportGenerationError("GENERATION_FAILED")

    monkeypatch.setattr(generation, "build_report_view_model", fail_view_model)
    result = generation.generate_report(
        session,
        storage,
        project_id=selections["project"].id,
        actor_id=actor.id,
        selections=_report_generation_selections(selections),
    )

    assert isinstance(result, generation.GenerationFailure)
    assert view_model_calls == 1
    assert result.status_code == 503
    assert result.details == {"code": "GENERATION_FAILED"}
    _assert_report_generation_failure(
        session,
        selections["project"].id,
        selections["report"].id,
        error_code="GENERATION_FAILED",
        snapshot_expected=False,
    )


def test_report_generation_snapshot_check_failure_persists_on_database_backend(
    world, tmp_path, monkeypatch, caplog
):
    session, actor, *_ = world
    selections = _report_generation_world(session, actor)
    storage = LocalStorage(tmp_path / "uploads")
    monkeypatch.setattr(
        audit_service, "get_current_operator", lambda _session: actor
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"docx"
    )

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        return b"%PDF-1.7\nsynthetic\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)

    check_attempts = 0

    def violate_snapshot_check(target, flush_context, instances):
        nonlocal check_attempts
        for snapshot in target.new:
            if isinstance(snapshot, ReportSnapshot):
                check_attempts += 1
                snapshot.form_revision = 0

    event.listen(Session, "before_flush", violate_snapshot_check)
    try:
        result = generation.generate_report(
            session,
            storage,
            project_id=selections["project"].id,
            actor_id=actor.id,
            selections=_report_generation_selections(selections),
        )
    finally:
        event.remove(Session, "before_flush", violate_snapshot_check)

    assert isinstance(result, generation.GenerationFailure)
    assert check_attempts == 1
    assert "error_type=IntegrityError" in caplog.text
    assert result.status_code == 503
    assert result.details == {"code": "GENERATION_FAILED"}
    _assert_report_generation_failure(
        session,
        selections["project"].id,
        selections["report"].id,
        error_code="GENERATION_FAILED",
        snapshot_expected=False,
    )


def test_pdf_and_delete_failure_persist_on_database_backend(
    world, tmp_path, monkeypatch, caplog
):
    session, actor, *_ = world
    selections = _report_generation_world(session, actor)
    storage_root = tmp_path / "uploads"
    storage = LocalStorage(storage_root)
    original_save = LocalStorage.save
    saved_keys = []
    save_count = 0
    deleted_keys = []
    monkeypatch.setattr(
        audit_service, "get_current_operator", lambda _session: actor
    )

    def fail_pdf_save(self, source):
        nonlocal save_count
        save_count += 1
        if save_count == 3:
            raise OSError("synthetic PDF save failure")
        key = original_save(self, source)
        saved_keys.append(key)
        return key

    def fail_delete(self, key):
        deleted_keys.append(key)
        raise OSError("synthetic artifact delete failure")

    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"docx"
    )

    def convert(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        return b"%PDF-1.7\nsynthetic\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    monkeypatch.setattr(LocalStorage, "save", fail_pdf_save)
    monkeypatch.setattr(LocalStorage, "delete", fail_delete)
    result = generation.generate_report(
        session,
        storage,
        project_id=selections["project"].id,
        actor_id=actor.id,
        selections=_report_generation_selections(selections),
    )

    assert isinstance(result, generation.GenerationFailure)
    assert save_count == 3
    assert result.status_code == 503
    assert result.details == {"code": "STORAGE_UNAVAILABLE"}
    _assert_report_generation_failure(
        session,
        selections["project"].id,
        selections["report"].id,
        error_code="STORAGE_UNAVAILABLE",
        snapshot_expected=True,
    )
    assert len(saved_keys) == 2
    orphan_key = saved_keys[-1]
    assert deleted_keys == [orphan_key]
    assert str(orphan_key) in caplog.text
    assert (storage_root / str(orphan_key)).is_file()
    assert set(storage.iter_keys()) == set(saved_keys)


def test_failed_regeneration_preserves_previous_snapshot_on_database_backend(
    world, tmp_path, monkeypatch
):
    session, actor, *_ = world
    selections = _report_generation_world(session, actor)
    project_id = selections["project"].id
    storage = LocalStorage(tmp_path / "uploads")
    monkeypatch.setattr(
        audit_service, "get_current_operator", lambda _session: actor
    )
    monkeypatch.setattr(
        generation, "render_report", lambda *args, **kwargs: b"preview-docx"
    )
    conversion_count = 0

    def convert(_docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        nonlocal conversion_count
        conversion_count += 1
        if conversion_count == 2:
            raise OSError("synthetic regeneration conversion failure")
        return b"%PDF-1.7\nfirst-preview\n%%EOF"

    monkeypatch.setattr(generation, "convert_docx_to_pdf", convert)
    created = generation.generate_report(
        session,
        storage,
        project_id=project_id,
        actor_id=actor.id,
        selections=_report_generation_selections(selections),
    )
    assert isinstance(created, dict)
    report_id = created["report_id"]
    assert isinstance(report_id, UUID)
    session.commit()

    with Session(session.get_bind()) as verify:
        previous = verify.get(Report, report_id)
        assert previous is not None
        previous_snapshot_id = previous.snapshot_id
        previous_keys = (
            previous.preview_docx_storage_key,
            previous.preview_pdf_storage_key,
        )
        previous_hashes = (
            previous.preview_docx_sha256,
            previous.preview_pdf_sha256,
        )
        previous_sizes = (
            previous.preview_docx_byte_size,
            previous.preview_pdf_byte_size,
        )
        with storage.open(UUID(previous_keys[0])) as docx_file:
            old_docx = docx_file.read()
        with storage.open(UUID(previous_keys[1])) as pdf_file:
            old_pdf = pdf_file.read()

    failed = generation.regenerate_report(
        session,
        storage,
        project_id=project_id,
        report_id=report_id,
        actor_id=actor.id,
    )
    assert isinstance(failed, generation.GenerationFailure)
    assert failed.status_code == 503
    session.commit()

    with Session(session.get_bind()) as verify:
        report = verify.get(Report, report_id)
        assert report is not None
        assert report.status == "PENDING_ISSUE"
        assert report.preview_stale is True
        assert report.snapshot_id == previous_snapshot_id
        assert (
            report.preview_docx_storage_key,
            report.preview_pdf_storage_key,
        ) == previous_keys
        assert (
            report.preview_docx_sha256,
            report.preview_pdf_sha256,
        ) == previous_hashes
        assert (
            report.preview_docx_byte_size,
            report.preview_pdf_byte_size,
        ) == previous_sizes
        attempts = verify.scalars(
            select(ReportGenerationAttempt)
            .where(ReportGenerationAttempt.report_id == report_id)
            .order_by(ReportGenerationAttempt.started_at)
        ).all()
        assert [attempt.status for attempt in attempts] == [
            "SUCCEEDED",
            "FAILED",
        ]
        failed_attempt = attempts[-1]
        assert failed_attempt.snapshot_id is not None
        assert failed_attempt.snapshot_id != report.snapshot_id
        failed_snapshot = verify.get(
            ReportSnapshot, failed_attempt.snapshot_id
        )
        assert failed_snapshot is not None
        assert failed_snapshot.report_id == report.id
        assert failed_snapshot.data_snapshot_json
        assert failed_snapshot.snapshot_sha256 == generation._snapshot_hash(
            failed_snapshot.data_snapshot_json
        )
        with storage.open(UUID(previous_keys[0])) as docx_file:
            assert docx_file.read() == old_docx
        with storage.open(UUID(previous_keys[1])) as pdf_file:
            assert pdf_file.read() == old_pdf


def _photo(world, report):
    session, actor, project, *_ = world
    audit = dict(created_by=actor.id, updated_by=actor.id)
    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="示範項目",
        instruction="示範",
        source_template_name="示範",
        applied_at=_NOW,
        **audit,
    )
    session.add(item)
    session.flush()
    task = InspectionTask(
        project_id=project.id,
        name="示範任務",
        inspection_type="TEST",
        system_name="DEMO",
        creation_group_id=uuid4(),
        **audit,
    )
    session.add(task)
    session.flush()
    detail = TaskInspectionItem(
        task_id=task.id,
        project_id=project.id,
        project_inspection_item_id=item.id,
        **audit,
    )
    session.add(detail)
    session.flush()
    session.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=detail.id,
            revision=1,
            source_standard_revision=1,
            title="示範",
            instruction="示範",
            source_template_name="示範",
            **audit,
        )
    )
    session.flush()
    evidence = Evidence(
        project_id=project.id,
        task_id=task.id,
        task_inspection_item_id=detail.id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="f" * 64,
        is_overview=True,
        uploader_snapshot={},
        label_source={},
        **audit,
    )
    session.add(evidence)
    session.flush()
    ref = ReportPhotoReference(
        report_id=report.id, evidence_id=evidence.id, issued=False, **audit
    )
    session.add(ref)
    session.flush()
    return ref


def _pre_m1_photo(world, report):
    """以真實舊表的 Core seed 保留外鍵，不載入現行任務域欄位。"""
    from tests.db.historical_models import bind_historical_models

    session, actor, project, *_ = world
    connection = session.connection()
    models: dict = {
        "InspectionPlan": object(),
        "InspectionTask": InspectionTask,
        "ProjectInspectionItem": ProjectInspectionItem,
        "TaskInspectionItem": TaskInspectionItem,
        "TaskRequirementSnapshot": TaskRequirementSnapshot,
        "Evidence": Evidence,
        "ReportPhotoReference": ReportPhotoReference,
    }
    bind_historical_models(models, connection)
    audit = dict(created_by=actor.id, updated_by=actor.id)
    plan_id, task_id, item_id, detail_id, evidence_id, reference_id = (
        uuid4() for _ in range(6)
    )

    def seed(name, /, **values):
        connection.execute(
            insert(models[name].__table__).values(
                created_at=_NOW, updated_at=_NOW, **audit, **values
            )
        )

    seed(
        "InspectionPlan",
        id=plan_id,
        project_id=project.id,
        name="migration fixture",
        status="DRAFT",
        is_archived=False,
    )
    seed(
        "InspectionTask",
        id=task_id,
        project_id=project.id,
        plan_id=plan_id,
        name="migration fixture",
        status="PENDING",
        inspection_level="self_inspection",
        proxy_entry=False,
    )
    seed(
        "ProjectInspectionItem",
        id=item_id,
        project_id=project.id,
        sequence=1,
        title="migration fixture",
        instruction="fixture",
        source_template_name="fixture",
        applied_at=_NOW,
        standard_revision=1,
        is_active=True,
    )
    seed(
        "TaskInspectionItem",
        id=detail_id,
        project_id=project.id,
        task_id=task_id,
        project_inspection_item_id=item_id,
        item_status="PENDING",
        needs_reinspection=False,
    )
    seed(
        "TaskRequirementSnapshot",
        task_inspection_item_id=detail_id,
        revision=1,
        source_standard_revision=1,
        title="migration fixture",
        instruction="fixture",
        source_template_name="fixture",
        is_current=True,
    )
    seed(
        "Evidence",
        id=evidence_id,
        project_id=project.id,
        task_id=task_id,
        task_inspection_item_id=detail_id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="f" * 64,
        is_overview=True,
        uploader_snapshot={},
        label_source={},
        label_layer={
            "enabled": True,
            "corner": "bottom_left",
            "offset_x": 0,
            "offset_y": 0,
            "size": "medium",
            "style": "dark",
            "border": True,
            "overrides": {},
        },
    )
    seed(
        "ReportPhotoReference",
        id=reference_id,
        report_id=report.id,
        evidence_id=evidence_id,
        issued=False,
    )
    # 報告引用欄位在 D8 與 c204 相同；後續變更仍受正式 ORM hook 約束。
    return session.scalars(
        select(ReportPhotoReference).where(
            ReportPhotoReference.id == reference_id
        )
    ).one()


def _office_variant(world, evidence_id, content):
    session, actor, *_ = world
    variant = EvidenceVariant(
        evidence_id=evidence_id,
        variant_type="OFFICE",
        storage_key=uuid4(),
        content_type="image/jpeg",
        byte_size=len(content),
        sha256=sha256(content).hexdigest(),
        width=10,
        height=10,
        **dict(created_by=actor.id, updated_by=actor.id),
    )
    session.add(variant)
    session.flush()
    return variant


def _commit_issue_with_photo(
    world, report, evidence_id, content, storage, *, previous=None
):
    session, actor, *_ = world
    snapshot, _ = _preview(world, report)
    create_issued_photo_references(
        session,
        storage,
        report_id=report.id,
        actor_id=actor.id,
        photos=[(evidence_id, sha256(content).hexdigest(), content)],
    )
    issue_verified_report(
        report,
        snapshot,
        VerifiedReportFiles(
            f"{report.id}/issued.docx",
            f"{report.id}/issued.pdf",
            "d" * 64,
            "e" * 64,
            789,
            1011,
        ),
        source_revision_hash="a" * 64,
        actor_id=actor.id,
        now=_NOW,
    )
    if previous is not None:
        supersede_report(previous, report)
        session.flush([previous])
    session.flush()


def _synthetic_photo(color: str = "teal"):
    image = BytesIO()
    Image.new("RGB", (24, 16), color).save(image, format="JPEG")
    return image.getvalue()


def test_schema_fields_and_circular_foreign_keys(world):
    """AC19：九表欄位無遺漏，實際 schema 具有循環外鍵。"""
    session, *_ = world
    inspector = inspect(session.connection())
    for model in _MODELS:
        assert {
            c["name"] for c in inspector.get_columns(model.__tablename__)
        } == {c.name for c in model.__table__.columns}
    for table, fk in (
        ("reports", "fk_reports_owned_snapshot"),
        ("report_templates", "fk_report_templates_owned_active_version"),
    ):
        assert fk in {f["name"] for f in inspector.get_foreign_keys(table)}
    assert "document_number" not in Report.__table__.columns
    assert len(_MODELS) == 12


def test_print_ready_event_database_constraints(world):
    """RPT-AC72：PRINT_READY/PRINT 可寫入，錯誤觀眾或槽位會被拒絕。"""
    session, actor, project, *_ = world
    report = _draft(world)
    session.flush()
    valid = ReportEvent(
        project_id=project.id,
        series_id=report.series_id,
        report_id=report.id,
        kind="PRINT_READY",
        audience="INTERNAL",
        occurred_on=date(2026, 1, 1),
        slot="PRINT",
        slot_no=1,
        actor_id=actor.id,
        actor_name="示範使用者",
        created_at=_NOW,
    )
    session.add(valid)
    session.flush()

    with pytest.raises(IntegrityError):
        with session.begin_nested():
            session.add(
                ReportEvent(
                    project_id=project.id,
                    series_id=report.series_id,
                    report_id=report.id,
                    kind="PRINT_READY",
                    audience="EXTERNAL",
                    occurred_on=date(2026, 1, 1),
                    slot="PRINT",
                    slot_no=2,
                    actor_id=actor.id,
                    actor_name="示範使用者",
                    created_at=_NOW,
                )
            )
            session.flush()

    with pytest.raises(IntegrityError):
        with session.begin_nested():
            session.add(
                ReportEvent(
                    project_id=project.id,
                    series_id=report.series_id,
                    report_id=report.id,
                    kind="PRINT_READY",
                    audience="INTERNAL",
                    occurred_on=date(2026, 1, 1),
                    slot="PAPER_RETURN",
                    slot_no=3,
                    actor_id=actor.id,
                    actor_name="示範使用者",
                    created_at=_NOW,
                )
            )
            session.flush()


def test_initial_cancel_reuses_number_with_new_series_and_tombstone(world):
    """AC24：原編號的新系列從 REV.1 開始，舊系列不可恢復。"""
    session, actor, *_ = world
    report = _draft(world)
    _preview(world, report)
    ref = _photo(world, report)
    photo_id, old_series_id = ref.id, report.series_id
    number = report.document_number
    session.commit()
    assert len(cancel_draft(session, report, actor_id=actor.id)) == 2
    session.commit()
    assert report.status == "CANCELLED"
    assert report.snapshot_id is None
    assert report.preview_docx_byte_size is None
    assert report.preview_pdf_byte_size is None
    assert session.get(ReportPhotoReference, photo_id) is None
    assert session.get(ReportSeries, old_series_id).released_at is not None
    new = _draft(world, number)
    session.commit()
    assert new.series_id != old_series_id
    assert new.revision_label == "A"
    assert report.status == "CANCELLED"
    with pytest.raises(ReportStateError, match="SERIES_RELEASED"):
        create_revision(session, report, actor_id=actor.id)


def test_revision_cancel_keeps_number_and_issued_photo_skips_tombstone(world):
    """AC09/24：取消 REV.2 後為 REV.3，REV.1 及照片引用維持核發。"""
    session, actor, *_ = world
    first = _draft(world)
    ref = _photo(world, first)
    _issue(world, first)
    ref.issued, ref.source_sha256 = True, "f" * 64
    ref.report_storage_key = "synthetic/issued-photo"
    session.commit()
    second = create_revision(session, first, actor_id=actor.id)
    second_ref = ReportPhotoReference(
        report_id=second.id,
        evidence_id=ref.evidence_id,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(second_ref)
    session.commit()
    ref_id, second_ref_id = ref.id, second_ref.id
    number = second.document_number
    with pytest.raises(ReportStateError, match="NUMBER_LOCKED"):
        rename_document(session, second, "OTHER", actor_id=actor.id)
    cancel_draft(session, second, actor_id=actor.id)
    session.commit()
    third = create_revision(session, first, actor_id=actor.id)
    assert third.revision == 3
    assert third.document_number == number == first.document_number
    assert first.status == "ISSUED" and first.series.released_at is None
    assert session.get(ReportPhotoReference, ref_id).issued
    assert session.get(ReportPhotoReference, second_ref_id) is None
    session.commit()
    with pytest.raises(ReportStateError, match="DOCUMENT_NUMBER_CONFLICT"):
        with session.begin_nested():
            _draft(world, number)
    with pytest.raises(ReportStateError, match="INVALID_STATE"):
        cancel_draft(session, first, actor_id=actor.id)


def test_default_number_is_project_scoped_and_does_not_regress(world):
    session, actor, _, _, version = world
    first = _draft(world)
    cancel_draft(session, first, actor_id=actor.id)
    assert _draft(world).document_number == "RPT-000002"
    other = Project(
        project_code="RPT899",
        name="示範二",
        client_name="示範",
        site_location="示範",
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(other)
    session.flush()
    other_report = create_draft(
        session,
        project_id=other.id,
        template_version_id=version.id,
        actor_id=actor.id,
    )
    assert other_report.document_number == "RPT-000001"


def _scoped(world, floor="", *, code="HV", kind="RPT", prefix="DEMO"):
    """依組成自動配號，回傳新草稿；樓層範圍不屬於流水號範圍。"""
    session, actor, project, _, version = world
    return create_draft(
        session,
        project_id=project.id,
        template_version_id=version.id,
        actor_id=actor.id,
        numbering={
            "prefix": prefix,
            "floor_range": floor,
            "system_code": code,
            "document_type": kind,
        },
    )


@pytest.mark.parametrize("state", ["DRAFT", "ISSUED", "CANCELLED"])
def test_scoped_serial_continues_across_floors_after_manual_number(
    world, state
):
    """RPT-R10：手填的最大號不分樓層都要算，核發或捨棄後也一樣。"""
    session, actor, *_ = world
    manual = _draft(world)
    rename_document(session, manual, "DEMO-1F-HV-RPT-013", actor_id=actor.id)
    if state == "ISSUED":
        _issue(world, manual)
    elif state == "CANCELLED":
        cancel_draft(session, manual, actor_id=actor.id)
    session.commit()
    assert manual.status == state

    assert _scoped(world, "2F").document_number == "DEMO-2F-HV-RPT-014"
    assert _scoped(world, "1F").document_number == "DEMO-1F-HV-RPT-015"
    assert _scoped(world, "2F").document_number == "DEMO-2F-HV-RPT-016"


def test_scoped_serial_skips_manual_number_on_another_floor(world):
    """自動配號途中手填別的樓層，後續不得再配出同一個流水號。"""
    session, *_ = world
    serials = [_scoped(world, "1F").document_number[-3:] for _ in range(3)]
    assert serials == ["001", "002", "003"]
    _draft(world, "DEMO-2F-HV-RPT-005")
    session.commit()

    assert _scoped(world, "1F").document_number == "DEMO-1F-HV-RPT-006"


def test_scoped_serial_ignores_prefix_changes_and_visual_variants(world):
    """RPT-R10 的範圍沒有前綴：改過前綴、沒有前綴與全半形都要接續。"""
    session, *_ = world
    _draft(world, "OLD-1F-HV-RPT-007")
    session.commit()
    assert _scoped(world, "1F").document_number == "DEMO-1F-HV-RPT-008"

    _draft(world, "hv-ｒｐｔ-０１１")
    session.commit()
    assert _scoped(world, "2F").document_number == "DEMO-2F-HV-RPT-012"


@pytest.mark.parametrize(
    "manual",
    [
        "DEMO-1F-EL-RPT-013",
        "DEMO-1F-HV-CHK-013",
        # 只有部分字樣相同，不是同一個代碼或類型。
        "DEMO-1F-XHV-RPT-013",
        "DEMO-1F-HV-RPT-013-REV",
        "DEMO-1F-HV-RPT-A13",
    ],
)
def test_scoped_serial_is_independent_per_code_and_type(world, manual):
    session, *_ = world
    _draft(world, manual)
    session.commit()

    assert _scoped(world, "2F").document_number == "DEMO-2F-HV-RPT-001"


def test_scoped_serial_without_code_or_type_keeps_exact_segments(world):
    """任一段空白時分不出樓層與代碼，維持只比對完全相同的前段。"""
    session, *_ = world
    _draft(world, "DEMO-1F-RPT-013")
    _draft(world, "DEMO-1F-HV-013")
    session.commit()

    assert _scoped(world, "2F", code="").document_number == "DEMO-2F-RPT-001"
    assert _scoped(world, "1F", code="").document_number == "DEMO-1F-RPT-014"
    assert _scoped(world, "2F", kind="").document_number == "DEMO-2F-HV-001"
    assert _scoped(world, "1F", kind="").document_number == "DEMO-1F-HV-014"


def test_scoped_serial_ignores_numbers_beyond_integer_range(world):
    """超出範圍的手填數字仍是自訂編號，不得推進流水號。"""
    session, *_ = world
    _draft(world, "DEMO-1F-HV-RPT-9223372036854775808")
    session.commit()

    assert _scoped(world, "2F").document_number == "DEMO-2F-HV-RPT-001"


def test_concurrent_scoped_allocation_waits_for_manual_number(world):
    """另一人手填中尚未提交時，自動配號要等它提交並接在後面。"""
    import time
    from concurrent.futures import ThreadPoolExecutor

    session, actor, project, _, version = world
    report = _draft(world)
    session.commit()
    engine = session.get_bind()
    report_id, actor_id, project_id = report.id, actor.id, project.id
    version_id = version.id

    def allocate(floor):
        with Session(engine) as other:
            created = create_draft(
                other,
                project_id=project_id,
                template_version_id=version_id,
                actor_id=actor_id,
                numbering={
                    "prefix": "DEMO",
                    "floor_range": floor,
                    "system_code": "HV",
                    "document_type": "RPT",
                },
            )
            number = created.document_number
            other.commit()
            return number

    with Session(engine) as holder:
        manual = holder.get(Report, report_id)
        assert manual is not None
        rename_document(
            holder, manual, "DEMO-1F-HV-RPT-013", actor_id=actor_id
        )
        holder.flush()
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(allocate, floor) for floor in ("2F", "3F")]
            time.sleep(1.0)
            assert not any(future.done() for future in futures)
            holder.commit()
            numbers = [future.result(timeout=30) for future in futures]
    assert sorted(number[-3:] for number in numbers) == ["014", "015"]


def test_default_number_does_not_regress_after_renamed_draft_is_cancelled(
    world,
):
    session, actor, *_ = world
    _draft(world)
    renamed = _draft(world)
    rename_document(session, renamed, "CUSTOM", actor_id=actor.id)
    cancel_draft(session, renamed, actor_id=actor.id)

    assert _draft(world).document_number == "RPT-000003"


def test_default_number_advances_past_higher_explicit_rename(world):
    session, actor, *_ = world
    renamed = _draft(world)
    rename_document(session, renamed, "RPT-000010", actor_id=actor.id)
    rename_document(session, renamed, "CUSTOM", actor_id=actor.id)
    cancel_draft(session, renamed, actor_id=actor.id)

    assert _draft(world).document_number == "RPT-000011"


@pytest.mark.parametrize(
    "number",
    [
        "RPT-2147483648",
        "RPT-9223372036854775807",
        "RPT-9223372036854775808",
        "RPT-" + "9" * 96,
    ],
)
def test_numeric_custom_numbers_above_integer_range_do_not_break_defaults(
    world, number
):
    session, *_ = world
    assert _draft(world, number).document_number == number
    session.commit()

    assert _draft(world).document_number == "RPT-000001"


def test_default_number_at_integer_limit_fails_with_report_state_error(world):
    session, *_ = world
    _draft(world, "RPT-2147483646")
    session.commit()

    last_valid = _draft(world)
    assert last_valid.document_number == "RPT-2147483647"
    session.commit()

    with pytest.raises(ReportStateError, match="NUMBER_SEQUENCE_EXHAUSTED"):
        _draft(world)


def test_large_renamed_number_does_not_break_default_after_commit(world):
    session, actor, *_ = world
    report = _draft(world)
    rename_document(
        session, report, "RPT-9223372036854775808", actor_id=actor.id
    )
    session.commit()

    assert _draft(world).document_number == "RPT-000002"


def test_duplicate_reserved_number_revision_and_cross_project_rejected(world):
    session, actor, project, _, version = world
    first = _draft(world, "CUSTOM")
    session.commit()
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            # 服務層先擋視覺重複；此例直接驗資料庫的精確唯一約束。
            session.add(
                ReportSeries(
                    project_id=project.id,
                    document_number="CUSTOM",
                    created_by=actor.id,
                    updated_by=actor.id,
                )
            )
            session.flush()
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            session.add(
                Report(
                    series_id=first.series_id,
                    project_id=project.id,
                    revision=1,
                    template_version_id=version.id,
                    created_by=actor.id,
                    updated_by=actor.id,
                )
            )
            session.flush()
    other = Project(
        project_code="CROSS",
        name="示範",
        client_name="示範",
        site_location="示範",
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(other)
    session.flush()
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            session.add(
                Report(
                    series_id=first.series_id,
                    project_id=other.id,
                    revision=2,
                    template_version_id=version.id,
                    created_by=actor.id,
                    updated_by=actor.id,
                )
            )
            session.flush()


def test_foreign_keys_prevent_foreign_snapshot_predecessor_or_active_version(
    world,
):
    session, actor, _, template, _ = world
    first, other = _draft(world), _draft(world)
    snapshot, _ = _preview(world, first)
    session.commit()
    for field, value in (
        ("snapshot_id", snapshot.id),
        ("supersedes_report_id", first.id),
    ):
        with pytest.raises(IntegrityError):
            with session.begin_nested():
                setattr(other, field, value)
                session.flush()
    other_template = ReportTemplate(
        name="其他示範樣板", created_by=actor.id, updated_by=actor.id
    )
    session.add(other_template)
    session.flush()
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            other_template.active_version_id = template.active_version_id
            session.flush()


def test_unique_templates_selections_roles_and_attempts(world):
    session, actor, _, template, version = world
    report = _draft(world)
    snapshot, attempt = _preview(world, report)
    audit = dict(created_by=actor.id, updated_by=actor.id)
    source_id = uuid4()
    session.add_all(
        [
            ReportSelection(
                report_id=report.id,
                source_record_id=source_id,
                selection_type="POINT",
                selected=True,
                display_order=0,
                **audit,
            ),
            ReportCompanyRoleMapping(
                report_id=report.id,
                role_key="owner",
                field_overrides_json={},
                **audit,
            ),
        ]
    )
    session.commit()
    duplicates = [
        ReportTemplate(name=template.name, **audit),
        ReportTemplateVersion(
            template_id=template.id,
            version=version.version,
            docx_storage_key="different",
            mapping_json={},
            **audit,
        ),
        ReportSelection(
            report_id=report.id,
            source_record_id=source_id,
            selection_type="POINT",
            selected=False,
            display_order=1,
            **audit,
        ),
        ReportCompanyRoleMapping(
            report_id=report.id,
            role_key="owner",
            field_overrides_json={},
            **audit,
        ),
        ReportGenerationAttempt(
            report_id=report.id,
            snapshot_id=snapshot.id,
            idempotency_key=attempt.idempotency_key,
            status="RUNNING",
            origin_status="DRAFT",
            started_at=_NOW,
            lease_expires_at=_NOW,
            worker_heartbeat_at=_NOW,
            **audit,
        ),
    ]
    for duplicate in duplicates:
        with pytest.raises(IntegrityError):
            with session.begin_nested():
                session.add(duplicate)
                session.flush()


def test_revision_only_supersedes_after_success_and_cancel_rollback(world):
    session, actor, *_ = world
    first = _draft(world)
    _issue(world, first)
    session.commit()
    revision = create_revision(session, first, actor_id=actor.id)
    session.commit()
    cancel_draft(session, revision, actor_id=actor.id)
    session.rollback()
    assert revision.status == "DRAFT" and first.status == "ISSUED"
    _issue(world, revision, previous=first)
    session.commit()
    assert first.status == "SUPERSEDED" and revision.status == "ISSUED"
    assert first.issued_docx_storage_key is not None


def test_create_revision_copies_report_form_values_and_selections(world):
    session, actor, *_ = world
    first = _draft(world)
    first.optional_pages = ["cover", "owner_form"]
    first.name_override = "核發名稱"
    first.text_overrides_json = {"header.project": "核發工程"}
    _issue(world, first)
    audit = dict(created_by=actor.id, updated_by=actor.id)
    selection = ReportSelection(
        report_id=first.id,
        source_record_id=uuid4(),
        selection_type="POINT",
        selected=True,
        display_order=3,
        **audit,
    )
    role = ReportCompanyRoleMapping(
        report_id=first.id,
        role_key="owner",
        field_overrides_json={"name": "核發公司"},
        source_revision="r7",
        **audit,
    )
    session.add_all([selection, role])
    session.commit()

    revision = create_revision(session, first, actor_id=actor.id)
    assert revision.id is not None
    revision_id = revision.id

    assert revision.optional_pages == ["cover", "owner_form"]
    assert revision.optional_pages is not first.optional_pages
    assert revision.name_override == "核發名稱"
    assert revision.text_overrides_json == {"header.project": "核發工程"}
    copied_selection = session.scalar(
        select(ReportSelection).where(ReportSelection.report_id == revision.id)
    )
    copied_role = session.scalar(
        select(ReportCompanyRoleMapping).where(
            ReportCompanyRoleMapping.report_id == revision.id,
            ReportCompanyRoleMapping.role_key == "owner",
        )
    )
    assert set(
        session.scalars(
            select(ReportCompanyRoleMapping.role_key).where(
                ReportCompanyRoleMapping.report_id == revision.id
            )
        )
    ) == {"owner", "contractor", "supervisor"}
    assert copied_selection is not None
    assert (
        copied_selection.source_record_id,
        copied_selection.selection_type,
        copied_selection.selected,
        copied_selection.display_order,
    ) == (
        selection.source_record_id,
        selection.selection_type,
        selection.selected,
        selection.display_order,
    )
    assert copied_role is not None
    assert (
        copied_role.role_key,
        copied_role.company_id,
        copied_role.field_overrides_json,
        copied_role.source_revision,
    ) == (
        role.role_key,
        role.company_id,
        role.field_overrides_json,
        role.source_revision,
    )
    assert selection.report_id == first.id
    assert role.report_id == first.id
    assert first.name_override == "核發名稱"
    assert first.text_overrides_json == {"header.project": "核發工程"}
    assert revision.text_overrides_json is not first.text_overrides_json
    assert copied_role.field_overrides_json is not role.field_overrides_json
    copied_role.field_overrides_json["name"] = "新版公司"
    revision.text_overrides_json["header.project"] = "新版工程"
    assert role.field_overrides_json == {"name": "核發公司"}
    assert first.text_overrides_json == {"header.project": "核發工程"}
    session.rollback()
    assert session.get(Report, revision_id) is None
    assert (
        session.scalar(
            select(ReportSelection).where(
                ReportSelection.report_id == revision_id
            )
        )
        is None
    )
    assert (
        session.scalar(
            select(ReportCompanyRoleMapping).where(
                ReportCompanyRoleMapping.report_id == revision_id
            )
        )
        is None
    )
    restored = session.get(Report, first.id)
    assert restored is not None and restored.status == "ISSUED"
    assert restored.name_override == "核發名稱"
    assert restored.text_overrides_json == {"header.project": "核發工程"}


def test_current_issued_unique_index(world):
    session, actor, *_ = world
    first = _draft(world)
    _issue(world, first)
    session.commit()
    first_id = first.id
    revision = create_revision(session, first, actor_id=actor.id)
    snapshot, _ = _preview(world, revision)
    issue_verified_report(
        revision,
        snapshot,
        VerifiedReportFiles("new/docx", "new/pdf", "a" * 64, "b" * 64, 12, 34),
        source_revision_hash="a" * 64,
        actor_id=actor.id,
        now=_NOW,
    )
    with pytest.raises(IntegrityError):
        session.flush()
    session.rollback()
    assert session.get(Report, first_id).status == "ISSUED"


def test_report_photo_blob_is_shared_until_last_reference(world, tmp_path):
    session, actor, *_ = world
    storage = LocalStorage(tmp_path / "uploads")
    content = _synthetic_photo()
    first = _draft(world)
    first_reference = _photo(world, first)
    evidence_id = first_reference.evidence_id
    _office_variant(world, evidence_id, content)
    _commit_issue_with_photo(world, first, evidence_id, content, storage)
    session.commit()
    original_snapshot_id = first.snapshot_id

    second = create_revision(session, first, actor_id=actor.id)
    second_reference = ReportPhotoReference(
        report_id=second.id,
        evidence_id=evidence_id,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(second_reference)
    session.flush()
    _commit_issue_with_photo(
        world, second, evidence_id, content, storage, previous=first
    )
    session.commit()

    references = list(
        session.scalars(
            select(ReportPhotoReference).where(
                ReportPhotoReference.report_id.in_([first.id, second.id])
            )
        )
    )
    blobs = list(session.scalars(select(ReportPhotoBlob)))
    assert len(references) == 2
    assert len(blobs) == 1
    assert {reference.blob_id for reference in references} == {blobs[0].id}
    assert all(
        reference.source_sha256 == sha256(content).hexdigest()
        for reference in references
    )
    assert blobs[0].byte_size == len(content)
    assert len(list(storage.iter_keys())) == 1
    with storage.open(blobs[0].storage_key) as saved:
        assert saved.read() == content

    assert (
        release_report_photo_references(session, storage, report_id=first.id)
        == ()
    )
    session.commit()
    assert storage.open(blobs[0].storage_key).read() == content
    assert session.get(ReportSnapshot, original_snapshot_id) is not None
    assert session.get(ReportTemplateVersion, first.template_version_id)

    release_keys = release_report_photo_references(
        session, storage, report_id=second.id
    )
    assert release_keys == (blobs[0].storage_key,)
    with storage.open(blobs[0].storage_key) as saved:
        assert saved.read() == content
    session.commit()
    assert list(storage.iter_keys()) == []
    assert session.get(ReportSnapshot, second.snapshot_id) is not None


def test_photo_blob_project_scope_and_rollback_cleanup(world, tmp_path):
    session, actor, project, *_ = world
    storage = LocalStorage(tmp_path / "uploads")
    content = _synthetic_photo()
    digest = sha256(content).hexdigest()
    first = acquire_report_photo_blob(
        session,
        storage,
        project_id=project.id,
        source_sha256=digest,
        source_bytes=content,
        actor_id=actor.id,
    )
    other_project = Project(
        project_code="RPT898-OTHER",
        name="隔離工程",
        client_name="示範業主",
        site_location="示範現場",
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(other_project)
    session.flush()
    second = acquire_report_photo_blob(
        session,
        storage,
        project_id=other_project.id,
        source_sha256=digest,
        source_bytes=content,
        actor_id=actor.id,
    )
    assert first.id != second.id
    assert first.storage_key != second.storage_key
    assert len(list(storage.iter_keys())) == 2
    session.rollback()
    assert list(storage.iter_keys()) == []
    assert list(session.scalars(select(ReportPhotoBlob))) == []


@pytest.mark.sqlite_only
def test_photo_blob_acquire_rejects_external_sqlite_savepoint(world, tmp_path):
    session, actor, project, *_ = world
    engine = session.get_bind()
    storage = LocalStorage(tmp_path / "uploads")
    content = _synthetic_photo()
    with Session(engine) as worker:
        nested = worker.begin_nested()
        try:
            with pytest.raises(
                ReportPhotoBlobError, match="NESTED_TRANSACTION_UNSUPPORTED"
            ):
                acquire_report_photo_blob(
                    worker,
                    storage,
                    project_id=project.id,
                    source_sha256=sha256(content).hexdigest(),
                    source_bytes=content,
                    actor_id=actor.id,
                )
        finally:
            if nested.is_active:
                nested.rollback()
            worker.rollback()
    assert list(storage.iter_keys()) == []
    assert (
        session.scalar(select(func.count()).select_from(ReportPhotoBlob)) == 0
    )


@pytest.mark.parametrize("remove_blob_file", [False, True])
@pytest.mark.sqlite_only
def test_existing_photo_blob_acquire_rejects_external_sqlite_savepoint(
    world, tmp_path, remove_blob_file
):
    session, actor, project, *_ = world
    engine = session.get_bind()
    storage = LocalStorage(tmp_path / "uploads")
    content = _synthetic_photo()
    digest = sha256(content).hexdigest()
    blob = acquire_report_photo_blob(
        session,
        storage,
        project_id=project.id,
        source_sha256=digest,
        source_bytes=content,
        actor_id=actor.id,
    )
    session.commit()
    blob_id, project_id, storage_key = blob.id, project.id, blob.storage_key
    if remove_blob_file:
        storage.delete(storage_key)
    before_keys = set(storage.iter_keys())

    with Session(engine) as worker:
        nested = worker.begin_nested()
        try:
            with pytest.raises(
                ReportPhotoBlobError, match="NESTED_TRANSACTION_UNSUPPORTED"
            ):
                acquire_report_photo_blob(
                    worker,
                    storage,
                    project_id=project_id,
                    source_sha256=digest,
                    source_bytes=content,
                    actor_id=actor.id,
                )
        finally:
            if nested.is_active:
                nested.rollback()
            worker.rollback()

    assert set(storage.iter_keys()) == before_keys
    with Session(engine) as unchanged:
        persisted = unchanged.get(ReportPhotoBlob, blob_id)
        assert persisted is not None
        assert persisted.storage_key == storage_key
        assert persisted.sha256 == digest
        assert persisted.byte_size == len(content)


def test_blob_release_rollback_and_nested_rollback_keep_shared_bytes(
    world, tmp_path
):
    session, actor, *_ = world
    storage = LocalStorage(tmp_path / "uploads")
    content = _synthetic_photo()
    report = _draft(world)
    reference = _photo(world, report)
    _office_variant(world, reference.evidence_id, content)
    _commit_issue_with_photo(
        world, report, reference.evidence_id, content, storage
    )
    session.commit()
    blob = session.scalar(select(ReportPhotoBlob))
    assert blob is not None
    key = blob.storage_key

    nested = session.begin_nested()
    assert release_report_photo_references(
        session, storage, report_id=report.id
    ) == (key,)
    nested.rollback()
    session.commit()
    assert storage.open(key).read() == content
    assert session.scalar(select(ReportPhotoReference.id)) is not None

    release_report_photo_references(session, storage, report_id=report.id)
    session.rollback()
    assert storage.open(key).read() == content
    assert session.get(ReportPhotoBlob, blob.id) is not None

    release_report_photo_references(session, storage, report_id=report.id)
    session.commit()
    assert list(storage.iter_keys()) == []


@pytest.mark.parametrize("commit", [True, False])
def test_replaced_preview_cleanup_waits_for_outer_commit(
    world, tmp_path, commit
):
    session, actor, *_ = world
    storage = LocalStorage(tmp_path / "uploads")
    report = _draft(world)
    old_keys = (uuid4(), uuid4())
    for key in old_keys:
        storage.restore(key, BytesIO(b"old preview"))
    report.preview_docx_storage_key = str(old_keys[0])
    report.preview_pdf_storage_key = str(old_keys[1])
    session.commit()

    _preview(world, report)
    assert schedule_unreferenced_storage_cleanup(
        session, storage, str(old_keys[0])
    )
    assert schedule_unreferenced_storage_cleanup(
        session, storage, str(old_keys[1])
    )
    if commit:
        session.commit()
        for key in old_keys:
            with pytest.raises(FileNotFoundError):
                storage.open(key)
    else:
        session.rollback()
        for key in old_keys:
            with storage.open(key) as saved:
                assert saved.read() == b"old preview"
        session.refresh(report)
        assert report.preview_docx_storage_key == str(old_keys[0])
        assert report.preview_pdf_storage_key == str(old_keys[1])


def test_photo_blob_rejects_wrong_source_digest(world, tmp_path):
    session, actor, project, *_ = world
    storage = LocalStorage(tmp_path / "uploads")
    with pytest.raises(ReportPhotoBlobError, match="PHOTO_UNAVAILABLE"):
        acquire_report_photo_blob(
            session,
            storage,
            project_id=project.id,
            source_sha256="0" * 64,
            source_bytes=_synthetic_photo(),
            actor_id=actor.id,
        )
    assert list(storage.iter_keys()) == []
    assert (
        session.scalar(select(func.count()).select_from(ReportPhotoBlob)) == 0
    )


def test_migration_roundtrip_preserves_sources_with_populated_report_tables(
    pre_m1_world,
):
    session, actor, project, *_ = pre_m1_world
    report = _draft(pre_m1_world)
    _issue(pre_m1_world, report)
    session.commit()
    project_id, actor_id = project.id, actor.id
    engine = session.get_bind()
    session.close()
    cfg = Config(str(_CONFIG))
    command.downgrade(cfg, _REPORTS_PARENT)
    assert not {m.__tablename__ for m in _MODELS} & set(
        inspect(engine).get_table_names()
    )
    with Session(engine) as check:
        # 降版後只查當時已有欄位，不能載入包含未來生命週期欄位的 ORM。
        saved_actor = check.scalar(
            select(Project.created_by).where(Project.id == project_id)
        )
        assert saved_actor == actor_id
    command.upgrade(cfg, _PRE_M1)
    historical_tables = {m.__tablename__ for m in _MODELS} - {
        ReportEvent.__tablename__
    }
    assert historical_tables <= set(inspect(engine).get_table_names())


def test_concurrent_reversed_photo_batches_share_blobs_without_deadlock(
    world, tmp_path
):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier, Lock

    session, actor, project, *_ = world
    if session.get_bind().dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row-level blob locking")

    class CountingStorage(LocalStorage):
        def __init__(self, root):
            super().__init__(root)
            self.restore_count = 0
            self.lock = Lock()

        def restore(self, key, source):
            with self.lock:
                self.restore_count += 1
            super().restore(key, source)

    storage = CountingStorage(tmp_path / "shared-uploads")
    first_report = _draft(world)
    first_ref = _photo(world, first_report)
    first_content = _synthetic_photo()
    _office_variant(world, first_ref.evidence_id, first_content)
    second_ref = _photo(world, first_report)
    second_content = _synthetic_photo("orange")
    first_digest = sha256(first_content).hexdigest()
    second_digest = sha256(second_content).hexdigest()
    assert first_digest != second_digest
    _office_variant(world, second_ref.evidence_id, second_content)
    second_report = _draft(world)
    session.add(
        ReportPhotoReference(
            report_id=second_report.id,
            evidence_id=first_ref.evidence_id,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    session.add(
        ReportPhotoReference(
            report_id=second_report.id,
            evidence_id=second_ref.evidence_id,
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    _preview(world, first_report)
    _preview(world, second_report)
    actor_id = actor.id
    first_report_id, second_report_id = first_report.id, second_report.id
    engine = session.get_bind()
    session.commit()

    batch = [
        (
            first_ref.evidence_id,
            first_digest,
            first_content,
        ),
        (
            second_ref.evidence_id,
            second_digest,
            second_content,
        ),
    ]
    barrier = Barrier(2)

    def acquire(report_id, photos):
        with Session(engine) as worker:
            worker.execute(text("SET LOCAL lock_timeout = '5s'"))
            worker.execute(text("SET LOCAL statement_timeout = '10s'"))
            barrier.wait(timeout=10)
            create_issued_photo_references(
                worker,
                storage,
                report_id=report_id,
                actor_id=actor_id,
                photos=photos,
            )
            worker.commit()

    with ThreadPoolExecutor(max_workers=2) as executor:
        forward = executor.submit(acquire, first_report_id, batch)
        reverse = executor.submit(
            acquire, second_report_id, list(reversed(batch))
        )
        forward.result(timeout=20)
        reverse.result(timeout=20)

    blobs = list(session.scalars(select(ReportPhotoBlob)))
    assert {blob.sha256 for blob in blobs} == {first_digest, second_digest}
    assert storage.restore_count == 2
    for blob in blobs:
        references = list(
            session.scalars(
                select(ReportPhotoReference).where(
                    ReportPhotoReference.blob_id == blob.id
                )
            )
        )
        assert len(references) == 2


def test_migration_backfills_legacy_photo_blob_with_unknown_size(
    pre_m1_world,
):
    session, actor, project, *_ = pre_m1_world
    report = _draft(pre_m1_world)
    _issue(pre_m1_world, report)
    reference = _pre_m1_photo(pre_m1_world, report)
    key = uuid4()
    digest = "a" * 64
    reference.source_sha256 = digest
    reference.report_storage_key = str(key)
    reference.issued = True
    reference_id = reference.id
    project_id = project.id
    session.commit()
    engine = session.get_bind()
    session.close()

    config = Config(str(_CONFIG))
    command.downgrade(config, _PHOTO_PARENT)
    command.upgrade(config, _PHOTO_REVISION)

    with Session(engine) as migrated:
        saved = migrated.get(ReportPhotoReference, reference_id)
        assert saved is not None and saved.report_storage_key == str(key)
        assert saved.blob_id is not None
        blob = migrated.get(ReportPhotoBlob, saved.blob_id)
        assert blob is not None
        assert blob.project_id == project_id
        assert blob.sha256 == digest
        assert blob.storage_key == key
        assert blob.byte_size is None


def test_downgrade_rejects_shared_report_photo_blob_before_ddl(pre_m1_world):
    session, actor, project, *_ = pre_m1_world
    report = _draft(pre_m1_world)
    first = _pre_m1_photo(pre_m1_world, report)
    second = _pre_m1_photo(pre_m1_world, report)
    legacy_only = _pre_m1_photo(pre_m1_world, report)
    digest = "b" * 64
    blob = ReportPhotoBlob(
        project_id=project.id,
        sha256=digest,
        storage_key=uuid4(),
        byte_size=123,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(blob)
    session.flush()
    for reference in (first, second):
        reference.source_sha256 = digest
        reference.blob_id = blob.id
        reference.report_storage_key = None
        reference.issued = True
    legacy_only.source_sha256 = digest
    legacy_only.report_storage_key = str(blob.storage_key)
    legacy_only.issued = True
    session.commit()
    engine = session.get_bind()
    blob_id, reference_ids = blob.id, (first.id, second.id, legacy_only.id)
    session.close()

    # 失敗必須發生在 c204 的降版；先降回 c204，才不會把更新的 head
    # 成功降版誤判成「失敗後版本被改動」。
    command.downgrade(Config(str(_CONFIG)), _PHOTO_REVISION)
    with engine.connect() as connection:
        initial_revision = connection.scalar(
            text("SELECT version_num FROM alembic_version")
        )
    assert initial_revision is not None

    config = Config(str(_CONFIG))
    with pytest.raises(RuntimeError, match="cannot downgrade shared"):
        command.downgrade(config, _PHOTO_PARENT)

    with engine.connect() as connection:
        assert (
            connection.scalar(text("SELECT version_num FROM alembic_version"))
            == initial_revision
        )
    with Session(engine) as unchanged:
        assert unchanged.get(ReportPhotoBlob, blob_id) is not None
        assert all(
            unchanged.get(ReportPhotoReference, reference_id) is not None
            for reference_id in reference_ids
        )
        assert "blob_id" in {
            column["name"]
            for column in inspect(unchanged.connection()).get_columns(
                "report_photo_references"
            )
        }


@pytest.mark.sqlite_only
def test_downgrade_normalizes_mixed_uuid_reference_keys_before_writing(
    pre_m1_world, tmp_path
):
    session, actor, project, *_ = pre_m1_world
    report = _draft(pre_m1_world)
    legacy_and_blob = _pre_m1_photo(pre_m1_world, report)
    blob_only = _pre_m1_photo(pre_m1_world, report)
    digest = "c" * 64
    blob = ReportPhotoBlob(
        project_id=project.id,
        sha256=digest,
        storage_key=uuid4(),
        byte_size=123,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(blob)
    session.flush()
    storage = LocalStorage(tmp_path / "uploads")
    storage.restore(blob.storage_key, BytesIO(b"synthetic photo bytes"))
    legacy_and_blob.blob_id = blob.id
    legacy_and_blob.source_sha256 = digest
    legacy_and_blob.report_storage_key = str(blob.storage_key)
    legacy_and_blob.issued = True
    blob_only.blob_id = blob.id
    blob_only.source_sha256 = digest
    blob_only.report_storage_key = None
    blob_only.issued = True
    session.commit()
    engine = session.get_bind()
    # 失敗必須發生在 c204 的降版；先降回 c204，才不會把更新的 head
    # 成功降版誤判成「失敗後版本被改動」。
    command.downgrade(Config(str(_CONFIG)), _PHOTO_REVISION)
    with engine.connect() as connection:
        initial_revision = connection.scalar(
            text("SELECT version_num FROM alembic_version")
        )
    assert initial_revision is not None
    blob_id = blob.id
    refs = (legacy_and_blob.id, blob_only.id)
    storage_key = blob.storage_key
    expected_key = str(storage_key)
    legacy_key = legacy_and_blob.report_storage_key
    session.close()

    with engine.connect() as connection:
        stored_key = connection.scalar(
            text("SELECT storage_key FROM report_photo_blobs WHERE id=:id"),
            {"id": blob_id.hex},
        )
    assert stored_key is not None and legacy_key is not None
    assert stored_key == storage_key.hex
    assert legacy_key == expected_key
    assert len(stored_key) == 32 and len(legacy_key) == 36

    config = Config(str(_CONFIG))
    with pytest.raises(RuntimeError, match="cannot downgrade shared"):
        command.downgrade(config, _PHOTO_PARENT)

    with engine.connect() as connection:
        assert (
            connection.scalar(text("SELECT version_num FROM alembic_version"))
            == initial_revision
        )
        assert (
            connection.scalar(
                text(
                    "SELECT count(*) FROM report_photo_references "
                    "WHERE report_storage_key IS NULL"
                )
            )
            == 1
        )
    with Session(engine) as unchanged:
        persisted = unchanged.get(ReportPhotoBlob, blob_id)
        assert persisted is not None
        assert str(persisted.storage_key) == expected_key
        legacy_row = unchanged.get(ReportPhotoReference, refs[0])
        blob_row = unchanged.get(ReportPhotoReference, refs[1])
        assert legacy_row is not None
        assert blob_row is not None
        assert legacy_row.report_storage_key == expected_key
        assert blob_row.report_storage_key is None
    with storage.open(storage_key) as photo:
        assert photo.read() == b"synthetic photo bytes"


def test_concurrent_duplicate_reservation_rejected(world):
    """AC09：兩個獨立交易爭同編號，索引只容許一筆。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    session, actor, project, *_ = world
    engine = session.get_bind()
    audit = dict(created_by=actor.id, updated_by=actor.id)
    project_id = project.id
    session.commit()
    started = Event()

    def contender():
        with Session(engine) as other:
            other.add(
                ReportSeries(
                    project_id=project_id, document_number="RACE", **audit
                )
            )
            started.set()
            with pytest.raises(IntegrityError):
                other.commit()
            other.rollback()
            return "rejected"

    session.add(
        ReportSeries(project_id=project_id, document_number="RACE", **audit)
    )
    session.flush()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(contender)
        assert started.wait(timeout=10)
        session.commit()
        assert future.result(timeout=15) == "rejected"
    assert (
        len(
            list(
                session.scalars(
                    select(ReportSeries).where(
                        ReportSeries.document_number == "RACE"
                    )
                )
            )
        )
        == 1
    )


def test_saved_snapshots_and_template_versions_are_immutable(world):
    session, _, _, _, version = world
    report = _draft(world)
    snapshot, _ = _preview(world, report)
    session.commit()
    for record, field, value in (
        (snapshot, "source_revision_hash", "b" * 64),
        (version, "docx_storage_key", "changed"),
    ):
        with pytest.raises(ValueError, match="IMMUTABLE_REPORT_INPUT"):
            with session.begin_nested():
                setattr(record, field, value)
                session.flush()
        with pytest.raises(ValueError, match="IMMUTABLE_REPORT_INPUT"):
            with session.begin_nested():
                session.delete(record)
                session.flush()


def test_first_revision_can_rename_but_issued_number_is_locked(world):
    session, actor, *_ = world
    report = _draft(world)
    rename_document(session, report, "DEMO-RENAMED", actor_id=actor.id)
    assert report.document_number == "DEMO-RENAMED"
    assert report.form_revision == 2
    _issue(world, report)
    session.commit()
    with pytest.raises(ReportStateError, match="INVALID_STATE"):
        rename_document(session, report, "OTHER", actor_id=actor.id)
    assert report.document_number == "DEMO-RENAMED"


def test_concurrent_duplicate_revision_is_rejected(world):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    session, actor, project, _, version = world
    first = _draft(world)
    session.commit()
    values = dict(
        series_id=first.series_id,
        project_id=project.id,
        revision=2,
        template_version_id=version.id,
        created_by=actor.id,
        updated_by=actor.id,
    )
    engine = session.get_bind()
    session.commit()
    started = Event()

    def contender():
        with Session(engine) as other:
            other.add(Report(**values))
            started.set()
            with pytest.raises(IntegrityError):
                other.commit()
            other.rollback()
            return "rejected"

    session.add(Report(**values))
    session.flush()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(contender)
        assert started.wait(timeout=10)
        session.commit()
        assert future.result(timeout=15) == "rejected"


def test_snapshot_capture_failure_can_persist_attempt_without_snapshot(world):
    session, actor, *_ = world
    report = _draft(world)
    attempt = ReportGenerationAttempt(
        report_id=report.id,
        snapshot_id=None,
        idempotency_key="snapshot-failure",
        status="RUNNING",
        origin_status="DRAFT",
        started_at=_NOW,
        lease_expires_at=_NOW + timedelta(minutes=5),
        worker_heartbeat_at=_NOW,
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(attempt)
    session.flush()
    start_preview(report, attempt)
    fail_preview(report, attempt, error_code="SNAPSHOT_FAILED", now=_NOW)
    session.commit()
    session.refresh(attempt)
    assert attempt.snapshot_id is None and attempt.status == "FAILED"
    assert attempt.error_code == "SNAPSHOT_FAILED"
    assert report.status == "DRAFT" and report.preview_stale

    with pytest.raises(IntegrityError):
        with session.begin_nested():
            attempt.status = "SUCCEEDED"
            session.flush()


def test_report_text_overrides_are_report_scoped(world):
    """RPT-AC05：文字覆寫只保存於各自 Report。"""
    session, *_ = world
    first = _draft(world)
    second = _draft(world)
    first.name_override = "第一份報告"
    first.text_overrides_json = {"header.project": "第一工程"}
    second.name_override = "第二份報告"
    session.flush()

    session.expire_all()
    first = session.get(Report, first.id)
    second = session.get(Report, second.id)
    assert first is not None and second is not None
    assert first.name_override == "第一份報告"
    assert first.text_overrides_json == {"header.project": "第一工程"}
    assert second.name_override == "第二份報告"
    assert second.text_overrides_json == {}


def test_template_unique_constraint_is_classified_by_real_database(
    world, tmp_path
):
    """RPT-AC06：雙資料庫 gate 真實觸發唯一約束及失敗 blob 清理。"""
    from app.services.report_templates import (
        ReportTemplateError,
        create_template_version,
    )
    from app.storage.local import LocalStorage

    session, actor, _, template, _ = world
    content = (
        Path(__file__).parents[1] / "fixtures/report_templates/demo.docx"
    ).read_bytes()
    storage = LocalStorage(tmp_path / "templates")
    name = template.name
    with pytest.raises(ReportTemplateError) as error:
        create_template_version(
            session,
            storage,
            name=name,
            content=content,
            actor_id=actor.id,
        )
    assert error.value.code == "TEMPLATE_NAME_CONFLICT"
    cause = error.value.__cause__
    assert isinstance(cause, IntegrityError)
    if session.get_bind().dialect.name == "postgresql":
        diagnostic = getattr(cause.orig, "diag", None)
        assert diagnostic is not None
        assert diagnostic.constraint_name == "uq_report_templates_global_name"
    assert list(storage.iter_keys()) == []
    assert (
        session.scalar(
            select(ReportTemplate.id).where(ReportTemplate.name == name)
        )
        == template.id
    )


def test_regenerate_refreshes_stale_report_before_creating_attempt(
    world, monkeypatch
):
    """RPT-AC23：鎖定時刷新舊身分快取，競爭者不污染 winner。"""
    session, actor, project, *_ = world
    report = _draft(world)
    make_system_admin(actor)
    session.commit()
    session.expire_on_commit = False
    bind = session.get_bind()
    assert isinstance(bind, Engine)
    cached_report = session.get(Report, report.id)
    assert cached_report is report
    assert cached_report.status == "DRAFT"
    session.commit()
    client = _report_client(session, actor, raise_server_exceptions=False)

    with Session(bind, expire_on_commit=False) as winner:
        winner_report = winner.get(Report, report.id)
        assert winner_report is not None
        winner_attempt_id, winner_snapshot_id = _seed_running_attempt(
            winner, winner_report, actor, generating=True
        )
    assert session.get(Report, report.id) is cached_report
    assert not inspect(cached_report).expired
    assert cached_report.status == "DRAFT"

    original_slot = generation.generation_slot

    @contextmanager
    def concurrent_winner(actor_id):
        with original_slot(actor_id):
            assert session.get(Report, report.id) is cached_report
            assert not inspect(cached_report).expired
            assert cached_report.status == "DRAFT"
            yield

    monkeypatch.setattr(generation, "generation_slot", concurrent_winner)
    attempted_loser_flushes = []

    def observe_loser_flush(db_session, _flush_context, _instances):
        if db_session is session:
            attempted_loser_flushes.extend(
                obj
                for obj in db_session.new
                if isinstance(obj, ReportGenerationAttempt)
            )

    event.listen(Session, "before_flush", observe_loser_flush)
    try:
        response = client.post(
            f"/api/v1/projects/{project.id}/reports/{report.id}:generate"
        )
    finally:
        event.remove(Session, "before_flush", observe_loser_flush)

    assert response.status_code == 409, response.text
    assert response.json()["error"]["details"] == {
        "path": "report_id",
        "code": "INVALID_STATE",
    }
    assert attempted_loser_flushes == []
    _verify_running_attempt(
        bind,
        report.id,
        winner_attempt_id,
        winner_snapshot_id,
    )


def test_regenerate_maps_synthetic_running_attempt_unique_conflict(
    world, monkeypatch
):
    """RPT-AC23：合成 DRAFT+RUNNING 資料驗證 partial unique 防線。"""
    # 這裡只驗 attempt 層的資料庫唯一約束；合成世界沒有查核來源，
    # 略過「已存勾選對回來源」的最後防線；該防線另由
    # test_report_source_drift 覆蓋。
    monkeypatch.setattr(generation, "ensure_selection_ready", lambda *_: None)
    session, actor, project, *_ = world
    report = _draft(world)
    report_id = report.id
    make_system_admin(actor)
    session.commit()
    bind = session.get_bind()
    assert isinstance(bind, Engine)
    client = _report_client(session, actor, raise_server_exceptions=False)
    attempt_id, snapshot_id = _seed_running_attempt(
        session, report, actor, generating=False
    )

    original_matcher = generation._is_running_attempt_conflict
    observed_errors = []

    def observe_integrity_error(exc):
        observed_errors.append(exc)
        return original_matcher(exc)

    monkeypatch.setattr(
        generation, "_is_running_attempt_conflict", observe_integrity_error
    )
    response = client.post(
        f"/api/v1/projects/{project.id}/reports/{report_id}:generate"
    )

    assert response.status_code == 409, response.text
    assert response.json()["error"]["details"] == {
        "path": "report_id",
        "code": "INVALID_STATE",
    }
    assert len(observed_errors) == 1
    assert isinstance(observed_errors[0], IntegrityError)
    if bind.dialect.name == "postgresql":
        diagnostic = getattr(observed_errors[0].orig, "diag", None)
        assert diagnostic is not None
        assert getattr(diagnostic, "constraint_name", None) == (
            "uq_report_attempt_running"
        )
    else:
        assert str(observed_errors[0].orig) == (
            "UNIQUE constraint failed: report_generation_attempts.report_id"
        )
    with Session(bind) as verify:
        stored_report = verify.get(Report, report_id)
        attempt = verify.get(ReportGenerationAttempt, attempt_id)
        snapshot = verify.get(ReportSnapshot, snapshot_id)
        attempts = verify.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id
            )
        ).all()
        failed_events = verify.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "report.generation_failed",
                AuditLog.entity_id == report_id,
            )
        ).all()
        assert stored_report is not None
        assert stored_report.status == "DRAFT"
        assert stored_report.snapshot_id is None
        assert attempt is not None and attempt.status == "RUNNING"
        assert attempt.snapshot_id == snapshot_id
        assert snapshot is not None
        assert snapshot.data_snapshot_json["source_revision_hash"] == "a" * 64
        assert len(attempts) == 1
        assert failed_events == []


def test_regenerate_does_not_map_other_integrity_errors_to_conflict(
    world, monkeypatch
):
    """RPT-AC23：idempotency 唯一衝突仍是伺服器錯誤。"""
    # 這裡只驗 attempt 層的資料庫唯一約束；合成世界沒有查核來源，
    # 略過「已存勾選對回來源」的最後防線；該防線另由
    # test_report_source_drift 覆蓋。
    monkeypatch.setattr(generation, "ensure_selection_ready", lambda *_: None)
    session, actor, project, *_ = world
    report = _draft(world)
    report_id = report.id
    make_system_admin(actor)
    session.commit()
    bind = session.get_bind()
    assert isinstance(bind, Engine)
    client = _report_client(session, actor, raise_server_exceptions=False)
    key_uuid = UUID("12345678-1234-5678-1234-567812345678")
    existing = ReportGenerationAttempt(
        report_id=report_id,
        idempotency_key=str(key_uuid),
        snapshot_id=None,
        status="FAILED",
        origin_status="DRAFT",
        started_at=utc_now(),
        finished_at=utc_now(),
        error_code="GENERATION_FAILED",
        lease_expires_at=utc_now(),
        worker_heartbeat_at=utc_now(),
        created_by=actor.id,
        updated_by=actor.id,
    )
    session.add(existing)
    session.commit()

    monkeypatch.setattr(generation, "uuid4", lambda: key_uuid)
    original_matcher = generation._is_running_attempt_conflict
    observed_errors = []

    def observe_integrity_error(exc):
        observed_errors.append(exc)
        return original_matcher(exc)

    monkeypatch.setattr(
        generation, "_is_running_attempt_conflict", observe_integrity_error
    )
    response = client.post(
        f"/api/v1/projects/{project.id}/reports/{report_id}:generate"
    )

    assert response.status_code == 500, response.text
    assert response.json()["error"]["code"] == "server.internal_error"
    assert len(observed_errors) == 1
    assert isinstance(observed_errors[0], IntegrityError)
    if bind.dialect.name == "postgresql":
        diagnostic = getattr(observed_errors[0].orig, "diag", None)
        assert diagnostic is not None
        assert getattr(diagnostic, "constraint_name", None) != (
            "uq_report_attempt_running"
        )
    else:
        assert str(observed_errors[0].orig) == (
            "UNIQUE constraint failed: "
            "report_generation_attempts.report_id, "
            "report_generation_attempts.idempotency_key"
        )
    with Session(bind) as verify:
        stored_report = verify.get(Report, report_id)
        attempts = verify.scalars(
            select(ReportGenerationAttempt).where(
                ReportGenerationAttempt.report_id == report_id
            )
        ).all()
        assert stored_report is not None
        assert stored_report.status == "DRAFT"
        assert stored_report.snapshot_id is None
        assert len(attempts) == 1
        assert attempts[0].idempotency_key == str(key_uuid)
        assert attempts[0].status == "FAILED"


# --- 第 2 輪：先鎖報告列再讀狀態（PostgreSQL 並行；SQLite 同樣須通過） -----


def _independent_client(session, actor):
    """每個請求各開一條獨立連線，才能重現兩個使用者同時操作。"""
    engine = session.get_bind()
    app = create_app()

    def override_db():
        with Session(engine) as own:
            yield own

    app.dependency_overrides[get_db] = override_db
    client = TestClient(
        app,
        base_url="https://testserver",
        raise_server_exceptions=False,
    )
    _, token = create_session(session, actor)
    session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def test_form_save_waits_for_a_generating_report_instead_of_overwriting_it(
    world,
):
    """重新產生（持報告列鎖）與儲存表單同時發生，表單不得把狀態改回草稿。

    舊作法先讀狀態、後寫入：讀到尚未提交的產生中之前的草稿，再把報告
    改回草稿，產製紀錄卻停在進行中，報告之後永遠回 409。
    """
    import time
    from concurrent.futures import ThreadPoolExecutor

    from app.services.report_state import lock_report_row

    session, actor, project, *_ = world
    make_system_admin(actor)
    report = _draft(world)
    session.commit()
    client = _independent_client(session, actor)
    revision = report.form_revision
    report_id = report.id
    holder = Session(session.get_bind())
    try:
        locked = lock_report_row(holder, report_id)
        assert locked is not None
        locked.status = "GENERATING"
        holder.flush()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                client.patch,
                f"/api/v1/projects/{project.id}/reports/{report_id}/form",
                json={
                    "expected_form_revision": revision,
                    "name": "另一人的名稱",
                },
            )
            time.sleep(1.0)
            # 儲存卡在報告列鎖，還沒有讀到舊狀態。
            assert not future.done()
            holder.commit()
            response = future.result(timeout=30)
    finally:
        holder.close()
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "report.generating"
    session.expire_all()
    fresh = session.get(Report, report_id)
    assert fresh is not None
    assert fresh.status == "GENERATING"
    assert fresh.form_revision == revision
    assert fresh.name_override is None


def test_selection_change_and_regeneration_do_not_deadlock(world):
    """改挑選範圍與重新產生同時發生：兩邊都先鎖報告列，不死結也不回 500。

    重新產生持報告列鎖後會改寫勾選列；改範圍以前先改勾選列再更新報告列，
    順序相反，PostgreSQL 會偵測到死結並讓其中一邊回 500。
    """
    import time
    from concurrent.futures import ThreadPoolExecutor

    from sqlalchemy import update

    from app.services.report_selection import save_report_selections
    from app.services.report_state import lock_report_row
    from tests.api.test_report_source_drift import _all_selections
    from tests.services.test_report_selection import _world

    session, actor, *_ = world
    make_system_admin(actor)
    source = _world(session, actor)
    rows = _all_selections(source)
    save_report_selections(session, source["report"].id, actor.id, rows)
    session.commit()
    report_id = source["report"].id
    project_id = source["project"].id
    client = _independent_client(session, actor)
    session.expire_all()
    revision = session.get(Report, report_id).form_revision  # type: ignore[union-attr]
    body = {
        "expected_form_revision": revision,
        "selections": [
            {**row, "source_record_id": str(row["source_record_id"])}
            for row in rows
        ],
    }
    holder = Session(session.get_bind())
    try:
        assert lock_report_row(holder, report_id) is not None
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                client.put,
                f"/api/v1/projects/{project_id}/reports/{report_id}"
                "/selections",
                json=body,
            )
            # 改範圍在這段時間卡在報告列鎖；重新產生這一方照舊改寫勾選列。
            time.sleep(1.0)
            holder.execute(
                update(ReportSelection)
                .where(ReportSelection.report_id == report_id)
                .values(updated_at=ReportSelection.updated_at)
            )
            holder.commit()
            response = future.result(timeout=60)
    finally:
        holder.close()
    assert response.status_code == 200, response.text


def test_workflow_inclusion_uses_snapshot_items_on_database_backend(world):
    """#1248：雙資料庫執行 JSON 聚合，草稿不能提前納入未輸出項目。"""
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )
    from app.services.report_selection import save_report_selections
    from tests.services.test_report_selection import (
        _workflow_generated_snapshot,
    )

    session, actor, *_ = world
    sources = _report_generation_world(session, actor)
    report = sources["report"]
    project_id = sources["project"].id
    selections = _report_generation_selections(sources)
    save_report_selections(session, report.id, actor.id, selections)
    _workflow_generated_snapshot(session, report, actor)
    queries = []

    def collect(_conn, _cursor, statement, parameters, *_args):
        if statement.lstrip().upper().startswith("SELECT"):
            queries.append((statement, parameters))

    def count(expected):
        queries.clear()
        assert (
            count_unreported_completed_tasks(session, project_id) == expected
        )
        assert len(queries) == 1

    event.listen(session.get_bind(), "before_cursor_execute", collect)
    try:
        count(0)
        sources["recheck_item"].needs_reinspection = False
        session.flush()
        count(1)
        selections.append(
            {
                "selection_type": "inspection_item",
                "source_record_id": sources["recheck_item"].id,
                "selected": True,
            }
        )
        save_report_selections(session, report.id, actor.id, selections)
        count(1)
        _workflow_generated_snapshot(session, report, actor)
        count(0)
    finally:
        event.remove(session.get_bind(), "before_cursor_execute", collect)
    statement, parameters = queries[-1]
    dialect = session.get_bind().dialect.name
    prefix = (
        "EXPLAIN (FORMAT JSON) "
        if dialect == "postgresql"
        else "EXPLAIN QUERY PLAN "
    )
    plan = session.connection().exec_driver_sql(prefix + statement, parameters)
    rows = plan.all()
    assert rows
    # PostgreSQL 的相關子查詢會形成 SubPlan；SQLite 直接標示 CORRELATED。
    assert "SubPlan" not in str(rows)
    assert "CORRELATED" not in str(rows)


def test_issuance_metadata_roundtrip_after_populated_project_companies(
    pre_m1_world,
):
    """整合鏈保留正式報表與公司關係，姓名欄不回填猜測值。"""
    from app.models import ProjectCompany, ProjectCompanySet

    session, actor, project, *_ = pre_m1_world
    report = _draft(pre_m1_world)
    _issue(pre_m1_world, report)
    session.add_all(
        [
            ProjectCompanySet(project_id=project.id, revision=1),
            ProjectCompany(
                project_id=project.id,
                role_key="owner",
                company_id=actor.company_id,
                created_by=actor.id,
                updated_by=actor.id,
            ),
        ]
    )
    session.commit()
    engine = session.get_bind()
    session.close()
    cfg = Config(str(_CONFIG))
    command.downgrade(cfg, _ISSUANCE_PARENT)

    def preserved_rows():
        with engine.connect() as connection:
            return {
                table: connection.execute(text(query)).all()
                for table, query in {
                    "reports": "SELECT id, status, snapshot_id FROM reports",
                    "companies": "SELECT id, name FROM companies",
                    "relations": (
                        "SELECT project_id, role_key, company_id "
                        "FROM project_companies"
                    ),
                    "revision": "SELECT * FROM project_company_sets",
                    "snapshots": (
                        "SELECT id, snapshot_sha256 FROM report_snapshots"
                    ),
                }.items()
            }

    baseline = preserved_rows()
    assert all(baseline.values())
    for target in (
        _ISSUANCE_REVISION,
        _ISSUANCE_PARENT,
        _ISSUANCE_REVISION,
    ):
        if target == _ISSUANCE_REVISION:
            command.upgrade(cfg, target)
            with engine.connect() as connection:
                assert connection.execute(
                    text("SELECT issued_by_name, revision_note FROM reports")
                ).one() == (None, None)
        else:
            command.downgrade(cfg, target)
        assert preserved_rows() == baseline
