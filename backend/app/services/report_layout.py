"""RPT-R07：集中內建報告與 DOCX 樣板共用的版面常數與工具。"""

from typing import cast

from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from docx.styles.style import ParagraphStyle

from app.services.report_ooxml import append_ordered

FONT_NAME = "Noto Sans CJK TC"
INK = "1A1A1A"
GRID = "404040"
RULE = "B0B0B0"
BRAND = "1F4E79"
PALE = "EDEDED"
PALE_FAIL = "E6E6E6"
PALE_TOTAL = "F5F5F5"
MUTED = "555555"
UNSELECTED = "777777"
PAGE_WIDTH_CM = 17.2
PAGE_HEIGHT_CM = 29.7
PAGE_WIDTH_PAPER_CM = 21.0
PAGE_MARGIN_TOP_CM = 2.4
PAGE_MARGIN_BOTTOM_CM = 2.0
PAGE_MARGIN_HORIZONTAL_CM = 1.9
POINTS_PER_CM = 72 / 2.54
TWIPS_PER_POINT = 20
HEADER_DISTANCE_CM = 1.1
FOOTER_DISTANCE_CM = 0.9
HEADER_WIDTHS_CM = (11.7, 5.5)
INFO_WIDTHS_CM = (2.6, 5.8, 2.6, 6.2)
REVIEW_WIDTHS_CM = (1.1, 12.6, 3.5)
POINT_WIDTHS_CM = (1.1, 4.4, 3.2, 2.4, 2.5, 2.5, 1.1)
PHOTO_WIDTHS_CM = (8.8, 8.4)
PHOTO_BOX_CM = (8.2, 6.4)
PHOTO_CUSTOM_BOX_INCHES = (2.5, 2.0)
PHOTO_ROWS_PER_PAGE = 3
PHOTO_ROW_MIN_CM = 7.0
PHOTO_CELL_MARGIN_TWIPS = 113
# 取自 final-v7 PDF bbox：資訊帶至照片表格頂端約 80.5 pt。
PHOTO_HEADER_BLOCK_PT = 80.5
# 取自 final-v7 PDF bbox：說明欄多行註記的基線間距約 20.05 pt。
PHOTO_DETAIL_LINE_ADVANCE_PT = 20.05
PHOTO_DETAIL_CONTENT_WIDTH_PT = (
    PHOTO_WIDTHS_CM[1] * POINTS_PER_CM
    - 2 * PHOTO_CELL_MARGIN_TWIPS / TWIPS_PER_POINT
)
PHOTO_ROW_BASE_HEIGHT_PT = (
    PHOTO_ROW_MIN_CM * POINTS_PER_CM
    + 2 * PHOTO_CELL_MARGIN_TWIPS / TWIPS_PER_POINT
)
PHOTO_PAGE_ROW_CAPACITY_PT = (
    PAGE_HEIGHT_CM - PAGE_MARGIN_TOP_CM - PAGE_MARGIN_BOTTOM_CM
) * POINTS_PER_CM - PHOTO_HEADER_BLOCK_PT
# 預留 2 行：LibreOffice 與 Word 的實際換行會比估算多一兩行，
# 預留後切出的片段才不會超出一頁而被迫在列中分頁（RPT-R17）。
PHOTO_FRAGMENT_SAFETY_LINES = 2
PHOTO_FRAGMENT_ROW_CAPACITY_PT = (
    PHOTO_PAGE_ROW_CAPACITY_PT
    - PHOTO_FRAGMENT_SAFETY_LINES * PHOTO_DETAIL_LINE_ADVANCE_PT
)
# 續片只剩註記文字，沒有照片；列高放寬為 1.2 cm，避免沿用 7 cm
# 的照片列高造成續頁大片空白。
PHOTO_CONTINUATION_ROW_MIN_CM = 1.2
SIGNATURE_WIDTH_CM = 4.3
SIGNATURE_HEIGHT_CM = 2.0
INFO_ROW_MIN_CM = 0.75
CHECKLIST_HEADER_MIN_CM = 0.8
CHECKLIST_ROW_MIN_CM = 1.0
CHECKLIST_TOTAL_MIN_CM = 0.75
REVIEW_ROW_MIN_CM = 1.2
FONT_BODY_PT = 9.5
FONT_SMALL_PT = 8.5
FONT_TITLE_PT = 16
FONT_SECTION_PT = 11
FONT_RESULT_SYMBOL_PT = 10.5
FONT_PHOTO_TITLE_PT = 11
FONT_TOTAL_PT = 9
FONT_PROJECT_HEADER_PT = 9
# Word 自己輸出浮水印的慣例：textpath 字級固定 1pt，實際大小靠 fitshape
# 依 shape 的寬高撐開；字級不是視覺大小。
FONT_WATERMARK_PT = 1
FONT_RESULT_NOTE_PT = 8.5
FONT_MEASUREMENT_EMPTY_PT = 9.5
FONT_INFO_LABEL_PT = 9.5
FONT_INFO_VALUE_PT = 9.5
FONT_POINT_NAME_PT = 9.5
FONT_POINT_DESCRIPTION_PT = 8.5
FONT_RESULT_LABEL_PT = 9.5
FONT_PHOTO_RESULT_PT = 9.5
FONT_PHOTO_LABEL_PT = 8.5
FONT_PHOTO_VALUE_PT = 9.5
PHOTO_CAPTION_SMALL_THRESHOLD = 70
PHOTO_TITLE_SPACE_AFTER_PT = 4
PARAGRAPH_LINE_SPACING = 1.15
PHOTO_PARAGRAPH_LINE_SPACING = 1.15
RESULT_PARAGRAPH_LINE_SPACING = 1.1
PARAGRAPH_ZERO_SPACE_PT = 0
INFO_SEPARATOR_HEIGHT_PT = 2
INFO_SEPARATOR_SPACE_AFTER_PT = 6
TITLE_SPACE_AFTER_PT = 6
SECTION_SPACE_BEFORE_PT = 8
SECTION_SPACE_AFTER_PT = 4
PHOTO_RIBBON_SPACE_AFTER_PT = 6
PHOTO_HEADING_BORDER_SIZE = 12
PHOTO_HEADING_BORDER_SPACE_PT = 3
SECTION_BORDER_SIZE = 18
SECTION_BORDER_SPACE_PT = 6
FOOTER_BORDER_SIZE = 4
FOOTER_BORDER_SPACE_PT = 4
INFO_LABEL_MARGIN_TOP_TWIPS = 45
INFO_LABEL_MARGIN_HORIZONTAL_TWIPS = 110
INFO_VALUE_MARGIN_TOP_TWIPS = 45
INFO_VALUE_MARGIN_HORIZONTAL_TWIPS = 110
INFO_TWO_CHARACTER_SPACING_TWENTIETHS = 20
HEADER_MARGIN_BOTTOM_TWIPS = 30
HEADER_BOTTOM_BORDER_SIZE = 6
CELL_MARGIN_ZERO_TWIPS = 0
CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS = 75
CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS = 110
PHOTO_TITLE_MARGIN_BOTTOM_PT = PHOTO_TITLE_SPACE_AFTER_PT
SIGNATURE_MARGIN_TOP_TWIPS = 70
SIGNATURE_MARGIN_BOTTOM_TWIPS = 80
SIGNATURE_MARGIN_HORIZONTAL_TWIPS = 100
RESULT_LABEL_COLOR = INK
PHOTO_RESULT_FAIL_PREFIX = "▲ "
PHOTO_RESULT_FAIL_COLOR = INK
PHOTO_RESULT_FAIL_BOLD = True
PHOTO_TITLE_BACKGROUND = PALE
FAIL_LEFT_BORDER_SIZE = 18
TABLE_BORDER_OUTER_SIZE = 6
TABLE_BORDER_INNER_H_SIZE = 2
TABLE_BORDER_INNER_V_SIZE = 4
TABLE_BORDER_NONE_SIZE = 0
# 底色與透明度相乘後約等於 PDF 預覽浮水印的 D9D9D9，兩種輸出濃度一致。
WATERMARK_COLOR = "B3B3B3"
WATERMARK_OPACITY = ".5"
WATERMARK_WIDTH_PT = 400
WATERMARK_HEIGHT_PT = 70
WATERMARK_PREFIX = "#"
CHARACTER_SPACING_TWENTIETHS = 20
TITLE_CHARACTER_SPACING_TWENTIETHS = 40


def set_font(
    target,
    *,
    size=FONT_BODY_PT,
    bold=False,
    color=INK,
    font_name=FONT_NAME,
):
    """將 run 或 style 的四種字型屬性統一設為容器中文字型。"""
    target.font.name = font_name
    target.font.size = Pt(size)
    target.font.bold = bold
    target.font.color.rgb = RGBColor.from_string(color)
    element = target._element
    rpr = element.get_or_add_rPr()
    fonts = rpr.get_or_add_rFonts()
    for attribute in ("ascii", "hAnsi", "eastAsia", "cs"):
        fonts.set(qn(f"w:{attribute}"), font_name)


def set_character_spacing(target, twentieths_of_point):
    """將 Word 字距以二十分之一 point 設定在 run 上。"""
    element = target._element
    rpr = element.get_or_add_rPr()
    spacing = rpr.find(qn("w:spacing"))
    if spacing is None:
        spacing = OxmlElement("w:spacing")
        append_ordered(rpr, spacing)
    spacing.set(qn("w:val"), str(twentieths_of_point))


def keep_measurement_words(paragraph):
    """#1305：單位的英文字母不可逐字斷行，中文標籤仍可換行。"""
    properties = paragraph._p.get_or_add_pPr()
    wrap = properties.find(qn("w:wordWrap"))
    if wrap is None:
        wrap = OxmlElement("w:wordWrap")
        append_ordered(properties, wrap)
    wrap.set(qn("w:val"), "0")


def configure_builtin_document(document):
    """設定內建版面共用頁面與基礎字型，不套用至匯入樣板。"""
    section = document.sections[0]
    section.page_width = Cm(PAGE_WIDTH_PAPER_CM)
    section.page_height = Cm(PAGE_HEIGHT_CM)
    section.top_margin = Cm(PAGE_MARGIN_TOP_CM)
    section.bottom_margin = Cm(PAGE_MARGIN_BOTTOM_CM)
    section.left_margin = section.right_margin = Cm(PAGE_MARGIN_HORIZONTAL_CM)
    section.header_distance = Cm(HEADER_DISTANCE_CM)
    section.footer_distance = Cm(FOOTER_DISTANCE_CM)
    for name, size, bold in (
        ("Normal", FONT_BODY_PT, False),
        ("Title", FONT_TITLE_PT, True),
        ("Heading 1", FONT_TITLE_PT, True),
        ("Heading 2", FONT_TITLE_PT, True),
    ):
        style = cast(ParagraphStyle, document.styles[name])
        set_font(style, size=size, bold=bold)
        style.paragraph_format.space_after = Pt(PARAGRAPH_ZERO_SPACE_PT)


def set_cell_margins(
    cell,
    *,
    top=CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS,
    start=CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS,
    bottom=CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS,
    end=CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS,
):
    """用 twips 設定儲存格內距，避免依賴文件範本預設值。"""
    tc_pr = cell._tc.get_or_add_tcPr()
    margins = tc_pr.find(qn("w:tcMar"))
    if margins is None:
        margins = OxmlElement("w:tcMar")
        append_ordered(tc_pr, margins)
    for edge, value in (
        ("top", top),
        ("start", start),
        ("bottom", bottom),
        ("end", end),
    ):
        node = margins.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            append_ordered(margins, node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_cell_shading(cell, fill):
    """設定 LibreOffice 與 Word 都可讀的儲存格底色。"""
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = tc_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        append_ordered(tc_pr, shading)
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)


def set_cell_border(cell, **edges):
    """依指定邊線覆寫單一儲存格的框線。"""
    tc_pr = cell._tc.get_or_add_tcPr()
    borders = tc_pr.find(qn("w:tcBorders"))
    if borders is None:
        borders = OxmlElement("w:tcBorders")
        append_ordered(tc_pr, borders)
    for edge, options in edges.items():
        tag = qn(f"w:{edge}")
        node = borders.find(tag)
        if node is None:
            node = OxmlElement(f"w:{edge}")
            append_ordered(borders, node)
        for key, value in options.items():
            node.set(qn(f"w:{key}"), str(value))


def set_table_borders(
    table,
    *,
    outer=TABLE_BORDER_OUTER_SIZE,
    inside_h=TABLE_BORDER_INNER_H_SIZE,
    inside_v=TABLE_BORDER_INNER_V_SIZE,
):
    """將表格外框與內線設成明確的列印線寬。"""
    properties = table._tbl.tblPr
    borders = properties.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        append_ordered(properties, borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = borders.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            append_ordered(borders, node)
        node.set(qn("w:val"), "single")
        is_outer = edge in {"top", "left", "bottom", "right"}
        size = (
            outer if is_outer else inside_h if edge == "insideH" else inside_v
        )
        node.set(qn("w:sz"), str(size))
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), GRID if is_outer else RULE)


def set_table_widths(table, widths_cm):
    """同時設 grid、欄與每列格寬，固定表格不被內容重新分配。"""
    table.autofit = False
    widths = [Cm(width) for width in widths_cm]
    for column, width in zip(table.columns, widths, strict=True):
        column.width = width
    for row in table.rows:
        for cell, width in zip(row.cells, widths, strict=True):
            cell.width = width
    layout = table._tbl.tblPr.find(qn("w:tblLayout"))
    if layout is None:
        layout = OxmlElement("w:tblLayout")
        append_ordered(table._tbl.tblPr, layout)
    layout.set(qn("w:type"), "fixed")


def set_row_min_height(row, cm):
    """設定可因完整註記增高、但不低於指定值的列高。"""
    properties = row._tr.get_or_add_trPr()
    height = properties.find(qn("w:trHeight"))
    if height is None:
        height = OxmlElement("w:trHeight")
        append_ordered(properties, height)
    height.set(qn("w:val"), str(int(Cm(cm).twips)))
    height.set(qn("w:hRule"), "atLeast")


def mark_header_row(row):
    """標記跨頁重複表頭，並避免表頭列被拆頁。"""
    properties = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    append_ordered(properties, header)


def mark_cant_split(row):
    """避免單一資料列被拆到兩頁。"""
    properties = row._tr.get_or_add_trPr()
    append_ordered(properties, OxmlElement("w:cantSplit"))


def set_paragraph_border(paragraph, edge, *, color=BRAND, size=6, space=3):
    """設定標題分隔線或區段標題側線。"""
    p_pr = paragraph._p.get_or_add_pPr()
    borders = p_pr.find(qn("w:pBdr"))
    if borders is None:
        borders = OxmlElement("w:pBdr")
        append_ordered(p_pr, borders)
    border = OxmlElement(f"w:{edge}")
    border.set(qn("w:val"), "single")
    border.set(qn("w:sz"), str(size))
    border.set(qn("w:space"), str(space))
    border.set(qn("w:color"), color)
    append_ordered(borders, border)


def set_paragraph_shading(paragraph, fill):
    """設定照片編號標題段落底色，避免用巢狀表格增加空白列。"""
    p_pr = paragraph._p.get_or_add_pPr()
    shading = p_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        append_ordered(p_pr, shading)
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)
