"""RPT-AC06：合成 DOCX 標記驗證與錯誤位置。"""

import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from docx import Document
from docx.document import Document as DocumentObject
from docx.oxml import OxmlElement

from app.report_template_syntax import TemplateSyntaxError, parse_template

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
    assert [block.name for block in parsed.blocks] == ["項次", "項次"]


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
        ("{{工程名稱}} {{工程名稱}}", "DUPLICATE_FIELD"),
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
    assert "主文件" in str(error.value)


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
    assert parsed.blocks[0].location.section.startswith("頁首")
    assert parsed.blocks[0].location.table == 1
    assert parsed.blocks[0].location.row == 1


def test_nested_table_block_location_uses_inner_table_row():
    document = _base_document()
    outer = document.add_table(rows=1, cols=1)
    inner = outer.cell(0, 0).add_table(rows=1, cols=2)
    inner.cell(0, 0).text = "{{#項次}}"
    inner.cell(0, 1).text = "{{/項次}}"
    parsed = _parse(document)
    assert parsed.blocks[0].location.table == 2
    assert parsed.blocks[0].location.row == 1


def test_missing_required_field_and_excessive_nesting_fail():
    document = Document()
    document.add_paragraph("{{工程名稱}}")
    with pytest.raises(TemplateSyntaxError) as missing:
        _parse(document)
    assert missing.value.code == "MISSING_REQUIRED_FIELD"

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
