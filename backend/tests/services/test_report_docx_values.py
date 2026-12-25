from datetime import UTC, datetime

import pytest

from app.services.report_docx_values import (
    _outcome,
    _photo_time,
    format_date,
    number_ranges,
)


@pytest.mark.parametrize(
    ("severity", "expected"),
    [("MODERATE", "一般"), ("SEVERE", "嚴重"), ("UNKNOWN", "UNKNOWN")],
)
def test_outcome_uses_chinese_severity_and_preserves_unknown(
    severity, expected
):
    value = _outcome({"outcome": "NONCONFORMING", "severity": severity})

    assert f"嚴重度：{expected}" in value
    if severity in {"MODERATE", "SEVERE"}:
        assert severity not in value


@pytest.mark.parametrize(
    "value",
    [
        "2026-12-16T16:05:00+00:00",
        "2026-12-16T16:05:00Z",
        datetime(2026, 12, 16, 16, 5, tzinfo=UTC),
    ],
)
def test_photo_time_formats_utc_as_taipei_across_calendar_day(value):
    assert _photo_time(value) == "2026/12/17 00:05"


@pytest.mark.parametrize(
    "value",
    [datetime(2026, 12, 16, 16, 5), "2026-12-16T16:05:00"],
)
def test_naive_photo_times_are_interpreted_as_utc(value):
    assert _photo_time(value) == "2026/12/17 00:05"


def test_task_date_uses_taiwan_calendar_day_with_slashes():
    assert format_date("2026-12-14T01:00:00Z") == "2026/12/14"


def test_invalid_photo_time_string_falls_back_to_source_text():
    value = "照片時間格式未知"
    assert _photo_time(value) == value


def test_photo_time_preserves_missing_timestamp_as_empty():
    assert _photo_time(None) is None


@pytest.mark.parametrize(
    ("numbers", "expected"),
    [
        ([], ""),
        ([5], "5"),
        # 兩個連號寫成範圍沒有比較短，照樣列出。
        ([1, 2], "1、2"),
        ([1, 2, 3], "1～3"),
        ([1, 3, *range(7, 31)], "1、3、7～30"),
        ([4, 2, 3, 9, 9], "2～4、9"),
    ],
)
def test_photo_numbers_are_shortened_to_ranges(numbers, expected):
    assert number_ranges(numbers) == expected


def test_report_date_uses_own_form_value_and_catalog_marker():
    """#907：報告日期與逐筆查核／產製日期分開，舊快照不補寫。"""
    from app.services.report_docx_values import (
        TEXT_PATHS,
        RenderContext,
        field_value,
    )
    from app.services.report_templates import FIELD_CATALOG

    assert FIELD_CATALOG["報告日期"][1:3] == ("report.date", True)
    assert "report.date" in TEXT_PATHS
    model = {
        "report": {"text_fields": {"header.report.date": "2026-12-20"}},
        "generated_at": "2026-12-23T12:00:00Z",
    }
    assert (
        field_value("report.date", RenderContext(model), preview=True)
        == "2026-12-20"
    )
    assert model["generated_at"] == "2026-12-23T12:00:00Z"
    assert (
        field_value(
            "report.date", RenderContext({"report": {}}), preview=False
        )
        == ""
    )


def _inspector_paths(item):
    from app.services.report_docx_values import RenderContext, field_value

    context = RenderContext({"report": {}}, item)
    return tuple(
        field_value(path, context, preview=True)
        for path in (
            "inspection_item.inspector",
            "inspection_item.proxy_note",
            "inspection_item.inspector_label",
        )
    )


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        # 非代登：只印姓名。
        (
            {
                "inspector": {
                    "name": "甲",
                    "proxy": False,
                    "recorder_name": "甲",
                }
            },
            ("甲", "", "甲"),
        ),
        # 代登：自訂樣板的檢查人員維持姓名，代登資訊另給；內建欄兩者並陳。
        (
            {
                "inspector": {
                    "name": "乙",
                    "proxy": True,
                    "recorder_name": "甲",
                }
            },
            ("乙", "代登：甲", "乙\n（代登：甲）"),
        ),
        # 代登但沒有登錄者快照：明說未記錄，不猜。
        (
            {
                "inspector": {
                    "name": "乙",
                    "proxy": True,
                    "recorder_name": None,
                }
            },
            ("乙", "代登：登錄者未記錄", "乙\n（代登：登錄者未記錄）"),
        ),
        # 沒有完成當時的快照：標示舊資料，不印任何人。
        (
            {
                "inspector": {
                    "name": None,
                    "proxy": False,
                    "recorder_name": None,
                }
            },
            ("（舊資料，未記錄）", "", "（舊資料，未記錄）"),
        ),
        # 更早產出的快照只有 actual_inspector：維持當時的輸出。
        ({"actual_inspector": "舊快照"}, ("舊快照", "", "舊快照")),
        ({"actual_inspector": None}, ("", "", "")),
    ],
)
def test_inspector_fields_follow_the_snapshot_shape(item, expected):
    """#1264：檢查人員欄位的三種輸出與舊快照相容。"""
    assert _inspector_paths(item) == expected
