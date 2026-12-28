"""B3FIX：編號過期、樣板退回與配號的真 HTTP 回歸。"""

from uuid import uuid4

import pytest

from app.models import ReportTemplate, ReportTemplateVersion
from tests.api.test_report_issuance import _issue
from tests.api.test_report_issuance import pending as pending
from tests.api.test_report_sources_b3 import source_env as source_env


@pytest.mark.parametrize("data_changed", [False, True])
@pytest.mark.parametrize("kind", ["SENT", "PAPER_RETURNED"])
def test_numbering_stale_reason_is_distinct(
    pending, db_session, data_changed, kind
):
    """登記送出改變工作版編號；真正來源異動須另外列出。"""
    world, actor, client, base, _ = pending
    assert _issue(client, base).status_code == 200
    if kind == "PAPER_RETURNED":
        sent = client.post(base + "/events", json={"kind": "SENT"})
        assert sent.status_code == 201, sent.text
    revised = client.post(
        base + ":revise",
        json={"previous_sent": False} if kind == "SENT" else {},
    )
    assert revised.status_code == 201, revised.text
    next_base = base.rsplit("/", 1)[0] + "/" + revised.json()["report_id"]
    assert client.post(next_base + ":generate").status_code == 200
    response = client.post(base + "/events", json={"kind": kind})
    assert response.status_code == 201, response.text
    if data_changed:
        world["project"].name = "DEMO 修改工程名稱"
        db_session.commit()
    detail = client.get(next_base).json()
    assert detail["numbering_changed"] is True
    assert "numbering_changed" in detail["stale_reasons"]
    assert "版次或送出次數已更新，請重新產生預覽" in detail["change_summary"]
    assert ("查核資料" in detail["change_summary"]) is data_changed
    assert any("版次或送出次數已更新" in line for line in detail["changes"])
    assert any("查核資料" in line for line in detail["changes"]) is False
    # 清單仍以正式版為主；只向有權者揭露工作預覽的過期原因。
    row = client.get(base.rsplit("/", 1)[0]).json()["items"][0]
    assert row["working"]["numbering_changed"] is True
    assert "版次或送出次數已更新" in row["working"]["change_summary"]


@pytest.mark.parametrize("batch", [False, True])
def test_missing_active_default_falls_back_with_warning(source_env, batch):
    """專案失效預設可退回；明確指定的失效版本仍須拒絕。"""
    db, actor, world, client = source_env
    version = db.get(
        ReportTemplateVersion, world["report"].template_version_id
    )
    assert version is not None
    template = db.get(ReportTemplate, version.template_id)
    assert template is not None
    template.active_version_id = None
    world["project"].default_report_template_id = template.id
    db.commit()
    url = f"/api/v1/projects/{world['project'].id}/reports"
    response = client.post(
        url + (":batch-create" if batch else ""),
        json={"task_ids": [str(world["task"].id)]},
        headers={"Idempotency-Key": str(uuid4())} if batch else {},
    )
    assert response.status_code == 201, response.text
    assert (
        response.json()["warnings"][0]["code"]
        == "default_template_unavailable"
    )
    rid = (
        response.json()["groups"][0]["report_id"]
        if batch
        else response.json()["id"]
    )
    detail = client.get(url + "/" + rid).json()
    assert detail["template_is_builtin"] is True
    rejected = client.post(
        url + (":batch-create" if batch else ""),
        json={
            "task_ids": [str(world["task"].id)],
            "template_version_id": str(version.id),
        },
        headers={"Idempotency-Key": str(uuid4())} if batch else {},
    )
    assert rejected.status_code == 422, rejected.text


def test_single_and_batch_share_numbering_scope(source_env):
    """同專案同類型以既有單筆格式與高水位接續。"""
    db, actor, world, client = source_env
    world["project"].report_number_start = 101
    db.commit()
    url = f"/api/v1/projects/{world['project'].id}/reports"
    body = {
        "task_ids": [str(world["task"].id)],
        "template_version_id": str(world["report"].template_version_id),
    }
    one = client.post(url, json=body)
    assert one.status_code == 201, one.text
    batch = client.post(
        url + ":batch-create",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert batch.status_code == 201, batch.text
    assert one.json()["document_number"] == "RPT900-RPT-101"
    assert batch.json()["groups"][0]["document_number"] == "RPT900-RPT-102"
