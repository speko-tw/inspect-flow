"""RPT-AC09、AC19、AC24：合成資料，經正式 migration 寫入雙資料庫。"""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings
from app.models import (
    Evidence,
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    Report,
    ReportCompanyRoleMapping,
    ReportGenerationAttempt,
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
from tests.db.conftest import create_root_user_with_company

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"
_NOW = datetime(2026, 1, 1, tzinfo=UTC)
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
    ReportPhotoReference,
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


def _draft(world, number=None):
    session, actor, project, _, version = world
    return create_draft(
        session,
        project_id=project.id,
        template_version_id=version.id,
        actor_id=actor.id,
        document_number=number,
    )


def _preview(world, report):
    session, actor, *_ = world
    audit = dict(created_by=actor.id, updated_by=actor.id)
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash="a" * 64,
        data_snapshot_json={"synthetic": True},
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


def _photo(world, report):
    session, actor, project, *_ = world
    audit = dict(created_by=actor.id, updated_by=actor.id)
    plan = InspectionPlan(project_id=project.id, name="示範計畫", **audit)
    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="示範項目",
        instruction="示範",
        source_template_name="示範",
        applied_at=_NOW,
        **audit,
    )
    session.add_all([plan, item])
    session.flush()
    task = InspectionTask(
        project_id=project.id, plan_id=plan.id, name="示範任務", **audit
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
    assert len(_MODELS) == 10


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
    assert session.get(ReportPhotoReference, photo_id) is None
    assert session.get(ReportSeries, old_series_id).released_at is not None
    new = _draft(world, number)
    session.commit()
    assert new.series_id != old_series_id
    assert new.revision_label == "REV.1"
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
    with pytest.raises(IntegrityError):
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
            _draft(world, "CUSTOM")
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

    assert revision.name_override == "核發名稱"
    assert revision.text_overrides_json == {"header.project": "核發工程"}
    copied_selection = session.scalar(
        select(ReportSelection).where(ReportSelection.report_id == revision.id)
    )
    copied_role = session.scalar(
        select(ReportCompanyRoleMapping).where(
            ReportCompanyRoleMapping.report_id == revision.id
        )
    )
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
        VerifiedReportFiles("new/docx", "new/pdf", "a" * 64, "b" * 64),
        source_revision_hash="a" * 64,
        actor_id=actor.id,
        now=_NOW,
    )
    with pytest.raises(IntegrityError):
        session.flush()
    session.rollback()
    assert session.get(Report, first_id).status == "ISSUED"


def test_migration_roundtrip_preserves_sources_with_populated_report_tables(
    world,
):
    session, actor, project, *_ = world
    report = _draft(world)
    _issue(world, report)
    session.commit()
    project_id, actor_id = project.id, actor.id
    engine = session.get_bind()
    session.close()
    cfg = Config(str(_CONFIG))
    command.downgrade(cfg, "c879a1b2c3d4")
    assert not {m.__tablename__ for m in _MODELS} & set(
        inspect(engine).get_table_names()
    )
    with Session(engine) as check:
        saved = check.get(Project, project_id)
        assert saved is not None and saved.created_by == actor_id
    command.upgrade(cfg, "head")
    assert {m.__tablename__ for m in _MODELS} <= set(
        inspect(engine).get_table_names()
    )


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
