"""#909：現行正式報告清單、不可變詳情與核發核對摘要。"""

from io import BytesIO
from uuid import UUID

import pytest
from docx import Document
from sqlalchemy import select

from app.models import (
    ProjectInspectionItem,
    ProjectMember,
    ReportSnapshot,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from tests.api.test_report_generation import _make_client
from tests.api.test_report_issuance import _issue
from tests.api.test_report_issuance import pending as pending
from tests.db.conftest import create_root_user_with_company
from tests.sheet_fixtures import make_sheet_task


def test_existing_point_free_task_item_can_generate_a_report(
    pending, db_session
):
    """RPT-R22：既存完成項目可沒有項次，產製保留空項次清單。"""
    world, user, client, _, _ = pending
    audit = {"created_by": user.id, "updated_by": user.id}
    project_item = ProjectInspectionItem(
        project_id=world["project"].id,
        sequence=99,
        title="DEMO 既有零項次項目",
        instruction="既有資料未含項次",
        **audit,
    )
    db_session.add(project_item)
    db_session.flush()
    point_free_task = make_sheet_task(
        project_id=world["project"].id,
        name="DEMO 既有零項次單",
        status="COMPLETED",
        completed_at=world["task"].completed_at,
        completed_by=user.id,
        **audit,
    )
    db_session.add(point_free_task)
    db_session.flush()
    task_item = TaskInspectionItem(
        task_id=point_free_task.id,
        project_id=world["project"].id,
        project_inspection_item_id=project_item.id,
        item_status="COMPLETED",
        **audit,
    )
    db_session.add(task_item)
    db_session.flush()
    db_session.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=task_item.id,
            revision=1,
            source_standard_revision=1,
            title=project_item.title,
            instruction=project_item.instruction,
            **audit,
        )
    )
    db_session.commit()

    source_url = (
        f"/api/v1/projects/{world['project'].id}/report-preview/sources"
    )
    sources = client.get(source_url)
    assert sources.status_code == 200, sources.text
    source = next(
        item
        for item in sources.json()["items"]
        if item["id"] == str(point_free_task.id)
    )
    assert source["eligible"] is True
    assert source["points"] == []

    generated = client.post(
        f"/api/v1/projects/{world['project'].id}/reports:generate",
        json={
            "selections": [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": str(task_item.id),
                    "selected": True,
                }
            ]
        },
    )
    assert generated.status_code == 201, generated.text
    report_id = generated.json()["report_id"]
    snapshot = db_session.scalar(
        select(ReportSnapshot).where(
            ReportSnapshot.report_id == UUID(report_id)
        )
    )
    assert snapshot is not None
    selected_items = snapshot.data_snapshot_json["inspection_items"]
    assert len(selected_items) == 1
    assert selected_items[0]["id"] == str(task_item.id)
    assert selected_items[0]["title"] == "DEMO 既有零項次項目"
    assert selected_items[0]["points"] == []
    detail = client.get(
        f"/api/v1/projects/{world['project'].id}/reports/{report_id}"
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["preview_counts"]["items"] == 1
    docx = client.get(detail.json()["downloads"]["docx"])
    assert docx.status_code == 200
    document = Document(BytesIO(docx.content))
    text = "\n".join(
        [paragraph.text for paragraph in document.paragraphs]
        + [
            cell.text
            for table in document.tables
            for row in table.rows
            for cell in row.cells
        ]
    )
    assert "DEMO 既有零項次項目" in text


def test_viewer_reads_current_only(pending, db_session, make_client):
    world, admin, client, base, report_id = pending
    viewer = create_root_user_with_company(db_session, "DELIVERYVIEWER")
    db_session.add(
        ProjectMember(
            project_id=world["project"].id,
            user_id=viewer.id,
            role="viewer",
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db_session.commit()
    reader = _make_client(make_client, db_session, viewer)
    listing = base.rsplit("/", 1)[0]
    assert reader.get(listing).status_code == 200
    assert reader.get(listing).json()["items"] == []
    assert reader.get(base).status_code == 403
    assert _issue(client, base).status_code == 200
    assert reader.get(listing).json()["items"][0]["id"] == str(report_id)
    detail = reader.get(base)
    assert detail.status_code == 200, detail.text
    assert detail.json()["issued_downloads"]["pdf"].endswith("issued.pdf")
    assert detail.json()["issued_at"]
    assert detail.json()["editable_fields"] == []
    revised = client.post(
        base + ":revise",
        json={"previous_sent": False, "revision_note": "DEMO 更正"},
    )
    next_base = listing + "/" + revised.json()["report_id"]
    # RPT-R24：新版草稿存在時，查閱人員的清單仍只含現行已核發版。
    visible = reader.get(listing).json()["items"]
    assert [row["id"] for row in visible] == [str(report_id)]
    assert {row["status"] for row in visible} == {"ISSUED"}
    assert client.post(next_base + ":generate").status_code == 200
    assert _issue(client, next_base).status_code == 200
    assert reader.get(base).status_code == 403
    assert (
        reader.get(listing).json()["items"][0]["id"]
        == revised.json()["report_id"]
    )


def test_review_summary_counts_fixed_snapshot(pending):
    _, _, client, base, _ = pending
    detail = client.get(base).json()
    assert detail["review_counts"]["items"] == 1
    assert detail["review_counts"]["points"] >= 1
    assert "nonconforming" in detail["review_counts"]
    assert detail["can_issue"] is True
    assert detail["can_read_history"] is True


def test_photo_references_name_report(pending, db_session):
    from app.services.report_references import photo_report_references

    world, _, client, base, report_id = pending
    photo = world["overview"]
    assert photo_report_references(db_session, [photo.id]) == {}
    assert _issue(client, base).status_code == 200
    references = photo_report_references(db_session, [photo.id])
    assert references[photo.id][0]["report_id"] == str(report_id)
    assert references[photo.id][0]["document_number"]


def test_issued_detail_does_not_read_current_sources(pending, monkeypatch):
    _, _, client, base, _ = pending
    assert _issue(client, base).status_code == 200

    def reject(*args, **kwargs):
        raise AssertionError("核發詳情不應重新讀取目前查核內容")

    monkeypatch.setattr("app.api.v1.report_records.load_source_tree", reject)
    assert client.get(base).status_code == 200


def test_paginated_list_keeps_current_with_draft_status(pending):
    _, _, client, base, _ = pending
    assert _issue(client, base).status_code == 200
    assert (
        client.post(
            base + ":revise", json={"previous_sent": False}
        ).status_code
        == 201
    )
    listing = client.get(base.rsplit("/", 1)[0], params={"limit": 1})
    row = listing.json()["items"][0]
    assert row["current_revision_label"] == "A"
    assert row["has_working_revision"] is True


def test_nonconforming_warning_uses_frozen_selected_results(
    pending, db_session
):
    world, _, client, base, _ = pending
    world["result"].outcome = "FAIL"
    world["result"].severity = "MINOR"
    world["result"].comment = "DEMO 接頭有滲漏"
    db_session.commit()
    assert client.post(base + ":generate").status_code == 200
    assert client.get(base).json()["review_counts"]["nonconforming"] == 1
    # 來源改回符合，核對數量仍須顯示那份預覽裡的不符合。
    world["result"].outcome = "PASS"
    world["result"].severity = None
    db_session.commit()
    assert client.get(base).json()["review_counts"]["nonconforming"] == 1


@pytest.mark.parametrize(
    "role,can_history",
    [
        ("viewer", False),
        ("inspector", True),
        ("engineer", True),
        ("manager", True),
    ],
)
def test_detail_working_state_follows_history_permission(
    pending, db_session, make_client, role, can_history
):
    """RPT-R24：草稿存在與否只給可讀歷史者，詳情與清單條件一致。"""
    world, admin, client, base, report_id = pending
    assert _issue(client, base).status_code == 200
    revised = client.post(
        base + ":revise",
        json={"previous_sent": False, "revision_note": "DEMO"},
    )
    assert revised.status_code == 201
    draft_id = revised.json()["report_id"]
    user = create_root_user_with_company(db_session, "WS" + role)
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
    member = _make_client(make_client, db_session, user)
    listing = base.rsplit("/", 1)[0]
    detail = member.get(base)
    assert detail.status_code == 200, detail.text
    row = next(
        item
        for item in member.get(listing).json()["items"]
        if item["id"] == str(report_id)
    )
    for source in (detail.json(), row):
        assert source["has_working_revision"] is can_history
        assert (source["current_revision_label"] == "A") is can_history
    if not can_history:
        # 回應任何位置都不得出現草稿的識別、字母或修訂說明。
        assert draft_id not in detail.text
        assert "DEMO" not in (detail.json()["revision_note"] or "")
