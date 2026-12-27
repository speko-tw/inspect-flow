"""RPT-AC45：選配順序、空白業主表隔離與自訂樣板不增頁。"""

from copy import deepcopy
from io import BytesIO

import pytest
from docx import Document

from app.api.errors import APIError
from app.services.report_docx import render_report_docx
from app.services.report_optional_pages import validate_optional_pages
from tests.services.test_report_docx import world as world
from tests.services.test_report_print_v2 import model_v2


@pytest.mark.parametrize(
    "options, titles",
    [
        ([], []),
        (["application"], ["查驗申請單"]),
        (["owner_form"], ["空白業主查驗表"]),
        (
            ["application", "owner_form", "cover"],
            ["送審面單", "空白業主查驗表", "查驗申請單"],
        ),
    ],
)
def test_optional_pages_order_and_determinism(world, options, titles):
    model, assets = model_v2(world)
    model["report"]["optional_pages"] = options
    raw = render_report_docx(model, photo_bytes=assets)
    assert raw == render_report_docx(model, photo_bytes=assets)
    doc = Document(BytesIO(raw))
    headings = [
        p.text for p in doc.paragraphs if p.style and p.style.name == "Title"
    ]
    assert headings[: len(titles)] == titles
    assert headings[len(titles)] == "DEMO 測試檢查表"
    assert headings[-1] == "查驗照片"
    if not options:
        copy = deepcopy(model)
        copy["report"].pop("optional_pages")
        assert raw == render_report_docx(copy, photo_bytes=assets)
    if "owner_form" in options:
        table = next(t for t in doc.tables if len(t.columns) == 8)
        from docx.oxml.ns import qn

        previous = table._tbl.getprevious()
        assert previous is not None and previous.tag == qn("w:p")
        assert table.rows[0]._tr.xpath("./w:trPr/w:tblHeader")
        for row in table.rows[1:]:
            assert all(cell.text == "" for cell in row.cells[4:])
            assert "shd" not in row._tr.xml
            text = " ".join(cell.text for cell in row.cells)
            assert "嚴重度" not in text and "DEMO 最新改善" not in text
            assert "不符合" not in text and "已改善" not in text


@pytest.mark.parametrize("value", [None, ["unknown"], ["cover", "cover"], [1]])
def test_optional_pages_service_also_validates(value):
    with pytest.raises(APIError) as exc:
        validate_optional_pages(value)
    assert exc.value.status_code == 422
    assert exc.value.fields is not None
    assert exc.value.fields[0]["path"] == "/optional_pages"


def test_custom_template_optional_pages_do_not_add_content(world):
    from tests.services.test_report_docx import _mapping, _save

    model, assets = model_v2(world)
    template = Document()
    template.add_paragraph("{{工程名稱}} {{文件編號}} {{承包商}}")
    template.add_paragraph("{{規範圖號}}")
    raw_template = _save(template)
    model["template_version"]["mapping"] = _mapping(raw_template)
    plain = render_report_docx(
        model, photo_bytes=assets, template_docx=raw_template
    )
    model["report"]["optional_pages"] = ["cover", "owner_form", "application"]
    selected = render_report_docx(
        model, photo_bytes=assets, template_docx=raw_template
    )
    assert plain == selected
    doc = Document(BytesIO(selected))
    text = " ".join(p.text for p in doc.paragraphs)
    assert "DEMO 承包" in text
    assert "送審面單" not in text and "空白業主查驗表" not in text
    assert "{{規範圖號}}" not in text
