"""RPT-R11～R15：用合成記錄及已驗證檔案替身檢查轉移，不執行 pipeline。"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.models import Report, ReportGenerationAttempt, ReportSnapshot
from app.services.report_state import (
    ReportStateError,
    VerifiedReportFiles,
    can_read_preview,
    complete_preview,
    edit_form,
    expire_preview,
    fail_preview,
    issue_verified_report,
    mark_source_changed,
    start_preview,
    supersede_report,
)
from tests.report_snapshots import snapshot_payload

_NOW = datetime(2026, 1, 1, tzinfo=UTC)
_FILES = VerifiedReportFiles(
    "preview/docx", "preview/pdf", "a" * 64, "b" * 64, 101, 202
)
_ISSUED = VerifiedReportFiles(
    "issued/docx", "issued/pdf", "c" * 64, "d" * 64, 303, 404
)


def _records(status="DRAFT"):
    report = Report(
        id=uuid4(),
        series_id=uuid4(),
        project_id=uuid4(),
        revision=1,
        status=status,
        form_revision=1,
        preview_stale=status != "PENDING_ISSUE",
    )
    snapshot = ReportSnapshot(
        id=uuid4(),
        report_id=report.id,
        form_revision=1,
        source_revision_hash="e" * 64,
        snapshot_sha256="f" * 64,
        data_snapshot_json=snapshot_payload(),
    )
    attempt = ReportGenerationAttempt(
        id=uuid4(),
        report_id=report.id,
        snapshot_id=snapshot.id,
        status="RUNNING",
        origin_status=status,
        started_at=_NOW,
        lease_expires_at=_NOW + timedelta(minutes=5),
    )
    if status == "PENDING_ISSUE":
        report.preview_docx_storage_key = "old/docx"
        report.preview_pdf_storage_key = "old/pdf"
    return report, snapshot, attempt


@pytest.mark.parametrize(
    ("status", "has_preview", "readable"),
    [
        ("DRAFT", False, False),
        ("DRAFT", True, True),
        ("PENDING_ISSUE", False, False),
        ("PENDING_ISSUE", True, True),
        ("GENERATING", True, False),
        ("ISSUED", True, False),
        ("SUPERSEDED", True, False),
        ("CANCELLED", True, False),
    ],
)
def test_preview_readability_requires_draft_or_pending_with_artifact(
    status, has_preview, readable
):
    report, *_ = _records(status)
    if has_preview:
        report.preview_docx_storage_key = "old/docx"
        report.preview_pdf_storage_key = "old/pdf"
    else:
        report.preview_docx_storage_key = None
        report.preview_pdf_storage_key = None
    assert can_read_preview(report) is readable


@pytest.mark.parametrize("origin", ["DRAFT", "PENDING_ISSUE"])
@pytest.mark.parametrize("failure", ["failure", "cancel", "lease"])
def test_failed_preview_returns_origin_preserves_old_preview(origin, failure):
    report, snapshot, attempt = _records(origin)
    before = report.preview_docx_storage_key
    start_preview(report, attempt)
    assert report.status == "GENERATING" and report.preview_stale
    if failure == "lease":
        expire_preview(report, attempt, now=attempt.lease_expires_at)
    else:
        fail_preview(
            report,
            attempt,
            error_code="SYNTHETIC_FAILURE",
            now=_NOW,
            cancelled=failure == "cancel",
        )
    assert report.status == origin and report.preview_stale
    assert report.form_revision == 1 and report.revision == 1
    assert report.preview_docx_storage_key == before
    assert attempt.status == ("CANCELLED" if failure == "cancel" else "FAILED")
    with pytest.raises(ReportStateError):
        issue_verified_report(
            report,
            snapshot,
            _ISSUED,
            source_revision_hash="e" * 64,
            actor_id=uuid4(),
            now=_NOW,
        )
    with pytest.raises(ReportStateError):
        complete_preview(
            report,
            attempt,
            snapshot,
            _FILES,
            source_revision_hash="e" * 64,
            now=_NOW,
        )


def test_stale_pending_can_regenerate_without_edit_then_issue():
    report, snapshot, attempt = _records("PENDING_ISSUE")
    mark_source_changed(report)
    assert report.status == "PENDING_ISSUE" and report.preview_stale
    start_preview(report, attempt)
    complete_preview(
        report,
        attempt,
        snapshot,
        _FILES,
        source_revision_hash="e" * 64,
        now=_NOW,
    )
    assert report.status == "PENDING_ISSUE" and not report.preview_stale
    assert report.form_revision == 1
    assert report.snapshot_id == snapshot.id and attempt.status == "SUCCEEDED"
    issue_verified_report(
        report,
        snapshot,
        _ISSUED,
        source_revision_hash="e" * 64,
        actor_id=uuid4(),
        now=_NOW,
    )
    assert report.status == "ISSUED" and report.issued_at == _NOW
    assert (report.issued_docx_byte_size, report.issued_pdf_byte_size) == (
        303,
        404,
    )
    keys = report.issued_docx_storage_key, report.issued_pdf_storage_key
    mark_source_changed(report)
    assert keys == (
        report.issued_docx_storage_key,
        report.issued_pdf_storage_key,
    )
    assert not report.preview_stale


def test_complete_preview_returns_only_replaced_keys_and_records_sizes():
    report, snapshot, attempt = _records("PENDING_ISSUE")
    report.preview_docx_storage_key = "old/preview.docx"
    report.preview_pdf_storage_key = _FILES.docx_key
    start_preview(report, attempt)

    old_keys = complete_preview(
        report,
        attempt,
        snapshot,
        _FILES,
        source_revision_hash="e" * 64,
        now=_NOW,
    )

    assert old_keys == ("old/preview.docx",)
    assert (report.preview_docx_byte_size, report.preview_pdf_byte_size) == (
        101,
        202,
    )


def test_verified_files_require_positive_integer_sizes():
    with pytest.raises(ReportStateError, match="INVALID_FILES"):
        VerifiedReportFiles("docx", "pdf", "a" * 64, "b" * 64, 0, 1).validate()


@pytest.mark.parametrize(
    "status", ["ISSUED", "SUPERSEDED", "CANCELLED", "GENERATING"]
)
def test_terminal_or_active_work_rejects_edits_and_new_attempt(status):
    report, _, attempt = _records(status)
    with pytest.raises(ReportStateError):
        edit_form(report)
    with pytest.raises(ReportStateError):
        start_preview(report, attempt)
    assert report.status == status


def test_edit_pending_invalidates_preview_and_increments_form():
    report, *_ = _records("PENDING_ISSUE")
    edit_form(report)
    assert report.status == "DRAFT" and report.form_revision == 2
    assert (
        report.preview_stale and report.preview_docx_storage_key == "old/docx"
    )


@pytest.mark.parametrize(
    "mismatch", ["form", "source", "owner", "snapshot", "files"]
)
def test_preview_rejects_stale_or_wrong_input_without_marking_success(
    mismatch,
):
    report, snapshot, attempt = _records()
    start_preview(report, attempt)
    files = _FILES
    if mismatch == "form":
        report.form_revision += 1
    elif mismatch == "source":
        snapshot.source_revision_hash = "x" * 64
    elif mismatch == "owner":
        snapshot.report_id = uuid4()
    elif mismatch == "snapshot":
        attempt.snapshot_id = uuid4()
    else:
        files = VerifiedReportFiles("same", "same", "a" * 64, "b" * 64, 1, 1)
    with pytest.raises(ReportStateError):
        complete_preview(
            report,
            attempt,
            snapshot,
            files,
            source_revision_hash="e" * 64,
            now=_NOW,
        )
    assert report.status == "GENERATING" and attempt.status == "RUNNING"
    assert report.snapshot_id is None


def test_live_lease_and_duplicate_attempt_do_not_change_winner():
    report, _, attempt = _records()
    start_preview(report, attempt)
    with pytest.raises(ReportStateError, match="LEASE_NOT_EXPIRED"):
        expire_preview(report, attempt, now=_NOW)
    with pytest.raises(ReportStateError):
        start_preview(report, attempt)
    assert report.status == "GENERATING" and attempt.status == "RUNNING"


def test_failed_formal_generation_does_not_replace_old_issued_report():
    previous, _, _ = _records("ISSUED")
    replacement, snapshot, attempt = _records()
    replacement.series_id, replacement.project_id = (
        previous.series_id,
        previous.project_id,
    )
    replacement.revision, replacement.supersedes_report_id = 2, previous.id
    with pytest.raises(ReportStateError):
        supersede_report(previous, replacement)
    start_preview(replacement, attempt)
    complete_preview(
        replacement,
        attempt,
        snapshot,
        _FILES,
        source_revision_hash="e" * 64,
        now=_NOW,
    )
    with pytest.raises(ReportStateError):
        issue_verified_report(
            replacement,
            snapshot,
            VerifiedReportFiles("bad", "bad", "a" * 64, "b" * 64, 1, 1),
            source_revision_hash="e" * 64,
            actor_id=uuid4(),
            now=_NOW,
        )
    assert replacement.status == "PENDING_ISSUE"
    assert replacement.issued_docx_storage_key is None
    assert previous.status == "ISSUED"
    issue_verified_report(
        replacement,
        snapshot,
        _ISSUED,
        source_revision_hash="e" * 64,
        actor_id=uuid4(),
        now=_NOW,
    )
    supersede_report(previous, replacement)
    assert previous.status == "SUPERSEDED"
