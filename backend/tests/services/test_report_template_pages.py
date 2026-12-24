"""RPT-R08：逐項目列印時，每一頁的表頭與項次必須是同一個查核項目。"""

from copy import deepcopy
from datetime import UTC
from io import BytesIO
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm

from app.report_template_syntax import TemplateSyntaxError
from app.services import report_docx
from app.services.report_docx import ReportRenderError, render_report_docx
from app.services.report_template_preview import (
    _sample_model,
    _sample_photos,
    render_template_preview,
)
from app.services.report_templates import (
    ReportTemplateError,
    check_template,
    template_mapping,
)
from tests.services.test_report_template_syntax import _docx_bytes

_FIXTURES = Path(__file__).parents[1] / "fixtures/report_templates"
_ITEMS = {"甲一": 4, "甲二": 2, "乙一": 3}


def _model(content: bytes) -> dict:
    """三個查核項目，項次數各不相同，才看得出有沒有對錯項目。"""
    from app.db.clock import utc_now

    model = _sample_model(template_mapping(content), utc_now())
    source = model["inspection_items"][0]
    items = []
    for title, count in _ITEMS.items():
        item = deepcopy(source)
        item["id"] = title
        item["title"] = title
        item["inspector"] = {**item["inspector"], "name": f"{title}檢查員"}
        item["points"] = item["points"][:count]
        for point in item["points"]:
            point["id"] = f"{title}-{point['id']}"
            point["title"] = f"{title}項次{point['sequence']}"
        # 每項各一張照片，連到第二個項次。
        photo = item["photos"][1]
        photo["id"] = f"{title}-photo"
        photo["point_ids"] = [item["points"][1]["id"]]
        item["photos"] = [photo]
        items.append(item)
    model["inspection_items"] = items
    return model


def _render(content: bytes, *, model: dict | None = None):
    return Document(
        BytesIO(
            render_report_docx(
                model or _model(content),
                photo_bytes=_sample_photos(),
                template_docx=content,
                preview=False,
            )
        )
    )


def _pages(document) -> list[list[str]]:
    """依 Word 的換頁規則把成品分頁；刻意不共用產製程式的判斷。"""
    body = document.element.body
    sections = list(body.iter(qn("w:sectPr")))

    def starts_page(section) -> bool:
        kind = section.find(qn("w:type"))
        return kind is None or kind.get(qn("w:val")) != "continuous"

    pages: list[list[str]] = [[]]
    for element in body.iterchildren():
        if element.tag == qn("w:sectPr"):
            continue
        first = next(iter(element.iter(qn("w:p"))), None)
        # 沒有不符合項次時，缺失表不會有任何列。
        if first is None:
            continue
        before = first.find(qn("w:pPr") + "/" + qn("w:pageBreakBefore"))
        if before is not None and before.get(qn("w:val")) not in {"0", "off"}:
            pages.append([])
        if element.tag == qn("w:tbl"):
            for row in element.iter(qn("w:tr")):
                pages[-1].append(
                    "|".join(
                        "".join(t.text or "" for t in cell.iter(qn("w:t")))
                        for cell in row.iter(qn("w:tc"))
                    )
                )
            continue
        text = ""
        for node in element.iter(qn("w:t"), qn("w:br")):
            if node.tag == qn("w:t"):
                text += node.text or ""
            elif node.get(qn("w:type")) == "page":
                if text:
                    pages[-1].append(text)
                text = ""
                pages.append([])
        if text:
            pages[-1].append(text)
        section = element.find(qn("w:pPr") + "/" + qn("w:sectPr"))
        if section is not None and starts_page(
            sections[sections.index(section) + 1]
        ):
            pages.append([])
    return pages


def _points(title: str) -> list[str]:
    return [
        f"{index} {title}項次{index}" for index in range(1, _ITEMS[title] + 1)
    ]


def _assert_item_pages(pages: list[list[str]]) -> None:
    """每個項目恰有一頁，表頭、檢查人員與項次都是自己的。"""
    assert len(pages) == len(_ITEMS)
    for title, page in zip(_ITEMS, pages, strict=True):
        assert page[0].startswith("DEMO 檢查表"), page
        assert page[1] == f"分項 {title}|檢查人員 {title}檢查員"
        rows = [line.split("|")[0] for line in page[2:]]
        assert rows == _points(title)


def _header(document) -> None:
    document.add_paragraph("DEMO 檢查表 {{工程名稱}} {{文件編號}}")
    cells = document.add_table(rows=1, cols=2).rows[0].cells
    cells[0].text = "分項 {{分項}}"
    cells[1].text = "檢查人員 {{檢查人員}}"


def _point_rows(document) -> None:
    document.add_paragraph("")
    cells = document.add_table(rows=1, cols=2).rows[0].cells
    cells[0].text = "{{#項次}}{{項次}} {{項次名稱}}"
    cells[1].text = "{{結果}}{{/項次}}"


def _form(document) -> None:
    _header(document)
    _point_rows(document)


def _issues(content: bytes):
    with pytest.raises(TemplateSyntaxError) as error:
        check_template(content)
    return error.value.issues


def test_libreoffice_page_break_belongs_to_the_next_page():
    """LibreOffice 把分頁和下一頁的標題存在同一段；標題不能跟著表單重複。"""
    content = (_FIXTURES / "libreoffice-page-break.docx").read_bytes()
    # 測試檔確實是要驗的結構，不是一般 Word 的「段落前分頁」。
    source = Document(BytesIO(content))
    title = next(p for p in source.paragraphs if p.text == "照片頁")
    assert title._p.findall(".//" + qn("w:br"))
    check_template(content)

    pages = _pages(_render(content))

    _assert_item_pages(pages[:-1])
    assert pages[-1][0] == "照片頁"
    assert [line.split(" ")[1] for line in pages[-1][1:]] == list(_ITEMS)
    assert sum("照片頁" in line for page in pages for line in page) == 1


def test_text_on_both_sides_of_a_page_break_is_split():
    """同一段的分頁前後都有文字：前半留在表單，後半是下一頁。"""
    document = Document()
    _form(document)
    paragraph = document.add_paragraph()
    paragraph.add_run("簽名：").add_break(WD_BREAK.PAGE)
    paragraph.add_run("照片頁").bold = True
    rendered = _render(_docx_bytes(document))
    pages = _pages(rendered)
    for page in pages[:-1]:
        assert page.pop() == "簽名："
    _assert_item_pages(pages[:-1])
    assert pages[-1] == ["照片頁"]
    # 拆段不能弄丟作者設定的格式。
    title = next(p for p in rendered.paragraphs if p.text == "照片頁")
    assert [run.bold for run in title.runs if run.text] == [True]


@pytest.mark.parametrize("kind", ["style", "table"])
def test_other_ways_to_start_a_page(kind):
    """樣式帶的「段落前分頁」，以及 LibreOffice 記在表格第一格的分頁。"""
    document = Document()
    _form(document)
    if kind == "style":
        heading: Any = document.styles["Heading 1"]
        heading.paragraph_format.page_break_before = True
        document.add_paragraph("共用頁", style="Heading 1")
    else:
        document.add_paragraph("")
        cell = document.add_table(rows=1, cols=1).cell(0, 0)
        cell.text = "共用頁"
        cell.paragraphs[0].paragraph_format.page_break_before = True
    lines = [
        line
        for page in _pages(_render(_docx_bytes(document)))
        for line in page
    ]
    assert lines.count("共用頁") == 1


def test_break_inside_a_table_cell_is_not_a_page_boundary():
    """表格裡的分頁符號不會換頁，表頭與項次表仍是同一頁。"""
    document = Document()
    _header(document)
    document.tables[0].cell(0, 1).paragraphs[0].add_run().add_break(
        WD_BREAK.PAGE
    )
    _point_rows(document)
    _assert_item_pages(_pages(_render(_docx_bytes(document))))


@pytest.mark.parametrize("trailing", [False, True])
def test_page_break_before_does_not_add_a_blank_page(trailing):
    """表單第一段已設段落前分頁時，不再插入第二個分頁。"""
    document = Document()
    document.add_paragraph("封面")
    _form(document)
    document.paragraphs[1].paragraph_format.page_break_before = True
    if trailing:
        document.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        document.add_paragraph("最後一頁")
    pages = _pages(_render(_docx_bytes(document)))
    assert pages.pop(0) == ["封面"]
    if trailing:
        assert pages.pop() == ["最後一頁"]
    _assert_item_pages(pages)


@pytest.mark.parametrize("own_type", [None, WD_SECTION.CONTINUOUS])
def test_form_in_its_own_section_starts_a_page_for_each_item(own_type):
    """下一頁分節的表單逐項目換頁；Word 常把第一節本身標成連續。"""
    document = Document()
    if own_type is not None:
        document.sections[0].start_type = own_type
    _form(document)
    landscape = document.add_section(WD_SECTION.NEW_PAGE)
    landscape.orientation = WD_ORIENT.LANDSCAPE
    document.add_paragraph("照片頁")
    pages = _pages(_render(_docx_bytes(document)))
    _assert_item_pages(pages[:-1])
    assert pages[-1] == ["照片頁"]


@pytest.mark.parametrize("source", ["libreoffice", "word"])
def test_continuous_section_on_an_item_page_is_refused(source):
    """表頭與項次表分在連續分節：檢查時退回，說明在哪裡與怎麼改。"""
    if source == "libreoffice":
        content = (
            _FIXTURES / "libreoffice-continuous-section.docx"
        ).read_bytes()
    else:
        document = Document()
        _header(document)
        document.add_section(WD_SECTION.CONTINUOUS)
        _point_rows(document)
        content = _docx_bytes(document)

    (issue,) = _issues(content)

    assert issue.code == "CONTINUOUS_SECTION_ON_ITEM_PAGE"
    # 和繁中版 Word 顯示編輯標記時的名稱一致，使用者才找得到。
    assert issue.marker == "分節符號（接續本頁）"
    assert "檢查人員 {{檢查人員}}" in str(issue.location)
    assert "請刪掉這個分節符號" in issue.hint
    assert "分頁符號" in issue.hint


def test_continuous_section_elsewhere_is_still_accepted():
    """沒有逐項目列印的頁面可以用連續分節，例如封面的雙欄排版。"""
    document = Document()
    document.add_paragraph("封面")
    document.add_section(WD_SECTION.CONTINUOUS)
    document.add_paragraph("說明")
    document.add_section(WD_SECTION.NEW_PAGE)
    _form(document)
    content = _docx_bytes(document)
    check_template(content)
    pages = _pages(_render(content))
    assert pages[0] == ["封面", "說明"]
    _assert_item_pages(pages[1:])

    shared = Document()
    shared.add_paragraph("{{工程名稱}} {{文件編號}}")
    shared.add_section(WD_SECTION.CONTINUOUS)
    _point_rows(shared)
    check_template(_docx_bytes(shared))


def test_stored_template_with_continuous_section_fails_clearly():
    """檢查規則上線前存入的樣板：產製與試印都要失敗，不印出錯配的報告。"""
    content = (_FIXTURES / "libreoffice-continuous-section.docx").read_bytes()
    with pytest.raises(ReportRenderError) as error:
        _render(content)
    assert error.value.code == "CONTINUOUS_SECTION_ON_ITEM_PAGE"
    with pytest.raises(ReportTemplateError) as preview:
        render_template_preview(content)
    assert preview.value.code == "CONTINUOUS_SECTION_ON_ITEM_PAGE"


@pytest.mark.parametrize("defect", ["split", "no_page", "one", "all"])
def test_mismatched_item_pages_are_never_delivered(monkeypatch, defect):
    """防呆：成品的表頭與項次不符時就失敗，不交出錯的報告。"""
    document = Document()
    _form(document)
    content = _docx_bytes(document)
    _assert_item_pages(_pages(_render(content)))
    if defect == "split":
        # 只讓列印把表頭和項次表切開，核對仍照實際分頁：表頭各印一次、
        # 項次全擠在最後一個表頭底下。
        real = report_docx.page_ranges
        calls = []

        def cut_after_header(body):
            ranges = real(body)
            calls.append(ranges)
            if len(calls) > 1:
                return ranges
            elements = ranges[0].elements
            return [
                type(ranges[0])(elements[:2]),
                type(ranges[0])(elements[2:]),
            ]

        monkeypatch.setattr(report_docx, "page_ranges", cut_after_header)
        monkeypatch.setattr(report_docx, "start_on_new_page", lambda *_: None)
    elif defect == "no_page":
        monkeypatch.setattr(report_docx, "start_on_new_page", lambda *_: None)
    else:
        # 少印第一列，或整張表都沒有列。
        kept = slice(1, None) if defect == "one" else slice(0)
        monkeypatch.setattr(
            report_docx,
            "point_contexts",
            lambda context: _real_points(context)[kept],
        )
    with pytest.raises(ReportRenderError) as error:
        _render(content)
    assert error.value.code == "ITEM_PAGE_MISMATCH"


def _real_points(context):
    from app.services.report_docx_values import point_contexts

    return point_contexts(context)


def test_partial_point_tables_are_not_mistaken_for_missing_rows():
    """缺失表、照片所連的項次本來就只有部分列，都不算少印。"""
    document = Document()
    _form(document)
    table = document.add_table(rows=3, cols=1)
    # 照片列裡再放一張小表，只列這張照片連到的項次。
    photo = table.cell(2, 0)
    photo.text = "{{#照片}}"
    linked = photo.add_table(rows=1, cols=1).cell(0, 0)
    linked.text = "{{#項次}}連到 {{項次}}{{/項次}}"
    photo.add_paragraph("{{/照片}}")
    table.cell(0, 0).text = "{{#項次}}缺失 {{缺失項次}}{{/項次}}"
    table.cell(1, 0).text = "{{#項次}}{{#照片}}{{照片編號}}{{/照片}}{{/項次}}"
    pages = _pages(_render(_docx_bytes(document)))
    assert len(pages) == len(_ITEMS)
    assert any(line.startswith("缺失") for line in pages[0])
    assert all(any("連到 2" in line for line in page) for page in pages)


def test_no_table_without_rows_is_left_in_the_file():
    """沒有缺失、沒有照片時改成空段落；Word 會把沒有列的表格當成損壞。"""
    document = Document()
    _form(document)
    # 儲存格裡的小表也一樣；儲存格仍要留著段落才是有效的 Word。
    nested = document.add_table(rows=1, cols=1).cell(0, 0)
    nested.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#照片}}{{照片編號}}{{/照片}}"
    document.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#照片}}{{照片編號}}{{/照片}}"
    document.add_paragraph("簽名")
    document.sections[0].footer.add_table(1, 1, Cm(5)).cell(
        0, 0
    ).text = "{{#照片}}{{照片編號}}{{/照片}}"
    content = _docx_bytes(document)
    model = _model(content)
    for item in model["inspection_items"]:
        item["photos"] = []

    rendered = _render(content, model=model)

    footer = rendered.sections[0].footer._element
    for root in (rendered.element.body, footer):
        for table in root.iter(qn("w:tbl")):
            assert table.findall(qn("w:tr"))
        for cell in root.iter(qn("w:tc")):
            assert cell[-1].tag == qn("w:p")
    for title, page in zip(_ITEMS, _pages(rendered), strict=True):
        assert page[-1] == "簽名"
        assert len(page) == 2 + _ITEMS[title] + 2


def test_internal_marks_do_not_reach_the_delivered_file():
    """核對用的記號只存在產製過程，不能留在交給業主的檔案。"""
    document = Document()
    _form(document)
    cell = document.sections[0].header.add_table(1, 1, Cm(5)).cell(0, 0)
    cell.text = "{{#項次}}{{項次}}{{/項次}}"
    output = BytesIO()
    _render(_docx_bytes(document)).save(output)
    with ZipFile(output) as archive:
        for name in archive.namelist():
            if name.endswith(".xml"):
                assert b"inspection-" not in archive.read(name), name


def test_output_drops_the_template_authors_descriptive_properties():
    """主旨、關鍵字等是製作者自己填的，也不帶進正式檔。"""
    document = Document()
    _form(document)
    properties = document.core_properties
    for name in ("subject", "keywords", "comments", "category"):
        setattr(properties, name, f"樣板{name}")
    properties.content_status = "樣板狀態"
    # Word 封面範本會把主旨等屬性連到內文；不解除連結，開檔時會變空白。
    control = OxmlElement("w:sdt")
    settings = OxmlElement("w:sdtPr")
    settings.append(OxmlElement("w:dataBinding"))
    content = OxmlElement("w:sdtContent")
    content.append(deepcopy(document.paragraphs[-1]._p))
    control.append(settings)
    control.append(content)
    document.paragraphs[-1]._p.addnext(control)
    raw = _add_document_properties(_docx_bytes(document))

    model = _model(raw)
    model["generated_at"] = "2026-11-30T01:02:03+00:00"
    output = BytesIO()
    _render(raw, model=model).save(output)

    with ZipFile(output) as archive:
        names = archive.namelist()
        metadata = "".join(
            archive.read(name).decode()
            for name in names
            if name.startswith("docProps/") and name.endswith(".xml")
        )
        body = archive.read("word/document.xml").decode()
        links = archive.read("_rels/.rels").decode()
        types = archive.read("[Content_Types].xml").decode()
    assert "樣板" not in metadata
    # 時間取報告的產製時間，不是做樣板的日期；同一份快照可重現。
    created = Document(output).core_properties.created
    assert created is not None
    assert created.replace(tzinfo=UTC).isoformat() == model["generated_at"]
    assert "docProps/custom.xml" not in names
    assert "custom-properties" not in links + types
    assert "w:dataBinding" not in body


def _add_document_properties(content: bytes) -> bytes:
    """補上 python-docx 不會寫的自訂屬性與範本名稱。"""
    custom = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/'
        'officeDocument/2006/custom-properties" xmlns:vt="http://'
        "schemas.openxmlformats.org/officeDocument/2006/"
        'docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-'
        '08002B2CF9AE}" pid="2" name="樣板客戶"><vt:lpwstr>樣板'
        "</vt:lpwstr></property></Properties>"
    )
    output = BytesIO()
    with ZipFile(BytesIO(content)) as source, ZipFile(output, "w") as target:
        for name in source.namelist():
            text = source.read(name)
            if name == "docProps/app.xml":
                text = text.replace(
                    b"</Properties>",
                    "<Template>樣板路徑.dotx</Template></Properties>".encode(),
                )
            elif name == "_rels/.rels":
                text = text.replace(
                    b"</Relationships>",
                    b'<Relationship Id="rIdCustom" Type="http://schemas.'
                    b"openxmlformats.org/officeDocument/2006/relationships/"
                    b'custom-properties" Target="docProps/custom.xml"/>'
                    b"</Relationships>",
                )
            elif name == "[Content_Types].xml":
                text = text.replace(
                    b"</Types>",
                    b'<Override PartName="/docProps/custom.xml" '
                    b'ContentType="application/vnd.openxmlformats-'
                    b'officedocument.custom-properties+xml"/></Types>',
                )
            target.writestr(name, text)
        target.writestr("docProps/custom.xml", custom)
    return output.getvalue()
