"""B3H：正式回應契約、事件、列印期限與設定的真 HTTP 驗收。"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from app.models import (
    AuditLog,
    ProjectMember,
    Report,
    ReportEvent,
    ReportSequence,
    ReportSnapshot,
    ReportTemplateVersion,
)
from tests.api.test_report_records import _project_member
from tests.api.test_report_sources_b3 import source_env as source_env
from tests.db.conftest import create_root_user_with_company
from tests.report_snapshots import snapshot_payload


def _publish(db, actor, report, now):
    """提供合法、唯一且封存的核發metadata；本組不冒稱實際轉檔驗收。"""
    for old in db.scalars(
        select(Report).where(
            Report.series_id == report.series_id,
            Report.status == "ISSUED",
            Report.id != report.id,
        )
    ):
        old.status = "SUPERSEDED"
    db.flush()
    data = snapshot_payload(
        inspection_items=[], report={}, template_version={}
    )
    data["numbering"] = {
        "letter_index": report.letter_index,
        "send_no": report.send_no,
    }
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash="a" * 64,
        data_snapshot_json=data,
        snapshot_sha256="b" * 64,
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(snapshot)
    db.flush()
    report.snapshot_id = snapshot.id
    report.status = "ISSUED"
    report.issued_at = now
    report.issued_by = actor.id
    report.issued_by_name = actor.name_zh or actor.username
    report.issued_docx_storage_key = str(uuid4())
    report.issued_pdf_storage_key = str(uuid4())
    report.issued_docx_sha256 = "c" * 64
    report.issued_pdf_sha256 = "d" * 64
    db.commit()


@pytest.fixture
def delivery_env(source_env, monkeypatch):
    from app.services import report_events

    db, actor, world, client = source_env
    clock = [datetime(2026, 12, 27, 16, 30, tzinfo=UTC)]
    monkeypatch.setattr(report_events, "utc_now", lambda: clock[0])
    report = world["report"]
    report.name_override = "示範正式報告"
    _publish(db, actor, report, clock[0] - timedelta(hours=2))
    base = f"/api/v1/projects/{world['project'].id}"
    return db, actor, world, client, base, clock


def _post(client, base, report_id, kind, **extra):
    result = client.post(
        f"{base}/reports/{report_id}/events", json={"kind": kind, **extra}
    )
    assert result.status_code == 201, result.text
    return result.json()


def _accepted(env):
    db, actor, world, client, base, clock = env
    rid = str(world["report"].id)
    _post(client, base, rid, "SENT", occurred_on="2026-12-28")
    accepted = _post(
        client,
        base,
        rid,
        "OWNER_ACCEPTED",
        occurred_on="2026-12-28",
        responder_name="示範聯絡人",
        reply_channel="PHONE",
    )
    return accepted["event"]["id"]


def test_admin_nonmember_gets_real_role_print_action_and_defaults(
    delivery_env,
):
    db, actor, world, client, base, clock = delivery_env
    assert (
        db.scalar(
            select(ProjectMember.id).where(
                ProjectMember.project_id == world["project"].id,
                ProjectMember.user_id == actor.id,
            )
        )
        is None
    )
    response = client.get(f"{base}/reports/{world['report'].id}")
    assert response.status_code == 200, response.text
    assert response.json()["viewer_project_role"] == "manager"
    action = response.json()["print_action"]
    assert action["can_mark"] is False
    assert action["reason"] == "NOT_ACCEPTED"
    defaults = client.get(f"{base}/report-defaults")
    assert defaults.status_code == 200, defaults.text
    assert set(defaults.json()) == {
        "default_template_id",
        "default_template_name",
        "report_number_start",
        "highest_assigned_number",
    }
    assert defaults.json()["highest_assigned_number"] >= 1
    missing = client.get(f"/api/v1/projects/{uuid4()}/report-defaults")
    assert missing.status_code == 404, missing.text
    assert missing.json()["error"]["code"] == "resource.not_found"


def test_print_mark_withdraw_and_public_count(delivery_env):
    db, actor, world, client, base, clock = delivery_env
    rid = str(world["report"].id)
    denied = client.post(
        f"{base}/reports/{rid}/events", json={"kind": "PRINT_READY"}
    )
    assert denied.status_code == 409
    assert denied.json()["error"]["details"]["reason"] == "NOT_ACCEPTED"
    accepted_id = _accepted(delivery_env)
    invalid = client.post(
        f"{base}/reports/{rid}/events",
        json={
            "kind": "PRINT_READY",
            "occurred_on": "2026-12-28",
        },
    )
    assert invalid.status_code == 422
    marked = _post(client, base, rid, "PRINT_READY")
    mark_id = marked["event"]["id"]
    assert marked["event"]["occurred_on"] == "2026-12-28"
    detail = client.get(f"{base}/reports/{rid}").json()
    assert detail["print_ready"] is True
    assert detail["print_action"]["event_id"] == mark_id
    assert detail["print_action"]["expires_on"] == "2027-01-11"
    assert detail["print_action"]["can_mark"] is False
    duplicate = client.post(
        f"{base}/reports/{rid}/events", json={"kind": "PRINT_READY"}
    )
    assert duplicate.status_code == 409
    assert (
        duplicate.json()["error"]["code"]
        == "report.print_ready_already_registered"
    )
    assert (
        len(
            client.get(
                f"{base}/reports", params={"print_ready": "true"}
            ).json()["items"]
        )
        == 1
    )
    assert (
        client.get(f"{base}/workflow-summary").json()["reports"]["print_ready"]
        == 1
    )
    blocked = client.post(
        f"{base}/reports/{rid}/events/{accepted_id}:void",
        json={"note": "示範誤登"},
    )
    assert blocked.status_code == 409
    assert (
        blocked.json()["error"]["code"] == "report.void_blocked_by_dependents"
    )
    result = client.post(
        f"{base}/reports/{rid}/events/{mark_id}:void", json={"note": "按錯了"}
    )
    assert result.status_code == 201, result.text
    assert result.json()["event"]["kind"] == "EVENT_VOIDED"
    assert result.json()["event"]["audience"] == "INTERNAL"
    assert client.get(f"{base}/reports/{rid}").json()["print_ready"] is False
    assert (
        client.get(f"{base}/workflow-summary").json()["reports"]["print_ready"]
        == 0
    )
    assert (
        client.get(f"{base}/reports", params={"print_ready": "true"}).json()[
            "items"
        ]
        == []
    )
    external = client.get(
        f"{base}/reports/{rid}/events", params={"audience": "EXTERNAL"}
    )
    assert external.status_code == 200
    assert all(
        row["kind"] != "PRINT_READY" for row in external.json()["items"]
    )
    assert all(
        row["audience"] == "EXTERNAL" for row in external.json()["items"]
    )
    accepted_event = next(
        row for row in external.json()["items"] if row["id"] == accepted_id
    )
    assert accepted_event["reply_channel"] == "PHONE"
    assert accepted_event["responder_name"] == "示範聯絡人"
    for log in db.scalars(
        select(AuditLog).where(AuditLog.event_type.like("report.%"))
    ):
        assert "示範聯絡人" not in str(log.after)


def test_print_expiry_is_inclusive_and_remark_voids_old_atomically(
    delivery_env,
):
    db, actor, world, client, base, clock = delivery_env
    rid = str(world["report"].id)
    _accepted(delivery_env)
    original = _post(client, base, rid, "PRINT_READY")["event"]["id"]
    clock[0] += timedelta(days=14)
    assert client.get(f"{base}/reports/{rid}").json()["print_ready"] is True
    clock[0] += timedelta(days=1)
    expired = client.get(f"{base}/reports/{rid}").json()
    assert expired["print_ready"] is False
    assert expired["print_action"]["can_mark"] is True
    renewed = _post(client, base, rid, "PRINT_READY")
    assert renewed["replaced_event_id"] == original
    assert renewed["event"]["id"] != original
    history = client.get(f"{base}/reports/{rid}/events").json()["items"]
    assert any(
        row["kind"] == "EVENT_VOIDED"
        and row["void_of_event_id"] == original
        and row["note"] == "已過期，重新標示"
        for row in history
    )


def test_defaults_partial_patch_and_highwater_visibility(delivery_env):
    db, actor, world, client, base, clock = delivery_env
    sequence = db.scalar(
        select(ReportSequence).where(
            ReportSequence.project_id == world["project"].id,
        )
    )
    sequence.last_sequence = 9
    world["project"].report_number_start = None
    db.commit()
    version = db.get(
        ReportTemplateVersion, world["report"].template_version_id
    )
    changed = client.patch(
        f"{base}/report-defaults",
        json={
            "default_template_id": str(version.template_id),
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["report_number_start"] == 1
    assert changed.json()["highest_assigned_number"] == 9
    unchanged = client.patch(
        f"{base}/report-defaults", json={"report_number_start": 1}
    )
    assert unchanged.status_code == 200, unchanged.text
    assert unchanged.json()["report_number_start"] == 1
    assert (
        db.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.event_type == "report.number_start_changed",
            )
        )
        == 0
    )
    rejected = client.patch(
        f"{base}/report-defaults", json={"report_number_start": 8}
    )
    assert rejected.status_code == 422
    assert any(
        field["path"] == "/report_number_start"
        for field in rejected.json()["error"]["fields"]
    )
    engineer = create_root_user_with_company(db, "DEMOB4ENGINEER")
    reader = _project_member(db, world["project"], engineer, role="engineer")
    public = reader.get(f"{base}/report-defaults")
    assert public.status_code == 200, public.text
    assert "highest_assigned_number" not in public.json()
    assert (
        reader.patch(
            f"{base}/report-defaults", json={"report_number_start": 10}
        ).status_code
        == 403
    )
    viewer = create_root_user_with_company(db, "DEMOB4VIEWER")
    readonly = _project_member(db, world["project"], viewer, role="viewer")
    detail = readonly.get(f"{base}/reports/{world['report'].id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["viewer_project_role"] == "viewer"
    assert detail.json()["print_action"] is None
    assert readonly.get(f"{base}/report-defaults").status_code == 403


def test_rejection_stays_a_paper_advances_and_void_recomputes(delivery_env):
    """A1→不接受→A2→紙本退回→B1；草稿可退回A3，核發後不可作廢。"""
    db, actor, world, client, base, clock = delivery_env
    first = world["report"]
    _post(client, base, first.id, "SENT")
    _post(client, base, first.id, "OWNER_REJECTED", note="示範補正")
    next_response = client.post(
        f"{base}/reports/{first.id}:revise", json={"revision_note": "示範更正"}
    )
    assert next_response.status_code == 201, next_response.text
    assert (
        next_response.json()["letter"],
        next_response.json()["send_no"],
    ) == ("A", 2)
    second = db.get(Report, UUID(next_response.json()["report_id"]))
    clock[0] += timedelta(minutes=1)
    _publish(db, actor, second, clock[0])
    _post(client, base, second.id, "SENT")
    paper = _post(client, base, second.id, "PAPER_RETURNED")
    third_response = client.post(
        f"{base}/reports/{second.id}:revise",
        json={"revision_note": "紙本修正"},
    )
    assert third_response.status_code == 201, third_response.text
    assert (
        third_response.json()["letter"],
        third_response.json()["send_no"],
    ) == ("B", 1)
    third = db.get(Report, UUID(third_response.json()["report_id"]))
    withdrawn = client.post(
        f"{base}/reports/{second.id}/events/{paper['event']['id']}:void",
        json={"note": "示範誤登記"},
    )
    assert withdrawn.status_code == 201, withdrawn.text
    db.refresh(third)
    assert (third.letter_index, third.send_no, third.preview_stale) == (
        1,
        3,
        True,
    )
    paper_again = _post(client, base, second.id, "PAPER_RETURNED")
    db.refresh(third)
    assert (third.letter_index, third.send_no) == (2, 1)
    clock[0] += timedelta(minutes=1)
    _publish(db, actor, third, clock[0])
    blocked = client.post(
        f"{base}/reports/{third.id}/events/{paper_again['event']['id']}:void",
        json={"note": "示範不可回溯"},
    )
    assert blocked.status_code == 409, blocked.text
    assert (
        blocked.json()["error"]["code"] == "report.void_blocked_by_later_issue"
    )
    db.refresh(third)
    assert (third.letter_index, third.send_no) == (2, 1)


def test_revision_requires_previous_sent_only_when_unsent(delivery_env):
    db, actor, world, client, base, clock = delivery_env
    rid = world["report"].id
    before_events = db.scalar(select(func.count()).select_from(ReportEvent))
    missing = client.post(f"{base}/reports/{rid}:revise", json={})
    assert missing.status_code == 422, missing.text
    assert missing.json()["error"]["code"] == "report.previous_sent_required"
    future = client.post(
        f"{base}/reports/{rid}:revise",
        json={
            "previous_sent": True,
            "previous_sent_on": "2026-12-29",
        },
    )
    assert future.status_code == 422, future.text
    assert future.json()["error"]["fields"][0]["path"] == "/previous_sent_on"
    assert (
        db.scalar(select(func.count()).select_from(ReportEvent))
        == before_events
    )
    result = client.post(
        f"{base}/reports/{rid}:revise",
        json={
            "previous_sent": False,
            "revision_note": "尚未送出，僅更正",
        },
    )
    assert result.status_code == 201, result.text
    assert (result.json()["letter"], result.json()["send_no"]) == ("A", 1)
    assert db.get(Report, rid).sent_on is None


def test_event_and_sent_metadata_roll_back_when_audit_fails(
    delivery_env, monkeypatch
):
    from app.services import report_events

    db, actor, world, client, base, clock = delivery_env
    before = db.scalar(select(func.count()).select_from(ReportEvent))

    def unavailable(*args, **kwargs):
        raise RuntimeError("DEMO audit unavailable")

    monkeypatch.setattr(report_events, "record_audit_event", unavailable)
    with pytest.raises(RuntimeError, match="DEMO audit unavailable"):
        client.post(
            f"{base}/reports/{world['report'].id}/events",
            json={"kind": "SENT"},
        )
    db.expire_all()
    assert db.scalar(select(func.count()).select_from(ReportEvent)) == before
    assert world["report"].sent_on is None


def test_registration_validation_and_defaults_readonly_fields(delivery_env):
    """非法日期及各事件專屬欄位都回欄位錯誤，不能留下事件。"""
    db, actor, world, client, base, clock = delivery_env
    rid = world["report"].id
    before = db.scalar(select(func.count()).select_from(ReportEvent))
    cases = [
        ({"kind": "PRINT_READY", "note": "多帶說明"}, "/note"),
        ({"kind": "SENT", "reply_channel": "PHONE"}, "/reply_channel"),
        ({"kind": "SENT", "responder_name": "示範"}, "/responder_name"),
        ({"kind": "SENT", "occurred_on": "2026-12-29"}, "/occurred_on"),
        ({"kind": "SENT", "occurred_on": "2026-12-26"}, "/occurred_on"),
        (
            {"kind": "SENT", "occurred_on": "2026-12-28T00:00:00Z"},
            "/occurred_on",
        ),
        ({"kind": "OWNER_REJECTED", "note": "  "}, "/note"),
        ({"kind": "OWNER_ACCEPTED", "reply_channel": "FAX"}, "/reply_channel"),
        (
            {"kind": "OWNER_ACCEPTED", "responder_name": "字" * 81},
            "/responder_name",
        ),
    ]
    for body, path in cases:
        response = client.post(f"{base}/reports/{rid}/events", json=body)
        assert response.status_code == 422, response.text
        assert any(
            field["path"] == path
            for field in response.json()["error"]["fields"]
        )
    for body in (
        {"highest_assigned_number": 99},
        {"report_number_start": None},
        {"report_number_start": True},
    ):
        assert (
            client.patch(f"{base}/report-defaults", json=body).status_code
            == 422
        )
    assert db.scalar(select(func.count()).select_from(ReportEvent)) == before


def test_print_expiry_uses_taipei_midnight(delivery_env):
    db, actor, world, client, base, clock = delivery_env
    rid = world["report"].id
    _accepted(delivery_env)
    _post(client, base, rid, "PRINT_READY")
    clock[0] = datetime(2027, 1, 11, 15, 59, 59, tzinfo=UTC)
    assert client.get(f"{base}/reports/{rid}").json()["print_ready"] is True
    clock[0] += timedelta(seconds=1)
    response = client.get(f"{base}/reports/{rid}").json()
    assert response["print_ready"] is False
    assert response["print_action"]["can_mark"] is True


def test_number_start_applies_and_template_patch_ignores_unchanged_floor(
    delivery_env,
):
    db, actor, world, client, base, clock = delivery_env
    response = client.patch(
        f"{base}/report-defaults", json={"report_number_start": 101}
    )
    assert response.status_code == 200, response.text
    created = client.post(
        f"{base}/reports",
        json={
            "template_version_id": str(world["report"].template_version_id),
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["document_number"] == "RPT-000101"
    assert (
        client.get(f"{base}/report-defaults").json()["highest_assigned_number"]
        == 101
    )
    assert (
        client.patch(
            f"{base}/report-defaults", json={"default_template_id": None}
        ).status_code
        == 200
    )
    assert (
        client.get(f"{base}/report-defaults").json()["report_number_start"]
        == 101
    )


def test_series_print_filter_precedes_pagination(delivery_env):
    """新版系列排在前面時，仍能在第一頁找到舊系列的可列印報告。"""
    db, actor, world, client, base, clock = delivery_env
    rid = world["report"].id
    _accepted(delivery_env)
    _post(client, base, rid, "PRINT_READY")
    for _ in range(2):
        response = client.post(
            f"{base}/reports",
            json={
                "template_version_id": str(
                    world["report"].template_version_id
                ),
            },
        )
        assert response.status_code == 201, response.text
        report = db.get(Report, UUID(response.json()["id"]))
        _publish(db, actor, report, clock[0])
    unfiltered = client.get(f"{base}/reports", params={"limit": 1})
    assert unfiltered.status_code == 200, unfiltered.text
    assert unfiltered.json()["items"][0]["id"] != str(rid)
    filtered = client.get(
        f"{base}/reports", params={"limit": 1, "print_ready": True}
    )
    assert filtered.status_code == 200, filtered.text
    assert [row["id"] for row in filtered.json()["items"]] == [str(rid)]
    assert filtered.json()["next_cursor"] is None
    summary = client.get(f"{base}/workflow-summary")
    assert summary.status_code == 200, summary.text
    assert summary.json()["reports"]["print_ready"] == 1
    revised = client.post(f"{base}/reports/{rid}:revise", json={})
    assert revised.status_code == 201, revised.text
    listing = client.get(f"{base}/reports").json()["items"]
    assert len(listing) == 3
    current = next(row for row in listing if row["id"] == str(rid))
    assert current["working"]["report_id"] == revised.json()["report_id"]
