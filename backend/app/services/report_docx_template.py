"""RPT-R07：建立通用且不含客戶資料的自主檢查 DOCX 樣板。"""

import hashlib
import zlib
from functools import lru_cache
from io import BytesIO
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from lxml.etree import XMLParser, XMLSyntaxError, fromstring, tostring

from app.services.report_layout import (
    CHECKLIST_HEADER_MIN_CM,
    CHECKLIST_ROW_MIN_CM,
    INFO_ROW_MIN_CM,
    INFO_WIDTHS_CM,
    PHOTO_WIDTHS_CM,
    POINT_WIDTHS_CM,
    configure_builtin_document,
    set_row_min_height,
    set_table_borders,
    set_table_widths,
)
from app.services.report_ooxml import append_ordered, normalize_xml_properties

BUILTIN_TEMPLATE_ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)
# 損壞、截斷或加密的 ZIP 會拋這些例外；正規化失敗一律視為
# 「不是內建樣板」，交給自訂樣板流程處理，不讓判定本身中斷產報告。
DOCX_PACKAGE_ERRORS = (
    BadZipFile,
    EOFError,
    OSError,
    RuntimeError,
    ValueError,
    zlib.error,
)


def canonicalize_docx_package(content: bytes) -> bytes:
    """穩定 DOCX ZIP metadata，供內建樣板以內容而非名稱識別。"""
    source = ZipFile(BytesIO(content))
    output = BytesIO()
    with source, ZipFile(output, "w", compression=ZIP_DEFLATED) as target:
        for entry in source.infolist():
            stable_entry = ZipInfo(
                entry.filename, date_time=BUILTIN_TEMPLATE_ZIP_TIMESTAMP
            )
            stable_entry.compress_type = entry.compress_type
            stable_entry.create_system = entry.create_system
            stable_entry.external_attr = entry.external_attr
            stable_entry.internal_attr = entry.internal_attr
            stable_entry.comment = entry.comment
            target.writestr(stable_entry, source.read(entry.filename))
    return output.getvalue()


def _template_fingerprint(content: bytes) -> str:
    """格式修正只重排屬性，不使已保存的同一內建樣板誤判為自訂。"""
    digest = hashlib.sha256()
    with ZipFile(BytesIO(content)) as package:
        for name in sorted(package.namelist()):
            raw = package.read(name)
            if name.endswith(".xml"):
                root = fromstring(
                    raw,
                    XMLParser(resolve_entities=False, no_network=True),
                )
                normalize_xml_properties(root)
                raw = tostring(root)
            for value in (name.encode(), raw):
                digest.update(len(value).to_bytes(8, "big"))
                digest.update(value)
    return digest.hexdigest()


@lru_cache(maxsize=1)
def builtin_template_sha256() -> str:
    """回傳內建樣板的完整內容摘要，忽略 ZIP metadata 與屬性先後。"""
    return _template_fingerprint(build_mvp_template())


def is_builtin_mvp_template(content: bytes) -> bool:
    """仍比較完整內容，不以檔名、識別屬性或標記集合冒充內建。"""
    try:
        return _template_fingerprint(content) == builtin_template_sha256()
    except (*DOCX_PACKAGE_ERRORS, XMLSyntaxError):
        return False


def build_mvp_template(
    *, cover: bool = False, application: bool = False, review: bool = False
) -> bytes:
    """提供必要兩頁與選配頁；簽名角色只在此樣板以靜態文字宣告。"""
    document = Document()
    document.core_properties.author = "InspectFlow"
    document.core_properties.comments = ""
    document.core_properties.title = "DEMO 自主檢查表"
    document.core_properties.identifier = "inspectflow:report-mvp:v2"
    configure_builtin_document(document)
    section = document.sections[0]

    header = section.header.paragraphs[0]
    header.text = "{{工程名稱}}\t{{文件編號}}　{{版次}}"
    section.footer.paragraphs[0].text = "第 {{頁碼}} 頁／共 {{總頁數}} 頁"
    if cover:
        document.add_paragraph("封面送審表", style="Title")
        document.add_paragraph("{{文件名稱}}")
        document.add_paragraph("{{專業別}}　{{種類}}")
        document.add_paragraph("{{會簽意見}}")
        document.add_page_break()
    if application:
        document.add_paragraph("查驗申請單", style="Title")
        document.add_paragraph("{{申請填表日期}}　{{承商}}　{{查驗類別}}")
        document.add_paragraph("{{規範圖號}}　{{自主查驗結果}}")
        document.add_paragraph("業主審核：{{業主審核欄}}")
        document.add_page_break()

    document.add_paragraph("自主檢查表", style="Title")
    info = document.add_table(rows=5, cols=4)
    set_table_widths(info, INFO_WIDTHS_CM)
    set_table_borders(info)
    info.cell(0, 0).text = "工程名稱"
    info.cell(0, 1).merge(info.cell(0, 3)).text = ""
    rows = (
        ("檢查表", "{{分項}}", "分項名稱", "{{任務名稱}}"),
        ("位置", "{{查核位置}}", "日期", "{{查核日期}}"),
        ("檢查人員", "{{檢查人員}}", "業務編號", "{{業務編號}}"),
        ("施工流程", "{{流程}}", "", ""),
    )
    for row, values in zip(info.rows[1:], rows, strict=True):
        for cell, value in zip(row.cells, values, strict=True):
            cell.text = value
    for row in info.rows:
        set_row_min_height(row, INFO_ROW_MIN_CM)

    document.add_paragraph("", style="Normal")
    table = document.add_table(rows=2, cols=7)
    set_table_widths(table, POINT_WIDTHS_CM)
    set_table_borders(table)
    headers = (
        "序號",
        "檢查項目",
        "檢查標準",
        "實測值",
        "結果",
        "備註",
        "照片編號",
    )
    for cell, text in zip(table.rows[0].cells, headers, strict=True):
        cell.text = text
    values = (
        "{{#項次}}{{項次}}",
        "{{項次名稱}}\n{{查核說明}}",
        "{{標準}}",
        "{{實際情形}}",
        "{{結果}}",
        "{{備註}}",
        "{{項次照片編號}}{{/項次}}",
    )
    for cell, text in zip(table.rows[1].cells, values, strict=True):
        cell.text = text
    set_row_min_height(table.rows[0], CHECKLIST_HEADER_MIN_CM)
    set_row_min_height(table.rows[1], CHECKLIST_ROW_MIN_CM)
    repeat = OxmlElement("w:tblHeader")
    repeat.set(qn("w:val"), "true")
    append_ordered(table.rows[0]._tr.get_or_add_trPr(), repeat)
    append_ordered(
        table.rows[1]._tr.get_or_add_trPr(), OxmlElement("w:cantSplit")
    )
    document.add_paragraph("{{統計}}")
    document.add_paragraph("檢查人員簽名：{{簽名欄}}")
    document.add_paragraph("工地主任簽名：")
    document.add_page_break()

    document.add_paragraph("查驗照片頁", style="Title")
    table = document.add_table(rows=2, cols=2)
    set_table_widths(table, PHOTO_WIDTHS_CM)
    table.style = "Table Grid"
    table.cell(0, 0).text = "照片"
    table.cell(0, 1).text = "照片資訊"
    table.cell(1, 0).text = "{{#照片}}{{照片}}"
    table.cell(1, 1).text = (
        "{{照片編號}}\n檢查表\n檢查項目：{{照片項次}}"
        "\n檢查位置：{{照片位置}}\n{{照片時間標籤}}：{{照片日期}}"
        "\n註記：{{照片註記}}\n結果：{{照片結果}}{{/照片}}"
    )
    photo_row = table.rows[1]._tr
    append_ordered(photo_row.get_or_add_trPr(), OxmlElement("w:cantSplit"))
    for cell in table.rows[1].cells:
        for paragraph in cell.paragraphs:
            paragraph.paragraph_format.keep_together = True
    if review:
        document.add_page_break()
        document.add_paragraph("缺失複查頁", style="Title")
        table = document.add_table(rows=2, cols=2)
        table.style = "Table Grid"
        table.cell(0, 0).text = "缺失序號"
        table.cell(0, 1).text = "缺失說明"
        table.cell(1, 0).text = "{{#項次}}{{缺失項次}}"
        table.cell(1, 1).text = "{{缺失說明}}{{/項次}}"

    output = BytesIO()
    document.save(output)
    return output.getvalue()
