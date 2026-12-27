"""#1270 防呆：快照內容或來源雜湊的輸入改變時，提醒提升格式版本。

比對的是「固定資料產生的完整內容」，不只是欄位名稱：#1238、#1240 都只改
了雜湊收錄的範圍，欄位名稱沒有變，只比名稱抓不到。
"""

import json
import os
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from app.models import (
    Evidence,
    InspectionResult,
    ReportTemplateVersion,
    TaskSnapshotPoint,
)
from app.services import report_selection
from app.services.report_selection import save_report_selections
from app.services.report_snapshot_format import (
    SNAPSHOT_FORMAT_KEY,
    SNAPSHOT_FORMAT_VERSION,
    is_current_format,
)
from app.services.report_view_model import build_report_view_model
from tests.services.test_report_selection import _NOW, _world

_RECORD = (
    Path(__file__).parents[1] / "fixtures" / "report_snapshot_format.json"
)
_UPDATE_ENV = "INSPECTFLOW_UPDATE_SNAPSHOT_FORMAT"
_GUIDE = f"""
報告快照的內容或來源雜湊的輸入改變了（#1270）。請依序處理：
1. 看差異是否為預期的改動；不是就修正程式。
2. 對照上一個正式版的紀錄檔（在 repo 根目錄執行）：
   git show <上一版 tag>:backend/tests/fixtures/{_RECORD.name}
   版本號已隨正式版發布，就把 app/services/report_snapshot_format.py 的
   SNAPSHOT_FORMAT_VERSION 加 1 並補版本紀錄；還沒發布就沿用。
3. 在 backend 更新紀錄檔，並把差異寫進 PR：
   {_UPDATE_ENV}=1 uv run --locked pytest \\
     tests/services/test_report_snapshot_format.py
"""


def _expected_world(session, operator) -> tuple[dict, dict[str, str]]:
    """在共用資料上補齊「不該收錄」的內容，範圍改變才看得出來。

    共用資料已有：待重查的項目、總覽與項次照片。這裡再加沒勾選的項次、
    沒勾選的照片，以及改善複查照片。
    """
    world = _world(session, operator)
    audit = {"created_by": operator.id, "updated_by": operator.id}
    item, point = world["task_item"], world["point"]
    unselected_point = TaskSnapshotPoint(
        snapshot_id=point.snapshot_id,
        source_point_id=uuid4(),
        sequence=2,
        title="沒勾選的項次",
        instruction="沒勾選的說明",
        **audit,
    )
    session.add(unselected_point)
    session.flush()
    unselected_result = InspectionResult(
        project_id=world["project"].id,
        task_id=world["task"].id,
        task_inspection_item_id=item.id,
        source_point_id=unselected_point.source_point_id,
        snapshot_revision=1,
        outcome="PASS",
        filled_by_snapshot={"name_zh": operator.name_zh},
        judged_by_snapshot={"name_zh": operator.name_zh},
        **audit,
    )
    session.add(unselected_result)
    session.flush()
    photos = {}
    for name, result_id in (
        ("unselected_photo", None),
        ("follow_up_photo", world["result"].id),
    ):
        photos[name] = Evidence(
            project_id=world["project"].id,
            task_id=world["task"].id,
            task_inspection_item_id=item.id,
            result_id=result_id,
            snapshot_revision=1,
            upload_key=uuid4(),
            request_fingerprint=uuid4().hex * 2,
            is_overview=False,
            caption=name,
            uploader_snapshot={"name_zh": operator.name_zh},
            label_source={},
            **audit,
        )
    session.add_all(photos.values())
    session.flush()
    # 照片依建立時間排序；固定時間讓順序與「上傳時間」不隨執行改變。
    for index, photo in enumerate(
        (world["overview"], world["photo"], *photos.values())
    ):
        photo.created_at = _NOW + timedelta(minutes=index)
    session.flush()
    report = world["report"]
    save_report_selections(
        session,
        report.id,
        operator.id,
        [
            {
                "selection_type": kind,
                "source_record_id": world[key].id,
                "selected": True,
            }
            for kind, key in (
                ("inspection_item", "task_item"),
                ("inspection_point", "point"),
                ("result", "result"),
                ("measurement", "measurement"),
                ("evidence", "overview"),
                ("evidence", "photo"),
                ("evidence_caption", "photo"),
            )
        ],
    )
    session.flush()
    world |= photos
    world |= {
        "unselected_point": unselected_point,
        "unselected_result": unselected_result,
        "operator": operator,
    }
    names = {
        str(value.id): name
        for name, value in world.items()
        if hasattr(value, "id")
    }
    version = session.get(ReportTemplateVersion, report.template_version_id)
    assert version is not None
    names |= {
        str(operator.company_id): "operator_company",
        str(version.id): "template_version",
        str(version.template_id): "template",
        str(point.source_point_id): "point.source",
        str(unselected_point.source_point_id): "unselected_point.source",
        str(world["measurement"].source_field_id): "measurement.field",
        str(item.project_inspection_item_id): "project_item",
        **{
            str(variant.storage_key): f"office_file_{index}"
            for index, variant in enumerate(world["variants"], start=1)
        },
    }
    return world, names


def _add_print_details(session, world, names):
    """Golden 必須含非空缺失／改善／公司，才守得住巢狀欄位契約。"""
    from sqlalchemy import select

    from app.models import (
        Company,
        DeficiencyFollowUp,
        ProjectCompany,
        ReportCompanyRoleMapping,
        ResultDeficiency,
    )

    actor = world["operator"]
    audit = {"created_by": actor.id, "updated_by": actor.id}
    result = world["result"]
    result.outcome, result.severity = "FAIL", "MINOR"
    result.comment = "DEMO 初查不符合"
    defect = ResultDeficiency(
        project_id=result.project_id,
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
    session.add(defect)
    session.flush()
    follow = DeficiencyFollowUp(
        deficiency_id=defect.id,
        state="IMPROVED",
        method="REPAIR",
        note="DEMO 改善說明",
        upload_key=uuid4(),
        created_at=_NOW,
        request_fingerprint="d" * 64,
        response={"photos": ["DEMO-photo"]},
        created_by_snapshot={"name_zh": "DEMO 登記人"},
        **audit,
    )
    session.add(follow)
    session.flush()
    for role in ("contractor", "supervisor"):
        company = Company(
            name=f"DEMO {role}",
            report_name=f"DEMO {role} 列印名稱",
            report_name_en="DEMO Company",
            tax_id="00000000",
            address="DEMO 地址",
            phone="DEMO 電話",
            **audit,
        )
        session.add(company)
        session.flush()
        mapping = session.scalar(
            select(ReportCompanyRoleMapping).where(
                ReportCompanyRoleMapping.report_id == world["report"].id,
                ReportCompanyRoleMapping.role_key == role,
            )
        )
        assert mapping is not None
        mapping.company_id = company.id
        mapping.field_overrides_json = {"phone": "DEMO 報告電話"}
        session.add(
            ProjectCompany(
                project_id=world["project"].id,
                company_id=company.id,
                role_key=role,
                **audit,
            )
        )
        names[str(company.id)] = f"{role}_company"
    session.flush()
    names[str(defect.id)], names[str(follow.id)] = "defect", "follow_up"


def _readable(value: Any, names: dict[str, str]) -> Any:
    """把每次不同的 UUID 換成固定名稱；不認得的 UUID 直接失敗。"""
    if isinstance(value, dict):
        return {key: _readable(item, names) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_readable(item, names) for item in value]
    if isinstance(value, str) and value in names:
        return names[value]
    if isinstance(value, str) and len(value) == 36:
        try:
            UUID(value)
        except ValueError:
            return value
        raise AssertionError(f"固定資料漏了命名的識別碼：{value}")
    return value


def test_snapshot_content_and_hash_input_match_the_recorded_format(
    session, operator, monkeypatch
):
    """內容或雜湊輸入改變卻沒更新紀錄時失敗，並說明怎麼處理。"""
    world, names = _expected_world(session, operator)
    _add_print_details(session, world, names)
    hashed: list[dict] = []
    original = report_selection._stable_hash

    def recording(value):
        hashed.append(value)
        return original(value)

    monkeypatch.setattr(report_selection, "_stable_hash", recording)
    snapshot = build_report_view_model(
        session,
        world["report"].id,
        generated_by=operator.id,
        generated_at=_NOW,
    )
    assert is_current_format(snapshot)
    assert len(hashed) == 1
    assert original(hashed[0]) == snapshot["source_revision_hash"]
    names[snapshot["source_revision_hash"]] = "source_revision_hash"
    hash_input = _readable(hashed[0], names)
    # 勾選列依識別碼排序；換成固定名稱後重排，結果才不隨執行改變。
    hash_input["selection"].sort()
    actual = json.loads(
        json.dumps(
            {
                SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION,
                "snapshot": _readable(snapshot, names),
                "hash_input": hash_input,
            }
        )
    )
    if os.environ.get(_UPDATE_ENV) == "1":
        _RECORD.write_text(
            json.dumps(actual, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    recorded = json.loads(_RECORD.read_text(encoding="utf-8"))
    assert actual == recorded, _GUIDE


def test_missing_or_different_versions_are_not_current():
    """沒有版本（v0.7.6 以前）與任何其他版本都不是目前格式。"""
    assert is_current_format({SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION})
    for data in (
        {},
        {SNAPSHOT_FORMAT_KEY: None},
        {SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION - 1},
        {SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION + 1},
        {SNAPSHOT_FORMAT_KEY: str(SNAPSHOT_FORMAT_VERSION)},
    ):
        assert not is_current_format(data)
