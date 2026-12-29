"""RPT-R05：僅由固定 View Model 與已凍結資產產生 DOCX。"""

from __future__ import annotations

import re
from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from importlib import import_module
from io import BytesIO
from math import ceil
from typing import Any, cast

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.image.image import Image as DocxImage
from docx.opc.oxml import serialize_part_xml
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.oxml.parser import parse_xml
from docx.shared import Cm, Inches, Pt
from docx.styles.style import ParagraphStyle
from docx.table import Table, _Row
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from PIL import Image

from app.report_template_pages import (
    container_blocks,
    expand_blocks,
    page_ranges,
    start_on_new_page,
)
from app.report_template_syntax import (
    BLOCK_RE,
    FIELD_RE,
    SMART_QUOTES,
    TemplatePackageError,
    TemplateSyntaxError,
    parse_template,
    uses_item_fields,
)
from app.services.report_docx_template import (
    build_mvp_template,
    canonicalize_docx_package,
    is_builtin_mvp_template,
)
from app.services.report_docx_values import (
    RenderContext,
    _text,
    failed,
    field_value,
    format_date,
    number_ranges,
    photo_contexts,
    point_contexts,
    read_path,
)
from app.services.report_layout import (
    BRAND,
    CELL_MARGIN_ZERO_TWIPS,
    CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS,
    CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS,
    CHECKLIST_HEADER_MIN_CM,
    CHECKLIST_ROW_MIN_CM,
    CHECKLIST_TOTAL_MIN_CM,
    FAIL_LEFT_BORDER_SIZE,
    FONT_BODY_PT,
    FONT_INFO_LABEL_PT,
    FONT_INFO_VALUE_PT,
    FONT_MEASUREMENT_EMPTY_PT,
    FONT_NAME,
    FONT_PHOTO_LABEL_PT,
    FONT_PHOTO_RESULT_PT,
    FONT_PHOTO_TITLE_PT,
    FONT_PHOTO_VALUE_PT,
    FONT_POINT_DESCRIPTION_PT,
    FONT_POINT_NAME_PT,
    FONT_PROJECT_HEADER_PT,
    FONT_RESULT_LABEL_PT,
    FONT_RESULT_NOTE_PT,
    FONT_RESULT_SYMBOL_PT,
    FONT_SECTION_PT,
    FONT_SMALL_PT,
    FONT_TITLE_PT,
    FONT_TOTAL_PT,
    FONT_WATERMARK_PT,
    FOOTER_BORDER_SIZE,
    FOOTER_BORDER_SPACE_PT,
    GRID,
    HEADER_BOTTOM_BORDER_SIZE,
    HEADER_MARGIN_BOTTOM_TWIPS,
    HEADER_WIDTHS_CM,
    INFO_LABEL_MARGIN_HORIZONTAL_TWIPS,
    INFO_LABEL_MARGIN_TOP_TWIPS,
    INFO_ROW_MIN_CM,
    INFO_SEPARATOR_HEIGHT_PT,
    INFO_SEPARATOR_SPACE_AFTER_PT,
    INFO_TWO_CHARACTER_SPACING_TWENTIETHS,
    INFO_VALUE_MARGIN_HORIZONTAL_TWIPS,
    INFO_VALUE_MARGIN_TOP_TWIPS,
    INFO_WIDTHS_CM,
    INK,
    MUTED,
    PAGE_WIDTH_CM,
    PALE,
    PALE_FAIL,
    PALE_TOTAL,
    PARAGRAPH_ZERO_SPACE_PT,
    PHOTO_BOX_CM,
    PHOTO_CAPTION_SMALL_THRESHOLD,
    PHOTO_CELL_MARGIN_TWIPS,
    PHOTO_CONTINUATION_ROW_MIN_CM,
    PHOTO_CUSTOM_BOX_INCHES,
    PHOTO_DETAIL_CONTENT_WIDTH_PT,
    PHOTO_DETAIL_LINE_ADVANCE_PT,
    PHOTO_FRAGMENT_ROW_CAPACITY_PT,
    PHOTO_HEADING_BORDER_SIZE,
    PHOTO_HEADING_BORDER_SPACE_PT,
    PHOTO_PAGE_ROW_CAPACITY_PT,
    PHOTO_PARAGRAPH_LINE_SPACING,
    PHOTO_RESULT_FAIL_BOLD,
    PHOTO_RESULT_FAIL_COLOR,
    PHOTO_RESULT_FAIL_PREFIX,
    PHOTO_RIBBON_SPACE_AFTER_PT,
    PHOTO_ROW_BASE_HEIGHT_PT,
    PHOTO_ROW_MIN_CM,
    PHOTO_ROWS_PER_PAGE,
    PHOTO_TITLE_BACKGROUND,
    PHOTO_TITLE_SPACE_AFTER_PT,
    PHOTO_WIDTHS_CM,
    POINT_WIDTHS_CM,
    RESULT_PARAGRAPH_LINE_SPACING,
    REVIEW_ROW_MIN_CM,
    REVIEW_WIDTHS_CM,
    RULE,
    SECTION_BORDER_SIZE,
    SECTION_BORDER_SPACE_PT,
    SECTION_SPACE_AFTER_PT,
    SECTION_SPACE_BEFORE_PT,
    SIGNATURE_HEIGHT_CM,
    SIGNATURE_MARGIN_BOTTOM_TWIPS,
    SIGNATURE_MARGIN_HORIZONTAL_TWIPS,
    SIGNATURE_MARGIN_TOP_TWIPS,
    SIGNATURE_WIDTH_CM,
    TABLE_BORDER_NONE_SIZE,
    TITLE_CHARACTER_SPACING_TWENTIETHS,
    TITLE_SPACE_AFTER_PT,
    UNSELECTED,
    WATERMARK_COLOR,
    WATERMARK_HEIGHT_PT,
    WATERMARK_OPACITY,
    WATERMARK_WIDTH_PT,
    configure_builtin_document,
    keep_measurement_words,
    mark_cant_split,
    mark_header_row,
    set_cell_border,
    set_cell_margins,
    set_cell_shading,
    set_character_spacing,
    set_font,
    set_paragraph_border,
    set_paragraph_shading,
    set_row_min_height,
    set_table_borders,
    set_table_widths,
)
from app.services.report_ooxml import append_ordered, normalize_properties
from app.services.report_templates import (
    FIELD_CATALOG,
    ITEM_FIELDS,
    REQUIRED_FIELDS,
)

_MARKER = re.compile(r"{{\s*(?:[#/]\s*)?([^{}]+?)\s*}}")
_VML = "urn:schemas-microsoft-com:vml"
_OFFICE = "urn:schemas-microsoft-com:office:office"
_WORD_OFFICE = "urn:schemas-microsoft-com:office:word"
etree = import_module("lxml.etree")


class ReportRenderError(ValueError):
    """供 T2 記錄失敗及問題照片 ID；不發布半成品或洩漏檔案路徑。"""

    def __init__(self, code: str, photo_ids: tuple[str, ...] = ()) -> None:
        self.code = code
        self.photo_ids = photo_ids
        super().__init__(code)


def _checkbox_lines(cell, labels, selected_labels):
    """用 Noto CJK 具備的黑白方框顯示唯讀勾選結果；三行都靠左對齊。"""
    cell.text = ""
    for index, label in enumerate(labels):
        paragraph = cell.paragraphs[0] if index == 0 else cell.add_paragraph()
        selected = label in selected_labels
        symbol = paragraph.add_run("■" if selected else "□")
        set_font(
            symbol,
            size=FONT_RESULT_SYMBOL_PT,
            bold=selected,
            color=INK if selected else UNSELECTED,
        )
        label_run = paragraph.add_run(f" {label}")
        set_font(
            label_run,
            size=FONT_RESULT_LABEL_PT,
            bold=selected,
            color=INK if selected else UNSELECTED,
        )
        if selected and label == "不符合":
            label_run.underline = True
        paragraph.paragraph_format.space_before = Pt(PARAGRAPH_ZERO_SPACE_PT)
        paragraph.paragraph_format.space_after = Pt(PARAGRAPH_ZERO_SPACE_PT)
        paragraph.paragraph_format.line_spacing = RESULT_PARAGRAPH_LINE_SPACING


def _estimated_photo_row_height_pt(note: str) -> float:
    """估算完整註記換行增加的列高，供 RPT-R08 分批保留頁面標題。"""
    paragraphs = ("註記：" + note).splitlines() or [""]
    line_count = 0
    for paragraph in paragraphs:
        width_units = sum(
            1.0 if not character.isascii() else 0.5 for character in paragraph
        )
        line_count += max(
            1,
            ceil(
                width_units
                * FONT_PHOTO_VALUE_PT
                / PHOTO_DETAIL_CONTENT_WIDTH_PT
            ),
        )
    return PHOTO_ROW_BASE_HEIGHT_PT + max(0, line_count - 1) * (
        PHOTO_DETAIL_LINE_ADVANCE_PT
    )


@dataclass(frozen=True)
class _PhotoPageRow:
    """一筆內部呈現列；續片仍指向原照片與原編號。"""

    photo: dict[str, Any]
    photo_number: int
    caption: str
    continuation: bool


def _photo_caption_fragments(note: str) -> list[str]:
    """依安全頁容量切註記字串；續片開頭的切點換行會去掉，其餘內容不變。"""
    fragments: list[str] = []
    current: list[str] = []
    # 3.0 為「註記：」標籤本身的寬度（3 個全形字），每個片段的
    # 第一行都要先扣掉，否則首行會被估得比實際短。
    label_width = 3.0
    paragraph_widths = [label_width]

    def estimated_height(widths: list[float]) -> float:
        lines = sum(
            max(
                1,
                ceil(
                    width * FONT_PHOTO_VALUE_PT / PHOTO_DETAIL_CONTENT_WIDTH_PT
                ),
            )
            for width in widths
        )
        return PHOTO_ROW_BASE_HEIGHT_PT + max(0, lines - 1) * (
            PHOTO_DETAIL_LINE_ADVANCE_PT
        )

    for character in note:
        candidate_widths = paragraph_widths.copy()
        if character == "\n":
            candidate_widths.append(0.0)
        else:
            candidate_widths[-1] += 1.0 if not character.isascii() else 0.5
        if current and estimated_height(candidate_widths) > (
            PHOTO_FRAGMENT_ROW_CAPACITY_PT
        ):
            fragments.append("".join(current))
            current = [character]
            paragraph_widths = [label_width]
            if character == "\n":
                paragraph_widths.append(0.0)
            else:
                paragraph_widths[-1] += 1.0 if not character.isascii() else 0.5
        else:
            current.append(character)
            paragraph_widths = candidate_widths
    if current or not fragments:
        fragments.append("".join(current))
    # 續片若以換行起頭，「註記：」會獨占一行；該換行只是切點，
    # 去掉後內容不遺失（只少一個分段符號），空片段一併略過。
    trimmed = [fragments[0]]
    for fragment in fragments[1:]:
        fragment = fragment.removeprefix("\n")
        if fragment:
            trimmed.append(fragment)
    return trimmed


def _photo_page_rows(
    photos: list[dict[str, Any]],
    notes: list[str],
    *,
    first_photo_number: int,
) -> list[_PhotoPageRow]:
    """將超長註記拆為同照片編號的顯示列，不更改來源 View Model。"""
    rows = []
    for offset, (photo, note) in enumerate(zip(photos, notes, strict=True)):
        fragments = _photo_caption_fragments(note)
        for index, fragment in enumerate(fragments):
            rows.append(
                _PhotoPageRow(
                    photo=photo,
                    photo_number=first_photo_number + offset,
                    caption=fragment,
                    continuation=index > 0,
                )
            )
    return rows


def _photo_page_batches(
    rows: list[_PhotoPageRow],
) -> list[list[_PhotoPageRow]]:
    """每頁最多三列，並將註記續片放在有標題的頁面。"""
    batches: list[list[_PhotoPageRow]] = []
    batch: list[_PhotoPageRow] = []
    used_height = 0.0
    for row in rows:
        row_height = _estimated_photo_row_height_pt(row.caption)
        if batch and (
            len(batch) >= PHOTO_ROWS_PER_PAGE
            or used_height + row_height > PHOTO_PAGE_ROW_CAPACITY_PT
        ):
            batches.append(batch)
            batch = []
            used_height = 0.0
        batch.append(row)
        used_height += row_height
    if batch:
        batches.append(batch)
    return batches


def _use_single_frame_with_inner_grid(table):
    """讓外層照片框擁有唯一外框，內表只畫欄列分隔線。"""
    properties = table._tbl.tblPr
    borders = properties.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        append_ordered(properties, borders)
    else:
        for child in list(borders):
            borders.remove(child)
    for edge in ("top", "left", "bottom", "right"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "nil")
        append_ordered(borders, border)
    for edge in ("insideH", "insideV"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "single")
        border.set(qn("w:sz"), "4")
        border.set(qn("w:space"), "0")
        border.set(qn("w:color"), "auto")
        append_ordered(borders, border)


def _parts(document):
    yield document._body
    seen = set()
    for section in document.sections:
        for container in (
            section.header,
            section.first_page_header,
            section.even_page_header,
            section.footer,
            section.first_page_footer,
            section.even_page_footer,
        ):
            identity = id(container.part._element)
            if identity not in seen:
                seen.add(identity)
                yield container


def _check_photos(context: RenderContext, photos: Mapping[str, bytes]) -> None:
    """B2：所有收錄照片先驗證雜湊與可解碼性，再開始任何渲染。"""
    invalid = []
    for entry in photo_contexts(context):
        photo = entry.photo or {}
        digest = photo.get("office_sha256")
        raw = photos.get(digest) if isinstance(digest, str) else None
        try:
            if not isinstance(raw, bytes) or sha256(raw).hexdigest() != digest:
                raise ValueError("invalid snapshot photo")
            with Image.open(BytesIO(raw)) as image:
                if image.width * image.height > 40_000_000:
                    raise ValueError("photo too large")
                # JPEG 原生降採樣仍解碼整份串流，省去全尺寸像素展開。
                image.draft("RGB", (552, 394))
                image.load()
            # 使用與 add_picture 相同的解析器，不建立保留原圖的文件。
            DocxImage.from_blob(raw)
        except Exception:
            invalid.append(str(photo.get("id", "")))
    if invalid:
        raise ReportRenderError(
            "PHOTO_UNAVAILABLE", tuple(dict.fromkeys(invalid))
        )


_JPEG_QUALITY = 88


def _docx_thumbnail(
    raw: bytes, box_cm: tuple[float, float] = (8.2, 6.4)
) -> bytes:
    """只縮小 DOCX 內嵌圖；原快照位元組與 SHA-256 保持不變。"""
    bounds = (ceil(box_cm[0] / 2.54 * 200), ceil(box_cm[1] / 2.54 * 200))
    with Image.open(BytesIO(raw)) as source:
        if all(a <= b for a, b in zip(source.size, bounds, strict=True)):
            return raw
        # JPEG 可先在解碼階段降採樣，避免高像素原圖完整展開。
        source.draft("RGB", bounds)
        source.thumbnail(bounds, Image.Resampling.LANCZOS)
        image = source.copy()
    output = BytesIO()
    # 現場照片幾乎都是相片：PNG 會讓大圖膨脹數倍，DOCX／PDF 隨之變大、
    # 轉換變慢。只有帶透明度時才需要無損 PNG，其餘改 JPEG。
    has_alpha = "A" in image.getbands() or "transparency" in image.info
    if has_alpha:
        image.convert("RGBA").save(output, format="PNG")
    else:
        image.convert("RGB").save(output, format="JPEG", quality=_JPEG_QUALITY)
    return output.getvalue()


def _row_cells(row):
    # RPT-R05：續接格指回根格；只處理本列擁有的根格，避免重解來源文字。
    seen = set()
    for cell in row.cells:
        if cell._tc.getparent() is row._tr and cell._tc not in seen:
            seen.add(cell._tc)
            yield cell


def _row_paragraphs(row):
    for cell in _row_cells(row):
        for element in container_blocks(cell._element):
            if element.tag == qn("w:p"):
                yield Paragraph(element, cell)


def _render_table(table, context, fields, photos, preview):
    for element in list(table._tbl.findall(qn("w:tr"))):
        row = _Row(element, table)
        paragraphs = list(_row_paragraphs(row))
        text = "".join(p.text for p in paragraphs).translate(SMART_QUOTES)
        blocks = [
            m.group(2).strip()
            for m in BLOCK_RE.finditer(text)
            if m.group(1) == "#"
        ]
        contexts = [context]
        for block in blocks:
            expand = point_contexts if block == "項次" else photo_contexts
            contexts = [
                child for current in contexts for child in expand(current)
            ]
        # 複查只投影本報告已收錄的不符合項次，不能重新讀取來源補入。
        names = {m.group(1).strip() for m in FIELD_RE.finditer(text)}
        if names & {"缺失項次", "缺失說明"}:
            contexts = [
                c
                for c in contexts
                if c.point
                and failed(c.point)
                and (
                    context.model.get("format_version", 1) < 2
                    or c.point.get("defects")
                )
            ]
        # 只列部分項次的表（缺失、照片所連的項次）不能拿來核對列數。
        complete = (
            blocks == ["項次"]
            and not names & {"缺失項次", "缺失說明"}
            and context.point is None
            and context.photo is None
        )
        if complete:
            table._tbl.set(_TABLE_MARK, "")
        for current in contexts:
            clone = deepcopy(element)
            element.addprevious(clone)
            if blocks and current.item:
                clone.set(_ROW_MARK, str(current.item["id"]))
            if complete and current.point:
                clone.set(_POINT_MARK, str(current.point["id"]))
            rendered = _Row(clone, table)
            for cell in _row_cells(rendered):
                _render_container(cell, current, fields, photos, preview)
        table._tbl.remove(element)
    if not table._tbl.findall(qn("w:tr")):
        # 例如沒有照片或沒有缺失：Word 會把沒有任何列的表格當成損壞。
        blank = OxmlElement("w:p")
        if table._tbl.get(_TABLE_MARK) is not None:
            blank.set(_TABLE_MARK, "")
        table._tbl.addprevious(blank)
        table._tbl.getparent().remove(table._tbl)


def _render_container(container, context, fields, photos, preview):
    _render_blocks(
        container._element.iterchildren(),
        container,
        context,
        fields,
        photos,
        preview,
    )


def _render_blocks(elements, container, context, fields, photos, preview):
    # RPT-R06／R08：沿用 T4 的透明容器走訪，驗證接受的區塊均須渲染。
    for element in list(expand_blocks(elements)):
        if element.tag == qn("w:p"):
            _render_paragraph(
                Paragraph(element, container), context, fields, photos, preview
            )
        elif element.tag == qn("w:tbl"):
            _render_table(
                Table(element, container), context, fields, photos, preview
            )


def _render_body(document, context, fields, photos, preview):
    """RPT-R08：表頭用了查核項目欄位的那一頁，每個項目各印一份。

    只重複該分頁範圍，封面、共用照片頁等不含這類欄位的頁面仍只印一次。
    """
    body = document._body
    if not uses_item_fields([body._element], ITEM_FIELDS):
        _render_container(body, context, fields, photos, preview)
        return
    pages = [
        (page, uses_item_fields(page.elements, ITEM_FIELDS))
        for page in page_ranges(body)
    ]
    if any(repeated and page.inner_sections for page, repeated in pages):
        raise ReportRenderError("CONTINUOUS_SECTION_ON_ITEM_PAGE")
    for page, repeated in pages:
        contexts = [context]
        if repeated:
            contexts = [
                RenderContext(context.model, item)
                for item in context.model["inspection_items"]
            ] or contexts
        for index, current in enumerate(contexts):
            elements = page.elements
            # 最後一份直接用原本的內容，前面各份先複製再填值。
            if index + 1 < len(contexts):
                elements = [deepcopy(element) for element in elements]
                for element in elements:
                    page.elements[0].addprevious(element)
            if index:
                start_on_new_page(elements, body)
            if current.item is not None:
                for element in elements:
                    if uses_item_fields([element], ITEM_FIELDS):
                        element.set(_HEADER_MARK, str(current.item["id"]))
            _render_blocks(elements, body, current, fields, photos, preview)
    _check_item_pages(body, context.model["inspection_items"])


# 只在產製過程存在的記號，核對後、存檔前一律移除。
_HEADER_MARK = "inspection-header"
_ROW_MARK = "inspection-row"
_TABLE_MARK = "inspection-points"
_POINT_MARK = "inspection-point"
_MARKS = (_HEADER_MARK, _ROW_MARK, _TABLE_MARK, _POINT_MARK)


def _check_item_pages(body, items) -> None:
    """RPT-R08 防呆：同一頁的表頭與項次必須同一個查核項目，且一列不少。

    核對的是填好的成品，擋得住表頭與項次不符：表頭沒有換頁、列了別的
    項目的項次，或少印項次。分頁範圍與列印共用 ``page_ranges``，所以
    分頁判斷本身出錯時，這裡不一定看得出來。
    """
    expected = {
        str(item["id"]): {str(point["id"]) for point in item.get("points", [])}
        for item in items
    }
    for page in page_ranges(body):
        nodes = [node for root in page.elements for node in root.iter("*")]

        def marks(name, nodes=nodes):
            return {node.get(name) for node in nodes} - {None}

        headers = marks(_HEADER_MARK)
        if not headers:
            continue
        owner = next(iter(headers))
        if (
            len(headers) > 1
            or marks(_ROW_MARK) - headers
            or (marks(_TABLE_MARK) and marks(_POINT_MARK) != expected[owner])
        ):
            raise ReportRenderError("ITEM_PAGE_MISMATCH")


def _remove_marks(document) -> None:
    for part in _parts(document):
        for node in part._element.iter("*"):
            for name in _MARKS:
                node.attrib.pop(name, None)


def _render_paragraph(paragraph, context, fields, photos, preview):
    # 不覆寫 paragraph.text，才能保留 runs、表格及既有圖片的版面與格式。
    nodes = list(paragraph._p.iter(qn("w:t")))
    text = "".join(n.text or "" for n in nodes).translate(SMART_QUOTES)
    for match in reversed(list(_MARKER.finditer(text))):
        token = match.group(0)
        if BLOCK_RE.fullmatch(token):
            replacement = ""
        else:
            name = match.group(1).strip()
            path = fields[name]
            # 舊 mapping 路徑不可改；缺失欄位依名稱讀每處缺失，不能印 comment。
            if name in {"缺失項次", "缺失說明"}:
                path = {
                    "缺失項次": "deficiency.item_number",
                    "缺失說明": "deficiency.description",
                }[name]
            replacement = field_value(path, context, preview=preview)
            if path == "inspection_result.actual_condition":
                keep_measurement_words(paragraph)
            if name in REQUIRED_FIELDS and not replacement.strip():
                raise ReportRenderError("REQUIRED_FIELD_EMPTY")
        start, end = match.span()
        offset = 0
        prefix = ""
        first = None
        for node in nodes:
            content = node.text or ""
            stop = offset + len(content)
            if offset <= start < stop:
                first = node
                prefix = content[: start - offset]
                node.text = prefix
            if first is not None and offset < end:
                suffix = content[max(0, end - offset) :] if stop >= end else ""
                if node is first:
                    node.text = prefix + replacement + suffix
                else:
                    node.text = suffix
            offset = stop
        if first is None or BLOCK_RE.fullmatch(token):
            continue
        path = fields[match.group(1).strip()]
        if path in {"render.page_number", "render.page_count"}:
            code = "PAGE" if path == "render.page_number" else "NUMPAGES"
            _insert_object(first, prefix, replacement, _field_code(code))
        elif path in {
            "evidence.image",
            "company.logo",
            "deficiency.before_photo",
            "deficiency.during_photo",
            "deficiency.after_photo",
        }:
            if path == "evidence.image":
                if context.photo is None:
                    raise ReportRenderError("PHOTO_FIELD_OUTSIDE_BLOCK")
                digest = context.photo["office_sha256"]
            else:
                digest = read_path(context.model, path)
                if not digest:
                    continue
            raw = photos.get(digest)
            if not isinstance(raw, bytes) or sha256(raw).hexdigest() != digest:
                raise ReportRenderError("ASSET_UNAVAILABLE")
            run = Run(OxmlElement("w:r"), paragraph)
            try:
                embedded = _docx_thumbnail(raw, (6.35, 5.08))
                with Image.open(BytesIO(raw)) as image:
                    scale = min(
                        PHOTO_CUSTOM_BOX_INCHES[0] / image.width,
                        PHOTO_CUSTOM_BOX_INCHES[1] / image.height,
                    )
                    width, height = image.width * scale, image.height * scale
                run.add_picture(
                    BytesIO(embedded),
                    width=Inches(width),
                    height=Inches(height),
                )
            except Exception as exc:
                raise ReportRenderError("ASSET_UNAVAILABLE") from exc
            drawing = run._r.find(qn("w:drawing"))
            _insert_object(first, prefix, replacement, [drawing])
        elif "\n" in replacement or "\r" in replacement:
            # w:t 內的裸換行在 Word／LibreOffice 會正規化成空白；用 w:br。
            elements = []
            lines = replacement.replace("\r\n", "\n").replace("\r", "\n")
            for index, line in enumerate(lines.split("\n")):
                if index:
                    elements.append(OxmlElement("w:br"))
                line_text = OxmlElement("w:t")
                line_text.set(qn("xml:space"), "preserve")
                line_text.text = line
                elements.append(line_text)
            _insert_object(first, prefix, replacement, elements)


def _insert_object(node, prefix, replacement, elements):
    content = node.text or ""
    suffix = content[len(prefix) + len(replacement) :]
    node.text = prefix
    for element in elements:
        node.addnext(element)
        node = element
    tail = OxmlElement("w:t")
    tail.set(qn("xml:space"), "preserve")
    tail.text = suffix
    node.addnext(tail)


def _page_field():
    result = []
    for kind in ("begin", "separate", "end"):
        field = OxmlElement("w:fldChar")
        field.set(qn("w:fldCharType"), kind)
        result.append(field)
        if kind == "begin":
            instruction = OxmlElement("w:instrText")
            instruction.text = " PAGE "
            result.append(instruction)
        elif kind == "separate":
            value = OxmlElement("w:t")
            value.text = "1"
            result.append(value)
    return result


def _page_fields():
    """建立 Word 頁碼與總頁數欄位。"""
    return _page_field(), _field_code("NUMPAGES")


def _field_code(instruction: str):
    result = []
    for kind in ("begin", "separate", "end"):
        field = OxmlElement("w:fldChar")
        field.set(qn("w:fldCharType"), kind)
        result.append(field)
        if kind == "begin":
            code = OxmlElement("w:instrText")
            code.text = f" {instruction} "
            result.append(code)
        elif kind == "separate":
            value = OxmlElement("w:t")
            value.text = "1"
            result.append(value)
    return result


# 檔案屬性標題上限；超長名稱截斷，避免撐壞檔案檢視器的標題列。
_TITLE_MAX_CHARS = 200
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]+")
# 快照沒有產製時間（只有合成資料會發生）時的固定值，確保輸出可重現。
_NO_TIMESTAMP = datetime(1970, 1, 1, tzinfo=UTC)


def _clean_title(value: str) -> str:
    """去除控制字元、收斂空白並限長；結果可能為空字串。"""
    text = " ".join(_CONTROL_CHARS.sub(" ", value).split())
    return text[:_TITLE_MAX_CHARS].strip()


def _set_report_properties(document, model: Mapping[str, Any]) -> None:
    """設定正式檔的檔案屬性（#1264）；內建版面與自訂樣板共用。

    標題用報告名稱，沒有名稱就用「文件編號 工程名稱」；作者與最後修改者
    留空；說明清除 python-docx 預設字樣；建立與修改時間取快照的
    ``generated_at``，同一快照重新輸出才會得到相同的檔案。
    """
    properties = document.core_properties
    report = model.get("report", {})
    name = _clean_title(_text(report.get("name")))
    properties.title = name or _clean_title(
        f"{_text(report.get('document_number'))} "
        f"{_text(model.get('project', {}).get('name'))}"
    )
    properties.author = ""
    properties.last_modified_by = ""
    properties.comments = ""
    stamp = _NO_TIMESTAMP
    raw = model.get("generated_at")
    if isinstance(raw, str):
        try:
            stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            pass
        else:
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=UTC)
    stamp = stamp.astimezone(UTC).replace(microsecond=0, tzinfo=None)
    properties.created = stamp
    properties.modified = stamp


def _render_builtin_report(
    model: Mapping[str, Any],
    photos: Mapping[str, bytes],
    *,
    preview: bool,
):
    """RPT-R07：將內建通用版型展開為每任務一表及分組照片頁。"""
    if model.get("format_version", 1) >= 2:
        from app.services.report_docx_v2 import render_print_v2

        return render_print_v2(model, photos)
    document = Document()
    configure_builtin_document(document)
    section = document.sections[0]
    from docx.enum.style import WD_STYLE_TYPE

    title_style = cast(
        ParagraphStyle,
        document.styles.add_style("IFTitle", WD_STYLE_TYPE.PARAGRAPH),
    )
    set_font(title_style, size=FONT_TITLE_PT, bold=True)
    title_style.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_style.paragraph_format.space_after = Pt(TITLE_SPACE_AFTER_PT)
    title_style.paragraph_format.keep_with_next = True
    section_style = cast(
        ParagraphStyle,
        document.styles.add_style("IFSection", WD_STYLE_TYPE.PARAGRAPH),
    )
    set_font(section_style, size=FONT_SECTION_PT, bold=True)
    section_style.paragraph_format.space_before = Pt(SECTION_SPACE_BEFORE_PT)
    section_style.paragraph_format.space_after = Pt(SECTION_SPACE_AFTER_PT)
    section_style.paragraph_format.keep_with_next = True
    root_context = RenderContext(model)
    project_name = field_value("project.name", root_context, preview=preview)
    document_number = field_value(
        "report.document_number", root_context, preview=preview
    )
    revision = field_value(
        "report.revision_label", root_context, preview=preview
    )
    if not project_name.strip() or not document_number.strip():
        raise ReportRenderError("REQUIRED_FIELD_EMPTY")
    header = section.header
    header.paragraphs[0].text = ""
    header_table = header.add_table(1, 2, Cm(PAGE_WIDTH_CM))
    set_table_widths(header_table, HEADER_WIDTHS_CM)
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "nil")
        append_ordered(borders, border)
    append_ordered(header_table._tbl.tblPr, borders)
    for cell in header_table.rows[0].cells:
        set_cell_margins(
            cell,
            top=CELL_MARGIN_ZERO_TWIPS,
            start=CELL_MARGIN_ZERO_TWIPS,
            bottom=HEADER_MARGIN_BOTTOM_TWIPS,
            end=CELL_MARGIN_ZERO_TWIPS,
        )
        set_cell_border(
            cell,
            bottom={
                "val": "single",
                "sz": str(HEADER_BOTTOM_BORDER_SIZE),
                "color": BRAND,
            },
        )
    header_table.cell(0, 0).paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.LEFT
    header_table.cell(0, 1).paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
    header_table.cell(0, 0).text = project_name
    if preview:
        revision = revision.removesuffix("／PREVIEW")
    report_date = field_value("report.date", root_context, preview=preview)
    header_table.cell(0, 1).text = f"{document_number}　{revision}" + (
        f"\n報告日期：{report_date}" if report_date else ""
    )
    for run in header_table.cell(0, 0).paragraphs[0].runs:
        set_font(run, size=FONT_PROJECT_HEADER_PT, bold=True)
    for run in header_table.cell(0, 1).paragraphs[0].runs:
        set_font(run, size=FONT_SMALL_PT, color=MUTED)
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_paragraph_border(
        footer,
        "top",
        color=RULE,
        size=FOOTER_BORDER_SIZE,
        space=FOOTER_BORDER_SPACE_PT,
    )
    run = footer.add_run("第 ")
    set_font(run, size=FONT_SMALL_PT, color=MUTED)
    for element in _page_field():
        run = footer.add_run()
        set_font(run, size=FONT_SMALL_PT, color=MUTED)
        run._r.append(element)
    run = footer.add_run(" 頁／共 ")
    set_font(run, size=FONT_SMALL_PT, color=MUTED)
    for element in _field_code("NUMPAGES"):
        run = footer.add_run()
        set_font(run, size=FONT_SMALL_PT, color=MUTED)
        run._r.append(element)
    run = footer.add_run(" 頁")
    set_font(run, size=FONT_SMALL_PT, color=MUTED)
    _set_report_properties(document, model)
    document.core_properties.identifier = "inspectflow:report-mvp:v2"
    optional_pages = model.get("report", {}).get("optional_pages", [])

    def title_line(value):
        paragraph = document.add_paragraph(style="IFTitle")
        run = paragraph.add_run(value)
        set_font(run, size=FONT_TITLE_PT, bold=True)
        set_character_spacing(run, TITLE_CHARACTER_SPACING_TWENTIETHS)
        set_paragraph_border(
            paragraph,
            "bottom",
            color=BRAND,
            size=PHOTO_HEADING_BORDER_SIZE,
            space=PHOTO_HEADING_BORDER_SPACE_PT,
        )
        return paragraph

    if "cover" in optional_pages:
        title_line("封面送審表")
        for name in ("文件名稱", "專業別", "種類", "會簽意見"):
            path = FIELD_CATALOG[name][1]
            value = field_value(path, root_context, preview=preview)
            if value:
                document.add_paragraph(f"{name}：{value}")
        document.add_paragraph("業主簽認：________________")
        document.add_page_break()
    if "application" in optional_pages:
        title_line("查驗申請單")
        for name in (
            "申請填表日期",
            "承商",
            "查驗類別",
            "規範圖號",
            "自主查驗結果",
        ):
            path = FIELD_CATALOG[name][1]
            value = field_value(path, root_context, preview=preview)
            if value:
                document.add_paragraph(f"{name}：{value}")
        document.add_paragraph("業主審核：________________")
        document.add_page_break()

    def labeled_table(rows):
        values = dict(rows)
        table = document.add_table(
            rows=5 + bool(values.get("協力廠商")), cols=4
        )
        set_table_widths(table, INFO_WIDTHS_CM)
        set_table_borders(table)

        def put(row, col, label, value, *, merge=False):
            cell = table.cell(row, col)
            cell.text = label if col % 2 == 0 else value
            if col % 2 == 0:
                set_cell_shading(cell, PALE)
            for paragraph in cell.paragraphs:
                for run in paragraph.runs:
                    set_font(
                        run,
                        size=(
                            FONT_INFO_LABEL_PT
                            if col % 2 == 0
                            else FONT_INFO_VALUE_PT
                        ),
                        bold=col % 2 == 0,
                    )
                    if col % 2 == 0 and len(label) == 2:
                        set_character_spacing(
                            run,
                            INFO_TWO_CHARACTER_SPACING_TWENTIETHS,
                        )
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            set_cell_margins(
                cell,
                top=(
                    INFO_LABEL_MARGIN_TOP_TWIPS
                    if col % 2 == 0
                    else INFO_VALUE_MARGIN_TOP_TWIPS
                ),
                start=(
                    INFO_LABEL_MARGIN_HORIZONTAL_TWIPS
                    if col % 2 == 0
                    else INFO_VALUE_MARGIN_HORIZONTAL_TWIPS
                ),
                bottom=(
                    INFO_LABEL_MARGIN_TOP_TWIPS
                    if col % 2 == 0
                    else INFO_VALUE_MARGIN_TOP_TWIPS
                ),
                end=(
                    INFO_LABEL_MARGIN_HORIZONTAL_TWIPS
                    if col % 2 == 0
                    else INFO_VALUE_MARGIN_HORIZONTAL_TWIPS
                ),
            )
            if merge:
                cell.merge(table.cell(row, 3))

        put(0, 0, "工程名稱", "")
        put(0, 1, "", values.get("工程名稱", ""), merge=True)
        rows = (
            ("檢查表", "分項名稱"),
            ("位置", "日期"),
            ("檢查人員", "業務編號"),
        )
        for row_index, (left, right) in enumerate(rows, 1):
            put(row_index, 0, left, "")
            put(row_index, 1, "", values.get(left, ""))
            put(row_index, 2, right, "")
            put(row_index, 3, "", values.get(right, ""))
        cursor = 4
        if values.get("協力廠商"):
            put(cursor, 0, "協力廠商", "")
            put(cursor, 1, "", values["協力廠商"], merge=True)
            cursor += 1
        put(cursor, 0, "施工流程", "")
        workflow = values.get("施工流程", "")
        # 「施工後」是舊表單值；相容既有資料，一律對應到「施工完成」。
        selected_workflow = {
            "施工前": "施工前",
            "施工中": "施工中",
            "施工完成": "施工完成",
            "施工後": "施工完成",
        }.get(workflow, "")
        choices = ("施工前", "施工中", "施工完成")
        line = "　".join(
            ("■" if choice == selected_workflow else "□") + choice
            for choice in choices
        )
        put(cursor, 1, "", line, merge=True)
        for row in table.rows:
            mark_cant_split(row)
            set_row_min_height(row, INFO_ROW_MIN_CM)
        return table

    for item_index, item in enumerate(model.get("inspection_items", []), 1):
        item_context = RenderContext(model, item)
        if item_index > 1:
            document.add_page_break()
        title_line("自主檢查表")
        point_rows = item.get("points", [])
        workflow = model.get("report", {}).get("text_fields", {})
        workflow_text = _text(workflow.get("form.report.workflow"))
        labeled_table(
            [
                ("工程名稱", project_name),
                (
                    "業務編號",
                    field_value(
                        "project.business_number",
                        root_context,
                        preview=preview,
                    ),
                ),
                (
                    "檢查表",
                    field_value(
                        "inspection_item.section",
                        item_context,
                        preview=preview,
                    ),
                ),
                (
                    "分項名稱",
                    field_value(
                        "inspection_item.task_name",
                        item_context,
                        preview=preview,
                    ),
                ),
                (
                    "位置",
                    field_value(
                        "inspection_item.location",
                        item_context,
                        preview=preview,
                    ),
                ),
                (
                    "日期",
                    format_date(
                        field_value(
                            "inspection_item.date",
                            item_context,
                            preview=preview,
                        )
                    ),
                ),
                (
                    "檢查人員",
                    field_value(
                        "inspection_item.inspector_label",
                        item_context,
                        preview=preview,
                    ),
                ),
            ]
            + (
                [
                    (
                        "協力廠商",
                        _text(workflow.get("form.company.contractor")),
                    )
                ]
                if workflow.get("form.company.contractor")
                else []
            )
            + [
                (
                    "施工流程",
                    workflow_text,
                )
            ]
        )
        separator = document.add_paragraph()
        separator.paragraph_format.space_before = Pt(PARAGRAPH_ZERO_SPACE_PT)
        separator.paragraph_format.space_after = Pt(
            INFO_SEPARATOR_SPACE_AFTER_PT
        )
        separator.paragraph_format.line_spacing = Pt(INFO_SEPARATOR_HEIGHT_PT)
        set_font(separator.add_run(), size=INFO_SEPARATOR_HEIGHT_PT)
        table = document.add_table(rows=1, cols=7)
        set_table_widths(table, POINT_WIDTHS_CM)
        set_table_borders(table)
        mark_header_row(table.rows[0])
        set_row_min_height(table.rows[0], CHECKLIST_HEADER_MIN_CM)
        headers = (
            "序號",
            "檢查項目",
            "檢查標準",
            "實測值",
            "結果",
            "備註",
            "照片編號",
        )
        for cell, label in zip(table.rows[0].cells, headers, strict=True):
            cell.text = label
            cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
            set_cell_shading(cell, PALE)
            set_cell_margins(cell)
            for run in cell.paragraphs[0].runs:
                set_font(run, size=FONT_BODY_PT, bold=True)
        outcomes = []
        for point in point_rows:
            result = point.get("result") or {}
            outcome = str(result.get("outcome") or "")
            outcomes.append(outcome)
            outcome_labels = {
                "PASS": "符合",
                "FAIL": "不符合",
                "NA": "不適用",
            }
            point_context = RenderContext(model, item, point)
            measurement_text = field_value(
                "inspection_result.actual_condition",
                point_context,
                preview=preview,
            )
            standard_text = field_value(
                "inspection_result.standard",
                point_context,
                preview=preview,
            )
            severity = result.get("severity")
            severity_label = {
                "MINOR": "輕微",
                "MODERATE": "一般",
                "SEVERE": "嚴重",
            }.get(str(severity), "")
            note_lines: list[tuple[str, bool]] = []
            if severity_label:
                note_lines.append((f"嚴重度：{severity_label}", True))
            if result.get("na_reason"):
                note_lines.append((_text(result["na_reason"]), False))
            if result.get("comment"):
                note_lines.append(
                    (
                        field_value(
                            "inspection_result.note",
                            point_context,
                            preview=preview,
                        ),
                        False,
                    )
                )
            photos_for_point = [
                number
                for number, photo_context in enumerate(
                    (
                        photo
                        for source_item in model.get("inspection_items", [])
                        for photo in sorted(
                            source_item.get("photos", []),
                            key=lambda p: not p.get("is_overview", False),
                        )
                    ),
                    1,
                )
                if str(point.get("id")) in photo_context.get("point_ids", [])
            ]
            cells = table.add_row().cells
            mark_cant_split(table.rows[-1])
            set_row_min_height(table.rows[-1], CHECKLIST_ROW_MIN_CM)
            point_title = field_value(
                "inspection_result.title",
                point_context,
                preview=preview,
            )
            point_instruction = field_value(
                "inspection_result.instruction",
                point_context,
                preview=preview,
            )
            values = (
                field_value(
                    "inspection_result.item_number",
                    point_context,
                    preview=preview,
                ),
                point_title,
                standard_text,
                measurement_text or "—",
                None,
                None,
                number_ranges(photos_for_point),
            )
            for index, (cell, value) in enumerate(
                zip(cells, values, strict=True)
            ):
                if index == 4:
                    _checkbox_lines(
                        cell,
                        ("符合", "不符合", "不適用"),
                        {outcome_labels.get(outcome, "")},
                    )
                elif index == 1:
                    cell.text = ""
                    title_run = cell.paragraphs[0].add_run(value or "")
                    set_font(title_run, size=FONT_POINT_NAME_PT, bold=True)
                    if point_instruction:
                        paragraph = cell.add_paragraph()
                        paragraph.paragraph_format.space_before = Pt(
                            PARAGRAPH_ZERO_SPACE_PT
                        )
                        paragraph.paragraph_format.space_after = Pt(
                            PARAGRAPH_ZERO_SPACE_PT
                        )
                        paragraph.paragraph_format.line_spacing = (
                            PHOTO_PARAGRAPH_LINE_SPACING
                        )
                        instruction_run = paragraph.add_run(point_instruction)
                        set_font(
                            instruction_run,
                            size=FONT_POINT_DESCRIPTION_PT,
                            color=MUTED,
                        )
                elif index == 5:
                    cell.text = ""
                    for note_index, (note_text, bold) in enumerate(note_lines):
                        paragraph = (
                            cell.paragraphs[0]
                            if note_index == 0
                            else cell.add_paragraph()
                        )
                        paragraph.paragraph_format.space_before = Pt(
                            PARAGRAPH_ZERO_SPACE_PT
                        )
                        paragraph.paragraph_format.space_after = Pt(
                            PARAGRAPH_ZERO_SPACE_PT
                        )
                        paragraph.paragraph_format.line_spacing = (
                            PHOTO_PARAGRAPH_LINE_SPACING
                        )
                        note_run = paragraph.add_run(note_text)
                        set_font(
                            note_run,
                            size=FONT_BODY_PT if bold else FONT_RESULT_NOTE_PT,
                            bold=bold,
                            color=INK if bold else MUTED,
                        )
                elif index == 3 and not measurement_text:
                    cell.text = "—"
                    set_font(
                        cell.paragraphs[0].runs[0],
                        size=FONT_MEASUREMENT_EMPTY_PT,
                    )
                    cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
                else:
                    cell.text = value or ""
                if index == 3:
                    # cell.text 會重建段落，必須在寫入之後設定。
                    for paragraph in cell.paragraphs:
                        keep_measurement_words(paragraph)
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                set_cell_margins(
                    cell,
                    top=CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS,
                    start=CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS,
                    bottom=CHECKLIST_CELL_MARGIN_TOP_BOTTOM_TWIPS,
                    end=CHECKLIST_CELL_MARGIN_HORIZONTAL_TWIPS,
                )
                if outcome == "FAIL":
                    set_cell_shading(cell, PALE_FAIL)
                if index == 0 and outcome == "FAIL":
                    set_cell_border(
                        cell,
                        left={
                            "val": "single",
                            "sz": str(FAIL_LEFT_BORDER_SIZE),
                            "color": GRID,
                        },
                    )
                if index in (0, 6):
                    cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
        total_cells = table.add_row().cells
        total_cells[0].merge(total_cells[-1])
        total_cells[0].text = ""
        total_paragraph = total_cells[0].paragraphs[0]
        total_paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        run = total_paragraph.add_run("合計 ")
        set_font(run, size=FONT_TOTAL_PT)
        run = total_paragraph.add_run(str(len(outcomes)))
        set_font(run, size=FONT_TOTAL_PT, bold=True)
        run = total_paragraph.add_run(" 項　")
        set_font(run, size=FONT_TOTAL_PT)
        for index, (code, label) in enumerate(
            (("PASS", "符合"), ("FAIL", "不符合"), ("NA", "不適用"))
        ):
            if index:
                run = total_paragraph.add_run("　")
                set_font(run, size=FONT_TOTAL_PT)
            run = total_paragraph.add_run(label + " ")
            set_font(run, size=FONT_TOTAL_PT)
            run = total_paragraph.add_run(str(outcomes.count(code)))
            set_font(run, size=FONT_TOTAL_PT, bold=True)
        set_cell_shading(total_cells[0], PALE_TOTAL)
        mark_cant_split(table.rows[-1])
        set_row_min_height(table.rows[-1], CHECKLIST_TOTAL_MIN_CM)
        if "FAIL" in outcomes:
            heading = document.add_paragraph(style="IFSection")
            heading.add_run("缺失複查")
            set_paragraph_border(
                heading,
                "left",
                color=BRAND,
                size=SECTION_BORDER_SIZE,
                space=SECTION_BORDER_SPACE_PT,
            )
            review_table = document.add_table(rows=1, cols=3)
            set_table_widths(review_table, REVIEW_WIDTHS_CM)
            set_table_borders(review_table)
            for cell, label in zip(
                review_table.rows[0].cells,
                ("序號", "缺失說明", "嚴重度"),
                strict=True,
            ):
                cell.text = label
                set_cell_shading(cell, PALE)
                for run in cell.paragraphs[0].runs:
                    set_font(run, bold=True)
            for point in point_rows:
                if (point.get("result") or {}).get("outcome") == "FAIL":
                    review_context = RenderContext(model, item, point)
                    sequence = field_value(
                        "inspection_result.item_number",
                        review_context,
                        preview=preview,
                    )
                    title = field_value(
                        "inspection_result.title",
                        review_context,
                        preview=preview,
                    )
                    comment = field_value(
                        "inspection_result.note",
                        review_context,
                        preview=preview,
                    )
                    cells = review_table.add_row().cells
                    values = (
                        sequence,
                        f"{title}：{comment}",
                        {
                            "MINOR": "輕微",
                            "MODERATE": "一般",
                            "SEVERE": "嚴重",
                        }.get(
                            str((point.get("result") or {}).get("severity")),
                            "",
                        ),
                    )
                    for cell, value in zip(cells, values, strict=True):
                        cell.text = value
            note = document.add_paragraph()
            note.paragraph_format.space_after = Pt(SECTION_SPACE_AFTER_PT)
            followup = document.add_table(rows=1, cols=1)
            set_table_widths(followup, (PAGE_WIDTH_CM,))
            set_table_borders(followup)
            set_row_min_height(followup.rows[0], REVIEW_ROW_MIN_CM)
            followup.cell(0, 0).text = (
                "改善照片：　　　　　　　　　複查日期：＿＿＿＿＿＿　"
                "複查人員：＿＿＿＿＿＿"
            )
        signature = document.add_table(rows=1, cols=4)
        set_table_widths(signature, (SIGNATURE_WIDTH_CM,) * 4)
        set_table_borders(
            signature,
            inside_h=TABLE_BORDER_NONE_SIZE,
        )
        set_row_min_height(signature.rows[0], SIGNATURE_HEIGHT_CM)
        for cell, label in zip(
            signature.rows[0].cells,
            ("檢查人員簽名", "", "工地主任簽名", ""),
            strict=True,
        ):
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            set_cell_margins(
                cell,
                top=SIGNATURE_MARGIN_TOP_TWIPS,
                start=SIGNATURE_MARGIN_HORIZONTAL_TWIPS,
                bottom=SIGNATURE_MARGIN_BOTTOM_TWIPS,
                end=SIGNATURE_MARGIN_HORIZONTAL_TWIPS,
            )
            cell.text = label
            for run in cell.paragraphs[0].runs:
                set_font(run, size=FONT_SMALL_PT, color=MUTED)

    photo_number = 0
    for item in model.get("inspection_items", []):
        photos_for_item = sorted(
            item.get("photos", []),
            key=lambda photo: not photo.get("is_overview", False),
        )
        photo_notes = [
            field_value(
                "evidence.note",
                RenderContext(model, item, photo=photo),
                preview=preview,
            )
            for photo in photos_for_item
        ]
        photo_rows = _photo_page_rows(
            photos_for_item,
            photo_notes,
            first_photo_number=photo_number + 1,
        )
        photo_number += len(photos_for_item)
        photo_batches = _photo_page_batches(photo_rows)
        for batch_index, batch in enumerate(photo_batches):
            photo_item_context = RenderContext(model, item)
            photo_title = document.add_paragraph(style="IFTitle")
            photo_title.paragraph_format.page_break_before = True
            photo_title.add_run("查驗照片頁")
            set_paragraph_border(
                photo_title,
                "bottom",
                color=BRAND,
                size=PHOTO_HEADING_BORDER_SIZE,
                space=PHOTO_HEADING_BORDER_SPACE_PT,
            )
            ribbon = document.add_paragraph()
            ribbon.add_run(
                "項目："
                + field_value(
                    "inspection_item.section",
                    photo_item_context,
                    preview=preview,
                )
                + "　查驗單："
                + field_value(
                    "inspection_item.task_name",
                    photo_item_context,
                    preview=preview,
                )
                + f"　本項共 {len(photos_for_item)} 張"
                + ("（續）" if batch_index else "")
            )
            for run in ribbon.runs:
                set_font(run, size=FONT_SMALL_PT, color=MUTED)
            ribbon.paragraph_format.space_after = Pt(
                PHOTO_RIBBON_SPACE_AFTER_PT
            )
            table = document.add_table(rows=0, cols=2)
            set_table_widths(table, PHOTO_WIDTHS_CM)
            set_table_borders(table)
            for page_row in batch:
                photo = page_row.photo
                photo_number = page_row.photo_number
                row = table.add_row()
                mark_cant_split(row)
                set_row_min_height(
                    row,
                    (
                        PHOTO_CONTINUATION_ROW_MIN_CM
                        if page_row.continuation
                        else PHOTO_ROW_MIN_CM
                    ),
                )
                cells = row.cells
                if page_row.continuation:
                    cell = cells[0].merge(cells[1])
                    set_cell_margins(
                        cell,
                        top=PHOTO_CELL_MARGIN_TWIPS,
                        start=PHOTO_CELL_MARGIN_TWIPS,
                        bottom=PHOTO_CELL_MARGIN_TWIPS,
                        end=PHOTO_CELL_MARGIN_TWIPS,
                    )
                    cell.text = ""
                    heading = cell.paragraphs[0]
                    heading.paragraph_format.keep_together = True
                    heading.paragraph_format.space_before = Pt(
                        PARAGRAPH_ZERO_SPACE_PT
                    )
                    heading.paragraph_format.space_after = Pt(
                        PHOTO_TITLE_SPACE_AFTER_PT
                    )
                    heading.paragraph_format.line_spacing = (
                        PHOTO_PARAGRAPH_LINE_SPACING
                    )
                    set_paragraph_shading(heading, PHOTO_TITLE_BACKGROUND)
                    title_run = heading.add_run(
                        f"照片 {photo_number}（註記續）"
                    )
                    set_font(title_run, size=FONT_PHOTO_TITLE_PT, bold=True)
                    paragraph = cell.add_paragraph()
                    paragraph.paragraph_format.keep_together = True
                    paragraph.paragraph_format.space_before = Pt(
                        PARAGRAPH_ZERO_SPACE_PT
                    )
                    paragraph.paragraph_format.space_after = Pt(
                        PARAGRAPH_ZERO_SPACE_PT
                    )
                    paragraph.paragraph_format.line_spacing = (
                        PHOTO_PARAGRAPH_LINE_SPACING
                    )
                    label_run = paragraph.add_run("註記：")
                    set_font(
                        label_run,
                        size=FONT_PHOTO_LABEL_PT,
                        bold=True,
                        color=MUTED,
                    )
                    value_run = paragraph.add_run(page_row.caption)
                    set_font(
                        value_run,
                        size=FONT_PHOTO_VALUE_PT,
                    )
                    continue
                for cell in cells:
                    set_cell_margins(
                        cell,
                        top=PHOTO_CELL_MARGIN_TWIPS,
                        start=PHOTO_CELL_MARGIN_TWIPS,
                        bottom=PHOTO_CELL_MARGIN_TWIPS,
                        end=PHOTO_CELL_MARGIN_TWIPS,
                    )
                cells[0].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                cells[0].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
                cells[0].paragraphs[0].paragraph_format.keep_together = True
                cells[1].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
                digest = photo.get("office_sha256")
                raw = photos.get(digest) if isinstance(digest, str) else None
                if raw:
                    with Image.open(BytesIO(raw)) as image:
                        width, height = image.size
                    scale = min(
                        PHOTO_BOX_CM[0] / width,
                        PHOTO_BOX_CM[1] / height,
                    )
                    cells[0].paragraphs[0].add_run().add_picture(
                        BytesIO(_docx_thumbnail(raw)),
                        width=Cm(width * scale),
                        height=Cm(height * scale),
                    )
                else:
                    cells[0].text = "照片不可用"
                points = [
                    point
                    for point in item.get("points", [])
                    if str(point.get("id")) in photo.get("point_ids", [])
                ]
                outcome_labels = {
                    "PASS": "符合",
                    "FAIL": "不符合",
                    "NA": "不適用",
                }
                # RPT-R03：只有總覽照片寫「總覽」。項次照片依項次順序列出
                # 判定，沒有收錄判定的寫「—」，才看得出是哪個項次沒有，
                # 也不會讓「符合」看起來像是全部項次的結果。
                result_text = (
                    "、".join(
                        outcome_labels.get(
                            str((point.get("result") or {}).get("outcome")),
                            "—",
                        )
                        for point in points
                    )
                    or "總覽"
                )
                if "不符合" in result_text:
                    result_text = PHOTO_RESULT_FAIL_PREFIX + result_text
                photo_context = RenderContext(
                    model, item, photo=photo, photo_number=photo_number
                )
                time_label = field_value(
                    "evidence.time_label", photo_context, preview=preview
                )
                timestamp = field_value(
                    "evidence.created_at", photo_context, preview=preview
                )
                details = [
                    ("照片編號", str(photo_number)),
                    (
                        "項目",
                        field_value(
                            "inspection_item.section",
                            photo_context,
                            preview=preview,
                        ),
                    ),
                    (
                        "序號",
                        "、".join(
                            field_value(
                                "inspection_result.item_number",
                                RenderContext(model, item, point),
                                preview=preview,
                            )
                            for point in points
                        )
                        or "總覽",
                    ),
                    (
                        "位置",
                        field_value(
                            "evidence.location",
                            photo_context,
                            preview=preview,
                        ),
                    ),
                    (time_label, timestamp),
                    (
                        "註記",
                        page_row.caption,
                    ),
                    ("結果", result_text),
                ]
                cells[1].text = ""
                heading = cells[1].paragraphs[0]
                heading.paragraph_format.keep_together = True
                heading.paragraph_format.space_before = Pt(
                    PARAGRAPH_ZERO_SPACE_PT
                )
                heading.paragraph_format.space_after = Pt(
                    PHOTO_TITLE_SPACE_AFTER_PT
                )
                heading.paragraph_format.line_spacing = (
                    PHOTO_PARAGRAPH_LINE_SPACING
                )
                set_paragraph_shading(heading, PHOTO_TITLE_BACKGROUND)
                title_run = heading.add_run(f"照片 {photo_number}")
                set_font(title_run, size=FONT_PHOTO_TITLE_PT, bold=True)
                for label, value in details[1:]:
                    # 沒有註記就不印「註記：」空行（續片走上方獨立分支）。
                    if label == "註記" and not value:
                        continue
                    paragraph = cells[1].add_paragraph()
                    paragraph.paragraph_format.keep_together = True
                    paragraph.paragraph_format.space_before = Pt(
                        PARAGRAPH_ZERO_SPACE_PT
                    )
                    paragraph.paragraph_format.space_after = Pt(
                        PARAGRAPH_ZERO_SPACE_PT
                    )
                    paragraph.paragraph_format.line_spacing = (
                        PHOTO_PARAGRAPH_LINE_SPACING
                    )
                    label_run = paragraph.add_run(f"{label}：")
                    set_font(
                        label_run,
                        size=FONT_PHOTO_LABEL_PT,
                        bold=True,
                        color=MUTED,
                    )
                    value_run = paragraph.add_run(value)
                    set_font(
                        value_run,
                        size=FONT_PHOTO_VALUE_PT
                        if label == "註記"
                        and len(value) > PHOTO_CAPTION_SMALL_THRESHOLD
                        else FONT_PHOTO_RESULT_PT,
                        bold=(
                            label == "結果"
                            and PHOTO_RESULT_FAIL_BOLD
                            and "不符合" in value
                        ),
                        color=(
                            PHOTO_RESULT_FAIL_COLOR
                            if label == "結果" and "不符合" in value
                            else INK
                        ),
                    )
    return document


_TEMPLATE_PROPERTIES = (
    "subject",
    "keywords",
    "category",
    "content_status",
    "identifier",
)
_TEMPLATE_APP_PROPERTIES = {"Company", "Manager", "Template", "HyperlinkBase"}
# 自訂屬性、印著樣板第一頁的檔案縮圖，以及做樣板時留下的增益集面板。
_TEMPLATE_PARTS = (
    "/custom-properties",
    "/metadata/thumbnail",
    "/webextensiontaskpanes",
)


def _clear_template_identity(document, model) -> None:
    """正式檔會交給業主，不帶出樣板檔案自己的屬性；其餘與內建版面相同。"""
    _set_report_properties(document, model)
    for name in _TEMPLATE_PROPERTIES:
        setattr(document.core_properties, name, "")
    package = document.part.package
    for key, relationship in list(package.rels.items()):
        if relationship.reltype.endswith(_TEMPLATE_PARTS):
            del package.rels[key]
    for part in package.iter_parts():
        if part.partname != "/docProps/app.xml":
            continue
        root = parse_xml(part.blob)
        for element in list(root):
            if etree.QName(element).localname in _TEMPLATE_APP_PROPERTIES:
                root.remove(element)
        part._blob = serialize_part_xml(root)
    # 封面範本常把主旨、公司等屬性連到內文；屬性清空後要解除連結，否則
    # Word 開檔時會用空值蓋掉頁面上原有的文字。
    for part in _parts(document):
        for binding in list(part._element.iter(qn("w:dataBinding"))):
            binding.getparent().remove(binding)


def _watermark_paragraph(header):
    """浮水印放進頁首既有的段落，不另外占一行。

    多一行會讓頁首變高，每頁排滿的照片被擠到下一頁，預覽的頁數與頁碼
    就和正式檔不同。
    """
    for paragraph in header.paragraphs:
        return paragraph
    # 頁首只有表格或內容控制項時，借用裡面第一個段落。
    for element in header._element.iter(qn("w:p")):
        return Paragraph(element, header)
    return header.add_paragraph()


def _watermarks(document, *, font_name=FONT_NAME):
    """RPT-R13：每種頁首皆含淡斜浮水印，正式文件從原樣板重產。"""
    seen = set()
    index = 0
    for section in document.sections:
        for header in (
            section.header,
            section.first_page_header,
            section.even_page_header,
        ):
            if id(header.part._element) in seen:
                continue
            seen.add(id(header.part._element))
            index += 1
            paragraph = _watermark_paragraph(header)
            pict = OxmlElement("w:pict")
            # VML 名稱不加入全域 namespace map，避免影響其他 DOCX 工作。

            shape_type = etree.SubElement(pict, f"{{{_VML}}}shapetype")
            shape_type.set("id", "_x0000_t136")
            shape_type.set("coordsize", "21600,21600")
            shape_type.set(f"{{{_OFFICE}}}spt", "136")
            shape_type.set("adj", "10800")
            shape_type.set("path", "m@7,0l@8,0m@5,21600l@6,21600e")
            formulas = etree.SubElement(shape_type, f"{{{_VML}}}formulas")
            for equation in (
                "sum #0 0 10800",
                "prod #0 2 1",
                "sum 21600 0 @1",
                "sum 0 0 @2",
                "sum 21600 0 @3",
                "if @0 @3 0",
                "if @0 21600 @1",
                "if @0 0 @2",
                "if @0 @4 21600",
                "mid @5 @6",
                "mid @8 @5",
                "mid @7 @8",
                "mid @6 @7",
                "sum @6 0 @5",
            ):
                etree.SubElement(formulas, f"{{{_VML}}}f", eqn=equation)
            type_path = etree.SubElement(shape_type, f"{{{_VML}}}path")
            type_path.set("textpathok", "t")
            type_path.set(f"{{{_OFFICE}}}connecttype", "custom")
            type_path.set(
                f"{{{_OFFICE}}}connectlocs",
                "@9,0;@10,10800;@11,21600;@12,10800",
            )
            type_path.set(f"{{{_OFFICE}}}connectangles", "270,180,90,0")
            type_text = etree.SubElement(shape_type, f"{{{_VML}}}textpath")
            type_text.set("on", "t")
            type_text.set("fitshape", "t")
            handles = etree.SubElement(shape_type, f"{{{_VML}}}handles")
            handle = etree.SubElement(handles, f"{{{_VML}}}h")
            handle.set("position", "#0,bottomRight")
            handle.set("xrange", "6629,14971")
            lock = etree.SubElement(shape_type, f"{{{_OFFICE}}}lock")
            lock.set(f"{{{_VML}}}ext", "edit")
            lock.set("text", "t")
            lock.set("shapetype", "t")
            shape = etree.SubElement(pict, f"{{{_VML}}}shape")
            shape.set("type", "#_x0000_t136")
            shape.set("id", f"InspectFlowPreviewWatermark{index}")
            shape.set(f"{{{_OFFICE}}}spid", f"_x0000_s{2048 + index}")
            # 垂直、水平都只用 mso-position 置中並以內文邊界為準，不再疊
            # margin-top 位移；兩種定位並存時 Word 與其他軟體的解讀會不同。
            shape.set(
                "style",
                f"position:absolute;width:{WATERMARK_WIDTH_PT}pt;"
                f"height:{WATERMARK_HEIGHT_PT}pt;rotation:315;"
                "z-index:-251654144;"
                "mso-position-horizontal:center;"
                "mso-position-horizontal-relative:margin;"
                "mso-position-vertical:center;"
                "mso-position-vertical-relative:margin",
            )
            shape.set("fillcolor", f"#{WATERMARK_COLOR}")
            shape.set("stroked", "f")
            # 放在表格裡的段落時，仍以內文邊界定位，不受儲存格限制。
            shape.set(f"{{{_OFFICE}}}allowincell", "f")
            etree.SubElement(shape, f"{{{_VML}}}fill").set(
                "opacity", WATERMARK_OPACITY
            )
            text = etree.SubElement(shape, f"{{{_VML}}}textpath")
            text.set("on", "t")
            text.set("fitshape", "t")
            text.set(
                "style",
                f'font-family:"{font_name}";font-size:{FONT_WATERMARK_PT}pt',
            )
            text.set("string", "預覽 PREVIEW")
            wrap = etree.SubElement(shape, f"{{{_WORD_OFFICE}}}wrap")
            wrap.set("anchorx", "margin")
            wrap.set("anchory", "margin")
            paragraph.add_run()._r.append(pict)


def render_report_docx(
    view_model: Mapping[str, Any],
    *,
    photo_bytes: Mapping[str, bytes],
    template_docx: bytes | None = None,
    builtin_template: bool = False,
    preview: bool = True,
) -> bytes:
    """以固定 View Model 與 hash 定址照片產生 DOCX，不讀 DB 或檔案。

    photo_bytes 是呼叫端從同份快照擷取的位元組，以 office_sha256 為鍵，
    不是 Storage callback。preview 只控制產物標記，不變更資料快照。
    未提供 template_docx 時使用通用 MVP；自訂樣板必須附 T4 mapping。
    只有可信產製 caller 可要求內建版面，且仍需通過內容摘要比對。
    所有照片先通過 B2，失敗只回傳具問題 ID 的錯誤，T2 負責狀態／重試。
    """
    model = deepcopy(dict(view_model))
    for path in (("project", "name"), ("report", "document_number")):
        value = model.get(path[0], {}).get(path[1])
        if not isinstance(value, str) or not value.strip():
            raise ReportRenderError("REQUIRED_FIELD_EMPTY")
    context = RenderContext(model)
    _check_photos(context, photo_bytes)
    custom = template_docx is not None
    native_builtin = template_docx is None
    if template_docx is None:
        pages = model.get("report", {}).get("optional_pages", [])
        template_docx = build_mvp_template(
            cover="cover" in pages,
            application="application" in pages,
            review=any(
                c.point and failed(c.point) for c in point_contexts(context)
            ),
        )
    try:
        syntax = parse_template(
            template_docx,
            allowed_fields=set(FIELD_CATALOG),
            required_fields=REQUIRED_FIELDS,
        )
    except (TemplatePackageError, TemplateSyntaxError) as exc:
        raise ReportRenderError("INVALID_TEMPLATE") from exc
    fields = {f.name: FIELD_CATALOG[f.name][1] for f in syntax.fields}
    if custom:
        mapping = model.get("template_version", {}).get("mapping", {})
        mapped = {
            f["name"]: f["source_path"] for f in mapping.get("fields", [])
        }
        if (
            mapping.get("schema") != "report-template-mapping-v1"
            or mapped != fields
        ):
            raise ReportRenderError("TEMPLATE_MAPPING_MISMATCH")
    source_document = Document(BytesIO(template_docx))
    native_builtin = native_builtin or (
        builtin_template and is_builtin_mvp_template(template_docx)
    )
    if native_builtin:
        document = _render_builtin_report(model, photo_bytes, preview=preview)
    else:
        document = source_document
        _, *others = _parts(document)
        _render_body(document, context, fields, photo_bytes, preview)
        for part in others:
            _render_container(part, context, fields, photo_bytes, preview)
        _remove_marks(document)
        _clear_template_identity(document, model)
    # 複製列也會複製 drawing ID；重新配號避免 Word 修復文件。
    drawing_id = 0
    for part in _parts(document):
        for drawing in part._element.iter(qn("wp:docPr")):
            drawing_id += 1
            drawing.set("id", str(drawing_id))
    if preview:
        font_name = (
            "Microsoft JhengHei"
            if view_model.get("format_version", 1) >= 2
            else FONT_NAME
        )
        _watermarks(document, font_name=font_name)
    update = OxmlElement("w:updateFields")
    update.set(qn("w:val"), "true")
    append_ordered(document.settings._element, update)
    normalize_properties(document)
    output = BytesIO()
    document.save(output)
    # ZIP 封裝預設寫入當下時間（精度 2 秒）；固定後，同一份快照重試
    # 才會得到位元組相同的檔案（RPT-R29）。
    return canonicalize_docx_package(output.getvalue())
