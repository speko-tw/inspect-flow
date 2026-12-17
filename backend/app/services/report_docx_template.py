"""RPT-R07：以合成欄位建立通用自主檢查樣板，不內嵌公司或人名。"""

from io import BytesIO
from typing import cast

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt
from docx.styles.style import ParagraphStyle


def build_mvp_template(
    *, cover: bool = False, application: bool = False, review: bool = False
) -> bytes:
    """提供必要兩頁與選配頁；簽名角色只在此樣板以靜態文字宣告。"""
    document = Document()
    document.core_properties.author = "InspectFlow"
    document.core_properties.comments = ""
    document.core_properties.title = "DEMO 自主檢查表"
    normal = cast(ParagraphStyle, document.styles["Normal"])
    normal.font.size = Pt(10)
    normal.font.name = "Noto Sans CJK TC"
    assert normal._element is not None
    normal._element.get_or_add_rPr().get_or_add_rFonts().set(
        qn("w:eastAsia"), "Noto Sans CJK TC"
    )
    header = document.sections[0].header.paragraphs[0]
    header.text = "{{工程名稱}}｜{{文件編號}}｜{{版次}}"
    document.sections[0].footer.paragraphs[0].text = "第 {{頁碼}} 頁"
    if cover:
        document.add_heading("封面送審表", 0)
        document.add_paragraph("{{文件名稱}}")
        document.add_paragraph("{{專業別}} {{種類}}")
        document.add_paragraph("{{會簽意見}}")
        document.add_page_break()
    if application:
        document.add_heading("查驗申請單", 0)
        document.add_paragraph("{{申請填表日期}} {{承商}} {{查驗類別}}")
        document.add_paragraph("{{規範圖號}} {{自主查驗結果}}")
        document.add_paragraph("業主審核：{{業主審核欄}}")
        document.add_page_break()
    document.add_heading("自主檢查表", 0)
    table = document.add_table(rows=2, cols=6)
    table.style = "Table Grid"
    for cell, text in zip(
        table.rows[0].cells,
        ("分項", "項次", "標準", "實際情形", "結果", "備註"),
        strict=True,
    ):
        cell.text = text
    for cell, text in zip(
        table.rows[1].cells,
        (
            "{{#項次}}{{分項}}",
            "{{項次}}",
            "{{標準}}",
            "{{實際情形}}",
            "{{結果}}",
            "{{備註}}{{/項次}}",
        ),
        strict=True,
    ):
        cell.text = text
    document.add_paragraph("檢查人員簽名：{{簽名欄}}________________")
    document.add_page_break()
    document.add_heading("查驗照片頁", 0)
    table = document.add_table(rows=2, cols=2)
    table.style = "Table Grid"
    table.cell(0, 0).text = "照片編號"
    table.cell(0, 1).text = "照片與註記"
    table.cell(1, 0).text = "{{#照片}}{{照片編號}}"
    table.cell(
        1, 1
    ).text = "{{照片}}\n{{照片註記}}\n{{照片日期}}\n{{照片位置}}{{/照片}}"
    photo_row = table.rows[1]._tr
    row_properties = photo_row.get_or_add_trPr()
    row_properties.append(OxmlElement("w:cantSplit"))
    for cell in table.rows[1].cells:
        for paragraph in cell.paragraphs:
            paragraph.paragraph_format.keep_together = True
    if review:
        document.add_page_break()
        document.add_heading("缺失複查頁", 0)
        table = document.add_table(rows=2, cols=2)
        table.style = "Table Grid"
        table.cell(0, 0).text = "缺失項次"
        table.cell(0, 1).text = "缺失說明"
        table.cell(1, 0).text = "{{#項次}}{{缺失項次}}"
        table.cell(1, 1).text = "{{缺失說明}}{{/項次}}"
    output = BytesIO()
    document.save(output)
    return output.getvalue()
