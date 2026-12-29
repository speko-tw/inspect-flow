"""PRINTFIX：列印文字、時間、統計與紙本版面退件回歸。"""

import re
from copy import deepcopy
from io import BytesIO

import pytest
from docx import Document
from docx.oxml.ns import qn

from app.services.report_docx import render_report_docx
from tests.services.test_report_docx import world as world
from tests.services.test_report_print_v2 import model_v2


def _document(world):
    model, assets = model_v2(world)
    return model, assets


def _record_point(original):
    point = deepcopy(original)
    point.update(id="DEMO-date-point", sequence=4)
    point["text_standard"] = None
    point["numeric_standard"] = None
    point["measurement_fields"] = [
        {
            "id": "DEMO-date",
            "name": "DEMO 起訖時間",
            "field_type": "text",
            "value_format": "DATETIME",
        }
    ]
    point["result"] = {
        "outcome": None,
        "measurements": [
            {"field_id": "DEMO-date", "value": "2026-12-28T01:30"}
        ],
    }
    return point


def test_print_dates_record_statistics_and_photo_wording(world):
    model, assets = _document(world)
    item = model["inspection_items"][0]
    first = item["points"][0]
    points = [deepcopy(first) for _ in range(3)]
    for index, point in enumerate(points, 1):
        point.update(id=f"DEMO-point-{index}", sequence=index)
        point["result"].update(
            outcome="PASS" if index == 1 else "NA",
            na_kind="NONE" if index == 2 else "CANNOT_MEASURE",
        )
    points.append(_record_point(first))
    item["points"] = points
    base = item["photos"][0]
    item["photos"] = [
        {**base, "id": "DEMO-overview", "point_ids": [], "is_overview": True},
        {
            **base,
            "id": "DEMO-single",
            "point_ids": [points[3]["id"]],
            "is_overview": False,
        },
        {
            **base,
            "id": "DEMO-multi",
            "point_ids": [points[0]["id"], points[3]["id"]],
            "is_overview": False,
        },
    ]
    model["issued_at"] = "2026-12-27T01:23:00Z"
    model["report"]["optional_pages"] = ["application"]
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    xml = doc.element.xml
    assert "2026/12/28 01:30" in xml
    assert not re.search(r"\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?", xml)
    summary = next(p.text for p in doc.paragraphs if p.text.startswith("統計"))
    assert summary == "統計：符合 1、不符合 0、不適用 2、只記錄 1"
    points_table = next(t for t in doc.tables if len(t.columns) == 6)
    assert points_table.rows[-1].cells[4].text == "只記錄"
    assert points_table.rows[-1].cells[3].text == (
        "DEMO 起訖時間：\n2026/12/28 01:30"
    )
    captions = [
        row.cells[1].text
        for table in doc.tables
        for row in table.rows
        if len(row.cells) == 2 and "涵蓋檢查項目：" in row.cells[1].text
    ]
    assert len(captions) == 3
    assert "結果：" not in captions[0]
    assert "結果：只記錄" in captions[1]
    assert "結果：檢查項目 1 符合、檢查項目 4 只記錄" in captions[2]
    assert all("結果：總覽" not in text for text in captions)
    assert "2026/12/27 09:23" in doc.sections[0].footer.paragraphs[0].text


def test_owner_columns_location_header_and_signature_height(world):
    model, assets = _document(world)
    model["report"]["optional_pages"] = ["owner_form"]
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    titles = [p.text for p in doc.paragraphs]
    assert "業主查驗表" in titles
    assert "空白業主查驗表" not in titles
    table = next(t for t in doc.tables if len(t.columns) == 7)
    assert [c.text for c in table.rows[0].cells] == [
        "序號",
        "查驗項目",
        "標準",
        "業主結果",
        "日期",
        "簽名",
        "備註",
    ]
    assert table.rows[0]._tr.xpath("./w:trPr/w:tblHeader")
    for row in table.rows[1:]:
        assert all(c.text == "" for c in row.cells[3:])
        height = row._tr.xpath("./w:trPr/w:trHeight")[0]
        assert int(height.get(qn("w:val"))) >= 680
        assert height.get(qn("w:hRule")) != "exact"
        assert "2F" not in row._tr.xml
    info = next(t for t in doc.tables if t.cell(0, 0).text == "查驗單")
    assert "2F" in info._tbl.xml


def test_continuation_header_is_short_and_main_info_is_compact(world):
    model, assets = _document(world)
    name = "DEMO " + "工程長名稱" * 50
    model["project"]["name"] = name
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    section = doc.sections[0]
    assert section.different_first_page_header_footer
    assert name in section.first_page_header._element.xml
    assert name not in section.header._element.xml
    assert "…" in section.header._element.xml
    assert "版次 A" in section.header._element.xml
    assert "版次 A" in section.first_page_header._element.xml
    assert name in doc.element.xml
    # 一般主表用兩組標籤／值，完整工程名稱保留但不重複抬頭欄位。
    assert any(len(t.columns) == 4 for t in doc.tables)
    assert "列印日期" not in doc.element.xml
    assert section.first_page_footer.paragraphs[0].text == (
        section.footer.paragraphs[0].text
    )


@pytest.mark.parametrize(
    "value, unit",
    [
        ("0.8", "MPa"),
        ("123.45", "MPa"),
        ("0", "mm"),
        ("-12.5", "°C"),
        ("1234.5", "kg/m²"),
        ("0.80", "MPa"),
    ],
)
def test_short_measurement_value_and_unit_stay_together(world, value, unit):
    """#1305：數值與單位組成不可斷行的片段，長標籤仍可換行。"""
    model, assets = _document(world)
    point = model["inspection_items"][0]["points"][0]
    point["measurement_fields"] = [
        {"id": "DEMO-pressure", "name": "DEMO 試壓保壓壓力", "unit": unit}
    ]
    point["result"]["measurements"] = [
        {"field_id": "DEMO-pressure", "value": value}
    ]
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    table = next(t for t in doc.tables if len(t.columns) == 6)
    actual = table.rows[1].cells[3]
    assert f"\n{value}\u00a0{unit}" in actual.text
    for paragraph in actual.paragraphs:
        properties = paragraph._p.pPr
        assert properties is not None
        wrap = properties.find(qn("w:wordWrap"))
        assert wrap is not None and wrap.get(qn("w:val")) == "0"
    # 長名稱可換行，不能靠整格禁止換行擠寬表格。
    cell_properties = actual._tc.tcPr
    assert cell_properties is not None
    assert cell_properties.find(qn("w:noWrap")) is None


def test_format_one_measurement_paragraph_retains_word_wrap_setting(world):
    """#1305：檢查最終 DOCX，不能只在被 cell.text 取代前設定。"""
    model, assets = world
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    table = next(t for t in doc.tables if len(t.columns) == 7)
    paragraph = table.rows[1].cells[3].paragraphs[0]
    properties = paragraph._p.pPr
    assert properties is not None
    wrap = properties.find(qn("w:wordWrap"))
    assert wrap is not None and wrap.get(qn("w:val")) == "0"


def test_long_measurements_leave_break_opportunities(world):
    """#1305：長數值與單位不強制整組不可斷行，以免超出窄欄。"""
    model, assets = _document(world)
    point = model["inspection_items"][0]["points"][0]
    point["result"]["measurements"][0].update(
        value="123456789012345678901234.5", unit="MPa"
    )
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    table = next(t for t in doc.tables if len(t.columns) == 6)
    actual = table.rows[1].cells[3]
    assert "\u00a0MPa" not in actual.text
    assert "\nMPa" in actual.text
    # 只檢查數值段；單位前必有的換行不能充作數值內的斷點。
    numeric, unit = actual.text.split("：", 1)[1].lstrip("\n").rsplit("\n", 1)
    assert unit == "MPa"
    assert "\u200b" in numeric
    assert numeric.replace("\u200b", "") == "123456789012345678901234.5"
