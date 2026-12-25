"""RPT-R06、RPT-AC34：樣板裡的 Word 欄位只收版面會用到的種類。

不在清單內的欄位一律退回，所以測試用虛構的欄位名稱代表「其他欄位」。
"""

from collections.abc import Callable
from io import BytesIO
from xml.sax.saxutils import escape, quoteattr

import pytest
from docx import Document
from docx.oxml import parse_xml

from app.report_template_syntax import TemplatePackageError
from app.services.report_docx import ReportRenderError, render_report_docx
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
from tests.services.test_report_template_contents import _with_part

_WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_NAMESPACES = (
    f'xmlns:w="{_WORD}" '
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
)
_CONTENT = "application/vnd.openxmlformats-officedocument.wordprocessingml."
_RELATIONS = (
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
)
_OTHER = 'DEMOSOURCE "示範"'


def _char(kind: str) -> str:
    return f'<w:r><w:fldChar w:fldCharType="{kind}"/></w:r>'


def _code(text: str, tag: str = "instrText") -> str:
    return f'<w:r><w:{tag} xml:space="preserve">{escape(text)}</w:{tag}></w:r>'


def _field(*code: str, result: str = "<w:r><w:t>結果</w:t></w:r>") -> str:
    """一個完整欄位；``code`` 是已經組好的指令片段。"""
    return (
        _char("begin")
        + "".join(code)
        + _char("separate")
        + result
        + _char("end")
    )


def _simple(text: str) -> str:
    return (
        f"<w:fldSimple w:instr={quoteattr(text)}>"
        "<w:r><w:t>結果</w:t></w:r></w:fldSimple>"
    )


def _paragraph(content: str) -> str:
    return f"<w:p {_NAMESPACES}>{content}</w:p>"


def _text_box(content: str) -> str:
    return (
        "<w:r><w:pict><w:txbxContent>"
        f"<w:p>{content}</w:p></w:txbxContent></w:pict></w:r>"
    )


def _document(content: str) -> bytes:
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    document.element.body.insert(1, parse_xml(_paragraph(content)))
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def _refused(content: bytes) -> TemplatePackageError:
    with pytest.raises(TemplatePackageError) as error:
        check_template(content)
    return error.value


@pytest.mark.parametrize("write", [_simple, lambda code: _field(_code(code))])
@pytest.mark.parametrize(
    "code",
    [
        " PAGE ",
        "page \\* MERGEFORMAT",
        "SECTIONPAGES",
        'DATE\\@"yyyy/M/d"',
        ' TOC \\o "1-3" \\h \\z \\u ',
        "REF _Ref1 \\h",
        "DOCPROPERTY Title",
        "=SUM(ABOVE)",
        "FORMCHECKBOX",
        "BIBLIOGRAPHY",
        'HYPERLINK "https://example.test/a" \\o "說明"',
        'HYPERLINK "mailto:demo@example.test"',
        'HYPERLINK \\l "_Toc1"',
        "",
    ],
)
def test_fields_of_ordinary_layouts_are_accepted(
    write: Callable[[str], str], code: str
):
    check_template(_document(write(code)))


def test_fields_inside_other_fields_are_accepted():
    """目錄的每一行都是「超連結包著頁碼」；頁碼也常放進條件或算式。"""
    page = _field(_code(" PAGE "))
    entry = _field(
        _code(' HYPERLINK \\l "_Toc1" '),
        result=_field(_code(" PAGEREF _Toc1 \\h ")),
    )
    for content in (
        _field(_code(' TOC \\o "1-3" '), result=entry + entry),
        _field(_code(" IF "), page, _code(' = 1 "首頁" "內頁" ')),
        _field(_code(" ="), page, _code(" - 1 ")),
        # 文字方塊有自己的欄位，和外面那個互不影響。
        _field(_code(" PAGE "), result=_text_box(page)),
    ):
        check_template(_document(content))


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(_field(_code(_OTHER)), id="complex"),
        pytest.param(_simple(_OTHER), id="simple"),
        pytest.param(_field(_code(f"\t\n {_OTHER.lower()}")), id="spacing"),
        pytest.param(
            _field(_code("DEMO"), _code("SOU"), _code('RCE "示範"')),
            id="split",
        ),
        # Word 也會把指令區裡的一般文字當成指令。
        pytest.param(_field(_code(_OTHER, "t")), id="plain-text"),
        pytest.param(_char("begin") + _code(_OTHER) + _char("end"), id="bare"),
        pytest.param(
            _field(_code(' IF 1 = 1 "'), _field(_code(_OTHER)), _code('"')),
            id="nested",
        ),
        pytest.param(
            _field(_code(" PAGE "), result=_field(_code(_OTHER))),
            id="in-result",
        ),
        pytest.param(
            _field(_code(" PAGE "), result=_simple(_OTHER)),
            id="simple-in-result",
        ),
        # 種類由另一個欄位算出來，檢查時無法得知。
        pytest.param(
            _field(_field(_code(' QUOTE "DEMO" ')), _code("SOURCE")),
            id="computed",
        ),
        pytest.param(
            _field(_code("PAGE"), _field(_code(" PAGE "))),
            id="partly-computed",
        ),
        pytest.param(_text_box(_field(_code(_OTHER))), id="text-box"),
        pytest.param(
            _field(_code(" PAGE "), _text_box(_field(_code(_OTHER)))),
            id="text-box-in-field",
        ),
    ],
)
def test_other_fields_are_refused_however_they_are_written(content):
    error = _refused(_document(content))
    assert error.code == "TEMPLATE_LINKED_FIELD"
    assert error.hint == (
        "樣板裡有會連到其他程式或檔案的欄位，請在 Word 刪除或改成一般文字。"
    )


@pytest.mark.parametrize(
    "content",
    [
        # 接受或拒絕修訂後，會變成另一個欄位。
        pytest.param(
            _field(
                f"<w:del>{_code(' PAGE ', 'delInstrText')}</w:del>",
                f"<w:ins>{_code(_OTHER)}</w:ins>",
            ),
            id="revision",
        ),
        # 新舊版 Word 各讀其中一份。
        pytest.param(
            _field(
                "<mc:AlternateContent><mc:Choice Requires='w14'>"
                f"{_code(' PAGE ')}</mc:Choice><mc:Fallback>"
                f"{_code(_OTHER)}</mc:Fallback></mc:AlternateContent>"
            ),
            id="alternate",
        ),
        # 文字方塊的內容不屬於外面的欄位。
        pytest.param(
            _field(_text_box(_code(" PAGE ")), _code(_OTHER)),
            id="text-box-code",
        ),
        pytest.param(_char("begin") + _code(" PAGE "), id="never-closed"),
        pytest.param(_code(" PAGE "), id="never-opened"),
        pytest.param(_char("separate"), id="separate-only"),
        pytest.param(_char("end"), id="end-only"),
        pytest.param(_char("unknown"), id="unknown-mark"),
    ],
)
def test_fields_that_programs_may_read_differently_are_refused(content):
    """拆開或殘缺的欄位，不同程式會讀成不同種類，一律退回。"""
    assert _refused(_document(content)).code == "TEMPLATE_LINKED_FIELD"


@pytest.mark.parametrize("outer", ["instrText", "t"])
@pytest.mark.parametrize("inner", ["instrText", "t"])
def test_text_that_contains_other_elements_is_refused(outer, inner):
    """文字裡不會再有其他元素；出現時讀不準欄位種類，一律退回。"""
    nested = (
        f'<w:r><w:{outer} xml:space="preserve">{_OTHER}'
        f"<w:{inner}> PAGE </w:{inner}></w:{outer}></w:r>"
    )
    error = _refused(_document(_field(nested)))
    assert error.code == "TEMPLATE_LINKED_FIELD"


def test_simple_field_without_a_code_is_refused():
    assert (
        _refused(_document("<w:fldSimple/>")).code == "TEMPLATE_LINKED_FIELD"
    )


def test_fully_inserted_or_deleted_field_is_judged_as_one_field():
    whole = f"<w:ins>{_field(_code(' PAGE '))}</w:ins>"
    check_template(_document(whole))
    removed = _field(_code(_OTHER, "delInstrText"))
    error = _refused(_document(f"<w:del>{removed}</w:del>"))
    assert error.code == "TEMPLATE_LINKED_FIELD"


@pytest.mark.parametrize("part", ["header", "footer"])
def test_headers_and_footers_are_checked(part):
    def build(code: str) -> bytes:
        document = Document()
        document.add_paragraph("{{工程名稱}} {{文件編號}}")
        section = getattr(document.sections[0], part)
        section._element.append(parse_xml(_paragraph(_field(_code(code)))))
        output = BytesIO()
        document.save(output)
        return output.getvalue()

    check_template(build(" PAGE "))
    assert _refused(build(_OTHER)).code == "TEMPLATE_LINKED_FIELD"


@pytest.mark.parametrize("kind", ["footnotes", "endnotes", "comments"])
def test_notes_and_comments_are_checked_one_by_one(kind):
    def build(*notes: str) -> bytes:
        items = "".join(
            f'<w:{kind[:-1]} w:id="{index}"><w:p>{note}</w:p></w:{kind[:-1]}>'
            for index, note in enumerate(notes, 1)
        )
        return _with_part(
            _RELATIONS + kind,
            f"{_CONTENT}{kind}+xml",
            name=f"word/{kind}.xml",
            content=(f"<w:{kind} {_NAMESPACES}>{items}</w:{kind}>").encode(),
        )

    page = _field(_code(" PAGE "))
    check_template(build(page, page))
    other = _field(_code(_OTHER))
    assert _refused(build(page, other)).code == "TEMPLATE_LINKED_FIELD"
    # 欄位不能從一則註腳延伸到下一則。
    split = build(_char("begin") + _code(" PAGE "), _code(_OTHER) + page)
    assert _refused(split).code == "TEMPLATE_LINKED_FIELD"


@pytest.mark.parametrize(
    "target",
    [
        '"file:///demo/a.docx"',
        '" file:///demo/a.docx"',
        "“file:///demo/a.docx”",
        '"\\\\\\\\demo\\\\share"',
        '\\l "段落" "file:///demo/a.docx"',
        "file:///demo/a.docx",
    ],
)
def test_link_fields_follow_the_same_rule_as_ordinary_links(target):
    """用欄位寫的超連結，和「插入超連結」存出的規則相同。"""
    for write in (_simple, lambda code: _field(_code(code))):
        error = _refused(_document(write(f"HYPERLINK {target}")))
        assert error.code == "TEMPLATE_UNSAFE_HYPERLINK"


def test_link_field_with_a_computed_target_is_refused():
    computed = _field(
        _code(" HYPERLINK "), _field(_code(" DOCPROPERTY Title "))
    )
    assert _refused(_document(computed)).code == "TEMPLATE_UNSAFE_HYPERLINK"


def test_mail_merge_source_is_refused():
    """合併列印的主文件開啟時會去找資料來源，和欄位是同一類問題。"""
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    document.settings._element.append(
        parse_xml(f"<w:mailMerge {_NAMESPACES}/>")
    )
    output = BytesIO()
    document.save(output)
    assert _refused(output.getvalue()).code == "TEMPLATE_UNSUPPORTED_CONTENT"


@pytest.mark.parametrize("preview", [True, False])
def test_stored_templates_with_other_fields_are_not_printed(preview):
    """檢查上線前存入的樣板：試印說明原因，產製與核發都不輸出檔案。"""
    from app.db.clock import utc_now

    content = _document(_field(_code(_OTHER)))
    with pytest.raises(ReportTemplateError) as trial:
        render_template_preview(content)
    assert trial.value.code == "TEMPLATE_LINKED_FIELD"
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
            preview=preview,
        )
    assert render.value.code == "INVALID_TEMPLATE"
