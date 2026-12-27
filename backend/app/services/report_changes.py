"""RPT-R12：說明舊預覽之後，查核資料與表單「變動了什麼」。

只列後端能可靠比對的差異（專案欄位、項目狀態、結果與實測值、檢查項目與標準、
照片增減與註記、表單欄位）；算不出具體內容時，呼叫端改顯示通則說明，
不猜測。使用者改了要收哪些內容，不是來源變動：來源只比對前後都有收錄的
部分，取捨的差異另寫「收錄範圍已修改」。
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from typing import Any

from app.models import Project, Report
from app.services.report_selection import TemplateReplacement
from app.services.report_selection_issues import (
    duplicate_titles,
    item_label,
)
from app.services.report_selection_resolve import EVIDENCE
from app.services.report_selection_review import SourceRef

# 樣板本身的問題重試不會好；移除壞掉的舊版後，報告會自動改接新版。
_FIX_TEMPLATE = (
    "再試一次不會成功，請找範本管理者修正樣板。"
    "修好並移除舊版後，這份報告會改用新版。"
)

# 失敗原因的白話說明與建議做法；未列的代碼一律當一般錯誤。
FAILURE_REASONS: dict[str, tuple[str, str]] = {
    "PHOTO_UNAVAILABLE": (
        "有照片檔案讀不到或已損壞",
        "請修復照片，或回到挑選取消含有它們的項目。",
    ),
    "SOURCE_CHANGED": (
        "產生期間查核資料被修改",
        "表單已保存，直接再按一次重新產生即可。",
    ),
    "PREVIEW_OUTDATED": (
        "系統已更新",
        "請重新產生預覽後再核發。",
    ),
    "ATTEMPT_SUPERSEDED": (
        "產生等太久，已被系統收回",
        "直接再按一次重新產生即可。",
    ),
    "LEASE_EXPIRED": (
        "產生等太久，已被系統收回",
        "直接再按一次重新產生即可。",
    ),
    "PDF_CONVERSION_UNAVAILABLE": (
        "伺服器目前無法轉成 PDF",
        "稍後再試；一直失敗請聯絡系統管理員。",
    ),
    "PDF_CONVERSION_TIMEOUT": (
        "照片較多或系統忙碌，轉檔超過時間",
        "請減少照片或分成幾份再試；也可以等人少的時候再試一次。",
    ),
    "PDF_CONVERSION_FAILED": (
        "轉成 PDF 時失敗",
        "可以再試一次；一直失敗請聯絡系統管理員。",
    ),
    "STORAGE_UNAVAILABLE": (
        "檔案暫時存不進去",
        "稍後再試一次。",
    ),
    "INVALID_TEMPLATE": ("報告樣板有問題", _FIX_TEMPLATE),
    "TEMPLATE_MAPPING_MISMATCH": ("報告樣板有問題", _FIX_TEMPLATE),
    "PHOTO_FIELD_OUTSIDE_BLOCK": (
        "樣板的照片標記放錯位置",
        _FIX_TEMPLATE,
    ),
    "CONTINUOUS_SECTION_ON_ITEM_PAGE": (
        "樣板的檢查表中間有不換頁的分節，表頭和檢查項目會對不上",
        _FIX_TEMPLATE,
    ),
    "ITEM_PAGE_MISMATCH": (
        "核對時發現檢查表的表頭和檢查項目對不上",
        _FIX_TEMPLATE,
    ),
    "REQUIRED_FIELD_EMPTY": (
        "必填欄位沒有內容",
        "請回到表單補上後再產生。",
    ),
    "GENERATION_FAILED": (
        "產生時發生錯誤",
        "可以再試一次；一直失敗請聯絡系統管理員。",
    ),
}

_MAX_LINES = 20


def replacement_text(change: TemplateReplacement) -> str:
    """樣板版本被移除的說明；清單與詳情用同一句話。"""
    if not change.has_preview:
        return (
            f"原本選的樣板版本 v{change.old_version} 已移除，"
            f"會改用 v{change.new_version} 產生"
        )
    return (
        f"使用的樣板版本 v{change.old_version} 已移除，"
        f"改用 v{change.new_version}，需重新產生"
    )


def failure_reason(code: str | None) -> tuple[str, str] | None:
    """回傳（原因, 建議做法）；沒有失敗代碼回 None。"""
    if not code:
        return None
    return FAILURE_REASONS.get(code, FAILURE_REASONS["GENERATION_FAILED"])


def _values(result: Mapping[str, Any]) -> dict[str, object]:
    """欄位 id → 有收錄的實測值；快照只存已收錄的，沒有旗標。"""
    return {
        str(m.get("field_id")): (str(m.get("value")), m.get("unit"))
        for m in result.get("measurements", [])
        if m.get("selected", True)
    }


def _compare_results(
    old: Mapping[str, Any] | None, now: Mapping[str, Any] | None
) -> tuple[bool, bool]:
    """回傳（來源變了, 收錄範圍變了）；只比對前後都有收錄的判定與數值。"""
    if now is None:
        # 收錄過的判定已不存在（例如作廢後還沒重新作答）才是來源變動。
        return old is not None, False
    if old is None or not now.get("selected", True):
        return False, (old is not None) != bool(now.get("selected", True))
    judged = ("outcome", "severity", "comment", "na_reason")
    before, after = _values(old), _values(now)
    existing = {str(m.get("field_id")) for m in now.get("measurements", [])}
    return (
        any(old.get(key) != now.get(key) for key in judged)
        or any(before[key] != after[key] for key in before.keys() & after)
        or bool(before.keys() - existing),
        bool((before.keys() & existing) ^ after.keys()),
    )


def _standard_key(point: Mapping[str, Any]) -> object:
    return (
        point.get("title"),
        point.get("instruction"),
        repr(point.get("text_standard")),
        repr(point.get("numeric_standard")),
        tuple(
            sorted(
                (str(f.get("id")), f.get("name"), f.get("unit"))
                for f in point.get("measurement_fields", [])
            )
        ),
    )


def _caption_changed(
    old: Mapping[str, Any], new: Mapping[str, Any], *, form_changed: bool
) -> bool:
    """照片註記是否被改寫、補上或清空；只看目前有收錄註記的照片。

    快照只存收錄的註記，沒收錄與沒有註記都是空值。改過表單或挑選時，
    空值可能是使用者剛把註記加回來，分不出來就不算註記被改。
    """
    if not new.get("caption_selected", True):
        return False
    before, after = old.get("caption") or None, new.get("caption") or None
    if before is None and form_changed:
        return False
    return before != after


def _registered_improvements(point: Mapping[str, Any]) -> dict:
    """只比對已登記最新紀錄；單獨上傳且未登記的照片不是來源異動。"""
    return {
        str(defect["id"]): defect["latest_follow_up"]
        for defect in point.get("defects", [])
        if defect.get("latest_follow_up")
    }


def describe_changes(
    *,
    snapshot: Mapping[str, Any],
    items: Sequence[Mapping[str, Any]],
    project: Project,
    report: Report,
    document_number: str,
    form_changed: bool,
    template_replaced: TemplateReplacement | None = None,
    new_sources: Collection[SourceRef] = (),
) -> list[str]:
    """比對產生當時的快照與現在的來源，回傳白話差異清單。

    ``new_sources`` 是上次確認挑選後才出現的內容（與挑選提示同一份），
    用來分辨真的新增與使用者先前取消的照片。
    """
    lines: list[str] = []
    if template_replaced is not None:
        lines.append(f"{replacement_text(template_replaced)}。")
    old_report = snapshot.get("report", {})
    if form_changed:
        if old_report.get("name") != report.name_override:
            lines.append("報告名稱已修改。")
        if old_report.get("document_number") != document_number:
            lines.append("文件編號已修改。")
        if dict(old_report.get("text_fields", {})) != dict(
            report.text_overrides_json or {}
        ):
            lines.append("表單裡的專案文字已修改。")
    form_lines = len(lines)
    old_project = snapshot.get("project", {})
    for key, label in (
        ("name", "工程名稱"),
        ("project_code", "業務編號"),
        ("client_name", "業主"),
        ("site_location", "工程地點"),
    ):
        if old_project.get(key) != getattr(project, key):
            lines.append(f"專案的{label}已修改。")
    current = {str(item["id"]): item for item in items}
    duplicated = duplicate_titles(items)
    previous = {str(o.get("id")) for o in snapshot.get("inspection_items", [])}
    scope_changed = any(
        item.get("selected") and key not in previous
        for key, item in current.items()
    )
    for old in snapshot.get("inspection_items", []):
        item = current.get(str(old.get("id")))
        # 同一項目用在多個查驗單時，說明要帶查驗單名稱才分得出是哪一筆。
        label = item_label(
            old.get("title", "檢查表"),
            old.get("task_name"),
            old.get("title") in duplicated,
        )
        if item is None:
            lines.append(f"{label}已不在專案的查核資料中。")
            continue
        if item.get("ineligible_reason") == "VOIDED":
            lines.append(f"收錄的查驗單已作廢：{label}。")
            continue
        if not item.get("selected", True):
            scope_changed = True
            continue
        if not item["eligible"]:
            lines.append(f"{label}已待重查或尚未完成。")
            continue
        meta = ("task_name", "zone_name", "location_text", "completed_at")
        if any(old.get(key) != item.get(key) for key in meta) or (
            old.get("title") != item.get("title")
        ):
            lines.append(f"{label}的查驗單、位置或完成日期已修改。")
        old_points = {
            str(p.get("source_point_id")): p for p in old.get("points", [])
        }
        new_points = {str(p["source_point_id"]): p for p in item["points"]}
        missing = [key for key in old_points if key not in new_points]
        if missing:
            lines.append(f"{label}有 {len(missing)} 個檢查項目已被移除。")
        collected = {
            key for key, p in new_points.items() if p.get("selected", True)
        }
        scope_changed |= collected != old_points.keys() & new_points.keys()
        common = collected & old_points.keys()
        if any(
            _standard_key(old_points[key]) != _standard_key(new_points[key])
            for key in common
        ):
            lines.append(f"{label}的檢查項目說明或標準已修改。")
        compared = [
            _compare_results(
                old_points[key].get("result"), new_points[key].get("result")
            )
            for key in common
        ]
        if any(source for source, _ in compared):
            lines.append(f"{label}的查核結果或實測值已修改。")
        scope_changed |= any(scope for _, scope in compared)
        if snapshot.get("format_version", 1) >= 2:
            for key in sorted(common, key=lambda k: new_points[k]["sequence"]):
                before_point, after_point = old_points[key], new_points[key]
                before_result = before_point.get("result") or {}
                after_result = after_point.get("result") or {}
                if (
                    before_result.get("outcome") == "FAIL"
                    and after_result.get("outcome") == "FAIL"
                    and after_result.get("selected", True)
                    and _registered_improvements(before_point)
                    != _registered_improvements(after_point)
                ):
                    number = after_point["sequence"]
                    lines.append(
                        f"{label}的檢查項目 {number} 改善狀態有更新。"
                    )
        old_photos = {str(p.get("id")): p for p in old.get("photos", [])}
        now_photos = {str(p["id"]): p for p in item["photos"]}
        gone = old_photos.keys() - now_photos.keys()
        kept = {key for key, p in now_photos.items() if p.get("selected")}
        scope_changed |= kept != old_photos.keys() & now_photos.keys()
        scope_changed |= any(
            old_photos[key].get("caption")
            and now_photos[key].get("caption")
            and not now_photos[key].get("caption_selected")
            for key in kept & old_photos.keys()
        )
        captions = sum(
            _caption_changed(
                old_photos[key], now_photos[key], form_changed=form_changed
            )
            for key in kept & old_photos.keys()
        )
        # 沒連到檢查項目的照片本來就不會收錄，刻意取消的照片也不是新增。
        added = [key for key in now_photos if (EVIDENCE, key) in new_sources]
        if gone:
            lines.append(f"{label}有 {len(gone)} 張照片已被刪除或換掉。")
        if added:
            lines.append(f"{label}新增了 {len(added)} 張照片。")
        if captions:
            lines.append(f"{label}有 {captions} 張照片的註記已修改。")
    if scope_changed:
        lines.insert(form_lines, "收錄範圍已修改。")
    elif form_changed and not form_lines:
        lines.insert(0, "表單內容已修改。")
    if len(lines) > _MAX_LINES:
        extra = len(lines) - _MAX_LINES
        lines = lines[:_MAX_LINES] + [f"另有 {extra} 處修改。"]
    return lines
