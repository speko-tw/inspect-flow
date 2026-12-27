"""RPT-R38：選配頁驗證、同專案預設與純快照列印。"""

from sqlalchemy import select

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.models import Report

PAGE_ORDER = ("cover", "owner_form", "application")
CUSTOM_TEMPLATE_HINT = "目前的報告樣板不會因這些選項增頁"


def validate_optional_pages(value) -> list[str]:
    """服務層也拒絕未知、重複與非字串值，回固定欄位路徑。"""
    if (
        not isinstance(value, list)
        or any(not isinstance(key, str) for key in value)
        or any(key not in PAGE_ORDER for key in value)
        or len(set(value)) != len(value)
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {"path": "/optional_pages", "code": FieldErrorCode.INVALID}
            ],
        )
    return [key for key in PAGE_ORDER if key in value]


def default_optional_pages(db, project_id) -> list[str]:
    """讀上一份未取消報告；複製陣列避免修改前一份的 JSON 值。"""
    previous = db.scalar(
        select(Report)
        .where(Report.project_id == project_id, Report.status != "CANCELLED")
        .order_by(Report.created_at.desc(), Report.id.desc())
        .limit(1)
    )
    return list(previous.optional_pages or []) if previous else []


def append_optional_pages(document, model, sheets) -> bool:
    """內建版面依固定順序增頁；空白業主表只取題目與位置。"""
    from app.services.report_docx_v2 import (
        TYPE_LABELS,
        _cells,
        _heading,
        _info,
        _standard,
        _table,
        _value,
        report_header_rows,
        sheet_location,
    )
    from app.services.report_layout import mark_cant_split, set_row_min_height

    options = set(model["report"].get("optional_pages", []))
    written = False
    kinds = "、".join(
        dict.fromkeys(
            TYPE_LABELS[item["sheet"]["inspection_type"]] for item in sheets
        )
    )
    for key in PAGE_ORDER:
        if key not in options:
            continue
        new_page = written
        written = True
        if key == "owner_form":
            _heading(document, "業主查驗表", title=True, new_page=new_page)
            for index, item in enumerate(sheets):
                _heading(
                    document,
                    item["sheet"]["checklist_name"],
                    new_page=bool(index),
                )
                _info(
                    document,
                    [
                        ("查驗單", item["sheet"]["name"]),
                        ("檢查位置", sheet_location(item)),
                    ],
                )
                # Word／LibreOffice 會合併相鄰表格；段落分隔讓項次表的
                # 首列仍是可跨頁重複的欄名，不被前面的查驗單資訊列蓋掉。
                _heading(document, "查驗項目")
                table = _table(
                    document,
                    (1.1, 4.4, 3.8, 1.9, 2.0, 2.0, 2.0),
                    (
                        "項次",
                        "查驗項目",
                        "標準",
                        "業主結果",
                        "日期",
                        "簽名",
                        "備註",
                    ),
                )
                for point in item.get("points", []):
                    row = table.add_row()
                    _cells(
                        row,
                        (
                            point["sequence"],
                            "\n".join(
                                filter(
                                    None,
                                    (
                                        point.get("title"),
                                        point.get("instruction"),
                                    ),
                                )
                            ),
                            _standard(point),
                            "",
                            "",
                            "",
                            "",
                        ),
                    )
                    set_row_min_height(row, 1.2)
                    # 超長文字允許自然跨頁，不以固定高度裁切內容。
                    if max(len(cell.text) for cell in row.cells) < 500:
                        mark_cant_split(row)
            continue
        if key == "cover":
            _heading(document, "送審面單", title=True, new_page=new_page)
            rows = [
                ("文件名稱", model["report"].get("name")),
                ("文件編號", model["report"]["document_number"]),
                ("版次", model["report"]["letter"]),
                *[
                    (label, value)
                    for label, value in report_header_rows(model)
                    if label not in {"業務編號", "工程地點"}
                ],
                ("涵蓋類型", kinds),
                ("收錄查驗單數", str(len(sheets))),
                ("會簽意見", _value(model, "report.review_note")),
            ]
            _info(document, rows)
            _heading(document, "會簽簽名")
            signatures = ("承包廠商：", "監造單位：", "業主：")
        else:
            _heading(document, "查驗申請單", title=True, new_page=new_page)
            _info(
                document,
                [
                    (
                        "填表日期",
                        _value(model, "report.application_date")
                        or _value(model, "report.date"),
                    ),
                    *[
                        (label, value)
                        for label, value in report_header_rows(model)
                        if label in {"工程名稱", "承包廠商", "業主"}
                    ],
                    ("檢查類別", kinds),
                    (
                        "檢查地點",
                        "、".join(
                            dict.fromkeys(
                                filter(
                                    None,
                                    (sheet_location(item) for item in sheets),
                                )
                            )
                        ),
                    ),
                    ("自主查驗結果", _value(model, "report.result_summary")),
                    ("查驗單數", str(len(sheets))),
                ],
            )
            _heading(document, "業主審核")
            document.add_paragraph("□ 合格　□ 不合格　□ 改正後複查")
            document.add_paragraph("意見：\n\n")
            signatures = ("承辦：", "業主審核：", "日期：")
        table = _table(document, (5.7, 5.7, 5.8))
        row = table.add_row()
        _cells(row, signatures)
        set_row_min_height(row, 2)
        mark_cant_split(row)
    return written
