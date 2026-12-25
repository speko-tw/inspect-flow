"""RPT-AC06：合成 DOCX 標記驗證與錯誤位置。"""

import xml.etree.ElementTree as ET
from importlib import import_module
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from docx import Document
from docx.document import Document as DocumentObject
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

from app.report_template_syntax import (
    PlacementRules,
    TemplatePackageError,
    TemplateSyntaxError,
    parse_template,
)

_FIELDS = {"工程名稱", "文件編號", "項次", "結果", "照片註記", "公司名稱"}
_REQUIRED = {"工程名稱", "文件編號"}


def _docx_bytes(document: DocumentObject) -> bytes:
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _base_document() -> DocumentObject:
    document = Document()
    document.add_paragraph("{{工程名稱}}")
    document.add_paragraph("{{文件編號}}")
    return document


def _parse(document: DocumentObject):
    return parse_template(
        _docx_bytes(document),
        allowed_fields=_FIELDS,
        required_fields=_REQUIRED,
    )


def test_demo_fixture_has_synthetic_fields_and_valid_mapping():
    path = Path(__file__).parents[1] / "fixtures/report_templates/demo.docx"
    parsed = parse_template(
        path.read_bytes(),
        allowed_fields=_FIELDS,
        required_fields=_REQUIRED,
    )
    assert {field.name for field in parsed.fields} == {
        "工程名稱",
        "文件編號",
        "項次",
        "結果",
        "照片註記",
    }
    assert [block.name for block in parsed.blocks] == [
        "項次",
        "項次",
        "照片",
        "照片",
    ]


def test_merges_split_runs_and_normalizes_smart_quotes():
    document = Document()
    paragraph = document.add_paragraph()
    paragraph.add_run("{{工程")
    paragraph.add_run("名稱}} “示範”")
    document.add_paragraph("{{文件編號}}")
    from app.report_template_syntax import _text_and_forbidden

    text, _ = _text_and_forbidden(paragraph)
    assert text.endswith('"示範"')
    parsed = _parse(document)
    assert [field.name for field in parsed.fields] == ["工程名稱", "文件編號"]


@pytest.mark.parametrize(
    ("paragraph_text", "code"),
    [
        ("{{未知欄位}}", "UNKNOWN_FIELD"),
        ("{{#項次}}", "UNMATCHED_BLOCK"),
        ("{{#項次}}X{{/項次}}", "BLOCK_MUST_WRAP_ONE_ROW"),
        ("前{{工程名稱", "MALFORMED_MARKER"),
    ],
)
def test_invalid_markers_fail_with_location(paragraph_text, code):
    document = Document()
    if "工程名稱" not in paragraph_text:
        document.add_paragraph("{{工程名稱}}")
    document.add_paragraph(paragraph_text)
    document.add_paragraph("{{文件編號}}")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == code
    paragraph = 2 if "工程名稱" not in paragraph_text else 1
    assert str(error.value.location) == (
        f"主文件 段落 {paragraph}：{paragraph_text}"
    )


def test_block_markers_must_wrap_a_complete_row():
    document = _base_document()
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).paragraphs[0].add_run("{{#項次}}")
    table.cell(0, 0).paragraphs[0].add_run("{{結果}}")
    table.cell(0, 1).paragraphs[0].add_run("{{/項次}}")
    syntax = _parse(document)
    assert [block.kind for block in syntax.blocks] == [
        "block_start",
        "block_end",
    ]


def test_cross_cell_markers_are_rejected():
    document = _base_document()
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "{{工程"
    table.cell(0, 1).text = "名稱}}"
    with pytest.raises(TemplateSyntaxError):
        _parse(document)


def test_hyperlink_and_revision_markers_are_rejected():
    document = _base_document()
    paragraph = document.add_paragraph()
    hyperlink = OxmlElement("w:hyperlink")
    run = OxmlElement("w:r")
    text = OxmlElement("w:t")
    text.text = "{{結果}}"
    run.append(text)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "UNSUPPORTED_BOUNDARY"

    revised = _base_document()
    paragraph = revised.add_paragraph()
    insertion = OxmlElement("w:ins")
    run = OxmlElement("w:r")
    text = OxmlElement("w:t")
    text.text = "{{結果}}"
    run.append(text)
    insertion.append(run)
    paragraph._p.append(insertion)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(revised)
    assert error.value.code == "UNSUPPORTED_BOUNDARY"


def test_size_limit_rejects_before_docx_parsing():
    with pytest.raises(ValueError, match="TEMPLATE_TOO_LARGE"):
        parse_template(
            b"x" * 20,
            allowed_fields=_FIELDS,
            max_bytes=10,
        )


def test_linked_headers_are_scanned_once():
    from docx.enum.section import WD_SECTION

    document = _base_document()
    document.sections[0].header.paragraphs[0].text = "{{公司名稱}}"
    document.add_section(WD_SECTION.NEW_PAGE)
    parsed = parse_template(
        _docx_bytes(document),
        allowed_fields=_FIELDS,
        required_fields=_REQUIRED,
    )
    assert [field.name for field in parsed.fields].count("公司名稱") == 1


def test_header_table_blocks_have_table_and_row_locations():
    from docx.shared import Inches

    document = _base_document()
    table = document.sections[0].header.add_table(
        rows=1, cols=2, width=Inches(4)
    )
    table.cell(0, 0).text = "{{#項次}}"
    table.cell(0, 1).text = "{{/項次}}"
    parsed = _parse(document)
    assert str(parsed.blocks[0].location) == "頁首 1 表 1 第 1 列：{{#項次}}"


def test_nested_table_block_location_uses_inner_table_row():
    document = _base_document()
    outer = document.add_table(rows=1, cols=1)
    inner = outer.cell(0, 0).add_table(rows=1, cols=2)
    inner.cell(0, 0).text = "{{#項次}}"
    inner.cell(0, 1).text = "{{/項次}}"
    parsed = _parse(document)
    assert str(parsed.blocks[0].location) == "主文件 表 2 第 1 列：{{#項次}}"


def test_missing_required_field_and_excessive_nesting_fail():
    document = Document()
    document.add_paragraph("{{工程名稱}}")
    with pytest.raises(TemplateSyntaxError) as missing:
        _parse(document)
    assert missing.value.code == "MISSING_REQUIRED_FIELD"
    assert missing.value.hint == "請加入 {{文件編號}} 標記"

    nested = _base_document()
    table = nested.add_table(rows=1, cols=1)
    paragraph = table.cell(0, 0).paragraphs[0]
    for marker in (
        "{{#項次}}",
        "{{#照片}}",
        "{{#項次}}",
        "{{#照片}}",
        "{{/照片}}",
        "{{/項次}}",
        "{{/照片}}",
        "{{/項次}}",
    ):
        paragraph.add_run(marker)
    with pytest.raises(TemplateSyntaxError) as depth:
        _parse(nested)
    assert depth.value.code == "BLOCK_NESTING_TOO_DEEP"


def test_first_page_header_and_merged_cells_are_scanned_once():
    document = _base_document()
    section = document.sections[0]
    section.different_first_page_header_footer = True
    section.first_page_header.paragraphs[0].text = "{{公司名稱}}"
    table = document.add_table(rows=1, cols=2)
    merged = table.cell(0, 0).merge(table.cell(0, 1))
    merged.text = "{{結果}}"
    parsed = _parse(document)
    assert [field.name for field in parsed.fields].count("公司名稱") == 1
    assert [field.name for field in parsed.fields].count("結果") == 1


def test_external_relationship_and_malformed_package_fail_closed():
    fixture = Path(__file__).parents[1] / "fixtures/report_templates/demo.docx"
    original = fixture.read_bytes()
    source = BytesIO()
    relationship_path = "word/_rels/document.xml.rels"
    namespace = "http://schemas.openxmlformats.org/package/2006/relationships"
    with (
        ZipFile(BytesIO(original)) as source_zip,
        ZipFile(source, "w", ZIP_DEFLATED) as target_zip,
    ):
        for name in source_zip.namelist():
            data = source_zip.read(name)
            if name == relationship_path:
                root = ET.fromstring(data)
                ET.SubElement(
                    root,
                    f"{{{namespace}}}Relationship",
                    {
                        "Id": "rIdExternal",
                        "Type": "http://schemas.example/test",
                        "Target": "https://example.invalid/",
                        "TargetMode": "External",
                    },
                )
                data = ET.tostring(root)
            target_zip.writestr(name, data)
    with pytest.raises(ValueError, match="TEMPLATE_EXTERNAL_RELATIONSHIP"):
        parse_template(
            source.getvalue(),
            allowed_fields=_FIELDS,
            required_fields=_REQUIRED,
        )

    broken = BytesIO()
    with (
        ZipFile(BytesIO(original)) as source_zip,
        ZipFile(broken, "w", ZIP_DEFLATED) as target_zip,
    ):
        for name in source_zip.namelist():
            data = (
                b"not xml"
                if name == "word/document.xml"
                else source_zip.read(name)
            )
            target_zip.writestr(name, data)
    with pytest.raises(ValueError, match="INVALID_DOCX_PACKAGE"):
        parse_template(
            broken.getvalue(),
            allowed_fields=_FIELDS,
            required_fields=_REQUIRED,
        )


@pytest.mark.parametrize("with_block", [False, True])
def test_vertical_merge_is_scanned_only_at_root_row(with_block):
    document = _base_document()
    table = document.add_table(rows=2, cols=2)
    cell = table.cell(0, 0).merge(table.cell(1, 0))
    cell.text = "{{結果}}"
    if with_block:
        cell.text = "{{#項次}}{{結果}}"
        table.cell(0, 1).text = "{{/項次}}"
    parsed = _parse(document)
    result = next(f for f in parsed.fields if f.name == "結果")
    assert str(result.location) == (
        "主文件 表 1 第 1 列："
        + ("{{#項次}}" if with_block else "")
        + "{{結果}}"
    )
    assert len(parsed.blocks) == (2 if with_block else 0)


@pytest.mark.parametrize("wrapper", ["sdt", "customXml"])
@pytest.mark.parametrize("table_content", [False, True])
@pytest.mark.parametrize("valid", [False, True])
def test_block_wrappers_are_validated_and_mapped(
    wrapper, table_content, valid
):
    document = _base_document()
    marker = "{{結果}}" if valid else "{{未知}}"
    if table_content:
        table = document.add_table(rows=1, cols=1)
        table.cell(0, 0).text = marker
        element = table._tbl
    else:
        element = document.add_paragraph(marker)._p
    parent = element.getparent()
    index = parent.index(element)
    outer = OxmlElement(f"w:{wrapper}")
    inner = OxmlElement("w:sdtContent") if wrapper == "sdt" else outer
    if inner is not outer:
        outer.append(inner)
    inner.append(element)
    parent.insert(index, outer)
    if valid:
        parsed = _parse(document)
        field = next(f for f in parsed.fields if f.name == "結果")
        assert str(field.location) == (
            "主文件 表 1 第 1 列：{{結果}}"
            if table_content
            else "主文件 段落 3：{{結果}}"
        )
    else:
        with pytest.raises(TemplateSyntaxError) as error:
            _parse(document)
        assert error.value.code == "UNKNOWN_FIELD"


def _add_textbox(paragraph, choice_text, fallback_text):
    etree = import_module("lxml.etree")
    mc = "http://schemas.openxmlformats.org/markup-compatibility/2006"
    alternate = etree.Element(f"{{{mc}}}AlternateContent", nsmap={"mc": mc})
    for label, value in (("Choice", choice_text), ("Fallback", fallback_text)):
        branch = etree.SubElement(alternate, f"{{{mc}}}{label}")
        box = OxmlElement("w:txbxContent")
        p = OxmlElement("w:p")
        r = OxmlElement("w:r")
        t = OxmlElement("w:t")
        t.text = value
        r.append(t)
        p.append(r)
        box.append(p)
        branch.append(box)
    paragraph._p.append(alternate)


@pytest.mark.parametrize("branch", ["choice", "fallback"])
def test_textbox_marker_has_explicit_error_and_repair_hint(branch):
    document = _base_document()
    paragraph = document.add_paragraph("宿主文字")
    _add_textbox(
        paragraph,
        "{{結果}}" if branch == "choice" else "一般文字",
        "{{結果}}" if branch == "fallback" else "一般文字",
    )
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "MARKER_IN_TEXT_BOX"
    assert "請把標記移到一般段落或表格" in str(error.value)
    assert str(error.value.location) == "主文件 段落 3：{{結果}}"


def test_textbox_and_fallback_text_do_not_join_host_marker():
    document = _base_document()
    paragraph = document.add_paragraph("{{結")
    _add_textbox(paragraph, "忽略文字", "果}}")
    paragraph.add_run("果}}")
    parsed = _parse(document)
    assert [f.name for f in parsed.fields].count("結果") == 1


@pytest.mark.parametrize("depth", [2, 3, 4])
def test_contiguous_nested_blocks_on_same_row(depth):
    document = _base_document()
    names = ["項次", "照片", "項次", "照片"][:depth]
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = " ".join("{{#" + n + "}}" for n in names)
    table.cell(0, 1).text = " ".join("{{/" + n + "}}" for n in reversed(names))
    if depth > 3:
        with pytest.raises(TemplateSyntaxError) as error:
            _parse(document)
        assert error.value.code == "BLOCK_NESTING_TOO_DEEP"
    else:
        parsed = _parse(document)
        assert len(parsed.blocks) == 2 * depth


def test_crossed_nested_blocks_are_rejected():
    document = _base_document()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#項次}}{{#照片}}{{/項次}}{{/照片}}"
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "UNMATCHED_BLOCK"


@pytest.mark.parametrize(
    "case",
    [
        "start_cell",
        "end_cell",
        "prefix",
        "suffix",
        "cross_row",
        "cross_table",
        "start_paragraph",
        "end_paragraph",
    ],
)
def test_row_boundary_failures_report_complete_location(case):
    document = _base_document()
    table = document.add_table(rows=2, cols=3)
    opening, closing = table.cell(0, 0), table.cell(0, 2)
    if case == "start_cell":
        opening = table.cell(0, 1)
    if case == "end_cell":
        closing = table.cell(0, 1)
    if case == "cross_row":
        closing = table.cell(1, 2)
    if case == "cross_table":
        closing = document.add_table(rows=1, cols=1).cell(0, 0)
    opening.text = ("前文" if case == "prefix" else "") + "{{#項次}}"
    closing.text = "{{/項次}}" + ("後文" if case == "suffix" else "")
    if case == "start_paragraph":
        opening.text = "前段"
        opening.add_paragraph("{{#項次}}")
    if case == "end_paragraph":
        closing.add_paragraph("後段")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "BLOCK_MUST_WRAP_ONE_ROW"
    assert str(error.value.location) == (
        "主文件 表 1 第 1 列："
        + ("前文" if case == "prefix" else "")
        + "{{#項次}}"
    )


@pytest.mark.parametrize("label", ["header", "footer"])
@pytest.mark.parametrize("in_table", [False, True])
def test_header_footer_error_has_full_location(label, in_table):
    from docx.shared import Inches

    document = _base_document()
    container = getattr(document.sections[0], label)
    if in_table:
        table = container.add_table(rows=1, cols=1, width=Inches(4))
        table.cell(0, 0).text = "附近{{未知}}"
    else:
        container.paragraphs[0].text = "附近{{未知}}"
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    section = "頁首" if label == "header" else "頁尾"
    place = "表 1 第 1 列" if in_table else "段落 1"
    assert (
        str(error.value.location) == f"{section} 1 {place}：附近{{{{未知}}}}"
    )


@pytest.mark.parametrize("tag", ["del", "moveFrom", "moveTo", "ins"])
@pytest.mark.parametrize("block_level", [False, True])
def test_all_revision_markers_are_rejected(tag, block_level):
    document = _base_document()
    paragraph = document.add_paragraph("{{結果}}")
    revision = OxmlElement(f"w:{tag}")
    if tag == "del":
        paragraph._p.find(".//" + qn("w:t")).tag = qn("w:delText")
    if block_level:
        parent = paragraph._p.getparent()
        index = parent.index(paragraph._p)
        revision.append(paragraph._p)
        parent.insert(index, revision)
    else:
        revision.append(paragraph._p[0])
        paragraph._p.append(revision)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "UNSUPPORTED_BOUNDARY"
    assert str(error.value.location) == "主文件 段落 3：{{結果}}"


def test_whitespace_before_block_prefix_is_not_a_field():
    document = _base_document()
    table = document.add_table(rows=1, cols=1)
    table.cell(0, 0).text = "{{ #項次}} {{ /項次}}"
    parsed = _parse(document)
    assert len(parsed.blocks) == 2
    assert len(parsed.fields) == 2


def test_missing_field_location_is_document_wide():
    document = Document()
    document.add_paragraph("{{工程名稱}}")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert str(error.value.location) == "主文件：文件編號"


@pytest.mark.parametrize("failure", [KeyError, RecursionError])
def test_traversal_failures_become_invalid_package(monkeypatch, failure):
    import app.report_template_syntax as syntax

    def broken(document):
        raise failure("unsafe internal detail")

    monkeypatch.setattr(syntax, "_iter_document_paragraphs", broken)
    with pytest.raises(ValueError) as error:
        _parse(_base_document())
    assert type(error.value).__name__ == "TemplatePackageError"
    assert getattr(error.value, "code", None) == "INVALID_DOCX_PACKAGE"


@pytest.mark.parametrize(
    "relationship", ["hyperlink", "image", "oleObject", "attachedTemplate"]
)
def test_external_relationship_policy(relationship):
    document = _base_document()
    document.part.relate_to(
        "https://example.invalid/resource",
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
        + relationship,
        is_external=True,
    )
    if relationship == "hyperlink":
        assert len(_parse(document).fields) == 2
    else:
        with pytest.raises(ValueError) as error:
            _parse(document)
        assert type(error.value).__name__ == "TemplatePackageError"
        assert getattr(error.value, "code", None) == (
            "TEMPLATE_EXTERNAL_RELATIONSHIP"
        )


@pytest.mark.parametrize(
    ("case", "code"),
    [
        ("entries", "TEMPLATE_PACKAGE_TOO_COMPLEX"),
        ("expanded", "TEMPLATE_PACKAGE_TOO_LARGE"),
        ("ratio", "TEMPLATE_PACKAGE_COMPRESSION_RATIO"),
        ("path", "TEMPLATE_PACKAGE_PATH"),
        ("doctype", "TEMPLATE_INVALID_RELATIONSHIPS"),
        ("invalid", "INVALID_DOCX_PACKAGE"),
        ("size", "TEMPLATE_TOO_LARGE"),
    ],
)
def test_package_failures_keep_distinct_codes(monkeypatch, case, code):
    import app.report_template_syntax as syntax

    raw = _docx_bytes(_base_document())
    if case == "entries":
        monkeypatch.setattr(syntax, "MAX_ZIP_ENTRIES", 1)
    elif case == "expanded":
        monkeypatch.setattr(syntax, "MAX_UNCOMPRESSED_BYTES", 1)
    elif case == "ratio":
        monkeypatch.setattr(syntax, "MAX_COMPRESSION_RATIO", 1)
    elif case in {"path", "doctype"}:
        stream = BytesIO()
        with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
            if case == "path":
                archive.writestr("../bad", "bad")
            else:
                archive.writestr("bad.rels", "<!DOCTYPE a><a/>")
        raw = stream.getvalue()
    elif case == "invalid":
        raw = b"not zip"
    with pytest.raises(TemplatePackageError) as error:
        parse_template(
            raw,
            allowed_fields=_FIELDS,
            max_bytes=1 if case == "size" else len(raw),
        )
    assert error.value.code == code


@pytest.mark.parametrize(
    "code",
    [
        "MARKER_IN_TEXT_BOX",
        "UNSUPPORTED_BOUNDARY",
        "UNKNOWN_BLOCK",
        "BLOCK_NESTING_TOO_DEEP",
        "UNMATCHED_BLOCK",
        "UNKNOWN_FIELD",
        "ITEM_FIELD_IN_HEADER",
        "CONTINUOUS_SECTION_ON_ITEM_PAGE",
        "ITEM_PAGE_MISMATCH",
        "FIELD_NOT_AVAILABLE",
        "PHOTO_FIELD_OUTSIDE_BLOCK",
        "POINT_FIELD_OUTSIDE_BLOCK",
        "MALFORMED_MARKER",
        "MISSING_REQUIRED_FIELD",
        "BLOCK_MUST_WRAP_ONE_ROW",
        "UNSUPPORTED_TABLE_STRUCTURE",
    ],
)
def test_every_syntax_error_has_actionable_hint(code):
    from app.report_template_syntax import TemplateLocation

    error = TemplateSyntaxError(
        code, TemplateLocation("主文件", None, None, 1, "附近文字")
    )
    assert error.hint and "請" in error.hint
    assert error.hint in str(error)


@pytest.mark.parametrize(
    "code",
    [
        "TEMPLATE_PACKAGE_TOO_COMPLEX",
        "TEMPLATE_PACKAGE_TOO_LARGE",
        "TEMPLATE_PACKAGE_COMPRESSION_RATIO",
        "TEMPLATE_PACKAGE_PATH",
        "TEMPLATE_INVALID_RELATIONSHIPS",
        "TEMPLATE_EXTERNAL_RELATIONSHIP",
        "TEMPLATE_UNSAFE_HYPERLINK",
        "INVALID_DOCX_PACKAGE",
        "TEMPLATE_TOO_LARGE",
    ],
)
def test_every_package_error_has_actionable_hint(code):
    error = TemplatePackageError(code)
    assert error.hint and "請" in error.hint
    assert error.hint in str(error)


@pytest.mark.parametrize(
    ("target", "allowed"),
    [
        ("https://example.invalid/", True),
        ("http://example.invalid/", True),
        ("mailto:demo@example.invalid", True),
        ("relative/document.docx", True),
        ("../document.docx", True),
        ("file:///etc/passwd", False),
        (r"\\host\share", False),
        ("javascript:alert(1)", False),
        ("ftp://example.invalid/file", False),
        ("//host/share", False),
    ],
)
def test_external_hyperlink_targets_use_safe_schemes(target, allowed):
    document = _base_document()
    document.part.relate_to(
        target,
        "http://schemas.openxmlformats.org/officeDocument/2006/"
        "relationships/hyperlink",
        is_external=True,
    )
    if allowed:
        assert len(_parse(document).fields) == 2
    else:
        with pytest.raises(TemplatePackageError) as error:
            _parse(document)
        assert error.value.code == "TEMPLATE_UNSAFE_HYPERLINK"
        assert "請" in error.value.hint


@pytest.mark.parametrize(
    "tag", ["sdt", "customXml", "ins", "del", "moveFrom", "moveTo"]
)
@pytest.mark.parametrize("level", ["row", "cell"])
@pytest.mark.parametrize("section", ["body", "header", "footer"])
def test_table_wrappers_cannot_hide_rows_or_cells(tag, level, section):
    from docx.shared import Inches

    document = _base_document()
    if section == "body":
        table = document.add_table(rows=1, cols=1)
    else:
        container = getattr(document.sections[0], section)
        table = container.add_table(rows=1, cols=1, width=Inches(4))
    table.cell(0, 0).text = "一般文字"
    element = table.rows[0]._tr if level == "row" else table.cell(0, 0)._tc
    parent = element.getparent()
    index = parent.index(element)
    wrapper = OxmlElement(f"w:{tag}")
    content = OxmlElement("w:sdtContent") if tag == "sdt" else wrapper
    if content is not wrapper:
        wrapper.append(content)
    content.append(element)
    parent.insert(index, wrapper)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "UNSUPPORTED_TABLE_STRUCTURE"
    assert "請" in error.value.hint
    assert error.value.location.table == 1


def test_traversal_programming_errors_propagate(monkeypatch):
    import app.report_template_syntax as syntax

    def broken(document):
        raise TypeError("programming defect")

    monkeypatch.setattr(syntax, "_iter_document_paragraphs", broken)
    with pytest.raises(TypeError, match="programming defect"):
        _parse(_base_document())


def test_traversal_package_failure_is_logged(monkeypatch, caplog):
    import app.report_template_syntax as syntax

    def broken(document):
        raise KeyError("missing package entry")

    monkeypatch.setattr(syntax, "_iter_document_paragraphs", broken)
    with pytest.raises(TemplatePackageError):
        _parse(_base_document())
    assert any(record.exc_info for record in caplog.records)


def test_all_problems_are_listed_with_place_and_suggestion():
    """RPT-R06：一份檔案有四個問題就一次列四個，不必來回上傳四次。"""
    document = Document()
    header = document.sections[0].header
    header.paragraphs[0].text = "案名：{{案名}}"
    document.add_paragraph("{{工程名稱}}")
    document.add_paragraph("日期：{{報告日}}")
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "{{#照片}}{{照片註記}}"
    table.cell(0, 1).text = "說明"
    with pytest.raises(TemplateSyntaxError) as error:
        parse_template(
            _docx_bytes(document),
            allowed_fields=_FIELDS | {"報告日期"},
            required_fields=_REQUIRED,
        )
    found = [
        (issue.code, issue.marker, str(issue.location), issue.suggestion)
        for issue in error.value.issues
    ]
    assert found == [
        (
            "UNKNOWN_FIELD",
            "{{報告日}}",
            "主文件 段落 2：日期：{{報告日}}",
            "{{報告日期}}",
        ),
        (
            "UNKNOWN_FIELD",
            "{{案名}}",
            "頁首 1 段落 1：案名：{{案名}}",
            "{{工程名稱}}",
        ),
        (
            "UNMATCHED_BLOCK",
            "{{#照片}}",
            "主文件 表 1 第 1 列：{{#照片}}{{照片註記}}",
            "{{/照片}}",
        ),
        (
            "MISSING_REQUIRED_FIELD",
            "{{文件編號}}",
            "主文件：文件編號",
            "{{文件編號}}",
        ),
    ]
    assert all("請" in issue.hint for issue in error.value.issues)
    # 第一個問題仍是原本單一錯誤的代碼與位置，既有呼叫端不受影響。
    assert error.value.code == "UNKNOWN_FIELD"
    assert str(error.value.location) == found[0][2]


def test_one_mistake_does_not_cascade_into_unrelated_problems():
    """交錯、認不得與殘缺各算一個，不把同一處錯誤重複列出。"""
    document = _base_document()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#項次}}{{#照片}}{{/項次}}{{/照片}}"
    document.add_paragraph("{{認不得}}")
    document.add_paragraph("前{{結果")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert [issue.code for issue in error.value.issues] == [
        "UNMATCHED_BLOCK",
        "UNKNOWN_FIELD",
        "MALFORMED_MARKER",
    ]


def test_structure_failure_keeps_problems_found_before_it():
    """表格結構讀不下去才提早停，之前找到的問題仍一起列出。"""
    document = _base_document()
    document.add_paragraph("{{未知欄位}}")
    row = document.add_table(rows=1, cols=1).rows[0]._tr
    wrapper = OxmlElement("w:sdt")
    content = OxmlElement("w:sdtContent")
    wrapper.append(content)
    row.addprevious(wrapper)
    content.append(row)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert [issue.code for issue in error.value.issues] == [
        "UNKNOWN_FIELD",
        "UNSUPPORTED_TABLE_STRUCTURE",
    ]


def test_issue_list_is_bounded():
    from app.report_template_syntax import MAX_TEMPLATE_ISSUES

    document = _base_document()
    for index in range(MAX_TEMPLATE_ISSUES + 20):
        document.add_paragraph(f"{{{{未知{index}}}}}")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert len(error.value.issues) == MAX_TEMPLATE_ISSUES


def test_unknown_field_without_a_close_name_does_not_guess():
    document = _base_document()
    document.add_paragraph("{{甲乙丙丁}}")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.issues[0].suggestion is None


_BLOCK_FIELDS = {"照片": "照片", "照片註記": "照片", "結果": "項次"}


def _placement_issues(document: DocumentObject) -> list[tuple]:
    try:
        parse_template(
            _docx_bytes(document),
            allowed_fields=_FIELDS | {"照片"},
            required_fields=_REQUIRED,
            placement=PlacementRules(_BLOCK_FIELDS),
        )
    except TemplateSyntaxError as error:
        return [
            (issue.code, issue.marker, issue.suggestion)
            for issue in error.issues
        ]
    return []


def test_fields_outside_their_block_are_listed():
    """放在區塊外，照片會讓每次產製都失敗，其他欄位則一律印成空白。"""
    document = _base_document()
    document.add_paragraph("照片：{{照片}} {{照片註記}}")
    document.add_paragraph("結果：{{結果}}")
    assert _placement_issues(document) == [
        (
            "PHOTO_FIELD_OUTSIDE_BLOCK",
            "{{照片}}",
            "{{#照片}}{{照片}}{{/照片}}",
        ),
        (
            "PHOTO_FIELD_OUTSIDE_BLOCK",
            "{{照片註記}}",
            "{{#照片}}{{照片註記}}{{/照片}}",
        ),
        (
            "POINT_FIELD_OUTSIDE_BLOCK",
            "{{結果}}",
            "{{#項次}}{{結果}}{{/項次}}",
        ),
    ]


@pytest.mark.parametrize(
    "cells",
    [
        ("{{#照片}}{{照片}}{{照片註記}}{{/照片}}",),
        ("{{#照片}}{{照片}}", "{{照片註記}}{{/照片}}"),
        ("{{#項次}}{{#照片}}{{照片}}", "{{結果}}{{/照片}}{{/項次}}"),
    ],
)
def test_fields_inside_their_block_pass(cells):
    document = _base_document()
    row = document.add_table(rows=1, cols=len(cells)).rows[0]
    for cell, text in zip(row.cells, cells, strict=True):
        cell.text = text
    assert _placement_issues(document) == []


def test_field_beside_a_block_in_the_same_cell_is_outside():
    """同一格裡區塊已經關閉，後面的照片仍算放在外面。"""
    document = _base_document()
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#照片}}{{照片註記}}{{/照片}}{{照片}}"
    assert [issue[:2] for issue in _placement_issues(document)] == [
        ("BLOCK_MUST_WRAP_ONE_ROW", "{{#照片}}"),
        ("PHOTO_FIELD_OUTSIDE_BLOCK", "{{照片}}"),
    ]


@pytest.mark.parametrize(
    ("text", "codes"),
    [
        ("{{#相片}}{{照片}}{{/相片}}", ["UNKNOWN_BLOCK", "UNKNOWN_BLOCK"]),
        ("{{照片}}{{/照片}}", ["UNMATCHED_BLOCK"]),
        ("{{#照片}}{{照片}}", ["UNMATCHED_BLOCK"]),
    ],
)
def test_broken_block_is_not_reported_again_as_misplaced(text, codes):
    document = _base_document()
    document.add_table(rows=1, cols=1).cell(0, 0).text = text
    assert [issue[0] for issue in _placement_issues(document)] == codes


def test_location_excerpt_never_cuts_through_a_marker():
    from app.report_template_syntax import excerpt_text

    # 短文字原樣保留，不加省略號。
    assert excerpt_text("  {{照片}}  ", 80) == "{{照片}}"
    # 截點落在標記中間時整個標記往後挪，並以省略號表示。
    text = "照片" + "甲" * 10 + "{{照片註記}}後面"
    for limit in range(13, 20):
        shown = excerpt_text(text, limit)
        assert shown.endswith("…")
        body = shown.removesuffix("…")
        assert body.count("{{") == body.count("}}")
        assert not body.endswith(("{", "}")) or body.endswith("}}")
    assert excerpt_text(text, 17) == "照片" + "甲" * 10 + "…"
    # 截點剛好在標記之後，標記完整保留。
    assert excerpt_text(text, 20) == "照片" + "甲" * 10 + "{{照片註記}}…"
    # 尾端是殘缺的 {{ 也不留。
    assert excerpt_text("甲乙丙{{未收尾的標記名稱", 6) == "甲乙丙…"


def test_long_paragraph_location_keeps_whole_markers():
    document = _base_document()
    paragraph = "說明" * 33 + "{{工程名稱}}"
    document.add_paragraph(paragraph + "{{不存在的欄位}}")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    shown = str(error.value.location)
    assert shown.endswith("…")
    assert shown.count("{{") == shown.count("}}")


def test_location_excerpt_keeps_text_when_a_brace_is_missing():
    from app.report_template_syntax import excerpt_text

    # 漏打一個大括號的長段落：不能因為開頭的 {{ 沒收尾就截成空白。
    text = "{{業主} 本工程" + "說明" * 40
    shown = excerpt_text(text, 80)
    assert shown.startswith("{{業主} 本工程")
    assert len(shown) == 81 and shown.endswith("…")
    # 開頭就是長標記：同樣保留原截點，不留空白。
    assert excerpt_text("{{" + "甲" * 100 + "}}", 10) == "{{" + "甲" * 8 + "…"


def test_malformed_paragraph_location_is_not_blank():
    document = _base_document()
    document.add_paragraph("{{業主} 本工程" + "說明" * 40)
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    shown = str(error.value.location)
    assert "本工程" in shown and shown.endswith("…")


def test_malformed_textbox_location_is_not_blank():
    document = _base_document()
    paragraph = document.add_paragraph("宿主文字")
    text = "{{業主} 本工程" + "說明" * 40 + "{{結果}}"
    _add_textbox(paragraph, text, "一般文字")
    with pytest.raises(TemplateSyntaxError) as error:
        _parse(document)
    assert error.value.code == "MARKER_IN_TEXT_BOX"
    shown = str(error.value.location)
    assert "本工程" in shown and shown.endswith("…")
