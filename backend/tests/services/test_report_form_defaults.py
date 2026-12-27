"""RPT-R02：預設報告名稱「首個分項名稱等 N 項查驗報告 日期」。"""

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

from app.services import report_form
from app.services.report_form import form_defaults


def _item(title: str) -> dict:
    return {"id": str(uuid4()), "title": title, "completed_at": None}


def _project() -> SimpleNamespace:
    return SimpleNamespace(
        name="DEMO 工程",
        project_code="DEMO-1",
        client_name=None,
        site_location=None,
    )


def test_name_uses_first_item_count_and_today(monkeypatch):
    monkeypatch.setattr(
        report_form, "utc_now", lambda: datetime(2026, 12, 27, 3, tzinfo=UTC)
    )
    items = [_item("給水管試壓檢查"), _item("排水坡度檢查"), _item("風管")]
    ids = {entry["id"] for entry in items}
    selected = {UUID(value) for value in ids}
    name = form_defaults(_project(), items, selected)["name"]
    assert name == "給水管試壓檢查等 3 項查驗報告 2026/12/27"


def test_single_item_keeps_its_own_name(monkeypatch):
    monkeypatch.setattr(
        report_form, "utc_now", lambda: datetime(2026, 12, 27, 3, tzinfo=UTC)
    )
    items = [_item("給水管試壓檢查")]
    selected = {UUID(items[0]["id"])}
    assert (
        form_defaults(_project(), items, selected)["name"]
        == "給水管試壓檢查查驗報告 2026/12/27"
    )


def test_date_is_the_taipei_calendar_day(monkeypatch):
    # UTC 12/26 17:30 已是台北 12/27 01:30。
    monkeypatch.setattr(
        report_form,
        "utc_now",
        lambda: datetime(2026, 12, 26, 17, 30, tzinfo=UTC),
    )
    items = [_item("A")]
    name = form_defaults(_project(), items, {UUID(items[0]["id"])})["name"]
    assert name.endswith("2026/12/27")


def test_nothing_selected_falls_back_to_the_project_name(monkeypatch):
    monkeypatch.setattr(
        report_form, "utc_now", lambda: datetime(2026, 12, 27, 3, tzinfo=UTC)
    )
    assert (
        form_defaults(_project(), [], set())["name"]
        == "DEMO 工程查驗報告 2026/12/27"
    )


def test_default_name_matches_the_shared_contract(monkeypatch):
    """前後端共用的名稱規則；挑選頁預告的名稱用同一份契約檔。"""
    import json
    from pathlib import Path

    path = (
        Path(__file__).resolve().parents[3]
        / "frontend/src/admin/reports/fixtures/report-name-contract.json"
    )
    for case in json.loads(path.read_text(encoding="utf-8"))["cases"]:
        year, month, day = (int(part) for part in case["today"].split("-"))
        monkeypatch.setattr(
            report_form,
            "utc_now",
            lambda y=year, m=month, d=day: datetime(y, m, d, 4, tzinfo=UTC),
        )
        items = [_item(title) for title in case["titles"]]
        selected = {UUID(entry["id"]) for entry in items}
        name = form_defaults(_project(), items, selected)["name"]
        assert name == case["expected"], case["name"]
