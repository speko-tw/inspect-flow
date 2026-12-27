"""B4a：合成資料驗證列印快照及來源範圍。"""

from datetime import date

from app.services.report_selection import load_source_tree
from app.services.report_view_model import build_report_view_model
from tests.services.test_report_selection import _NOW
from tests.services.test_report_snapshot_format import _expected_world


def test_format_two_sheet_and_excluded_fields(session, operator):
    """只保存列印欄位，進貨統計與系統不使報告過期。"""
    world, _ = _expected_world(session, operator)
    task = world["task"]
    task.inspection_type = "TEST"
    task.inspection_date = date(2026, 11, 29)
    task.medium = "DEMO 水"
    task.test_pressure = "DEMO 10 bar"
    session.flush()
    model = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert model["format_version"] == 2
    sheet = model["inspection_items"][0]["sheet"]
    assert sheet["test"] == {
        "medium": "DEMO 水",
        "test_pressure": "DEMO 10 bar",
    }
    assert sheet["inspection_date"] == "2026-11-29"
    assert "intake" not in sheet
    assert "plan_id" not in model["inspection_items"][0]
    assert "revision_label" not in model["report"]
    assert model["report"]["optional_pages"] == []
    before = model["source_revision_hash"]
    task.system_name = "DEMO 系統異動"
    session.flush()
    assert (
        load_source_tree(
            session, task.project_id, report_id=world["report"].id
        ).revision_hash
        == before
    )
    task.test_pressure = "DEMO 12 bar"
    session.flush()
    assert (
        load_source_tree(
            session, task.project_id, report_id=world["report"].id
        ).revision_hash
        != before
    )


def test_latest_defect_and_company_changes_are_scoped(session, operator):
    """最新登記與當下公司資料進雜湊；未收錄判定的改善不影響。"""
    from uuid import uuid4

    from app.models import (
        Company,
        DeficiencyFollowUp,
        Evidence,
        ProjectCompany,
        ReportCompanyRoleMapping,
        ReportSelection,
        ResultDeficiency,
    )
    from app.services.report_selection import current_source_revision_hashes

    world, _ = _expected_world(session, operator)
    report, result = world["report"], world["result"]
    result.outcome = "FAIL"
    result.severity = "MINOR"
    result.comment = "DEMO 不符合說明"
    audit = {"created_by": operator.id, "updated_by": operator.id}
    defect = ResultDeficiency(
        project_id=report.project_id,
        task_id=world["task"].id,
        result_id=result.id,
        source_point_id=result.source_point_id,
        seq=1,
        place_note="DEMO 東側",
        description="DEMO 缺失",
        severity="MINOR",
        origin="MANUAL",
        created_by_snapshot={"name_zh": "DEMO"},
        **audit,
    )
    company = Company(name="DEMO 承包", report_name="DEMO 列印名稱", **audit)
    session.add_all([defect, company])
    session.flush()
    mapping = (
        session.query(ReportCompanyRoleMapping)
        .filter_by(report_id=report.id, role_key="contractor")
        .one()
    )
    mapping.company_id = company.id
    mapping.field_overrides_json = {"phone": "DEMO"}
    session.flush()

    def snapshot():
        session.flush()
        return build_report_view_model(
            session, report.id, generated_by=operator.id, generated_at=_NOW
        )

    first = snapshot()
    assert first["company_roles"][0]["name"] == "DEMO 列印名稱"
    assert first["company_roles"][0]["phone"] == "DEMO"
    assert (
        first["inspection_items"][0]["points"][0]["defects"][0][
            "latest_follow_up"
        ]
        is None
    )
    record = DeficiencyFollowUp(
        deficiency_id=defect.id,
        state="IMPROVED",
        method="REPAIR",
        note="DEMO 已修復",
        upload_key=uuid4(),
        request_fingerprint="d" * 64,
        response={"photos": ["DEMO"]},
        created_by_snapshot={"name_zh": "DEMO 登記人"},
        **audit,
    )
    session.add(record)
    improved = snapshot()
    assert improved["source_revision_hash"] != first["source_revision_hash"]
    from app.services.report_changes import describe_changes

    changes = describe_changes(
        snapshot=first,
        items=load_source_tree(
            session, report.project_id, report_id=report.id
        ).items,
        project=world["project"],
        report=report,
        document_number=report.series.document_number,
        form_changed=False,
    )
    assert any("檢查項目 1 改善狀態有更新" in line for line in changes)
    follow = improved["inspection_items"][0]["points"][0]["defects"][0][
        "latest_follow_up"
    ]
    assert follow["state"] == "IMPROVED"
    assert follow["photo_count"] == 1
    assert follow["created_by_name"] == "DEMO 登記人"
    # 已上傳但尚未登記的改善照片不進原查驗照片，也不改凍結張數。
    upload = Evidence(
        project_id=report.project_id,
        task_id=world["task"].id,
        task_inspection_item_id=world["task_item"].id,
        result_id=result.id,
        deficiency_id=defect.id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="f" * 64,
        is_overview=False,
        caption="DEMO 尚未登記的改善照片",
        uploader_snapshot={"name_zh": "DEMO"},
        label_source={},
        **audit,
    )
    session.add(upload)
    unregistered = snapshot()
    assert session.get(Evidence, upload.id) is not None
    assert (
        unregistered["source_revision_hash"]
        == improved["source_revision_hash"]
    )
    assert all(
        photo["id"] != str(upload.id)
        for item in unregistered["inspection_items"]
        for photo in item["photos"]
    )
    company.report_name = "DEMO 新名稱"
    changed = snapshot()
    assert changed["source_revision_hash"] != improved["source_revision_hash"]
    session.add(
        ProjectCompany(
            project_id=report.project_id,
            role_key="supervisor",
            company_id=company.id,
            **audit,
        )
    )
    related = snapshot()
    assert related["source_revision_hash"] != changed["source_revision_hash"]
    assert (
        current_source_revision_hashes(
            session, report.project_id, [report.id]
        )[report.id]
        == related["source_revision_hash"]
    )
    selection = (
        session.query(ReportSelection)
        .filter_by(report_id=report.id, selection_type="result")
        .one()
    )
    selection.selected = False
    no_result = snapshot()
    assert not no_result["inspection_items"][0]["points"][0]["defects"]
    # 模擬新的改善登記：不影響未收錄判定的快照雜湊。
    session.add(
        DeficiencyFollowUp(
            deficiency_id=defect.id,
            state="IMPROVING",
            note="DEMO 再登記",
            upload_key=uuid4(),
            request_fingerprint="e" * 64,
            response={"photos": []},
            created_by_snapshot={"name_zh": "DEMO"},
            **audit,
        )
    )
    assert (
        snapshot()["source_revision_hash"] == no_result["source_revision_hash"]
    )
