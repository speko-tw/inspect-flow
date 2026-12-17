"""RPT-R05：僅由固定 View Model 與已凍結資產產生 DOCX。"""

from __future__ import annotations

import re
from collections.abc import Mapping
from copy import deepcopy
from hashlib import sha256
from importlib import import_module
from io import BytesIO
from typing import Any

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches
from docx.table import Table, _Row
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from PIL import Image

from app.report_template_syntax import (
    BLOCK_RE,
    FIELD_RE,
    SMART_QUOTES,
    TemplatePackageError,
    TemplateSyntaxError,
    _container_blocks,
    parse_template,
)
from app.services.report_docx_template import build_mvp_template
from app.services.report_docx_values import (
    RenderContext,
    _text,
    failed,
    field_value,
    format_date,
    photo_contexts,
    point_contexts,
    read_path,
)
from app.services.report_templates import FIELD_CATALOG, REQUIRED_FIELDS

_MARKER = re.compile(r"{{\s*(?:[#/]\s*)?([^{}]+?)\s*}}")
_VML = "urn:schemas-microsoft-com:vml"
_OFFICE = "urn:schemas-microsoft-com:office:office"
etree = import_module("lxml.etree")


class ReportRenderError(ValueError):
    """供 T2 記錄失敗及問題照片 ID；不發布半成品或洩漏檔案路徑。"""

    def __init__(self, code: str, photo_ids: tuple[str, ...] = ()) -> None:
        self.code = code
        self.photo_ids = photo_ids
        super().__init__(code)


_CHECKBOX_FONT = "Arial Unicode MS"
_RESULT_FONT = "Heiti TC"


def _set_result_font(run):
    """讓結果標籤在 PDF 字型子集化後仍保留正確中文字形。"""
    run.font.name = _RESULT_FONT
    run._element.get_or_add_rPr().get_or_add_rFonts().set(
        qn("w:eastAsia"), _RESULT_FONT
    )


def _checkbox_lines(cell, labels, selected_labels):
    """以有完整 U+2610／U+2611 字形的符號呈現唯讀勾選結果。"""
    cell.text = ""
    for index, label in enumerate(labels):
        paragraph = cell.paragraphs[0] if index == 0 else cell.add_paragraph()
        symbol = paragraph.add_run("☑" if label in selected_labels else "☐")
        symbol.font.name = _CHECKBOX_FONT
        symbol._element.get_or_add_rPr().get_or_add_rFonts().set(
            qn("w:eastAsia"), _CHECKBOX_FONT
        )
        label_run = paragraph.add_run(f" {label}")
        _set_result_font(label_run)


def _use_single_frame_with_inner_grid(table):
    """讓外層照片框擁有唯一外框，內表只畫欄列分隔線。"""
    properties = table._tbl.tblPr
    borders = properties.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        properties.append(borders)
    else:
        for child in list(borders):
            borders.remove(child)
    for edge in ("top", "left", "bottom", "right"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "nil")
        borders.append(border)
    for edge in ("insideH", "insideV"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "single")
        border.set(qn("w:sz"), "4")
        border.set(qn("w:space"), "0")
        border.set(qn("w:color"), "auto")
        borders.append(border)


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
    probe = Document().add_paragraph()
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
                image.load()
            probe.add_run().add_picture(BytesIO(raw))
        except Exception:
            invalid.append(str(photo.get("id", "")))
    if invalid:
        raise ReportRenderError(
            "PHOTO_UNAVAILABLE", tuple(dict.fromkeys(invalid))
        )


_JPEG_QUALITY = 88


def _docx_thumbnail(raw: bytes) -> bytes:
    """只縮小 DOCX 內嵌圖；原快照位元組與 SHA-256 保持不變。"""
    with Image.open(BytesIO(raw)) as source:
        if max(source.size) <= 1600:
            return raw
        image = source.copy()
    image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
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
        for element in _container_blocks(cell._element):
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
            contexts = [c for c in contexts if c.point and failed(c.point)]
        for current in contexts:
            clone = deepcopy(element)
            element.addprevious(clone)
            rendered = _Row(clone, table)
            for cell in _row_cells(rendered):
                _render_container(cell, current, fields, photos, preview)
        table._tbl.remove(element)


def _render_container(container, context, fields, photos, preview):
    # RPT-R06／R08：沿用 T4 的透明容器走訪，驗證接受的區塊均須渲染。
    for element in list(_container_blocks(container._element)):
        if element.tag == qn("w:p"):
            _render_paragraph(
                Paragraph(element, container), context, fields, photos, preview
            )
        elif element.tag == qn("w:tbl"):
            _render_table(
                Table(element, container), context, fields, photos, preview
            )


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
            replacement = field_value(path, context, preview=preview)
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
                embedded = _docx_thumbnail(raw)
                with Image.open(BytesIO(raw)) as image:
                    scale = min(2.5 / image.width, 2 / image.height)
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


def _render_builtin_report(
    model: Mapping[str, Any],
    photos: Mapping[str, bytes],
    *,
    preview: bool,
):
    """RPT-R07：將內建通用版型展開為每任務一表及分組照片頁。"""
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Inches

    document = Document()
    section = document.sections[0]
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
    header = section.header.paragraphs[0]
    header.text = "｜".join(
        (
            project_name,
            document_number,
            revision,
        )
    )
    footer = section.footer.paragraphs[0]
    footer.add_run("第 ")
    for element in _page_field():
        footer.add_run()._r.append(element)
    footer.add_run(" 頁／共 ")
    for element in _field_code("NUMPAGES"):
        footer.add_run()._r.append(element)
    footer.add_run(" 頁")
    document.core_properties.author = "InspectFlow"
    document.core_properties.title = "DEMO 自主檢查表"
    document.core_properties.identifier = "inspectflow:report-mvp:v2"
    optional_pages = model.get("report", {}).get("optional_pages", [])
    if "cover" in optional_pages:
        document.add_heading("封面送審表", 0)
        for name in ("文件名稱", "專業別", "種類", "會簽意見"):
            path = FIELD_CATALOG[name][1]
            value = field_value(path, root_context, preview=preview)
            if value:
                document.add_paragraph(f"{name}：{value}")
        document.add_paragraph("業主簽認：________________")
        document.add_page_break()
    if "application" in optional_pages:
        document.add_heading("查驗申請單", 0)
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
        table = document.add_table(rows=len(rows), cols=2)
        table.style = "Table Grid"
        for row, (label, value) in zip(table.rows, rows, strict=True):
            row.cells[0].text = label
            if label == "施工流程":
                choices = ("施工前", "施工中", "施工後")
                _checkbox_lines(
                    row.cells[1],
                    choices,
                    {choice for choice in choices if choice in value},
                )
            else:
                row.cells[1].text = value
        return table

    for item_index, item in enumerate(model.get("inspection_items", []), 1):
        item_context = RenderContext(model, item)
        if item_index > 1:
            document.add_page_break()
        document.add_heading("自主檢查表", 1)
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
                    "查核項目",
                    field_value(
                        "inspection_item.section",
                        item_context,
                        preview=preview,
                    ),
                ),
                (
                    "任務名稱",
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
                        "inspection_item.inspector",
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
        table = document.add_table(rows=1, cols=7)
        table.style = "Table Grid"
        headers = (
            "項次",
            "名稱／查核說明",
            "標準",
            "實測",
            "結果",
            "備註",
            "照片編號",
        )
        for cell, label in zip(table.rows[0].cells, headers, strict=True):
            cell.text = label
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
            note = []
            if severity_label:
                note.append(f"嚴重度：{severity_label}")
            if result.get("na_reason"):
                note.append(_text(result["na_reason"]))
            if result.get("comment"):
                note.append(
                    field_value(
                        "inspection_result.note",
                        point_context,
                        preview=preview,
                    )
                )
            photos_for_point = [
                str(number)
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
            values = (
                field_value(
                    "inspection_result.item_number",
                    point_context,
                    preview=preview,
                ),
                "\n".join(
                    filter(
                        None,
                        (
                            field_value(
                                "inspection_result.title",
                                point_context,
                                preview=preview,
                            ),
                            field_value(
                                "inspection_result.instruction",
                                point_context,
                                preview=preview,
                            ),
                        ),
                    )
                ),
                standard_text,
                measurement_text,
                None,
                "；".join(note),
                "、".join(photos_for_point),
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
                else:
                    cell.text = value or ""
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        document.add_paragraph(
            "統計："
            + "　".join(
                f"{label} {outcomes.count(code)}"
                for code, label in (
                    ("PASS", "符合"),
                    ("FAIL", "不符合"),
                    ("NA", "不適用"),
                )
            )
        )
        if "FAIL" in outcomes:
            document.add_heading("缺失複查頁", 2)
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
                    document.add_paragraph(f"{sequence}　{title}：{comment}")
        document.add_paragraph(
            "檢查人員簽名：________________　工地主任簽名：________________"
        )

    photo_number = 0
    for item in model.get("inspection_items", []):
        photos_for_item = sorted(
            item.get("photos", []),
            key=lambda photo: not photo.get("is_overview", False),
        )
        for batch_start in range(0, len(photos_for_item), 3):
            batch = photos_for_item[batch_start : batch_start + 3]
            document.add_page_break()
            photo_item_context = RenderContext(model, item)
            document.add_heading(
                "查驗照片頁｜"
                + field_value(
                    "inspection_item.section",
                    photo_item_context,
                    preview=preview,
                ),
                1,
            )
            table = document.add_table(rows=0, cols=2)
            table.style = "Table Grid"
            table.autofit = False
            table.columns[0].width = Inches(2.4)
            table.columns[1].width = Inches(4.1)
            for photo in batch:
                photo_number += 1
                row = table.add_row()
                row_properties = row._tr.get_or_add_trPr()
                row_properties.append(OxmlElement("w:cantSplit"))
                cells = row.cells
                for cell in cells:
                    for paragraph in cell.paragraphs:
                        paragraph.paragraph_format.keep_together = True
                cells[0].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                cells[0].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
                cells[1].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
                digest = photo.get("office_sha256")
                raw = photos.get(digest) if isinstance(digest, str) else None
                if raw:
                    with Image.open(BytesIO(raw)) as image:
                        width, height = image.size
                    scale = min(2.1 / width, 1.35 / height)
                    cells[0].paragraphs[0].add_run().add_picture(
                        BytesIO(_docx_thumbnail(raw)),
                        width=Inches(width * scale),
                        height=Inches(height * scale),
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
                result_text = (
                    "、".join(
                        outcome_labels.get(
                            str((point.get("result") or {}).get("outcome"))
                            if (point.get("result") or {}).get("outcome")
                            is not None
                            else "",
                            "",
                        )
                        for point in points
                    )
                    or "總覽"
                )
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
                    ("編號", str(photo_number)),
                    (
                        "項目",
                        field_value(
                            "inspection_item.section",
                            photo_context,
                            preview=preview,
                        ),
                    ),
                    (
                        "項次",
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
                        field_value(
                            "evidence.note", photo_context, preview=preview
                        ),
                    ),
                    ("結果", result_text),
                ]
                right = cells[1].add_table(rows=len(details), cols=2)
                right.style = "Table Grid"
                _use_single_frame_with_inner_grid(right)
                right.autofit = False
                right.columns[0].width = Inches(0.9)
                right.columns[1].width = Inches(3.2)
                leading_paragraph = cells[1].paragraphs[0]
                if not leading_paragraph.text:
                    leading_paragraph._p.getparent().remove(
                        leading_paragraph._p
                    )
                for subrow, (label, value) in zip(
                    right.rows, details, strict=True
                ):
                    subrow.cells[0].text = label
                    subrow.cells[1].text = value
                    if label == "結果" and value:
                        _set_result_font(subrow.cells[1].paragraphs[0].runs[0])
                    for cell in subrow.cells:
                        for paragraph in cell.paragraphs:
                            paragraph.paragraph_format.keep_together = True
    return document


def _watermarks(document):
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
            paragraph = header.add_paragraph()
            pict = OxmlElement("w:pict")
            # VML 名稱不加入全域 namespace map，避免影響其他 DOCX 工作。

            shape_type = etree.SubElement(pict, f"{{{_VML}}}shapetype")
            shape_type.set("id", "_x0000_t136")
            shape_type.set("coordsize", "21600,21600")
            shape_type.set(f"{{{_OFFICE}}}spt", "136")
            shape_type.set("path", "m0,0l21600,0m0,21600l21600,21600e")
            type_path = etree.SubElement(shape_type, f"{{{_VML}}}path")
            type_path.set("textpathok", "t")
            etree.SubElement(shape_type, f"{{{_VML}}}textpath").set("on", "t")
            shape = etree.SubElement(pict, f"{{{_VML}}}shape")
            shape.set("type", "#_x0000_t136")
            shape.set("id", f"InspectFlowPreviewWatermark{index}")
            shape.set(
                "style",
                "position:absolute;rotation:315;width:360pt;"
                "height:60pt;mso-position-horizontal:center;"
                "mso-position-horizontal-relative:page;"
                "mso-position-vertical:center;"
                "mso-position-vertical-relative:page;"
                "z-index:-251654144",
            )
            shape.set("fillcolor", "#D9D9D9")
            shape.set("stroked", "f")
            etree.SubElement(shape, f"{{{_VML}}}path").set("textpathok", "t")
            text = etree.SubElement(shape, f"{{{_VML}}}textpath")
            text.set("on", "t")
            text.set("fitshape", "t")
            text.set("style", "font-family:Noto Sans CJK TC;font-size:48pt")
            text.set("string", "預覽 PREVIEW")
            paragraph.add_run()._r.append(pict)


def render_report_docx(
    view_model: Mapping[str, Any],
    *,
    photo_bytes: Mapping[str, bytes],
    template_docx: bytes | None = None,
    preview: bool = True,
) -> bytes:
    """以唯一固定資料輸入與其 hash 定址照片產生 DOCX，不讀 DB 或檔案。

    photo_bytes 是呼叫端從同份快照擷取的位元組，以 office_sha256 為鍵，
    不是 Storage callback。preview 只控制產物標記，不變更資料快照。
    未提供 template_docx 時使用通用 MVP；自訂樣板必須附 T4 mapping。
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
    if (
        source_document.core_properties.identifier
        == "inspectflow:report-mvp:v2"
    ):
        document = _render_builtin_report(model, photo_bytes, preview=preview)
    else:
        document = source_document
        for part in _parts(document):
            _render_container(part, context, fields, photo_bytes, preview)
    # 複製列也會複製 drawing ID；重新配號避免 Word 修復文件。
    drawing_id = 0
    for part in _parts(document):
        for drawing in part._element.iter(qn("wp:docPr")):
            drawing_id += 1
            drawing.set("id", str(drawing_id))
    if preview:
        _watermarks(document)
    update = OxmlElement("w:updateFields")
    update.set(qn("w:val"), "true")
    document.settings._element.append(update)
    output = BytesIO()
    document.save(output)
    return output.getvalue()
