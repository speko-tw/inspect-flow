"""#1240 第 2 輪：同一項目用在多個任務時，說明要帶任務名稱。"""

from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID

from app.services.report_changes import describe_changes
from app.services.report_selection_issues import (
    item_label,
    photo_labels,
)


def _item(number: int, task: str, title: str = "柱位檢查") -> dict:
    return {
        "id": str(UUID(int=number)),
        "title": title,
        "task_name": task,
        "zone_name": "一樓",
        "location_text": "",
        "completed_at": None,
        "eligible": False,
        "points": [],
        "photos": [
            {
                "id": str(UUID(int=number + 100)),
                "is_overview": True,
                "point_ids": [],
            }
        ],
    }


def test_label_adds_the_task_only_when_the_title_is_shared():
    assert item_label("柱位檢查", "一樓柱位", True) == (
        "「柱位檢查」（查驗單：一樓柱位）"
    )
    assert item_label("柱位檢查", "一樓柱位", False) == "「柱位檢查」"
    assert item_label(None, "一樓柱位", True) == "有些檢查表"


def test_photo_labels_name_the_task_for_shared_titles():
    items = [_item(1, "一樓柱位"), _item(2, "二樓柱位")]
    labels = photo_labels(items, [items[1]["photos"][0]["id"]])
    assert labels[0]["label"] == "柱位檢查（查驗單：二樓柱位）：總覽照片"
    single = photo_labels([_item(3, "三樓", "鋼筋")], [str(UUID(int=103))])
    assert single[0]["label"] == "鋼筋：總覽照片"


def test_change_lines_name_the_task_for_shared_titles():
    first, second = _item(1, "一樓柱位"), _item(2, "二樓柱位")
    snapshot = {
        "report": {},
        "project": {},
        "inspection_items": [
            {"id": first["id"], "title": "柱位檢查", "task_name": "一樓柱位"},
            {"id": second["id"], "title": "柱位檢查", "task_name": "二樓柱位"},
        ],
    }
    lines = describe_changes(
        snapshot=snapshot,
        items=[first, second],
        project=cast(
            Any,
            SimpleNamespace(
                name=None,
                project_code=None,
                client_name=None,
                site_location=None,
            ),
        ),
        report=cast(
            Any, SimpleNamespace(name_override=None, text_overrides_json={})
        ),
        document_number="DEMO-001",
        form_changed=False,
    )
    assert "「柱位檢查」（查驗單：一樓柱位）已待重查或尚未完成。" in lines
    assert "「柱位檢查」（查驗單：二樓柱位）已待重查或尚未完成。" in lines


def test_voided_sheet_is_not_described_as_a_manual_selection_change():
    """自動移出作廢單要明講原因，不能誤導為有人取消收錄。"""
    item = _item(90, "DEMO 查驗單", "DEMO 檢查表")
    snapshot = {"report": {}, "project": {}, "inspection_items": [item]}
    current = {**item, "selected": False, "ineligible_reason": "VOIDED"}
    project = cast(
        Any,
        SimpleNamespace(
            name=None, project_code=None, client_name=None, site_location=None
        ),
    )
    report = cast(
        Any, SimpleNamespace(name_override=None, text_overrides_json={})
    )
    lines = describe_changes(
        snapshot=snapshot,
        items=[current],
        project=project,
        report=report,
        document_number="DEMO-RELEASE",
        form_changed=False,
    )
    assert lines == ["收錄的查驗單已作廢：「DEMO 檢查表」。"]
    manual = {**current, "ineligible_reason": None, "eligible": True}
    assert describe_changes(
        snapshot=snapshot,
        items=[manual],
        project=project,
        report=report,
        document_number="DEMO-RELEASE",
        form_changed=False,
    ) == ["收錄範圍已修改。"]
