"""#907：R3 表單版本、cursor、正規化編號與草稿接續契約。"""

import pytest
from sqlalchemy import select

from app.models import ReportSequence
from tests.api.test_report_records import _client
from tests.db.conftest import create_root_user_with_company, make_system_admin
from tests.services.test_report_selection import _world


def _context(db):
    user = create_root_user_with_company(db, "R3FORM")
    make_system_admin(user)
    db.flush()
    world = _world(db, user)
    client = _client(db, user)
    base = f"/api/v1/projects/{world['project'].id}/reports"
    return world, client, base


def test_form_requires_revision_and_preserves_omitted_fields(db_session):
    world, client, base = _context(db_session)
    url = f"{base}/{world['report'].id}/form"
    assert client.patch(url, json={"name": "新版"}).status_code == 422
    revision = world["report"].form_revision
    response = client.patch(
        url,
        json={
            "expected_form_revision": revision,
            "name": "本報告名稱",
            "text_fields": {"header.project.name": "示範工程"},
        },
    )
    assert response.status_code == 200, response.text
    stale = client.patch(
        url,
        json={
            "expected_form_revision": revision,
            "name": "過時寫入",
        },
    )
    assert stale.status_code == 409
    saved = client.patch(
        url,
        json={
            "expected_form_revision": revision + 1,
            "name": "僅改名稱",
        },
    )
    assert saved.status_code == 200, saved.text
    detail = client.get(f"{base}/{world['report'].id}").json()
    assert detail["name"] == "僅改名稱"
    assert detail["text_fields"] == {"header.project.name": "示範工程"}
    assert detail["revision_label"] == "A"
    assert (
        client.patch(
            url,
            json={
                "expected_form_revision": revision + 2,
                "text_fields": {"header.project.name": "示範工程"},
            },
        ).json()["form_revision"]
        == revision + 2
    )


def test_cursor_lists_each_report_once_and_rejects_bad_cursor(db_session):
    world, client, base = _context(db_session)
    for _ in range(3):
        response = client.post(
            base,
            json={
                "template_version_id": str(
                    world["report"].template_version_id
                ),
            },
        )
        assert response.status_code == 201, response.text
    seen = []
    cursor = None
    for _ in range(4):
        response = client.get(
            base,
            params={
                "limit": 1,
                **({"cursor": cursor} if cursor else {}),
            },
        )
        assert response.status_code == 200, response.text
        seen.extend(row["id"] for row in response.json()["items"])
        cursor = response.json()["next_cursor"]
        if cursor is None:
            break
    assert len(set(seen)) == len(seen) == 4
    assert cursor is None
    assert client.get(base, params={"cursor": "bad"}).status_code == 422


def test_number_visual_duplicates_are_rejected(db_session):
    world, client, base = _context(db_session)
    report = world["report"]
    number = client.patch(
        f"{base}/{report.id}/document-number",
        json={
            "document_number": "  DEMO-RPT-007  ",
        },
    )
    assert number.status_code == 200, number.text
    assert number.json()["document_number"] == "DEMO-RPT-007"
    duplicate = client.post(
        base,
        json={
            "template_version_id": str(report.template_version_id),
            "document_number": "ｄｅｍｏ-ｒｐｔ-００７",
        },
    )
    assert duplicate.status_code == 409, duplicate.text
    assert duplicate.json()["error"]["code"] == (
        "report.document_number_conflict"
    )


def test_number_scope_and_skipping_empty_segments(db_session):
    world, client, base = _context(db_session)

    def create(system):
        return client.post(
            base,
            json={
                "template_version_id": str(
                    world["report"].template_version_id
                ),
                "numbering": {
                    "prefix": "DEMO",
                    "system_code": system,
                    "document_type": "RPT",
                    "floor_range": "",
                },
            },
        )

    first = create("HV")
    assert first.status_code == 201, first.text
    assert first.json()["document_number"] == "DEMO-HV-RPT-001"
    assert create("HV").json()["document_number"] == "DEMO-HV-RPT-002"
    assert create("EL").json()["document_number"] == "DEMO-EL-RPT-001"
    assert create("").json()["document_number"] == "DEMO-RPT-001"
    states = db_session.scalars(select(ReportSequence)).all()
    assert len({state.scope_key for state in states}) == 4


def test_discard_preserves_history_and_records_audit(db_session):
    from app.models import AuditLog, Report

    world, client, base = _context(db_session)
    report = world["report"]
    response = client.post(f"{base}/{report.id}:discard")
    assert response.status_code == 200, response.text
    db_session.refresh(report)
    assert report.status == "CANCELLED"
    assert db_session.get(Report, report.id) is report
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "report.draft_discarded",
            AuditLog.entity_id == report.id,
        )
    )
    assert event is not None
    assert client.post(f"{base}/{report.id}:discard").status_code == 409
    next_report = client.post(
        base,
        json={
            "template_version_id": str(report.template_version_id),
        },
    )
    assert next_report.status_code == 201, next_report.text
    assert next_report.json()["document_number"] != report.document_number


def test_new_draft_saves_selection_and_filters_source_storage(db_session):
    world, client, base = _context(db_session)
    body = {
        "template_version_id": str(world["report"].template_version_id),
        "selections": [
            {
                "selection_type": "inspection_item",
                "source_record_id": str(world["task_item"].id),
                "selected": True,
            }
        ],
    }
    response = client.post(base, json=body)
    assert response.status_code == 201, response.text
    detail = client.get(f"{base}/{response.json()['id']}").json()
    assert detail["name"]
    assert detail["defaults"]["header.report.date"]
    assert "header.report.date" not in detail["text_fields"]
    assert len(detail["selections"]) == len(detail["coverage"]) == 1
    assert set(detail["coverage"][0]) == {
        "id",
        "title",
        "task_name",
        "zone_name",
        "location_text",
        "completed_at",
        "eligible",
        "inspection_level",
    }
    body["selections"][0]["selected"] = "false"
    assert client.post(base, json=body).status_code == 422


def test_revision_labels_continue_after_z():
    from app.services.report_numbering import revision_label

    assert [revision_label(n) for n in (1, 2, 26, 27, 52, 53, 702, 703)] == [
        "A",
        "B",
        "Z",
        "AA",
        "AZ",
        "BA",
        "ZZ",
        "AAA",
    ]


def test_selection_update_reuses_report_and_rejects_old_revision(db_session):
    world, client, base = _context(db_session)
    report = world["report"]
    url = f"{base}/{report.id}/selections"
    body = {
        "expected_form_revision": report.form_revision,
        "selections": [
            {
                "selection_type": "inspection_item",
                "source_record_id": str(world["task_item"].id),
                "selected": True,
            }
        ],
    }
    response = client.put(url, json=body)
    assert response.status_code == 200, response.text
    assert (
        response.json()["form_revision"] == body["expected_form_revision"] + 1
    )
    assert client.put(url, json=body).status_code == 409
    detail = client.get(f"{base}/{report.id}").json()
    assert detail["id"] == str(report.id)
    assert len(detail["coverage"]) == 1


def test_number_check_and_apply_use_same_normalization(db_session):
    world, client, base = _context(db_session)
    report = world["report"]
    prefix = f"{base}/{report.id}/document-number"
    body = {
        "expected_form_revision": report.form_revision,
        "prefix": "DEMO",
        "floor_range": "",
        "system_code": "HV",
        "document_type": "RPT",
    }
    applied = client.post(f"{prefix}:default", json=body)
    assert applied.status_code == 200, applied.text
    assert applied.json()["document_number"] == "DEMO-HV-RPT-001"
    other = client.post(
        base,
        json={
            "template_version_id": str(report.template_version_id),
        },
    ).json()
    check = client.get(
        f"{base}/{other['id']}/document-number:check",
        params={"value": " ｄｅｍｏ-ｈｖ-ｒｐｔ-００１ "},
    )
    assert check.status_code == 200, check.text
    assert check.json() == {
        "conflict": True,
        "document_number": "DEMO-HV-RPT-001",
        "same_serial_number": None,
    }
    assert client.post(f"{prefix}:default", json=body).status_code == 409


def test_number_check_reports_same_serial_on_another_floor(db_session):
    """RPT-R10：只有樓層或前綴不同時提醒，不當成重複，也不擋儲存。"""
    world, client, base = _context(db_session)
    report = world["report"]
    created = client.post(
        base,
        json={
            "template_version_id": str(report.template_version_id),
            "document_number": "DEMO-1F-HV-RPT-005",
        },
    )
    assert created.status_code == 201, created.text
    prefix = f"{base}/{report.id}/document-number"

    def same_serial(value):
        response = client.get(f"{prefix}:check", params={"value": value})
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["conflict"] is False
        assert body["document_number"] is None
        return body["same_serial_number"]

    for value in (
        "DEMO-2F-HV-RPT-005",
        "OTHER-1F-HV-RPT-005",
        " ｄｅｍｏ-2F-hv-rpt-５ ",
    ):
        assert same_serial(value) == "DEMO-1F-HV-RPT-005", value
    for value in (
        "DEMO-2F-HV-RPT-006",
        "DEMO-2F-EL-RPT-005",
        "DEMO-2F-HV-CHK-005",
        "RPT-005",
        "CUSTOM",
        "",
    ):
        assert same_serial(value) is None, value

    saved = client.patch(
        prefix, json={"document_number": "DEMO-2F-HV-RPT-005"}
    )
    assert saved.status_code == 200, saved.text
    # 自己目前的編號不算；別份捨棄後編號已釋放，也不再提醒。
    assert same_serial("DEMO-3F-HV-RPT-005") == "DEMO-1F-HV-RPT-005"
    discarded = client.post(f"{base}/{created.json()['id']}:discard")
    assert discarded.status_code == 200, discarded.text
    assert same_serial("DEMO-3F-HV-RPT-005") is None


def test_default_report_date_is_generation_day_in_taipei(db_session):
    from datetime import UTC, datetime

    from app.services.report_docx_values import RenderContext, field_value
    from app.services.report_selection import save_report_selections
    from app.services.report_view_model import build_report_view_model

    world, _, _ = _context(db_session)
    report = world["report"]
    save_report_selections(
        db_session,
        report.id,
        report.created_by,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            }
        ],
    )
    model = build_report_view_model(
        db_session,
        report.id,
        generated_by=report.created_by,
        generated_at=datetime(2026, 12, 23, 16, 5, tzinfo=UTC),
    )
    assert (
        field_value("report.date", RenderContext(model), preview=True)
        == "2026-12-24"
    )
    assert report.text_overrides_json == {}


@pytest.mark.parametrize("discard", [False, True])
def test_scoped_defaults_advance_past_existing_manual_numbers(
    db_session, discard
):
    world, client, base = _context(db_session)
    first = client.post(
        base,
        json={
            "template_version_id": str(world["report"].template_version_id),
            "document_number": "DEMO-HV-RPT-001",
        },
    )
    assert first.status_code == 201, first.text
    if discard:
        assert (
            client.post(f"{base}/{first.json()['id']}:discard").status_code
            == 200
        )
    next_report = client.post(
        base,
        json={
            "template_version_id": str(world["report"].template_version_id),
            "numbering": {
                "prefix": "DEMO",
                "system_code": "HV",
                "document_type": "RPT",
            },
        },
    )
    assert next_report.status_code == 201, next_report.text
    assert next_report.json()["document_number"] == "DEMO-HV-RPT-002"


def test_cross_project_detail_does_not_run_attempt_recovery(
    db_session, monkeypatch
):
    from app.models import Project

    world, client, base = _context(db_session)
    calls = []
    monkeypatch.setattr(
        "app.services.report_generation.recover_expired_attempts",
        lambda *args, **kwargs: calls.append(kwargs),
    )
    valid = client.get(f"{base}/{world['report'].id}")
    assert valid.status_code == 200, valid.text
    assert len(calls) == 1
    calls.clear()
    other = Project(
        project_code="DEMO-OTHER",
        name="DEMO 另一專案",
        client_name="DEMO 業主",
        site_location="DEMO 地點",
        created_by=world["report"].created_by,
        updated_by=world["report"].created_by,
    )
    db_session.add(other)
    db_session.commit()
    wrong_scope = client.get(
        f"/api/v1/projects/{other.id}/reports/{world['report'].id}"
    )
    assert wrong_scope.status_code == 404
    assert calls == []
