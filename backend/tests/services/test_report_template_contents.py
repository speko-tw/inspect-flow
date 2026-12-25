"""RPT-R06、RPT-AC34：樣板只收得進版面需要的內容，其餘說明怎麼移除。"""

from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from docx import Document

from app.report_template_syntax import TemplatePackageError
from app.services.report_docx import ReportRenderError, render_report_docx
from app.services.report_docx_template import build_mvp_template
from app.services.report_template_example import build_example_template
from app.services.report_template_preview import (
    _sample_model,
    _sample_photos,
    render_template_preview,
)
from app.services.report_templates import (
    FIELD_CATALOG,
    ReportTemplateError,
    check_template,
)

_FIXTURES = Path(__file__).parents[1] / "fixtures/report_templates"
_OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/"
_RELATIONS = _OFFICE + "relationships/"
_MICROSOFT = "http://schemas.microsoft.com/office/"
_DOCUMENT_RELS = "word/_rels/document.xml.rels"
_XML = b'<?xml version="1.0"?><x/>'


def _base() -> bytes:
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def _with_part(
    relation: str,
    content_type: str,
    *,
    name: str = "word/extra/part1.bin",
    content: bytes = _XML,
    rels: str = _DOCUMENT_RELS,
    body: str = "",
    base: bytes | None = None,
) -> bytes:
    """在正常的 Word 裡多放一個檔案，並可在內文加上一段標記。"""
    relationship = (
        f'<Relationship Id="rIdExtra" Type="{relation}" Target="/{name}"/>'
    )
    output = BytesIO()
    with (
        ZipFile(BytesIO(base or _base())) as source,
        ZipFile(output, "w") as target,
    ):
        for entry in source.namelist():
            data = source.read(entry)
            if entry == "[Content_Types].xml":
                data = data.replace(
                    b"</Types>",
                    f'<Override PartName="/{name}" '
                    f'ContentType="{content_type}"/></Types>'.encode(),
                )
            elif entry == rels:
                data = data.replace(
                    b"</Relationships>",
                    f"{relationship}</Relationships>".encode(),
                )
            elif entry == "word/document.xml" and body:
                data = data.replace(b"<w:sectPr", f"{body}<w:sectPr".encode())
            target.writestr(entry, data)
        if rels not in source.namelist():
            target.writestr(
                rels,
                '<Relationships xmlns="http://schemas.openxmlformats.org/'
                f'package/2006/relationships">{relationship}'
                "</Relationships>",
            )
        target.writestr(name, content)
    return output.getvalue()


def _refused(content: bytes) -> TemplatePackageError:
    with pytest.raises(TemplatePackageError) as error:
        check_template(content)
    return error.value


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(_base, id="python-docx"),
        pytest.param(build_mvp_template, id="builtin"),
        pytest.param(build_example_template, id="example"),
        pytest.param(
            (_FIXTURES / "libreoffice-page-break.docx").read_bytes,
            id="libreoffice",
        ),
    ],
)
def test_ordinary_documents_are_accepted(content):
    check_template(content())


@pytest.mark.parametrize(
    ("relation", "content_type", "name"),
    [
        # 公司的敏感度標籤、曾開過的增益集面板，常常留在一般 Word 檔裡。
        (
            _MICROSOFT + "2020/02/relationships/classificationlabels",
            "application/vnd.ms-office.classificationlabels+xml",
            "docMetadata/LabelInfo.xml",
        ),
        (
            _MICROSOFT + "2011/relationships/webextensiontaskpanes",
            "application/vnd.ms-office.webextensiontaskpanes+xml",
            "word/webextensions/taskpanes.xml",
        ),
        (
            _RELATIONS + "custom-properties",
            "application/vnd.openxmlformats-officedocument."
            "custom-properties+xml",
            "docProps/custom.xml",
        ),
    ],
)
def test_common_leftovers_of_office_are_accepted(relation, content_type, name):
    check_template(
        _with_part(relation, content_type, name=name, rels="_rels/.rels")
    )


@pytest.mark.parametrize(
    ("relation", "content_type", "content"),
    [
        (
            _RELATIONS + "comments",
            "application/vnd.openxmlformats-officedocument."
            "wordprocessingml.comments+xml",
            _XML,
        ),
        (
            _MICROSOFT + "2011/relationships/people",
            "application/vnd.openxmlformats-officedocument."
            "wordprocessingml.people+xml",
            _XML,
        ),
        (_RELATIONS + "customXml", "application/inkml+xml", _XML),
        (_RELATIONS + "image", "image/svg+xml", b"<svg/>"),
        (
            _MICROSOFT + "2007/relationships/hdphoto",
            "image/vnd.ms-photo",
            b"photo",
        ),
        (
            _RELATIONS + "chart",
            "application/vnd.openxmlformats-officedocument."
            "drawingml.chart+xml",
            _XML,
        ),
        (
            _RELATIONS + "diagramData",
            "application/vnd.openxmlformats-officedocument."
            "drawingml.diagramData+xml",
            _XML,
        ),
    ],
)
def test_drawings_comments_and_charts_are_accepted(
    relation, content_type, content
):
    """圖示、圖片效果、圖表、流程圖、註解都是一般範本會有的內容。"""
    check_template(_with_part(relation, content_type, content=content))


def test_embedded_fonts_and_chart_data_are_accepted():
    """「將字型內嵌於檔案」與圖表自己的數據表，不算另外夾帶檔案。"""
    font = _with_part(
        _RELATIONS + "font",
        "application/vnd.openxmlformats-officedocument.obfuscatedFont",
        name="word/fonts/font1.odttf",
        content=b"font",
        rels="word/_rels/fontTable.xml.rels",
    )
    check_template(font)
    chart = _with_part(
        _RELATIONS + "chart",
        "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        name="word/charts/chart1.xml",
    )
    workbook = (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    check_template(
        _with_part(
            _RELATIONS + "package",
            workbook,
            name="word/embeddings/data1.xlsx",
            content=b"workbook",
            rels="word/charts/_rels/chart1.xml.rels",
            base=chart,
        )
    )
    # 直接插在內文的 Excel 物件不是圖表數據。
    inserted = _with_part(
        _RELATIONS + "package", workbook, content=b"workbook"
    )
    assert _refused(inserted).code == "TEMPLATE_EMBEDDED_FILE"


@pytest.mark.parametrize(
    ("relation", "content_type", "code"),
    [
        (_RELATIONS + "aFChunk", "text/html", "TEMPLATE_EMBEDDED_FILE"),
        (
            _RELATIONS + "oleObject",
            "application/vnd.openxmlformats-officedocument.oleObject",
            "TEMPLATE_EMBEDDED_FILE",
        ),
        (
            _RELATIONS + "control",
            "application/vnd.ms-office.activeX+xml",
            "TEMPLATE_EMBEDDED_FILE",
        ),
        (_RELATIONS + "video", "video/mp4", "TEMPLATE_EMBEDDED_FILE"),
        (
            _MICROSOFT + "2006/relationships/vbaProject",
            "application/vnd.ms-office.vbaProject",
            "TEMPLATE_HAS_MACRO",
        ),
        (
            "http://example.test/relationships/unknown",
            "application/xml",
            "TEMPLATE_UNSUPPORTED_CONTENT",
        ),
        # 名稱是圖片、內容卻不是：以宣告的內容類型為準。
        (_RELATIONS + "image", "text/html", "TEMPLATE_UNSUPPORTED_CONTENT"),
        (
            _RELATIONS + "customXml",
            "application/xhtml+xml",
            "TEMPLATE_UNSUPPORTED_CONTENT",
        ),
    ],
)
def test_other_embedded_contents_are_refused_with_a_way_out(
    relation, content_type, code
):
    error = _refused(_with_part(relation, content_type))
    assert error.code == code
    assert "請" in error.hint and "Word" in error.hint


def test_macro_enabled_document_renamed_to_docx_is_explained():
    """把 .docm 改副檔名上傳：說明是巨集，並告訴使用者怎麼另存。"""
    output = BytesIO()
    with ZipFile(BytesIO(_base())) as source, ZipFile(output, "w") as target:
        for entry in source.namelist():
            data = source.read(entry)
            if entry == "[Content_Types].xml":
                data = data.replace(
                    b"application/vnd.openxmlformats-officedocument."
                    b"wordprocessingml.document.main+xml",
                    b"application/vnd.ms-word.document.macroEnabled.main+xml",
                )
            target.writestr(entry, data)
    error = _refused(output.getvalue())
    assert error.code == "TEMPLATE_HAS_MACRO"
    assert "Word 文件 (*.docx)" in error.hint


@pytest.mark.parametrize("place", ["word/document.xml", "word/footnotes.xml"])
def test_references_to_other_files_in_the_text_are_refused(place):
    """關聯看起來正常，內文卻要求併入其他檔案，也不接受。"""
    namespace = f'xmlns:r="{_OFFICE}relationships"'
    marker = f'<w:altChunk {namespace} r:id="rIdExtra"/>'
    if place == "word/document.xml":
        content = _with_part(_RELATIONS + "image", "image/png", body=marker)
    else:
        content = _with_part(
            _RELATIONS + "footnotes",
            "application/vnd.openxmlformats-officedocument."
            "wordprocessingml.footnotes+xml",
            name=place,
            content=(
                '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/'
                f'wordprocessingml/2006/main">{marker}</w:footnotes>'
            ).encode(),
        )
    assert _refused(content).code == "TEMPLATE_EMBEDDED_FILE"


def test_parts_are_found_the_way_other_programs_find_them():
    """檔名可以寫成編碼；兩種讀法找到的檔案都要合格，找不到就退回。"""
    relation = _RELATIONS + "footnotes"
    footnotes = (
        "application/vnd.openxmlformats-officedocument."
        "wordprocessingml.footnotes+xml"
    )
    encoded = "word/note%41.xml"
    check_template(_with_part(relation, footnotes, name=encoded))
    # 宣告成別的類型就不會被當成 XML 檢查，不能因為檔名特別而放行。
    disguised = _with_part(relation, "image/png", name=encoded)
    assert _refused(disguised).code == "TEMPLATE_UNSUPPORTED_CONTENT"
    beside = BytesIO(disguised)
    with ZipFile(beside, "a") as archive:
        archive.writestr("word/noteA.xml", _XML)
    assert _refused(beside.getvalue()).code == "TEMPLATE_UNSUPPORTED_CONTENT"
    complete = _with_part(relation, footnotes)
    output = BytesIO()
    with ZipFile(BytesIO(complete)) as source, ZipFile(output, "w") as target:
        for entry in source.namelist():
            if entry != "word/extra/part1.bin":
                target.writestr(entry, source.read(entry))
    assert _refused(output.getvalue()).code == "INVALID_DOCX_PACKAGE"


def test_repeated_or_unreadable_parts_are_refused():
    """同名檔案有兩份或 XML 讀不下去時，無法確認內容，一律退回。"""
    repeated = BytesIO(_base())
    with ZipFile(repeated, "a") as archive:
        archive.writestr("WORD/document.xml", _XML)
    assert _refused(repeated.getvalue()).code == "INVALID_DOCX_PACKAGE"
    broken = _with_part(
        _RELATIONS + "comments",
        "application/vnd.openxmlformats-officedocument."
        "wordprocessingml.comments+xml",
        content=b"<w:comments",
    )
    assert _refused(broken).code == "INVALID_DOCX_PACKAGE"


def test_stored_templates_are_checked_again_before_use():
    """這項檢查上線前存入的樣板：試印說明原因，產製不輸出檔案。"""
    from app.db.clock import utc_now

    content = _with_part(_RELATIONS + "aFChunk", "text/html")
    with pytest.raises(ReportTemplateError) as preview:
        render_template_preview(content)
    assert preview.value.code == "TEMPLATE_EMBEDDED_FILE"

    mapping = {
        "schema": "report-template-mapping-v1",
        "fields": [
            {"name": name, "source_path": FIELD_CATALOG[name][1]}
            for name in ("工程名稱", "文件編號")
        ],
    }
    with pytest.raises(ReportRenderError) as render:
        render_report_docx(
            _sample_model(mapping, utc_now()),
            photo_bytes=_sample_photos(),
            template_docx=content,
            preview=False,
        )
    assert render.value.code == "INVALID_TEMPLATE"


def test_office_addin_panes_do_not_reach_the_delivered_file():
    """樣板留下的增益集面板不影響使用，但不帶進交給業主的檔案。"""
    content = _with_part(
        _MICROSOFT + "2011/relationships/webextensiontaskpanes",
        "application/vnd.ms-office.webextensiontaskpanes+xml",
        name="word/webextensions/taskpanes.xml",
        rels="_rels/.rels",
    )
    with ZipFile(BytesIO(render_template_preview(content))) as archive:
        assert not [n for n in archive.namelist() if "webextension" in n]
