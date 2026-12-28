"""RPT-R06／R07：提供使用者下載、照著改的示範樣板。"""

from __future__ import annotations

from functools import lru_cache
from io import BytesIO

from docx import Document
from docx.enum.text import WD_BREAK
from docx.shared import Cm

from app.services.report_docx_template import canonicalize_docx_package
from app.services.report_layout import (
    configure_builtin_document,
    set_table_borders,
)

EXAMPLE_FILENAME = "自主檢查表示範樣板.docx"

_INFO = (
    ("工程名稱", "{{工程名稱}}", "文件編號", "{{文件編號}}"),
    ("分項", "{{分項}}", "查核位置", "{{查核位置}}"),
    ("查核日期", "{{查核日期}}", "檢查人員", "{{檢查人員}}　{{代登資訊}}"),
)
_COLUMNS = (
    ("序號", "{{#項次}}{{項次}}"),
    ("檢查項目", "{{項次名稱}}"),
    ("標準", "{{標準}}"),
    ("實際情形", "{{實際情形}}"),
    ("結果", "{{結果}}"),
    ("備註", "{{備註}}{{/項次}}"),
)


@lru_cache(maxsize=1)
def build_example_template() -> bytes:
    """以程式建立，讓審查看得到文字差異；內容完全虛構。

    表頭用了分項、位置、日期與檢查人員，因此每張檢查表各印一張；
    照片頁不含這些表頭欄位，整份報告只印一次。
    """
    document = Document()
    document.core_properties.author = "InspectFlow"
    document.core_properties.title = "自主檢查表示範樣板"
    document.core_properties.comments = ""
    configure_builtin_document(document)
    section = document.sections[0]
    section.header.paragraphs[0].text = "{{工程名稱}}　版次 {{版次}}"
    section.footer.paragraphs[0].text = "第 {{頁碼}} 頁／共 {{總頁數}} 頁"

    document.add_paragraph("自主檢查表", style="Title")
    _table(document, _INFO)
    document.add_paragraph("")
    points = _table(document, tuple(zip(*_COLUMNS, strict=True)))
    points.rows[0].cells[0].width = Cm(1.2)
    document.add_paragraph("")
    signatures = _table(
        document, (("檢查人員簽名", "{{簽名欄}}", "工地主任簽名", ""),)
    )
    signatures.rows[0].height = Cm(1.6)

    document.add_paragraph("").add_run().add_break(WD_BREAK.PAGE)
    document.add_paragraph("照片紀錄", style="Title")
    _table(
        document,
        (
            (
                "{{#照片}}{{照片}}",
                "照片 {{照片編號}}　{{分項}}\n位置：{{照片位置}}"
                "\n檢查項目：{{照片項次}}"
                "\n結果：{{照片結果}}\n{{照片時間標籤}}：{{照片日期}}"
                "\n說明：{{照片註記}}{{/照片}}",
            ),
        ),
    )
    output = BytesIO()
    document.save(output)
    return canonicalize_docx_package(output.getvalue())


def _table(document, rows):
    table = document.add_table(rows=len(rows), cols=len(rows[0]))
    set_table_borders(table)
    for row, values in zip(table.rows, rows, strict=True):
        for cell, value in zip(row.cells, values, strict=True):
            cell.text = value
    return table
