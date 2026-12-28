"""RPT-R05／R08：將固定 View Model 投影至樣板欄位，不讀取來源服務。"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.services.report_templates import FIELD_CATALOG

# 報告表單可覆寫的文字來源路徑；API 驗證與產製共用同一份目錄，
# 才不會出現「存得進去、卻不會被採用」的鍵。
TEXT_PATHS = frozenset(
    field[1]
    for field in FIELD_CATALOG.values()
    if field[2] and field[1] not in {"report.document_number", "company.logo"}
)
_TAIPEI = ZoneInfo("Asia/Taipei")


def _photo_time(value: Any) -> str | None:
    """依原時間值格式化照片時間；壞值回退來源文字避免報告中止。"""
    if value is None:
        return None
    if isinstance(value, str):
        try:
            timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return _text(value)
    else:
        timestamp = value
    if not isinstance(timestamp, datetime):
        return _text(value)
    if timestamp.tzinfo is None:
        # UTCDateTime 的 naive 相容值固定按 UTC 解讀，不依主機時區漂移。
        timestamp = timestamp.replace(tzinfo=UTC)
    return timestamp.astimezone(_TAIPEI).strftime("%Y/%m/%d %H:%M")


def format_date(value: Any) -> str:
    """以報告時區呈現來源日期，不輸出資料庫的原始 ISO 時間。"""
    rendered = _photo_time(value)
    return rendered[:10] if rendered else ""


@dataclass(frozen=True)
class RenderContext:
    """保留重複列所屬的項目、項次與照片，避免跨項目混入資料。"""

    model: Mapping[str, Any]
    item: Mapping[str, Any] | None = None
    point: Mapping[str, Any] | None = None
    photo: Mapping[str, Any] | None = None
    photo_number: int = 0


def read_path(value: Any, path: str) -> Any:
    """只讀字典路徑，禁止樣板呼叫函式或物件屬性。"""
    for key in path.split("."):
        if not isinstance(value, Mapping):
            return None
        value = value.get(key)
    return value


def failed(point: Mapping[str, Any]) -> bool:
    """RPT-AC07：只讓已收錄且不符合的項次觸發缺失複查頁。"""
    return read_path(point, "result.outcome") == "FAIL"


def point_contexts(context: RenderContext) -> list[RenderContext]:
    """展開已收錄項次；照片內的項次區塊只讀該照片的關聯。"""
    if context.point is not None:
        return [context]
    result = []
    items = (
        [context.item] if context.item else context.model["inspection_items"]
    )
    for item in items:
        for point in item.get("points", []):
            if context.photo and point["id"] not in context.photo["point_ids"]:
                continue
            result.append(
                RenderContext(
                    context.model,
                    item,
                    point,
                    context.photo,
                    context.photo_number,
                )
            )
    return result


def photo_contexts(context: RenderContext) -> list[RenderContext]:
    """RPT-R03：每項目的總覽照先列，項次內僅展開關聯照片。

    編號以整份報告連續計算；只展開單一項目時也一樣，才對得上項次欄的
    照片編號。
    """
    if context.photo is not None:
        return [context]
    result = []
    number = 0
    for item in context.model["inspection_items"]:
        photos = sorted(
            item.get("photos", []), key=lambda p: not p["is_overview"]
        )
        for photo in photos:
            number += 1
            if context.item is not None and item is not context.item:
                continue
            if context.point and context.point["id"] not in photo["point_ids"]:
                continue
            result.append(
                RenderContext(
                    context.model, item, context.point, photo, number
                )
            )
    return result


# XML 1.0 只允許 TAB、LF、CR 與 #x20 以上的非代理碼位；資料庫文字
# 只擋了 NUL，\x0b、\x0c 等控制字元仍可能存在。lxml 遇到這些字元
# 會直接丟 ValueError，整份報告因單一欄位無法產製。
_XML_ILLEGAL = re.compile(
    r"[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]"
)


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return "；".join(filter(None, (_text(v) for v in value)))
    if isinstance(value, dict):
        return "；".join(f"{k}：{_text(v)}" for k, v in value.items())
    # 來源紀錄不可改，這裡只在輸出時移除 XML 不合法字元，不回寫資料。
    return _XML_ILLEGAL.sub("", str(value))


# 舊任務沒有完成當時的身分快照時，如實標示，不猜測也不印目前帳號。
UNRECORDED_INSPECTOR = "（舊資料，未記錄）"
UNRECORDED_RECORDER = "登錄者未記錄"


def _inspector(item: Mapping[str, Any]) -> tuple[str, str, str]:
    """回傳（檢查人員姓名、代登資訊、內建表單的檢查人員欄文字）。

    新快照帶 ``inspector``（#1264，KD-51）；更早產出的快照只有
    ``actual_inspector``，維持當時的樣子，已預覽的內容才不會在核發時
    悄悄改變。
    """
    inspector = item.get("inspector")
    if not isinstance(inspector, Mapping):
        legacy = _text(item.get("actual_inspector"))
        return legacy, "", legacy
    name = _text(inspector.get("name")) or UNRECORDED_INSPECTOR
    if not inspector.get("proxy"):
        return name, "", name
    recorder = _text(inspector.get("recorder_name")) or UNRECORDED_RECORDER
    note = f"代登：{recorder}"
    # 換行放第二行：長姓名換行時，「代登」不會被攔腰切開。
    return name, note, f"{name}\n（{note}）"


def _outcome(result: Mapping[str, Any]) -> str:
    value = {"PASS": "符合", "FAIL": "不符合", "NA": "不適用"}.get(
        str(result.get("outcome", "")), str(result.get("outcome", ""))
    )
    if result.get("severity"):
        severity = str(result["severity"])
        # 報告沿用畫面用語，未知代碼仍保留來源值供辨識。
        severity_label = {
            "MINOR": "輕微",
            "MODERATE": "一般",
            "SEVERE": "嚴重",
        }.get(severity, severity)
        value += f"（嚴重度：{severity_label}）"
    if result.get("na_reason"):
        value += f"：{result['na_reason']}"
    return value


def _measurement_width(text: str) -> float:
    """用保守字寬保留窄欄安全空間，實際排版仍由文書引擎決定。"""
    return sum(
        2.0
        if not character.isascii()
        else 1.7
        if character in "mMwW@%&"
        else 1.3
        if character.isupper()
        else 1.0
        for character in text
    )


def _breakable_measurement(text: str, budget: float) -> str:
    """#1305：超長數值或單位加入軟斷點，避免不可斷行片段溢出。"""
    result = []
    width = 0.0
    for character in text:
        next_width = _measurement_width(character)
        if width and width + next_width > budget:
            result.append("\u200b")
            width = 0.0
        result.append(character)
        width += next_width
    return "".join(result)


def _measurements(
    point: Mapping[str, Any], result: Mapping[str, Any], *, format_v2=False
) -> str:
    fields = {str(f["id"]): f for f in point.get("measurement_fields", [])}
    values = []
    for measurement in result.get("measurements", []):
        field = fields.get(str(measurement.get("field_id")), {})
        label = field.get("name", "實測值")
        value = measurement.get("value")
        if value is not None:
            separator = ""
            if format_v2 and field.get("value_format") == "DATETIME":
                from app.services.report_docx_v2 import print_date

                value = print_date(value)
                # 窄欄先換行放完整值，避免標籤擠到時分中間斷字。
                separator = "\n"
            unit = measurement.get("unit") or field.get("unit") or ""
            # #1305：格式 2 的窄欄先把量測值放到新行，
            # 避免排版器為了填滿中文標籤後的餘寬，拆開數字或單位。
            if unit and format_v2:
                separator = "\n"
            # 短數值保持一組；長組先把單位放下一行，避免短單位被拆字。
            # 數值本身超過欄寬時，以軟斷點保留完整內容，不縮字、不截斷。
            budget = 14.0 if format_v2 else 10.0
            value = str(value)
            if unit and _measurement_width(value + " " + unit) > budget:
                value = _breakable_measurement(value, budget)
                suffix = "\n" + _breakable_measurement(unit, budget)
            else:
                suffix = "\u00a0" + unit.replace(" ", "\u00a0") if unit else ""
            values.append(f"{label}：{separator}{value}{suffix}")
    return "；".join(values)


def _standard(point: Mapping[str, Any]) -> str:
    if point.get("text_standard"):
        return str(point["text_standard"])
    numeric = point.get("numeric_standard") or {}
    condition = str(numeric.get("condition", ""))
    unit = numeric.get("unit") or ""
    if condition == "range":
        if numeric.get("range_form") == "interval":
            value = (
                f"{numeric.get('lower_bound')}～{numeric.get('upper_bound')}"
            )
        else:
            value = f"{numeric.get('value')} ± {numeric.get('tolerance')}"
    else:
        # TPL-R06：`>`、`<` 是不含等於的嚴格比較，印出原符號不改寫。
        symbol = {
            "<=": "≤",
            ">=": "≥",
            "<": "<",
            ">": ">",
            "=": "=",
        }.get(condition, "")
        value = f"{symbol} {numeric.get('value', '')}".strip()
        # 「＝ 標準值 ± 誤差」的誤差存在 tolerance；與畫面格式一致，不得印丟。
        tolerance = numeric.get("tolerance")
        if tolerance not in (None, ""):
            value = f"{value} ± {tolerance}"
    return f"{value} {unit}".strip()


def _test_photo_dates(item, photo) -> str | None:
    """隔夜測試照片依所連項次的日期時間實填值標示，不猜拍攝日。"""
    if item.get("sheet", {}).get("inspection_type") != "TEST":
        return None
    dates = []
    for point in item.get("points", []):
        if point["id"] not in photo.get("point_ids", []):
            continue
        fields = {
            field["id"]
            for field in point.get("measurement_fields", [])
            if field.get("value_format") == "DATETIME"
        }
        for measurement in (point.get("result") or {}).get("measurements", []):
            value = measurement.get("value")
            if measurement.get("field_id") in fields and value:
                dates.append(str(value)[:10])
    return "、".join(dict.fromkeys(dates)) or None


def field_value(path: str, context: RenderContext, *, preview: bool) -> str:
    """依目錄路徑解析文字；簽名／業主簽認值永遠留白。"""
    if path in {"template.signature_role", "template.client_review"}:
        return ""
    model, item, point = context.model, context.item or {}, context.point or {}
    photo = context.photo or {}
    result = point.get("result") or {}
    if path == "report.revision_label":
        value = _text(
            read_path(model, "report.letter")
            if model.get("format_version", 1) >= 2
            else read_path(model, path)
        )
        return value + ("（預覽）／PREVIEW" if preview else "")
    # RPT-R02：只有表單文字區可覆寫，查核結果與照片仍由固定來源取得。
    fields = model.get("report", {}).get("text_fields", {})
    for prefix in ("header", "form", "cover", "application"):
        key = f"{prefix}.{path}"
        if key in fields and path in TEXT_PATHS:
            return _text(fields[key])
    if path.startswith("company."):
        role = path.split(".", 1)[1]
        value = read_path(model, path)
        for mapping in model.get("company_roles", []):
            if mapping["role_key"] == role and value is None:
                value = (
                    mapping.get("name")
                    if model.get("format_version", 1) >= 2
                    else mapping.get("field_overrides", {}).get("name")
                )
        # 業主沒有改過時，印專案的業主，不能讓表單預設值與產物不一致。
        if path == "company.client" and value in (None, ""):
            value = read_path(model, "project.client_name")
        return _text(value)
    inspector = _inspector(item)
    sheet = item.get("sheet", {})
    location = sheet.get("location", {})
    test_dates = _test_photo_dates(item, photo)
    if test_dates and model.get("format_version", 1) >= 2:
        test_dates = test_dates.replace("-", "/")
    projections = {
        "project.business_number": read_path(model, "project.project_code"),
        "project.location": read_path(model, "project.site_location"),
        "inspection_item.section": sheet.get("name", item.get("title")),
        "inspection_item.task_name": sheet.get("name", item.get("task_name")),
        "inspection_item.inspector": inspector[0],
        "inspection_item.proxy_note": inspector[1],
        # 內建樣板的檢查人員欄：代登時「實際檢查人（代登：登錄者）」。
        "inspection_item.inspector_label": inspector[2],
        "inspection_item.location": _join_nonempty(
            location.get("zone_name", item.get("zone_name")),
            location.get("floor"),
            location.get("text", item.get("location_text")),
        ),
        "inspection_item.date": format_date(
            sheet.get("inspection_date", item.get("completed_at"))
        ),
        "deficiency.item_number": point.get("sequence")
        if failed(point)
        else None,
        "deficiency.description": "\n".join(
            _join_nonempty(defect.get("place_note"), defect.get("description"))
            for defect in point.get("defects", [])
        )
        if failed(point)
        else None,
        "inspection_result.item_number": point.get("sequence"),
        "inspection_result.title": point.get("title"),
        "inspection_result.instruction": point.get("instruction"),
        "inspection_result.standard": _standard(point),
        "inspection_result.actual_condition": _measurements(
            point, result, format_v2=model.get("format_version", 1) >= 2
        ),
        "inspection_result.result": (
            _photo_result(item, photo)
            if photo and context.point is None
            else _outcome(result)
        ),
        "inspection_result.note": result.get("comment"),
        "inspection_result.photo_numbers": _photo_numbers(
            context, point.get("id")
        ),
        "evidence.number": context.photo_number if photo else None,
        "evidence.note": photo.get("caption"),
        "evidence.created_at": test_dates
        or _photo_time(photo.get("captured_at") or photo.get("uploaded_at")),
        "evidence.time_label": (
            "查驗日期"
            if test_dates
            else "拍攝時間"
            if photo.get("captured_at")
            else "上傳時間"
        ),
        "evidence.points": _photo_points(item, photo),
        "evidence.location": _join_nonempty(
            location.get("zone_name", item.get("zone_name")),
            location.get("floor"),
            location.get("text", item.get("location_text")),
        ),
    }
    if (
        path == "inspection_result.result"
        and model.get("format_version", 1) >= 2
    ):
        from app.services.report_docx_v2 import point_outcome

        if not photo or context.point is not None:
            return point_outcome(point)
    if path.startswith(
        ("inspection_item.", "inspection_result.", "evidence.", "deficiency.")
    ):
        value = projections.get(path)
    else:
        value = read_path(model, path)
        if value is None:
            value = projections.get(path)
    if path == "report.result_summary" or (
        path == "report.selection.self_inspection_result"
        and model.get("format_version", 1) >= 2
    ):
        outcomes = [
            read_path(p, "result.outcome")
            # 逐項目列印的頁面只統計該項目，否則會與同頁表格對不上。
            for i in ([item] if item else model["inspection_items"])
            for p in i.get("points", [])
        ]
        if model.get("format_version", 1) >= 2:
            from app.services.report_docx_v2 import point_outcome

            # 與六欄表的結果共用分類，每個項次恰好計入一類。
            outcomes = [
                "NA"
                if (label := point_outcome(p)).startswith("不適用")
                else {"符合": "PASS", "不符合": "FAIL"}.get(label, "RECORD")
                for i in ([item] if item else model["inspection_items"])
                for p in i.get("points", [])
            ]
        value = "、".join(
            f"{label} {outcomes.count(code)}"
            for code, label in (
                ("PASS", "符合"),
                ("FAIL", "不符合"),
                ("NA", "不適用"),
            )
        )
        if outcomes.count("RECORD"):
            value += f"、只記錄 {outcomes.count('RECORD')}"
    return _text(value)


def _join_nonempty(*values: Any) -> str:
    return "、".join(str(value) for value in values if value)


def _photo_number_map(model: Mapping[str, Any]) -> dict[str, int]:
    contexts = photo_contexts(RenderContext(model))
    return {
        str(context.photo["id"]): context.photo_number
        for context in contexts
        if context.photo is not None
    }


def number_ranges(numbers: Iterable[int]) -> str:
    """照片編號依序列出，三個以上的連號縮寫，例如「1、3、7～30」。

    照片編號欄很窄，一個項次有很多照片時逐一列出會撐滿整頁。
    """
    runs: list[list[int]] = []
    for number in sorted(set(numbers)):
        if runs and number == runs[-1][-1] + 1:
            runs[-1].append(number)
        else:
            runs.append([number])
    return "、".join(
        f"{run[0]}～{run[-1]}"
        if len(run) > 2
        else "、".join(str(number) for number in run)
        for run in runs
    )


def _photo_numbers(context: RenderContext, point_id: Any) -> str:
    if point_id is None:
        return ""
    numbers = _photo_number_map(context.model)
    item = context.item or {}
    return number_ranges(
        numbers[str(photo["id"])]
        for photo in item.get("photos", [])
        if str(point_id) in photo.get("point_ids", [])
        and str(photo["id"]) in numbers
    )


def _photo_result(item: Mapping[str, Any], photo: Mapping[str, Any]) -> str:
    """照片本身沒有判定，印它所連項次的結果；與內建版面同一套標示。

    沒有收錄判定的項次寫「—」，才不會讓「符合」看起來像是全部項次的結果。
    """
    point_ids = set(photo.get("point_ids", []))
    if not point_ids:
        return "總覽"
    return "、".join(
        _outcome(point.get("result") or {}) or "—"
        for point in item.get("points", [])
        if point.get("id") in point_ids
    )


def _photo_points(item: Mapping[str, Any], photo: Mapping[str, Any]) -> str:
    point_ids = set(photo.get("point_ids", []))
    points = [
        str(point.get("sequence", ""))
        for point in item.get("points", [])
        if str(point.get("id")) in point_ids
    ]
    return "、".join(points) if points else "總覽"
