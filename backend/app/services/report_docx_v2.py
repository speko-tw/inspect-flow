"""RPT-R08：格式 2 的內建列印內容；只讀快照與已驗證資產。"""

import re
from copy import deepcopy
from datetime import datetime
from hashlib import sha256
from io import BytesIO
from math import ceil

import lxml.etree as etree
from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.oxml.parser import parse_xml
from docx.shared import Cm, Pt
from PIL import Image

from app.services.report_docx_values import (
    RenderContext,
    _inspector,
    _photo_time,
    _standard,
    _text,
    field_value,
    photo_contexts,
)
from app.services.report_layout import (
    BRAND,
    MUTED,
    PAGE_WIDTH_CM,
    PALE,
    PALE_FAIL,
    configure_builtin_document,
    keep_measurement_words,
    mark_cant_split,
    mark_header_row,
    set_cell_margins,
    set_cell_shading,
    set_row_min_height,
    set_table_borders,
    set_table_widths,
)
from app.services.report_layout import (
    set_font as _set_font,
)
from app.services.report_ooxml import append_ordered

TYPE_LABELS = {"INTAKE": "進料", "BUILD": "施工", "TEST": "測試"}
V2_FONT_NAME = "Microsoft JhengHei"
V2_FONT_ALTERNATE_NAME = "PingFang TC"
PHASE_LABELS = {"BEFORE": "施工前", "DURING": "施工中", "AFTER": "施工完成"}
SEVERITY_LABELS = {"MINOR": "輕微", "MODERATE": "一般", "SEVERE": "嚴重"}
DEFECT_NOTE = (
    "登記日為系統登記時間；是否改善完成以複查人員簽名與業主確認為準。"
)


def set_font(target, *, size=9.5, bold=False, color="1A1A1A"):
    """RPT-R08：格式 2 的 DOCX 固定使用 Microsoft JhengHei。"""
    _set_font(
        target,
        size=size,
        bold=bold,
        color=color,
        font_name=V2_FONT_NAME,
    )


def _set_v2_font_table(document):
    """為 Mac 無法載入主字型時指定單一平台替代字型。"""
    relation = next(
        (
            rel
            for rel in document.part.rels.values()
            if rel.reltype.endswith("/fontTable")
        ),
        None,
    )
    if relation is None:
        return
    part = relation.target_part
    root = parse_xml(part.blob)
    font = next(
        (
            node
            for node in root.findall(qn("w:font"))
            if node.get(qn("w:name")) == V2_FONT_NAME
        ),
        None,
    )
    if font is None:
        font = OxmlElement("w:font")
        font.set(qn("w:name"), V2_FONT_NAME)
        root.append(font)
    alternate = font.find(qn("w:altName"))
    if alternate is None:
        alternate = OxmlElement("w:altName")
        font.insert(0, alternate)
    alternate.set(qn("w:val"), V2_FONT_ALTERNATE_NAME)
    if font.index(alternate) != 0:
        font.remove(alternate)
        font.insert(0, alternate)
    family = font.find(qn("w:family"))
    if family is None:
        family = OxmlElement("w:family")
        font.append(family)
    family.set(qn("w:val"), "swiss")
    part._blob = etree.tostring(
        root,
        xml_declaration=True,
        encoding="UTF-8",
        standalone=True,
    )


def _apply_v2_font_to_document(document):
    """統一格式 2 的內建選配頁與本文字型，不影響格式 1。"""
    roots = [document.element]
    for section in document.sections:
        roots.extend(
            header._element
            for header in (
                section.header,
                section.first_page_header,
                section.even_page_header,
            )
        )
        roots.extend(
            footer._element
            for footer in (
                section.footer,
                section.first_page_footer,
                section.even_page_footer,
            )
        )
    for root in roots:
        for run in root.iter(qn("w:r")):
            if not any(node.tag == qn("w:t") for node in run.iter()):
                continue
            properties = run.find(qn("w:rPr"))
            if properties is None:
                properties = OxmlElement("w:rPr")
                run.insert(0, properties)
            fonts = properties.find(qn("w:rFonts"))
            if fonts is None:
                fonts = OxmlElement("w:rFonts")
                append_ordered(properties, fonts)
            for attribute in ("ascii", "hAnsi", "eastAsia", "cs"):
                fonts.set(qn(f"w:{attribute}"), V2_FONT_NAME)


def grouped_sheets(model):
    """一張查驗單的內部來源合併成一份檢查表，照片全報告連號。"""
    groups = {}
    for source in model.get("inspection_items", []):
        key = source.get("task_id", source["id"])
        if key not in groups:
            groups[key] = {**deepcopy(source), "points": [], "photos": []}
        groups[key]["points"].extend(source.get("points", []))
        groups[key]["photos"].extend(source.get("photos", []))
    return list(groups.values())


def _heading(document, text, *, title=False, new_page=False):
    paragraph = document.add_paragraph(style="Title" if title else "Heading 2")
    paragraph.paragraph_format.keep_with_next = True
    paragraph.paragraph_format.page_break_before = new_page
    paragraph.paragraph_format.space_before = Pt(6)
    paragraph.paragraph_format.space_after = Pt(6)
    paragraph.alignment = (
        WD_ALIGN_PARAGRAPH.CENTER if title else WD_ALIGN_PARAGRAPH.LEFT
    )
    set_font(
        paragraph.add_run(_text(text)),
        size=16 if title else 11,
        bold=True,
        color=BRAND,
    )
    return paragraph


def _cells(row, values, *, header=False):
    for cell, value in zip(row.cells, values, strict=True):
        cell.text = _text(value)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        set_cell_margins(cell, top=70, bottom=70, start=85, end=85)
        if header:
            set_cell_shading(cell, PALE)
        for paragraph in cell.paragraphs:
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.line_spacing = Pt(13.5)
            for run in paragraph.runs:
                set_font(run, size=9.5, bold=header)


def _table(document, widths, headers=None):
    table = document.add_table(rows=1 if headers else 0, cols=len(widths))
    set_table_widths(table, widths)
    set_table_borders(table)
    if headers:
        _cells(table.rows[0], headers, header=True)
        mark_header_row(table.rows[0])
        mark_cant_split(table.rows[0])
    return table


def _info(document, rows, *, compact=False):
    table = _table(document, (2.8, 5.8, 2.8, 5.8) if compact else (2.8, 14.4))
    pending = []

    def append(entries, *, wide=False):
        row = table.add_row()
        wide = wide or (compact and len(entries) == 1)
        if wide:
            row.cells[1].merge(row.cells[3])
            _cells(row, (entries[0][0], *([entries[0][1]] * 3)))
        else:
            values = [value for entry in entries for value in entry]
            _cells(row, (*values, *([""] * (len(row.cells) - len(values)))))
        for index in (0, 2) if compact and not wide else (0,):
            set_cell_shading(row.cells[index], PALE)
        if max(len(str(value)) for _, value in entries) < 500:
            mark_cant_split(row)

    for label, value in rows:
        if value in (None, ""):
            continue
        if not compact:
            append([(label, value)])
        elif sum(0.5 if c.isascii() else 1 for c in str(value)) > 28:
            if pending:
                append(pending)
                pending = []
            append([(label, value)], wide=True)
        else:
            pending.append((label, value))
            if len(pending) == 2:
                append(pending)
                pending = []
    if pending:
        append(pending)
    return table


def print_date(value):
    """只轉顯示格式；無時區的實填時間維持原牆鐘時間，不改來源。"""
    text = _text(value)
    if not text:
        return ""
    if not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}"
        r"(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?",
        text,
    ):
        return text
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return text
    if len(text) == 10:
        return parsed.strftime("%Y/%m/%d")
    if parsed.tzinfo is not None:
        return _photo_time(parsed) or ""
    return parsed.strftime("%Y/%m/%d %H:%M")


def _value(model, path):
    value = field_value(path, RenderContext(model), preview=False)
    return (
        print_date(value)
        if path in {"report.date", "report.application_date"}
        else value
    )


def sheet_location(item):
    """位置含樓層與補充，內建及選配頁使用同一來源。"""
    location = item.get("sheet", {}).get("location", {})
    return "、".join(
        str(location[key])
        for key in ("zone_name", "floor", "text")
        if location.get(key)
    )


def point_outcome(point):
    """沒有判定的文字／日期時間型結果不推測為符合。"""
    result = point.get("result") or {}
    outcome = str(result.get("outcome") or "")
    fields = point.get("measurement_fields", [])
    if (
        fields
        and not point.get("text_standard")
        and not point.get("numeric_standard")
    ):
        if all(field.get("field_type") == "text" for field in fields):
            return "只記錄"
    if outcome == "NA":
        kind = {"NONE": "無此項目", "CANNOT_MEASURE": "無法量測"}.get(
            str(result.get("na_kind") or "")
        )
        return f"不適用（{kind}）" if kind else "不適用"
    return {"PASS": "符合", "FAIL": "不符合"}.get(outcome, "只記錄")


def _short_project_name(text):
    """續頁工程名稱最多兩行；完整名稱仍保留在首頁與主表。"""
    lines, current, width = [], "", 0.0
    for character in text:
        step = 0.5 if character.isascii() else 1.0
        if character == "\n" or width + step > 32:
            lines.append(current)
            current, width = "", 0.0
            if len(lines) == 2:
                return "\n".join((lines[0], lines[1][:-1] + "…"))
            if character == "\n":
                continue
        current += character
        width += step
    lines.append(current)
    return "\n".join(lines)


def _chrome(document, model, assets):
    from app.services.report_docx import (
        ReportRenderError,
        _docx_thumbnail,
        _field_code,
        _set_report_properties,
    )

    configure_builtin_document(document)
    _set_v2_font_table(document)
    set_font(document.styles["Normal"])
    language = OxmlElement("w:lang")
    language.set(qn("w:val"), "zh-TW")
    language.set(qn("w:eastAsia"), "zh-TW")
    append_ordered(
        document.styles["Normal"]._element.get_or_add_rPr(), language
    )
    section = document.sections[0]
    section.different_first_page_header_footer = True
    section.header_distance = Cm(0.7)
    report = model["report"]
    name = _value(model, "project.name")
    business = _value(model, "project.business_number")
    client = _value(model, "company.client")
    location = _value(model, "project.location")
    roles = {row["role_key"]: row for row in model.get("company_roles", [])}
    heights = []
    for header, project_name in (
        (section.header, _short_project_name(name)),
        (section.first_page_header, name),
    ):
        first = header.paragraphs[0].paragraph_format
        first.space_after = Pt(0)
        first.line_spacing = Pt(1)
        table = header.add_table(1, 2, Cm(PAGE_WIDTH_CM))
        set_table_widths(table, (10.7, 6.5))
        _cells(
            table.rows[0],
            (
                project_name,
                f"{report['document_number']}　版次 {report['letter']}\n"
                f"報告日期：{_value(model, 'report.date')}",
            ),
        )
        table.cell(0, 1).paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
        if business or client:
            _cells(
                table.add_row(),
                (
                    "業務編號：" + business if business else "",
                    "業主：" + client if client else "",
                ),
            )
        if location:
            _cells(table.add_row(), ("工程地點：" + location, ""))
        names = [
            label + "：" + roles[key]["name"]
            if roles.get(key, {}).get("name")
            else ""
            for key, label in (
                ("contractor", "承包廠商"),
                ("supervisor", "監造單位"),
            )
        ]
        if any(names):
            _cells(table.add_row(), names)
        logo_height = 0
        if any(role.get("logo_sha256") for role in roles.values()):
            row = table.add_row()
            _cells(row, ("", ""))
            for index, key in enumerate(("contractor", "supervisor")):
                digest = roles.get(key, {}).get("logo_sha256")
                if not digest:
                    continue
                raw = assets.get(digest)
                if raw is None or sha256(raw).hexdigest() != digest:
                    raise ReportRenderError("PHOTO_UNAVAILABLE")
                raw = _docx_thumbnail(raw, (2.8, 1.0))
                with Image.open(BytesIO(raw)) as image:
                    width, height = image.size
                scale = min(2.8 / width, 1.0 / height, 2.54 / 96)
                row.cells[index].paragraphs[0].add_run().add_picture(
                    BytesIO(raw),
                    width=Cm(width * scale),
                    height=Cm(height * scale),
                )
            logo_height = 32
        height = 4 + logo_height
        for row in table.rows:
            counts = []
            for cell, width in zip(row.cells, (10.7, 6.5), strict=True):
                set_cell_margins(cell, top=20, bottom=20, start=85, end=85)
                counts.append(
                    sum(
                        max(
                            1,
                            ceil(
                                sum(0.5 if c.isascii() else 1.0 for c in line)
                                * 8.5
                                / (width * 72 / 2.54 - 9)
                            ),
                        )
                        for line in cell.text.split("\n")
                    )
                )
                for paragraph in cell.paragraphs:
                    paragraph.paragraph_format.line_spacing = Pt(10.2)
                    for run in paragraph.runs:
                        set_font(run, size=8.5, color=MUTED)
            height += max(counts) * 10.2 + 2
        heights.append(height)
    # 續頁用短抬頭估高並保留 6 mm，涵蓋框線與字型替代的誤差。
    section.top_margin = Cm(max(2.7, 0.7 + heights[0] * 2.54 / 72 + 0.6))
    if heights[1] > heights[0]:
        # 首頁另留完整抬頭的空間，不使所有續頁沿用極長名稱的高度。
        spacer = document.add_paragraph()
        spacer.paragraph_format.line_spacing = Pt(heights[1] - heights[0])
        spacer.paragraph_format.space_after = Pt(0)
        spacer.paragraph_format.keep_with_next = True
        set_font(spacer.add_run(""), size=1)
    stamp = _photo_time(model.get("issued_at")) or "未核發"
    for target in (section.footer, section.first_page_footer):
        footer = target.paragraphs[0]
        footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
        footer.add_run("第 ")
        for element in _field_code("PAGE"):
            footer.add_run()._r.append(element)
        footer.add_run(" 頁／共 ")
        for element in _field_code("NUMPAGES"):
            footer.add_run()._r.append(element)
        footer.add_run(
            f" 頁　｜　第 {report.get('send_no', 1)} 次送出　｜　核發：{stamp}"
        )
        for run in footer.runs:
            set_font(run, size=8.5, color=MUTED)
    _set_report_properties(document, model)
    document.core_properties.identifier = "inspectflow:report-print:v2"


def report_header_rows(model):
    """報告文字覆寫與解析後公司角色均固定在同一快照。"""
    roles = {
        row["role_key"]: row.get("name")
        for row in model.get("company_roles", [])
    }
    return [
        ("工程名稱", _value(model, "project.name")),
        ("業務編號", _value(model, "project.business_number")),
        ("業主", _value(model, "company.client")),
        ("承包廠商", roles.get("contractor")),
        ("監造單位", roles.get("supervisor")),
        ("工程地點", _value(model, "project.location")),
        ("報告日期", _value(model, "report.date")),
    ]


def _sheet_header(document, model, item):
    sheet = item["sheet"]
    kind = sheet["inspection_type"]
    label = {
        "INTAKE": "材料／設備名稱",
        "BUILD": "分項工程名稱",
        "TEST": "測試對象",
    }[kind]
    rows = [(label, sheet["name"]), ("檢查位置", sheet_location(item))]
    if kind == "INTAKE":
        rows.extend(
            (
                (
                    "進場日",
                    print_date(sheet.get("intake", {}).get("arrival_date")),
                ),
                ("送貨單號", sheet.get("intake", {}).get("delivery_no")),
            )
        )
    rows.append(
        (
            "測試日期" if kind == "TEST" else "檢查日期",
            print_date(sheet.get("inspection_date")),
        )
    )
    if kind == "BUILD":
        rows.append(("施工階段", PHASE_LABELS.get(sheet.get("phase"))))
    if kind == "TEST":
        rows.extend(
            (
                ("介質", sheet.get("test", {}).get("medium")),
                ("測試壓力", sheet.get("test", {}).get("test_pressure")),
            )
        )
    rows.append(("檢查人員", _inspector(item)[2]))
    _info(document, rows, compact=True)


def _points(document, model, item):
    widths = (1.1, 3.8, 3.0, 3.0, 2.5, 3.8)
    table = _table(
        document,
        widths,
        ("序號", "檢查項目", "標準", "實際情形", "結果", "備註"),
    )
    for point in item.get("points", []):
        result = point.get("result") or {}
        context = RenderContext(model, item, point)
        notes = []
        if result.get("severity"):
            notes.append(
                "嚴重度："
                + SEVERITY_LABELS.get(
                    str(result["severity"]), _text(result["severity"])
                )
            )
        notes.extend(
            _text(result[key])
            for key in ("na_reason", "comment")
            if result.get(key)
        )
        numbers = field_value(
            "inspection_result.photo_numbers", context, preview=False
        )
        if numbers:
            notes.append("照片：" + numbers)
        values = (
            point.get("sequence"),
            "\n".join(
                filter(None, (point.get("title"), point.get("instruction")))
            ),
            _standard(point),
            field_value(
                "inspection_result.actual_condition", context, preview=False
            ),
            point_outcome(point),
            "\n".join(notes),
        )
        row = table.add_row()
        _cells(row, values)
        for paragraph in row.cells[3].paragraphs:
            keep_measurement_words(paragraph)
        set_row_min_height(row, 0.85)
        if (
            max(
                len(str(value)) / max(1, width * 2.4)
                for value, width in zip(values, widths, strict=True)
            )
            < 35
        ):
            mark_cant_split(row)
        if result.get("outcome") == "FAIL":
            for cell in row.cells:
                set_cell_shading(cell, PALE_FAIL)
    summary = field_value(
        "report.result_summary", RenderContext(model, item), preview=False
    )
    # PRINTFIX2：最後項次到簽名形成分頁群組，避免只有簽名的孤頁。
    if item.get("points"):
        _keep_row_with_next(table.rows[-1])
    paragraph = document.add_paragraph("統計：" + summary)
    paragraph.paragraph_format.keep_with_next = True


def _defects(document, item):
    defects = [
        (point, defect)
        for point in item.get("points", [])
        for defect in point.get("defects", [])
        if (point.get("result") or {}).get("outcome") == "FAIL"
    ]
    if not defects:
        return
    _heading(document, "缺失與改善")
    table = _table(
        document,
        (1.1, 5.2, 6.9, 4.0),
        ("序號", "初查缺失", "最新改善登記", "複查確認"),
    )
    for point, defect in defects:
        follow = defect.get("latest_follow_up")
        initial = "\n".join(
            filter(
                None,
                (
                    defect.get("place_note"),
                    defect.get("description"),
                    "嚴重度："
                    + SEVERITY_LABELS.get(
                        str(defect["severity"]), _text(defect["severity"])
                    ),
                ),
            )
        )
        state = {"IMPROVING": "改善中", "IMPROVED": "已改善"}.get(
            str((follow or {}).get("state") or ""), "待處理"
        )
        latest = [state]
        if follow:
            method = {
                "RETURN": "退貨",
                "EXCHANGE": "換貨",
                "RECHECK": "重新查驗",
                "REPAIR": "修補",
                "REWORK": "重做",
                "RETEST": "重新測試",
                "OTHER": "其他",
            }.get(follow.get("method"))
            if method:
                latest.append("處置：" + method)
            latest.extend(
                (
                    "登記日：" + (_photo_time(follow.get("created_at")) or ""),
                    "登記人：" + _text(follow.get("created_by_name")),
                    _text(follow.get("note")),
                    f"改善照片：{follow.get('photo_count', 0)} 張",
                )
            )
        row = table.add_row()
        _cells(
            row,
            (
                point["sequence"],
                initial,
                "\n".join(latest),
                "複查日期：\n\n複查人員：\n\n簽名：",
            ),
        )
        if max(len(cell.text) for cell in row.cells) < 500:
            mark_cant_split(row)
    for row in table.rows:
        _keep_row_with_next(row)
    paragraph = document.add_paragraph(DEFECT_NOTE)
    paragraph.paragraph_format.keep_with_next = True
    for run in paragraph.runs:
        set_font(run, size=8.5)


def _keep_row_with_next(row):
    """每格所有段落一起連接，Word 與 LibreOffice 才會整列跟隨。"""
    for cell in row.cells:
        for paragraph in cell.paragraphs:
            paragraph.paragraph_format.keep_with_next = True


def _signatures(document, item):
    _heading(document, "簽名欄")
    second = (
        "監造單位代表"
        if item.get("inspection_level") == "spot_check"
        else "品管或工地負責人"
    )
    table = _table(document, (8.6, 8.6))
    row = table.add_row()
    _cells(row, ("現場檢查人員：", second + "："))
    mark_cant_split(row)
    set_row_min_height(row, 1.5)


def _photos(document, model, item, assets):
    from app.services.report_docx import _docx_thumbnail, _photo_page_rows

    contexts = photo_contexts(RenderContext(model, item))
    if not contexts:
        _heading(document, "查驗照片", title=True, new_page=True)
        document.add_paragraph("本查驗單未收錄照片。")
        return
    notes = []
    for context in contexts:
        photo = context.photo or {}
        point_ids = set(photo.get("point_ids", []))
        shown = [
            point
            for point in item.get("points", [])
            if point["id"] in point_ids
        ]
        outcomes = (
            point_outcome(shown[0])
            if len(shown) == 1
            else "、".join(
                f"檢查項目 {point['sequence']} {point_outcome(point)}"
                for point in shown
            )
        )
        # 測試照片若連到日期時間欄，使用來源實填時間（隔夜試壓）。
        time = field_value("evidence.created_at", context, preview=False)
        label = field_value("evidence.time_label", context, preview=False)
        covered_points = (
            "、".join(
                f"{point['sequence']} {_text(point.get('title'))}".rstrip()
                for point in shown
            )
            or "總覽"
        )
        location = sheet_location(item)
        notes.append(
            "\n".join(
                filter(
                    None,
                    (
                        f"照片 {context.photo_number}\n"
                        f"涵蓋檢查項目：{covered_points}",
                        "結果：" + outcomes if point_ids else None,
                        "位置：" + location if location else None,
                        "檢查人員：" + _inspector(item)[2],
                        f"{label}：{time}" if time else None,
                        "註記：" + photo["caption"]
                        if photo.get("caption")
                        else None,
                    ),
                )
            )
        )
    rows = _photo_page_rows(
        [dict(c.photo or {}) for c in contexts],
        notes,
        first_photo_number=contexts[0].photo_number,
    )
    # 照片高度與完整說明取較高者，不把固定資訊列重複算成註記增高。
    # 依實際頁面可用高度分批；長註記續片亦不得被裁掉。
    section = document.sections[0]
    capacity = (
        float(section.page_height or 0)
        - float(section.top_margin or 0)
        - float(section.bottom_margin or 0)
    ) / 12700 - 85
    batches = []
    batch = []
    used = 0.0
    for entry in rows:
        lines = sum(
            max(
                1,
                ceil(
                    sum(
                        0.5 if character.isascii() else 1.0
                        for character in line
                    )
                    / 22
                ),
            )
            for line in entry.caption.split("\n")
        )
        height = max(34 if entry.continuation else 182, lines * 16.0 + 12)
        if batch and (len(batch) == 3 or used + height > capacity):
            batches.append(batch)
            batch, used = [], 0.0
        batch.append(entry)
        used += height
    if batch:
        batches.append(batch)
    for batch in batches:
        _heading(document, "查驗照片", title=True, new_page=True)
        document.add_paragraph(_text(item["sheet"]["name"]))
        table = _table(document, (8.6, 8.6))
        for entry in batch:
            row = table.add_row()
            _cells(row, ("", entry.caption))
            mark_cant_split(row)
            if not entry.continuation:
                raw = _docx_thumbnail(
                    assets[entry.photo["office_sha256"]], (7.0, 5.0)
                )
                with Image.open(BytesIO(raw)) as image:
                    width, height = image.size
                scale = min(7.0 / width, 5.0 / height, 2.54 / 96)
                paragraph = row.cells[0].paragraphs[0]
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
                paragraph.paragraph_format.line_spacing = 1.0
                paragraph.paragraph_format.space_before = Pt(0)
                paragraph.paragraph_format.space_after = Pt(0)
                paragraph.add_run().add_picture(
                    BytesIO(raw),
                    width=Cm(width * scale),
                    height=Cm(height * scale),
                )
                set_row_min_height(row, 5.5)
            else:
                row.cells[0].text = f"照片 {entry.photo_number}（註記續）"


def render_print_v2(model, assets):
    """格式 2 使用自己的內容目錄；格式 1 與自訂樣板沿用原入口。"""
    document = Document()
    _chrome(document, model, assets)
    sheets = grouped_sheets(model)
    grouped = {**model, "inspection_items": sheets}
    from app.services.report_optional_pages import append_optional_pages

    has_optional = append_optional_pages(document, grouped, sheets)
    checklist_names = {item["sheet"]["checklist_name"] for item in sheets}
    for index, item in enumerate(sheets):
        if not index and len(checklist_names) > 1:
            _heading(
                document,
                f"查驗報告（{len(sheets)} 張檢查表）",
                title=True,
                new_page=bool(index or has_optional),
            )
            _heading(document, item["sheet"]["checklist_name"])
        else:
            _heading(
                document,
                item["sheet"]["checklist_name"],
                title=True,
                new_page=bool(index or has_optional),
            )
        if not index:
            if model["report"].get("name"):
                document.add_paragraph(_text(model["report"]["name"]))
            _info(
                document,
                [("工程名稱", _value(model, "project.name"))],
                compact=True,
            )
        _sheet_header(document, model, item)
        _heading(document, "檢查項目")
        _points(document, grouped, item)
        _defects(document, item)
        _signatures(document, item)
    for item in sheets:
        _photos(document, grouped, item, assets)
    _apply_v2_font_to_document(document)
    return document
