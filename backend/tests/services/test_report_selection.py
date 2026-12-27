"""RPT-AC01～AC05、AC12：驗證來源樹、勾選及快照過期。"""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from app.api.errors import APIError
from app.models import (
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
)
from app.services.report_selection import (
    detect_stale_preview,
    list_report_sources,
    save_report_selections,
    save_report_text_overrides,
)
from app.services.report_state import create_draft
from app.services.report_view_model import build_report_view_model
from tests.report_snapshots import snapshot_payload
from tests.sheet_fixtures import make_sheet_task

_NOW = datetime(2026, 11, 30, tzinfo=UTC)


def _world(session, operator):
    audit = {"created_by": operator.id, "updated_by": operator.id}
    project = Project(
        project_code="RPT900",
        name="合成工程",
        client_name="合成業主",
        site_location="合成地點",
        **audit,
    )
    session.add(project)
    session.flush()
    zone = ProjectZone(
        project_id=project.id,
        name="合成分區",
        name_key="合成分區",
        **audit,
    )
    session.add(zone)
    session.flush()
    project_item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="合成查核項目",
        instruction="合成說明",
        source_template_name="合成範本",
        source_category_name="施工",
        applied_at=_NOW,
        **audit,
    )
    project_item_recheck = ProjectInspectionItem(
        project_id=project.id,
        sequence=2,
        title="待重查項目",
        instruction="合成說明",
        source_template_name="合成範本",
        source_category_name="材料設備",
        applied_at=_NOW,
        **audit,
    )
    template = ReportTemplate(name="合成報告範本", **audit)
    session.add_all([project_item, project_item_recheck, template])
    session.flush()
    template_version = ReportTemplateVersion(
        template_id=template.id,
        version=1,
        docx_storage_key="synthetic/report-template.docx",
        mapping_json={},
        **audit,
    )
    session.add(template_version)
    session.flush()
    template.active_version_id = template_version.id
    session.flush()
    report = create_draft(
        session,
        project_id=project.id,
        template_version_id=template_version.id,
        actor_id=operator.id,
    )
    task = make_sheet_task(
        project_id=project.id,
        name="合成任務",
        zone_id=zone.id,
        status="COMPLETED",
        completed_at=_NOW,
        completed_by=operator.id,
        **audit,
    )
    session.add(task)
    session.flush()
    item = TaskInspectionItem(
        task_id=task.id,
        project_id=project.id,
        project_inspection_item_id=project_item.id,
        item_status="COMPLETED",
        **audit,
    )
    item_recheck = TaskInspectionItem(
        task_id=task.id,
        project_id=project.id,
        project_inspection_item_id=project_item_recheck.id,
        item_status="COMPLETED",
        needs_reinspection=True,
        **audit,
    )
    session.add_all([item, item_recheck])
    session.flush()
    snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=item.id,
        revision=1,
        source_standard_revision=1,
        title=project_item.title,
        instruction=project_item.instruction,
        source_template_name="合成範本",
        **audit,
    )
    snapshot_recheck = TaskRequirementSnapshot(
        task_inspection_item_id=item_recheck.id,
        revision=1,
        source_standard_revision=1,
        title=project_item_recheck.title,
        instruction=project_item_recheck.instruction,
        source_template_name="合成範本",
        **audit,
    )
    session.add_all([snapshot, snapshot_recheck])
    session.flush()
    point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=uuid4(),
        sequence=1,
        title="合成項次",
        instruction="合成檢查內容",
        **audit,
    )
    session.add(point)
    session.flush()
    field = TaskSnapshotMeasurementField(
        point_id=point.id,
        source_field_id=uuid4(),
        name="合成量測值",
        field_type="number",
        unit="mm",
        sort_order=0,
        **audit,
    )
    session.add(field)
    result = InspectionResult(
        project_id=project.id,
        task_id=task.id,
        task_inspection_item_id=item.id,
        source_point_id=point.source_point_id,
        snapshot_revision=1,
        outcome="PASS",
        filled_by_snapshot={"name_zh": operator.name_zh},
        judged_by_snapshot={"name_zh": operator.name_zh},
        **audit,
    )
    session.add(result)
    session.flush()
    measurement = ResultMeasurement(
        result_id=result.id,
        source_field_id=field.source_field_id,
        value="12.5",
        unit="mm",
        **audit,
    )
    session.add(measurement)
    overview = Evidence(
        project_id=project.id,
        task_id=task.id,
        task_inspection_item_id=item.id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="a" * 64,
        is_overview=True,
        caption="總覽註記",
        uploader_snapshot={"name_zh": operator.name_zh},
        label_source={},
        **audit,
    )
    photo = Evidence(
        project_id=project.id,
        task_id=task.id,
        task_inspection_item_id=item.id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="b" * 64,
        is_overview=False,
        caption="項次照片註記",
        uploader_snapshot={"name_zh": operator.name_zh},
        label_source={},
        **audit,
    )
    session.add_all([overview, photo])
    session.flush()
    variants = []
    for index, evidence in enumerate((overview, photo)):
        variants.append(
            EvidenceVariant(
                evidence_id=evidence.id,
                variant_type="OFFICE",
                storage_key=uuid4(),
                content_type="image/jpeg",
                byte_size=100,
                sha256=str(index + 1) * 64,
                width=10,
                height=10,
                edit_params={"rotation": 0},
                edited_by=operator.id,
                edited_at=_NOW,
                label_rule={},
                **audit,
            )
        )
    session.add_all(variants)
    session.add(
        EvidencePointLink(
            evidence_id=photo.id,
            source_point_id=point.source_point_id,
            **audit,
        )
    )
    session.flush()
    return {
        "project": project,
        "zone": zone,
        "report": report,
        "task": task,
        "task_item": item,
        "recheck_item": item_recheck,
        "point": point,
        "result": result,
        "measurement": measurement,
        "overview": overview,
        "photo": photo,
        "variants": variants,
    }


def test_report_sources_exclude_voided_photo_point_links(session, operator):
    """套用重查後，報告照片只保留仍有效的項次連結。"""
    from app.services.project_inspection_items_apply import apply_sheet_changes

    world = _world(session, operator)
    point = world["point"]
    task = world["task"]
    task.status = "IN_PROGRESS"
    old_snapshot = session.get(TaskRequirementSnapshot, point.snapshot_id)
    assert old_snapshot is not None
    point_q_source_id = uuid4()
    point_q = TaskSnapshotPoint(
        snapshot_id=old_snapshot.id,
        source_point_id=point_q_source_id,
        sequence=2,
        title="另一項次",
        instruction="另一項次說明",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(point_q)
    session.flush()
    session.add(
        EvidencePointLink(
            evidence_id=world["photo"].id,
            source_point_id=point_q_source_id,
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    source = session.get(
        ProjectInspectionItem,
        world["task_item"].project_inspection_item_id,
    )
    assert source is not None
    apply_sheet_changes(
        session,
        source,
        [
            (
                task,
                world["task_item"],
                old_snapshot,
                [
                    {
                        "point_id": point.source_point_id,
                        "change": "STRUCTURAL",
                        "has_result": True,
                        "draft_count": 0,
                    }
                ],
            )
        ],
        operator_id=operator.id,
        reinspect=None,
    )
    session.flush()
    new_snapshot = session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == world["task_item"].id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).one()
    point_p_current = TaskSnapshotPoint(
        snapshot_id=new_snapshot.id,
        source_point_id=point.source_point_id,
        sequence=1,
        title="原項次重填",
        instruction="已重填的項次",
        created_by=operator.id,
        updated_by=operator.id,
    )
    point_q_current = TaskSnapshotPoint(
        snapshot_id=new_snapshot.id,
        source_point_id=point_q_source_id,
        sequence=2,
        title="另一項次",
        instruction="另一項次說明",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add_all([point_p_current, point_q_current])
    task.status = "COMPLETED"
    task.completed_at = _NOW
    session.flush()

    sources = list_report_sources(session, world["report"].id)["items"]
    photo = next(
        photo
        for item in sources
        for photo in item["photos"]
        if photo["id"] == str(world["photo"].id)
    )
    assert photo["point_ids"] == [str(point_q_current.id)]
    links = session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == world["photo"].id
        )
    ).all()
    assert {
        link.source_point_id for link in links if link.voided_at is not None
    } == {point.source_point_id}


def test_report_source_tree_saves_selection_and_builds_view_model(
    session, operator
):
    world = _world(session, operator)
    # RPT-R01：資格依完成狀態；已撤回的 needs_reinspection 不再判斷資格。
    world["recheck_item"].item_status = "PENDING"
    world["overview"].created_at = datetime(2026, 12, 16, 9, tzinfo=UTC)
    world["photo"].captured_at = datetime(2026, 12, 16, 10, tzinfo=UTC)
    world["photo"].created_at = datetime(2026, 12, 16, 10, 30, tzinfo=UTC)
    report = world["report"]
    response = list_report_sources(session, report.id)
    by_id = {item["id"]: item for item in response["items"]}
    eligible = by_id[str(world["task_item"].id)]
    ineligible = by_id[str(world["recheck_item"].id)]
    assert eligible["eligible"] is True
    assert ineligible["eligible"] is False
    assert ineligible["ineligible_reason"] == "NOT_COMPLETED"
    filtered = list_report_sources(
        session,
        report.id,
        completed_from=_NOW,
        completed_to=_NOW,
        zone_id=world["zone"].id,
        work_item_id=world["task_item"].project_inspection_item_id,
    )
    assert [item["id"] for item in filtered["items"]] == [
        str(world["task_item"].id)
    ]
    assert (
        list_report_sources(
            session,
            report.id,
            zone_id=uuid4(),
        )["items"]
        == []
    )
    selections = [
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
        {
            "selection_type": "evidence",
            "source_record_id": world["photo"].id,
            "selected": True,
        },
        {
            "selection_type": "evidence_caption",
            "source_record_id": world["photo"].id,
            "selected": True,
        },
        {
            "selection_type": "evidence",
            "source_record_id": world["overview"].id,
            "selected": True,
        },
        {
            "selection_type": "evidence_caption",
            "source_record_id": world["overview"].id,
            "selected": False,
        },
    ]
    result = save_report_selections(
        session, report.id, operator.id, selections
    )
    assert result["form_revision"] == 2
    assert report.preview_stale is True
    view = build_report_view_model(
        session,
        report.id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert len(view["inspection_items"]) == 1
    selected_item = view["inspection_items"][0]
    assert selected_item["completed_at"] == _NOW.isoformat()
    # 這個合成任務沒有完成當時的身分快照（舊資料形狀）：不得猜測。
    # 有快照的檢查人員由 test_report_inspector_name.py 走真實端點驗證。
    assert selected_item["inspector"] == {
        "name": None,
        "proxy": False,
        "recorder_name": None,
    }
    assert (
        selected_item["points"][0]["result"]["measurements"][0]["value"]
        == "12.5"
    )
    assert [photo["is_overview"] for photo in selected_item["photos"]] == [
        True,
        False,
    ]
    assert selected_item["photos"][0]["caption"] is None
    assert selected_item["photos"][1]["caption"] == "項次照片註記"
    assert selected_item["photos"][0]["captured_at"] is None
    assert selected_item["photos"][0]["uploaded_at"] == (
        "2026-12-16T09:00:00+00:00"
    )
    assert selected_item["photos"][1]["captured_at"] == (
        "2026-12-16T10:00:00+00:00"
    )
    assert selected_item["photos"][1]["uploaded_at"] == (
        "2026-12-16T10:30:00+00:00"
    )
    assert selected_item["points"][0]["measurement_fields"][0]["unit"] == "mm"
    assert world["result"].comment is None


def test_selection_rejects_incomplete_and_cross_level_items(session, operator):
    world = _world(session, operator)
    world["recheck_item"].item_status = "PENDING"
    with pytest.raises(APIError):
        save_report_selections(
            session,
            world["report"].id,
            operator.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["recheck_item"].id,
                    "selected": True,
                }
            ],
        )
    world["recheck_item"].item_status = "COMPLETED"
    session.flush()
    same_level = save_report_selections(
        session,
        world["report"].id,
        operator.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            },
            {
                "selection_type": "inspection_item",
                "source_record_id": world["recheck_item"].id,
                "selected": True,
            },
        ],
    )
    assert same_level["form_revision"] == 2
    other_task = make_sheet_task(
        project_id=world["project"].id,
        name="抽查任務",
        zone_id=world["zone"].id,
        inspection_level="spot_check",
        status="COMPLETED",
        completed_at=_NOW,
        completed_by=operator.id,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(other_task)
    session.flush()
    other_item = TaskInspectionItem(
        task_id=other_task.id,
        project_id=world["project"].id,
        project_inspection_item_id=(
            world["recheck_item"].project_inspection_item_id
        ),
        item_status="COMPLETED",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(other_item)
    session.flush()
    session.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=other_item.id,
            revision=1,
            source_standard_revision=1,
            title="抽查項目",
            instruction="抽查說明",
            source_template_name="合成範本",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.flush()
    with pytest.raises(APIError) as exc_info:
        save_report_selections(
            session,
            world["report"].id,
            operator.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": True,
                },
                {
                    "selection_type": "inspection_item",
                    "source_record_id": other_item.id,
                    "selected": True,
                },
            ],
        )
    assert exc_info.value.details == ["不同檢查層級不可混合，請另建報告。"]


def test_selection_rejects_duplicate_nodes_and_unselected_photo_point(
    session, operator
):
    world = _world(session, operator)
    with pytest.raises(APIError):
        save_report_selections(
            session,
            world["report"].id,
            operator.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": True,
                },
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": False,
                },
            ],
        )
    with pytest.raises(APIError) as exc_info:
        save_report_selections(
            session,
            world["report"].id,
            operator.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": True,
                },
                {
                    "selection_type": "evidence",
                    "source_record_id": world["photo"].id,
                    "selected": True,
                },
            ],
        )
    assert exc_info.value.details == ["請先勾選照片所屬的查核項次。"]


def test_one_source_can_be_selected_in_two_reports_without_source_mutation(
    session, operator
):
    world = _world(session, operator)
    second_report = create_draft(
        session,
        project_id=world["project"].id,
        template_version_id=world["report"].template_version_id,
        actor_id=operator.id,
    )
    selections = [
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
            "selection_type": "evidence",
            "source_record_id": world["photo"].id,
            "selected": True,
        },
    ]
    original = (
        world["result"].outcome,
        world["result"].comment,
        world["photo"].caption,
        world["variants"][1].sha256,
    )
    for report in (world["report"], second_report):
        save_report_selections(session, report.id, operator.id, selections)
    first_view = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    second_view = build_report_view_model(
        session,
        second_report.id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert first_view["inspection_items"][0]["id"] == str(
        world["task_item"].id
    )
    assert second_view["inspection_items"][0]["id"] == str(
        world["task_item"].id
    )
    assert original == (
        world["result"].outcome,
        world["result"].comment,
        world["photo"].caption,
        world["variants"][1].sha256,
    )


def test_text_correction_preserves_selection_without_reinspection(
    session, operator
):
    world = _world(session, operator)
    report = world["report"]
    save_report_selections(
        session,
        report.id,
        operator.id,
        [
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
                "selection_type": "evidence",
                "source_record_id": world["photo"].id,
                "selected": True,
            },
        ],
    )

    old_snapshot = session.get(
        TaskRequirementSnapshot, world["point"].snapshot_id
    )
    old_snapshot.is_current = False
    old_snapshot.superseded_reason = "TEXT_CORRECTED"
    old_snapshot.superseded_at = _NOW
    new_snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=world["task_item"].id,
        revision=2,
        source_standard_revision=old_snapshot.source_standard_revision,
        title=old_snapshot.title,
        instruction="更正後說明",
        source_template_name=old_snapshot.source_template_name,
        **{"created_by": operator.id, "updated_by": operator.id},
    )
    session.add(new_snapshot)
    session.flush()
    new_point = TaskSnapshotPoint(
        snapshot_id=new_snapshot.id,
        source_point_id=world["point"].source_point_id,
        sequence=world["point"].sequence,
        title=world["point"].title,
        instruction="更正後項次說明",
        **{"created_by": operator.id, "updated_by": operator.id},
    )
    session.add(new_point)
    session.flush()

    sources = list_report_sources(session, report.id)["items"][0]
    assert sources["points"][0]["id"] == str(new_point.id)
    assert sources["points"][0]["selected"] is True
    view = build_report_view_model(
        session, report.id, generated_by=operator.id, generated_at=_NOW
    )
    assert len(view["inspection_items"][0]["points"]) == 1
    assert len(view["inspection_items"][0]["photos"]) == 1


def test_view_model_includes_synthetic_standards_and_measurement_fields(
    session, operator
):
    world = _world(session, operator)
    text_field = TaskSnapshotMeasurementField(
        point_id=world["point"].id,
        source_field_id=uuid4(),
        name="合成文字欄位",
        field_type="text",
        unit=None,
        sort_order=1,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(text_field)
    session.add(
        TaskSnapshotTextStandard(
            point_id=world["point"].id,
            text="文字標準：表面平整",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.add(
        TaskSnapshotNumericStandard(
            point_id=world["point"].id,
            value="10",
            condition="<=",
            unit="mm",
            source_measurement_field_id=world["measurement"].source_field_id,
            measurement_field_type="number",
            measurement_field_unit="mm",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.flush()
    save_report_selections(
        session,
        world["report"].id,
        operator.id,
        [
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
        ],
    )

    point = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )["inspection_items"][0]["points"][0]
    assert point["text_standard"] == "文字標準：表面平整"
    assert point["numeric_standard"]["condition"] == "<="
    assert len(point["measurement_fields"]) == 2
    assert {field["field_type"] for field in point["measurement_fields"]} == {
        "number",
        "text",
    }


def test_task_rename_makes_preview_stale(session, operator):
    world = _world(session, operator)
    report = world["report"]
    save_report_selections(
        session,
        report.id,
        operator.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            }
        ],
    )
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash=list_report_sources(session, report.id)[
            "source_revision_hash"
        ],
        data_snapshot_json=snapshot_payload(),
        snapshot_sha256="a" * 64,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(snapshot)
    session.flush()
    report.snapshot_id = snapshot.id
    report.status = "PENDING_ISSUE"
    report.preview_stale = False
    session.flush()
    assert detect_stale_preview(session, report.id) is False

    world["task"].name = "更名後查驗單"
    session.flush()
    assert detect_stale_preview(session, report.id) is True


def test_pending_text_edit_returns_to_draft_and_increments_revision(
    session, operator
):
    world = _world(session, operator)
    report = world["report"]
    report.status = "PENDING_ISSUE"
    report.preview_stale = False
    original_revision = report.form_revision

    result = save_report_text_overrides(
        session,
        report.id,
        operator.id,
        name_override="更正報告名稱",
        text_overrides={"header.project.name": "更正表頭"},
    )

    assert report.status == "DRAFT"
    assert report.form_revision == original_revision + 1
    assert result["form_revision"] == report.form_revision
    assert report.preview_stale is True


def test_pending_selection_edit_returns_to_draft_and_increments_revision(
    session, operator
):
    world = _world(session, operator)
    report = world["report"]
    report.status = "PENDING_ISSUE"
    report.preview_stale = False
    original_revision = report.form_revision

    result = save_report_selections(
        session,
        report.id,
        operator.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": world["task_item"].id,
                "selected": True,
            }
        ],
    )

    assert report.status == "DRAFT"
    assert report.form_revision == original_revision + 1
    assert result["form_revision"] == report.form_revision
    assert report.preview_stale is True


def test_view_model_omits_unselected_result_and_rejects_newly_ineligible(
    session, operator
):
    world = _world(session, operator)
    selected = [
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
    ]
    save_report_selections(session, world["report"].id, operator.id, selected)
    view = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert view["inspection_items"][0]["points"][0]["result"] is None
    world["task_item"].item_status = "PENDING"
    session.flush()
    with pytest.raises(APIError) as exc_info:
        build_report_view_model(
            session,
            world["report"].id,
            generated_by=operator.id,
            generated_at=_NOW,
        )
    assert exc_info.value.status_code == 409
    details = exc_info.value.details
    assert isinstance(details, list)
    assert any("待重查" in text for text in details)
    assert "請回到「挑選」" in details[-1]


def test_source_content_and_office_photo_change_make_preview_stale(
    session, operator
):
    world = _world(session, operator)
    report = world["report"]
    selections = [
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
    ]
    save_report_selections(session, report.id, operator.id, selections)
    current = list_report_sources(session, report.id)["source_revision_hash"]
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash=current,
        data_snapshot_json=snapshot_payload(),
        snapshot_sha256="f" * 64,
        **{"created_by": operator.id, "updated_by": operator.id},
    )
    session.add(snapshot)
    session.flush()
    report.snapshot_id = snapshot.id
    report.status = "PENDING_ISSUE"
    report.preview_stale = False
    session.flush()
    assert detect_stale_preview(session, report.id) is False
    world["result"].comment = "合成來源更新"
    session.flush()
    assert detect_stale_preview(session, report.id) is True
    world["result"].comment = None
    report.preview_stale = False
    session.flush()
    assert detect_stale_preview(session, report.id) is False
    world["variants"][0].sha256 = "9" * 64
    session.flush()
    assert detect_stale_preview(session, report.id) is True


def test_report_source_query_count_does_not_grow_with_source_rows(
    session, operator
):
    world = _world(session, operator)
    connection = session.connection()
    query_count = 0

    def count_selects(conn, cursor, statement, parameters, context, many):
        nonlocal query_count
        if statement.lstrip().lower().startswith("select"):
            query_count += 1

    event.listen(connection, "before_cursor_execute", count_selects)
    try:
        list_report_sources(session, world["report"].id)
        one_row_count = query_count
        for index in range(5):
            project_item = ProjectInspectionItem(
                project_id=world["project"].id,
                sequence=10 + index,
                title=f"額外項目 {index}",
                instruction="額外說明",
                source_template_name="合成範本",
                applied_at=_NOW,
                created_by=operator.id,
                updated_by=operator.id,
            )
            task = make_sheet_task(
                project_id=world["project"].id,
                name=f"額外任務 {index}",
                zone_id=world["zone"].id,
                status="COMPLETED",
                completed_at=_NOW,
                completed_by=operator.id,
                created_by=operator.id,
                updated_by=operator.id,
            )
            session.add_all([project_item, task])
            session.flush()
            task_item = TaskInspectionItem(
                task_id=task.id,
                project_id=world["project"].id,
                project_inspection_item_id=project_item.id,
                item_status="COMPLETED",
                created_by=operator.id,
                updated_by=operator.id,
            )
            session.add(task_item)
            session.flush()
            session.add(
                TaskRequirementSnapshot(
                    task_inspection_item_id=task_item.id,
                    revision=1,
                    source_standard_revision=1,
                    title=project_item.title,
                    instruction=project_item.instruction,
                    source_template_name="合成範本",
                    created_by=operator.id,
                    updated_by=operator.id,
                )
            )
            session.flush()
        query_count = 0
        list_report_sources(session, world["report"].id)
        many_row_count = query_count
    finally:
        event.remove(connection, "before_cursor_execute", count_selects)
    assert one_row_count > 0
    assert many_row_count == one_row_count


def test_text_override_service_rejects_read_only_paths_without_mutation(
    session, operator
):
    world = _world(session, operator)
    report = world["report"]
    original_revision = report.form_revision

    with pytest.raises(APIError):
        save_report_text_overrides(
            session,
            report.id,
            operator.id,
            name_override="不得寫入",
            text_overrides={"form.inspection_items.result": "FAIL"},
        )

    assert report.name_override is None
    assert report.text_overrides_json == {}
    assert report.form_revision == original_revision


@pytest.mark.parametrize("second_has_location", [True, False])
def test_view_model_preserves_each_task_location_and_zone(
    session, operator, second_has_location
):
    """RPT-R08：各任務位置及分區不可被工程地點取代，空值仍保留。"""
    world = _world(session, operator)
    audit = {"created_by": operator.id, "updated_by": operator.id}
    first_task = session.get(InspectionTask, world["task_item"].task_id)
    first_task.location_text = "合成位置：一樓東側"
    second_zone = ProjectZone(
        project_id=world["project"].id,
        name="合成西區",
        name_key="合成西區",
        **audit,
    )
    session.add(second_zone)
    session.flush()
    second_task = make_sheet_task(
        project_id=world["project"].id,
        name="第二個合成任務",
        zone_id=second_zone.id if second_has_location else None,
        location_text="合成位置：二樓西側" if second_has_location else None,
        status="COMPLETED",
        completed_at=_NOW,
        completed_by=operator.id,
        **audit,
    )
    session.add(second_task)
    session.flush()
    second_item = world["recheck_item"]
    second_item.task_id = second_task.id
    second_item.needs_reinspection = False
    session.flush()
    save_report_selections(
        session,
        world["report"].id,
        operator.id,
        [
            {
                "selection_type": "inspection_item",
                "source_record_id": item.id,
                "selected": True,
            }
            for item in (world["task_item"], second_item)
        ],
    )
    expected = {
        str(world["task_item"].id): ("合成位置：一樓東側", "合成分區"),
        str(second_item.id): (
            "合成位置：二樓西側" if second_has_location else None,
            "合成西區" if second_has_location else None,
        ),
    }
    sources = list_report_sources(session, world["report"].id)["items"]
    assert {
        item["id"]: (item["location_text"], item["zone_name"])
        for item in sources
    } == expected
    view = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert view["project"]["site_location"] == "合成地點"
    assert {
        item["id"]: (item["location_text"], item["zone_name"])
        for item in view["inspection_items"]
    } == expected


def test_unreported_count_reuses_sources_and_reappears_after_reinspection(
    session, operator
):
    from datetime import timedelta

    from app.models import ReportSelection
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    world = _world(session, operator)
    project_id = world["project"].id

    def count():
        return count_unreported_completed_tasks(session, project_id)

    assert count() == 1
    # 僅有 parent selected=true 才是報告納入的查核項目。
    selection = ReportSelection(
        report_id=world["report"].id,
        source_record_id=world["task_item"].id,
        selection_type="inspection_item",
        selected=False,
        display_order=0,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(selection)
    session.flush()
    assert count() == 1
    selection.selected = True
    session.flush()
    assert count() == 1
    generated = _workflow_generated_snapshot(
        session, world["report"], operator
    )
    assert count() == 0
    world["task"].completed_at = generated.created_at + timedelta(seconds=1)
    session.flush()
    assert count() == 1
    world["task_item"].needs_reinspection = True
    session.flush()
    assert count() == 0


def test_unreported_count_is_one_query_for_many_tasks(session, operator):
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    world = _world(session, operator)
    session.flush()
    project_id = world["project"].id
    selects = []

    def collect(_conn, _cursor, statement, parameters, *_args):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append((statement, parameters))

    event.listen(session.get_bind(), "before_cursor_execute", collect)
    try:
        assert count_unreported_completed_tasks(session, project_id) == 1
        assert len(selects) == 1
        audit = {"created_by": operator.id, "updated_by": operator.id}
        for index in range(8):
            task = make_sheet_task(
                project_id=project_id,
                name=f"DEMO 查驗單 {index + 1}",
                status="COMPLETED",
                completed_at=_NOW,
                completed_by=operator.id,
                **audit,
            )
            session.add(task)
            session.flush()
            item = TaskInspectionItem(
                task_id=task.id,
                project_id=project_id,
                project_inspection_item_id=(
                    world["task_item"].project_inspection_item_id
                ),
                item_status="COMPLETED",
                **audit,
            )
            session.add(item)
            session.flush()
            session.add(
                TaskRequirementSnapshot(
                    task_inspection_item_id=item.id,
                    revision=1,
                    source_standard_revision=1,
                    title="DEMO",
                    instruction="",
                    **audit,
                )
            )
        session.flush()
        selects.clear()
        assert count_unreported_completed_tasks(session, project_id) == 9
        assert len(selects) == 1
        save_report_selections(
            session,
            world["report"].id,
            operator.id,
            [
                {
                    "selection_type": "inspection_item",
                    "source_record_id": world["task_item"].id,
                    "selected": True,
                }
            ],
        )
        _workflow_generated_snapshot(session, world["report"], operator)
        selects.clear()
        assert count_unreported_completed_tasks(session, project_id) == 8
        assert len(selects) == 1
    finally:
        event.remove(session.get_bind(), "before_cursor_execute", collect)
    statement, parameters = selects[-1]
    plan = (
        session.connection()
        .exec_driver_sql("EXPLAIN QUERY PLAN " + statement, parameters)
        .all()
    )
    assert plan
    assert all("CORRELATED" not in row[-1] for row in plan)


def _workflow_generated_snapshot(
    session, report, operator, *, at=None, attach=True
):
    """模擬成功提交指標；失敗 attempt 可有快照卻不會接到 Report。"""
    from app.models import ReportSelection

    selected_ids = session.scalars(
        select(ReportSelection.source_record_id).where(
            ReportSelection.report_id == report.id,
            ReportSelection.selection_type == "inspection_item",
            ReportSelection.selected.is_(True),
        )
    ).all()
    snapshot = ReportSnapshot(
        report_id=report.id,
        form_revision=report.form_revision,
        source_revision_hash="1" * 64,
        data_snapshot_json=snapshot_payload(
            inspection_items=[{"id": str(item)} for item in selected_ids]
        ),
        snapshot_sha256=uuid4().hex * 2,
        created_by=operator.id,
        updated_by=operator.id,
        **({"created_at": at} if at is not None else {}),
    )
    session.add(snapshot)
    session.flush()
    if attach:
        report.snapshot_id = snapshot.id
        session.flush()
    return snapshot


def test_three_failed_reports_leave_all_completed_tasks_unreported(
    session, operator
):
    from datetime import timedelta

    from app.models import ReportGenerationAttempt, ReportSelection
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    world = _world(session, operator)
    audit = {"created_by": operator.id, "updated_by": operator.id}
    items = [world["task_item"]]
    for index in range(2):
        task = make_sheet_task(
            project_id=world["project"].id,
            name=f"DEMO 查驗單 {index + 2}",
            status="COMPLETED",
            completed_at=_NOW,
            completed_by=operator.id,
            **audit,
        )
        session.add(task)
        session.flush()
        item = TaskInspectionItem(
            task_id=task.id,
            project_id=world["project"].id,
            project_inspection_item_id=world[
                "task_item"
            ].project_inspection_item_id,
            item_status="COMPLETED",
            **audit,
        )
        session.add(item)
        session.flush()
        session.add(
            TaskRequirementSnapshot(
                task_inspection_item_id=item.id,
                revision=1,
                source_standard_revision=1,
                title=f"DEMO {index}",
                instruction="",
                **audit,
            )
        )
        items.append(item)
    session.flush()
    for item in items:
        report = create_draft(
            session,
            project_id=world["project"].id,
            template_version_id=world["report"].template_version_id,
            actor_id=operator.id,
        )
        session.add(
            ReportSelection(
                report_id=report.id,
                source_record_id=item.id,
                selection_type="inspection_item",
                selected=True,
                display_order=0,
                **audit,
            )
        )
        failed_snapshot = _workflow_generated_snapshot(
            session, report, operator, attach=False
        )
        session.add(
            ReportGenerationAttempt(
                report_id=report.id,
                idempotency_key=str(uuid4()),
                snapshot_id=failed_snapshot.id,
                status="FAILED",
                origin_status="DRAFT",
                started_at=_NOW,
                finished_at=_NOW,
                error_code="PDF_CONVERSION_FAILED",
                lease_expires_at=_NOW + timedelta(minutes=10),
                worker_heartbeat_at=_NOW,
                **audit,
            )
        )
        session.flush()
        assert report.status == "DRAFT" and report.snapshot_id is None
        assert (
            count_unreported_completed_tasks(session, world["project"].id) == 3
        )


@pytest.mark.parametrize(
    "status,expected",
    [
        ("DRAFT", 0),
        ("PENDING_ISSUE", 0),
        ("ISSUED", 0),
        ("CANCELLED", 1),
    ],
)
def test_report_hint_uses_successful_snapshot_and_report_status(
    session, operator, status, expected
):
    from app.models import ReportSelection
    from app.services.project_workflow_summary import (
        count_unreported_completed_tasks,
    )

    world = _world(session, operator)
    report = world["report"]
    session.add(
        ReportSelection(
            report_id=report.id,
            source_record_id=world["task_item"].id,
            selection_type="inspection_item",
            selected=True,
            display_order=0,
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    _workflow_generated_snapshot(session, report, operator, at=_NOW)
    report.status = status
    if status == "ISSUED":
        report.issued_at = _NOW
        report.issued_by = operator.id
        report.issued_docx_storage_key = "DEMO/issued.docx"
        report.issued_pdf_storage_key = "DEMO/issued.pdf"
        report.issued_docx_sha256 = "2" * 64
        report.issued_pdf_sha256 = "3" * 64
    session.flush()
    assert (
        count_unreported_completed_tasks(session, world["project"].id)
        == expected
    )
