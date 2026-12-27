"""RPT-R08：格式 2 的內建列印內容；只讀快照與已驗證資產。"""

from copy import deepcopy
from hashlib import sha256
from io import BytesIO
from math import ceil

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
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
    mark_cant_split,
    mark_header_row,
    set_cell_margins,
    set_cell_shading,
    set_font,
    set_row_min_height,
    set_table_borders,
    set_table_widths,
)

TYPE_LABELS = {"INTAKE": "進料", "BUILD": "施工", "TEST": "測試"}
PHASE_LABELS = {"BEFORE": "施工前", "DURING": "施工中", "AFTER": "施工完成"}
SEVERITY_LABELS = {"MINOR": "輕微", "MODERATE": "一般", "SEVERE": "嚴重"}
DEFECT_NOTE = (
    "登記日為系統登記時間；是否改善完成以複查人員簽名與業主確認為準。"
)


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
            paragraph.paragraph_format.line_spacing = 1.15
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


def _info(document, rows):
    table = _table(document, (2.8, 14.4))
    for label, value in rows:
        if value in (None, ""):
            continue
        row = table.add_row()
        _cells(row, (label, value))
        set_cell_shading(row.cells[0], PALE)
        # 最長 2000 字覆寫可自然分頁；一般表頭列保持完整。
        if len(str(value)) < 500:
            mark_cant_split(row)
    return table


def _value(model, path):
    return field_value(path, RenderContext(model), preview=False)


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
            return "—"
    if outcome == "NA":
        kind = {"NONE": "無此項目", "CANNOT_MEASURE": "無法量測"}.get(
            str(result.get("na_kind") or "")
        )
        return f"不適用（{kind}）" if kind else "不適用"
    return {"PASS": "符合", "FAIL": "不符合"}.get(outcome, "—")


def _chrome(document, model, assets):
    from app.services.report_docx import (
        ReportRenderError,
        _docx_thumbnail,
        _field_code,
        _set_report_properties,
    )

    configure_builtin_document(document)
    language = OxmlElement("w:lang")
    language.set(qn("w:val"), "zh-TW")
    language.set(qn("w:eastAsia"), "zh-TW")
    document.styles["Normal"]._element.get_or_add_rPr().append(language)
    section = document.sections[0]
    section.top_margin = Cm(3)
    section.header_distance = Cm(0.8)
    header = section.header
    header.paragraphs[0].paragraph_format.space_after = Pt(0)
    header.paragraphs[0].paragraph_format.line_spacing = Pt(1)
    table = header.add_table(1, 2, Cm(PAGE_WIDTH_CM))
    set_table_widths(table, (10.7, 6.5))
    report = model["report"]
    _cells(
        table.rows[0],
        (
            _value(model, "project.name"),
            f"{report['document_number']}　{report['letter']}\n"
            f"列印日期：{_value(model, 'report.date')}",
        ),
    )
    table.cell(0, 1).paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
    business = _value(model, "project.business_number")
    client = _value(model, "company.client")
    location = _value(model, "project.location")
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
    roles = {row["role_key"]: row for row in model.get("company_roles", [])}
    names = [
        (label + "：" + roles[role]["name"])
        if roles.get(role, {}).get("name")
        else ""
        for role, label in (
            ("contractor", "承包廠商"),
            ("supervisor", "監造單位"),
        )
    ]
    if any(names):
        _cells(table.add_row(), names)
    logo_height = 0
    if any(row.get("logo_sha256") for row in roles.values()):
        row = table.add_row()
        _cells(row, ("", ""))
        for index, key in enumerate(("contractor", "supervisor")):
            digest = roles.get(key, {}).get("logo_sha256")
            if not digest:
                continue
            raw = assets.get(digest)
            if raw is None or sha256(raw).hexdigest() != digest:
                raise ReportRenderError("PHOTO_UNAVAILABLE")
            raw = _docx_thumbnail(raw)
            with Image.open(BytesIO(raw)) as image:
                width, height = image.size
            scale = min(2.8 / width, 1.0 / height, 2.54 / 96)
            row.cells[index].paragraphs[0].add_run().add_picture(
                BytesIO(raw),
                width=Cm(width * scale),
                height=Cm(height * scale),
            )
        logo_height = 36
    header_height = 2 + logo_height
    for row in table.rows:
        line_counts = []
        for cell, width_cm in zip(row.cells, (10.7, 6.5), strict=True):
            line_counts.append(
                sum(
                    max(
                        1,
                        ceil(
                            sum(
                                0.5 if character.isascii() else 1.0
                                for character in line
                            )
                            * 8.5
                            / (width_cm * 72 / 2.54 - 9)
                        ),
                    )
                    for line in cell.text.split("\n")
                )
            )
            for paragraph in cell.paragraphs:
                for run in paragraph.runs:
                    set_font(run, size=8.5, color=MUTED)
        header_height += max(line_counts) * 9.8 + 8
    section.top_margin = Cm(max(3.0, 0.8 + header_height * 2.54 / 72 + 0.4))
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run("第 ")
    for element in _field_code("PAGE"):
        footer.add_run()._r.append(element)
    footer.add_run(" 頁／共 ")
    for element in _field_code("NUMPAGES"):
        footer.add_run()._r.append(element)
    stamp = _photo_time(model.get("issued_at")) or "未核發"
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
        ("列印日期", _value(model, "report.date")),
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
                ("進場日", sheet.get("intake", {}).get("arrival_date")),
                ("送貨單號", sheet.get("intake", {}).get("delivery_no")),
            )
        )
    rows.append(
        (
            "測試日期" if kind == "TEST" else "檢查日期",
            sheet.get("inspection_date"),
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
    _info(document, rows)


def _points(document, model, item):
    widths = (1.1, 3.8, 3.0, 3.0, 2.5, 3.8)
    table = _table(
        document,
        widths,
        ("項次", "檢查項目", "標準", "實際情形", "結果", "備註"),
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
    document.add_paragraph("統計：" + summary)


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
        ("項次", "初查缺失", "最新改善登記", "複查確認"),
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
    paragraph = document.add_paragraph(DEFECT_NOTE)
    for run in paragraph.runs:
        set_font(run, size=8.5)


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
        outcomes = "、".join(
            f"{point['sequence']}：{point_outcome(point)}"
            for point in item.get("points", [])
            if point["id"] in point_ids
        ) or ("—" if point_ids else "總覽")
        # 測試照片若連到日期時間欄，使用來源實填時間（隔夜試壓）。
        time = field_value("evidence.created_at", context, preview=False)
        label = field_value("evidence.time_label", context, preview=False)
        covered_points = field_value("evidence.points", context, preview=False)
        notes.append(
            "\n".join(
                filter(
                    None,
                    (
                        f"照片 {context.photo_number}\n"
                        f"涵蓋項次：{covered_points}",
                        "結果：" + outcomes,
                        "位置：" + sheet_location(item),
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
                raw = _docx_thumbnail(assets[entry.photo["office_sha256"]])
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
            _info(document, report_header_rows(model))
        _sheet_header(document, model, item)
        _heading(document, "檢查項目")
        _points(document, grouped, item)
        _defects(document, item)
        _signatures(document, item)
    for item in sheets:
        _photos(document, grouped, item, assets)
    return document
