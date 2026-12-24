"""RPT-R06／R08：檢查通過的樣板，產製時不得默默印成空白。"""

from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.text import WD_BREAK
from docx.oxml.ns import qn

from app.report_template_syntax import TemplateSyntaxError
from app.services.report_docx import render_report_docx
from app.services.report_template_example import build_example_template
from app.services.report_template_preview import (
    _sample_model,
    _sample_photos,
    render_template_preview,
)
from app.services.report_templates import (
    BLOCK_FIELDS,
    FIELD_CATALOG,
    UNAVAILABLE_FIELDS,
    check_template,
    template_mapping,
)
from tests.services.test_report_template_syntax import _docx_bytes

# 依規格一律留白、供列印後親簽的欄位。
_SIGNATURES = {"簽名欄", "業主審核欄"}


def _base():
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    return document


def _codes(document) -> list[tuple[str, str]]:
    try:
        check_template(_docx_bytes(document))
    except TemplateSyntaxError as error:
        return [(issue.code, issue.marker) for issue in error.issues]
    return []


def _render(document):
    """用試印的示範資料（兩個查核項目）走正式產製程式。"""
    content = _docx_bytes(document)
    check_template(content)
    return Document(BytesIO(render_template_preview(content)))


def _texts(document) -> list[str]:
    """依文件順序列出段落與表格列的文字，分頁以 --- 表示。"""
    lines = []
    for element in document.element.body.iterchildren():
        if element.tag == qn("w:tbl"):
            for row in element.iter(qn("w:tr")):
                lines.append(
                    "|".join(
                        "".join(t.text or "" for t in cell.iter(qn("w:t")))
                        for cell in row.iter(qn("w:tc"))
                    )
                )
            continue
        text = "".join(t.text or "" for t in element.iter(qn("w:t")))
        if text:
            lines.append(text)
        if any(
            node.get(qn("w:type")) == "page"
            for node in element.iter(qn("w:br"))
        ):
            lines.append("---")
    return lines


@pytest.mark.parametrize("name", sorted(FIELD_CATALOG))
def test_every_accepted_field_prints_something(name):
    """目錄裡的每個欄位：不是檢查就說不支援，就是真的印得出內容。"""
    document = _base()
    if name in UNAVAILABLE_FIELDS:
        document.add_paragraph(f"值={{{{{name}}}}}")
        assert _codes(document) == [("FIELD_NOT_AVAILABLE", f"{{{{{name}}}}}")]
        return
    block = BLOCK_FIELDS.get(name)
    marker = f"值={{{{{name}}}}}"
    if block:
        cell = document.add_table(rows=1, cols=1).cell(0, 0)
        cell.text = f"{{{{#{block}}}}}{marker}{{{{/{block}}}}}"
    else:
        document.add_paragraph(marker)
    rendered = _render(document)
    values = [
        line.split("值=")[-1] for line in _texts(rendered) if "值=" in line
    ]
    assert values, name
    if name in _SIGNATURES:
        assert set(values) == {""}
    elif name == "照片":
        assert rendered.element.body.findall(".//" + qn("w:drawing"))
    elif name in {"頁碼", "總頁數"}:
        assert rendered.element.body.findall(".//" + qn("w:instrText"))
    else:
        assert any(values), name


def test_item_fields_in_the_form_header_print_one_form_per_item():
    """表頭放了分項、位置：每個查核項目各印一份，從新的一頁開始。"""
    document = _base()
    document.add_paragraph("分項 {{分項}} 位置 {{查核位置}} 日期 {{查核日期}}")
    row = document.add_table(rows=1, cols=2).rows[0]
    row.cells[0].text = "{{#項次}}{{項次}} {{項次名稱}}"
    row.cells[1].text = "{{結果}}{{/項次}}"
    document.add_paragraph("簽名：{{簽名欄}}")

    lines = _texts(_render(document))

    split = lines.index("---")
    first, second = lines[:split], lines[split + 1 :]
    assert "---" not in second
    assert first[1].startswith("分項 地下室防水層施作 位置 地下一樓、東側機房")
    assert second[1].startswith("分項 給水管試壓 位置 一樓、管道間")
    # 日期印成日曆日，不是資料庫的時間字串。
    assert "T" not in first[1] and "+" not in first[1]
    assert [line.split("|")[0] for line in first[2:-1]] == [
        "1 基面清潔",
        "2 塗膜厚度",
        "3 陰陽角補強",
        "4 落水頭周邊",
    ]
    assert [line.split("|")[0] for line in second[2:-1]] == ["1 試壓壓力"]
    assert first[-1] == second[-1] == "簽名："


def test_pages_without_item_fields_are_printed_once():
    """分頁隔開的封面與照片頁不含查核項目欄位，整份報告只印一次。"""
    document = _base()
    document.add_paragraph("封面").add_run().add_break(WD_BREAK.PAGE)
    document.add_paragraph("檢查表 {{分項}}").add_run().add_break(
        WD_BREAK.PAGE
    )
    document.add_paragraph("照片頁")
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#照片}}{{照片編號}} {{分項}} {{照片結果}}{{/照片}}"

    lines = _texts(_render(document))

    assert lines.count("封面") == lines.count("照片頁") == 1
    assert [line for line in lines if line.startswith("檢查表")] == [
        "檢查表 地下室防水層施作",
        "檢查表 給水管試壓",
    ]
    assert lines.count("---") == 3
    # 照片編號整份報告連續；結果取自照片連到的項次。
    assert lines[-3:] == [
        "1 地下室防水層施作 總覽",
        "2 地下室防水層施作 符合",
        "3 地下室防水層施作 不符合（嚴重度：輕微）",
    ]


def test_photo_result_marks_points_without_a_collected_judgment():
    """只收錄部分判定時寫「符合、—」，與內建版面相同，不得只寫「符合」。"""
    document = _base()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#照片}}{{照片項次}} {{照片結果}}{{/照片}}"
    content = _docx_bytes(document)
    model = _sample_model(template_mapping(content), _now())
    item = model["inspection_items"][0]
    item["points"][2]["result"] = None
    item["photos"] = [
        {
            **item["photos"][1],
            "point_ids": [item["points"][i]["id"] for i in (0, 2)],
        }
    ]
    rendered = Document(
        BytesIO(
            render_report_docx(
                model,
                photo_bytes=_sample_photos(),
                template_docx=content,
                preview=False,
            )
        )
    )
    assert _texts(rendered)[-1] == "1、3 符合、—"


def test_template_without_item_fields_keeps_one_table_for_all_items():
    document = _base()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#項次}}{{分項}} {{項次名稱}}{{/項次}}"
    lines = _texts(_render(document))
    assert "---" not in lines
    assert lines[1] == "地下室防水層施作 基面清潔"
    assert lines[-1] == "給水管試壓 試壓壓力"


def test_photo_numbers_match_the_point_column_on_item_pages():
    """分項目列印時，照片編號仍與項次欄的照片編號一致。"""
    model = _sample_model({}, _now())
    first, second = model["inspection_items"]
    second["photos"] = [
        {
            **first["photos"][1],
            "id": "second-photo",
            "point_ids": [second["points"][0]["id"]],
        }
    ]
    document = _base()
    document.add_paragraph("{{分項}}")
    rows = document.add_table(rows=2, cols=1)
    rows.cell(0, 0).text = "{{#項次}}照片欄 {{項次照片編號}}{{/項次}}"
    rows.cell(1, 0).text = "{{#照片}}照片 {{照片編號}}{{/照片}}"
    content = _docx_bytes(document)
    model["template_version"]["mapping"] = template_mapping(content)
    rendered = Document(
        BytesIO(
            render_report_docx(
                model,
                photo_bytes=_sample_photos(),
                template_docx=content,
                preview=True,
            )
        )
    )
    lines = _texts(rendered)
    page = lines[lines.index("---") + 1 :]
    assert "照片欄 4" in page and "照片 4" in page


def _now():
    from app.db.clock import utc_now

    return utc_now()


@pytest.mark.parametrize("part", ["header", "footer"])
def test_item_field_in_page_header_is_refused_with_a_reason(part):
    document = _base()
    container = getattr(document.sections[0], part)
    container.paragraphs[0].text = "{{工程名稱}} {{分項}}"
    assert _codes(document) == [("ITEM_FIELD_IN_HEADER", "{{分項}}")]


def test_same_field_may_appear_in_several_places():
    """工程名稱常同時出現在頁首與表頭，兩處都要印。"""
    document = _base()
    document.sections[0].header.paragraphs[0].text = "{{工程名稱}}"
    document.add_paragraph("又一次 {{工程名稱}}")
    rendered = _render(document)
    name = "DEMO 工程 示範廠機電擴建"
    assert rendered.sections[0].header.paragraphs[0].text == name
    assert f"又一次 {name}" in _texts(rendered)


def test_example_template_passes_the_check_and_prints_each_item():
    """手冊教學用的示範樣板必須通過檢查，且每個查核項目各成一頁。"""
    content = build_example_template()
    assert build_example_template() == content
    check_template(content)
    names = {field["name"] for field in template_mapping(content)["fields"]}
    assert {
        "工程名稱",
        "分項",
        "查核位置",
        "查核日期",
        "檢查人員",
        "項次",
        "結果",
        "簽名欄",
    } <= names
    lines = _texts(Document(BytesIO(render_template_preview(content))))
    text = "\n".join(lines)
    assert "{{" not in text
    assert text.count("地下室防水層施作|查核位置") == 1
    assert text.count("給水管試壓|查核位置") == 1


def test_output_does_not_carry_the_template_authors_details():
    """正式檔會交給業主：不得帶出製作樣板的人與公司，標題用報告名稱。"""
    document = _base()
    properties = document.core_properties
    properties.author = "樣板製作者"
    properties.last_modified_by = "樣板修改者"
    properties.title = "樣板檔名"
    package = document.part.package
    assert package is not None
    app = next(
        part
        for part in package.iter_parts()
        if part.partname == "/docProps/app.xml"
    )
    app._blob = app.blob.replace(
        b"</Properties>",
        "<Company>樣板公司</Company><Manager>樣板主管</Manager>"
        "</Properties>".encode(),
    )
    content = _docx_bytes(document)
    assert "樣板公司" in _member(content, "docProps/app.xml")

    output = render_template_preview(content)

    rendered = Document(BytesIO(output)).core_properties
    assert (rendered.author, rendered.last_modified_by) == ("", "")
    assert rendered.title == "地下室防水層施作 自主檢查報告"
    metadata = "".join(
        _member(output, name)
        for name in ("docProps/app.xml", "docProps/core.xml")
    )
    assert "樣板" not in metadata


def _member(content: bytes, name: str) -> str:
    with ZipFile(BytesIO(content)) as archive:
        return archive.read(name).decode("utf-8")
