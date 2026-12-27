"""RPT-R38：選配頁真 HTTP 契約、同專案預設與表單 CAS。"""

from copy import deepcopy
from uuid import UUID

import pytest

from app.models import Report
from app.services.report_view_model import build_report_view_model
from tests.api.test_report_source_drift import env as env
from tests.api.test_report_sources_b3 import source_env as source_env
from tests.services.test_report_selection import _NOW


def test_optional_pages_defaults_patch_noop_and_snapshot(source_env):
    db, actor, world, client = source_env
    url = f"/api/v1/projects/{world['project'].id}/reports"
    payload = {
        "task_ids": [str(world["task"].id)],
        "template_version_id": str(world["report"].template_version_id),
    }
    first = client.post(url, json=payload)
    assert first.status_code == 201, first.text
    base = url + "/" + first.json()["id"]
    detail = client.get(base).json()
    assert detail["optional_pages"] == []
    revision = detail["form_revision"]
    body = {
        "expected_form_revision": revision,
        "optional_pages": ["application", "cover", "owner_form"],
    }
    saved = client.patch(base + "/form", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["form_revision"] == revision + 1
    canonical = ["cover", "owner_form", "application"]
    assert client.get(base).json()["optional_pages"] == canonical
    body["expected_form_revision"] = revision + 1
    assert client.patch(base + "/form", json=body).json() == saved.json()
    model = build_report_view_model(
        db,
        UUID(first.json()["id"]),
        generated_by=actor.id,
        generated_at=_NOW,
    )
    assert model["report"]["optional_pages"] == canonical
    second = client.post(url, json=payload)
    assert second.status_code == 201, second.text
    assert (
        client.get(url + "/" + second.json()["id"]).json()["optional_pages"]
        == canonical
    )
    # 明確空陣列覆蓋沿用值，且不得改動上一份。
    third = client.post(url, json={**payload, "optional_pages": []})
    assert third.status_code == 201, third.text
    third_report = db.get(Report, UUID(third.json()["id"]))
    assert third_report is not None and third_report.optional_pages == []
    third_report.status = "CANCELLED"
    db.commit()
    fourth = client.post(url, json=payload)
    assert fourth.status_code == 201, fourth.text
    assert (
        client.get(url + "/" + fourth.json()["id"]).json()["optional_pages"]
        == canonical
    )
    assert client.get(base).json()["optional_pages"] == canonical
    stale = client.patch(
        base + "/form", json={**body, "expected_form_revision": revision}
    )
    assert stale.status_code == 409


@pytest.mark.parametrize(
    "value", [["unknown"], ["cover", "cover"], [1], "cover"]
)
def test_optional_pages_reject_invalid_without_mutation(source_env, value):
    db, actor, world, client = source_env
    report = world["report"]
    base = f"/api/v1/projects/{report.project_id}/reports/{report.id}"
    before = deepcopy(report.optional_pages)
    revision = report.form_revision
    response = client.patch(
        base + "/form",
        json={"expected_form_revision": revision, "optional_pages": value},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"][0]["path"] == "/optional_pages"
    db.refresh(report)
    assert report.form_revision == revision and report.optional_pages == before
    response = client.post(
        f"/api/v1/projects/{report.project_id}/reports",
        json={
            "template_version_id": str(report.template_version_id),
            "optional_pages": value,
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"][0]["path"] == "/optional_pages"


def test_optional_pages_change_expires_preview_without_rewriting_snapshot(env):
    """選配頁變更必須讓舊預覽過期，重新產製才更新快照內容。"""
    from app.models import ReportSnapshot
    from tests.api.test_report_source_drift import _generate, _status

    assert _generate(env).status_code == 200
    before = _status(env)
    assert before["preview_stale"] is False
    report_id = UUID(before["snapshot_id"])
    original = deepcopy(
        env["db"].get(ReportSnapshot, report_id).data_snapshot_json
    )
    response = env["client"].patch(
        env["base"] + "/form",
        json={
            "expected_form_revision": before["form_revision"],
            "optional_pages": ["owner_form"],
        },
    )
    assert response.status_code == 200, response.text
    changed = _status(env)
    assert changed["status"] == "EXPIRED" and changed["preview_stale"]
    assert changed["snapshot_id"] == before["snapshot_id"]
    assert (
        env["db"].get(ReportSnapshot, report_id).data_snapshot_json == original
    )
    assert _generate(env).status_code == 200
    after = _status(env)
    assert after["preview_stale"] is False
    assert after["snapshot_id"] != before["snapshot_id"]
    snapshot = env["db"].get(ReportSnapshot, UUID(after["snapshot_id"]))
    assert snapshot.data_snapshot_json["report"]["optional_pages"] == [
        "owner_form"
    ]
