from datetime import UTC, datetime

import pytest

from app.services.report_docx_values import _outcome, _photo_time, format_date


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
