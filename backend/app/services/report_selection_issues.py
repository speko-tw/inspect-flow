"""RPT-R12／R27：說明已存勾選與目前查核來源的落差。

「擋下」的原則：報告已收錄的內容若對不回目前的查核資料，重產就會缺判定、
缺實測值或缺照片，所以一律不讓產生，並用白話說出是哪個項目、要做什麼。
「新照片」「判定改變」「不符合沒有收錄」例外：已收錄的內容仍然正確，
只提示、不擋；報告成品也不印這些提示（RPT-R03）。
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from app.services.report_selection_resolve import (
    EVIDENCE,
    EVIDENCE_CAPTION,
    ITEM,
    MEASUREMENT,
    POINT,
    RESULT,
    Resolution,
)
from app.services.report_selection_review import (
    SelectionReview,
    is_tracked,
)

BACK_TO_SELECT = "請回到「挑選」重新確認範圍後再產生。"
_JUDGMENTS = {"PASS": "符合", "FAIL": "不符合", "NA": "不適用"}


@dataclass(frozen=True)
class SelectionIssue:
    """單一項目的一類落差；blocking 表示不得產生。"""

    kind: str
    item_id: str | None
    item_title: str | None
    count: int
    blocking: bool
    message: str

    def as_dict(self) -> dict[str, object]:
        """序列化給詳情 API 使用。"""
        return {
            "kind": self.kind,
            "item_id": self.item_id,
            "item_title": self.item_title,
            "count": self.count,
            "blocking": self.blocking,
            "message": self.message,
        }


def duplicate_titles(items: Sequence[Mapping[str, Any]]) -> frozenset[str]:
    """同一個標題用在多個查驗單的項目；說明時需要再帶上查驗單名稱。"""
    counts = Counter(str(item["title"]) for item in items)
    return frozenset(title for title, total in counts.items() if total > 1)


def item_label(title: str | None, task_name: object, ambiguous: bool) -> str:
    """錯誤與變動說明裡的項目稱呼；同名項目加上查驗單名稱才分得出是哪一筆。"""
    if not title:
        return "有些檢查表"
    if ambiguous and task_name:
        return f"「{title}」（查驗單：{task_name}）"
    return f"「{title}」"


def find_selection_issues(
    *,
    items: Sequence[Mapping[str, object]],
    resolution: Resolution,
    review: SelectionReview,
) -> list[SelectionIssue]:
    """比對目前來源與報告勾選，回傳依項目分組的落差。

    哪些算新增、哪些是刻意不收，一律由 ``review`` 決定，這裡只負責
    分項目說明。
    """
    titles = {str(item["id"]): str(item["title"]) for item in items}
    duplicated = duplicate_titles(items)
    tasks = {str(item["id"]): item.get("task_name") for item in items}

    def name(item_id: str | None) -> str:
        title = titles.get(item_id) if item_id else None
        return item_label(
            title, tasks.get(item_id) if item_id else None, title in duplicated
        )

    selected_items = [item for item in items if item["selected"]]
    issues: list[SelectionIssue] = []
    unavailable = {
        str(item["id"]) for item in selected_items if not item["eligible"]
    }
    for item in selected_items:
        if not item["eligible"]:
            issues.append(
                SelectionIssue(
                    "item_unavailable",
                    str(item["id"]),
                    str(item["title"]),
                    1,
                    True,
                    f"{name(str(item['id']))}已待重查或尚未完成，"
                    "不能放進報告；完成複查後可再加回。",
                )
            )
    # 已勾選的檢查項目沒有有效結果（例如結果已作廢、尚未重新作答）：
    # 產出的報告會缺判定，一律擋下。
    for item in selected_items:
        if not item["eligible"]:
            continue
        missing = sum(
            1
            for point in item["points"]  # type: ignore[attr-defined]
            if point["selected"] and point["result"] is None
        )
        if missing:
            issues.append(
                SelectionIssue(
                    "missing_result",
                    str(item["id"]),
                    str(item["title"]),
                    missing,
                    True,
                    f"{name(str(item['id']))}有 {missing} 個檢查項目"
                    "沒有有效的查核結果。",
                )
            )
    # 已勾選卻對不回目前來源的列，依所屬項目與類型彙整。
    grouped: Counter[tuple[str, str | None]] = Counter()
    for row, owner in resolution.unresolved:
        owner_id = str(owner) if owner else None
        if owner_id in unavailable:
            continue
        if row.selection_type == EVIDENCE_CAPTION:
            continue
        kind = {
            ITEM: "item_missing",
            POINT: "content_changed",
            RESULT: "content_changed",
            MEASUREMENT: "measurement_changed",
            EVIDENCE: "photo_removed",
        }[row.selection_type]
        grouped[(kind, owner_id)] += 1
    wording = {
        "item_missing": "已不在專案的查核資料中",
        "content_changed": "的查核結果已被更新，對不到原本的勾選",
        "measurement_changed": "的實測值已被更正，對不到原本的勾選",
        "photo_removed": "原本收錄的照片已被刪除或作廢",
    }
    for (kind, owner_id), count in sorted(grouped.items()):
        title = titles.get(owner_id) if owner_id else None
        if kind == "item_missing":
            text = f"有 {count} 個原本收錄的項目{wording[kind]}。"
        elif kind == "photo_removed":
            text = f"{name(owner_id)}有 {count} 張{wording[kind]}。"
        else:
            text = f"{name(owner_id)}{wording[kind]}。"
        issues.append(SelectionIssue(kind, owner_id, title, count, True, text))
    issues.extend(_new_content(selected_items, review, name))
    issues.extend(
        _judgment_notes(
            [item for item in items if is_tracked(item, resolution)],
            review,
            name,
        )
    )
    if not selected_items:
        issues.append(
            SelectionIssue(
                "empty",
                None,
                None,
                0,
                True,
                "這份報告目前沒有收錄任何檢查表。",
            )
        )
    return issues


def _new_content(
    selected_items: Sequence[Mapping[str, Any]],
    review: SelectionReview,
    name: Callable[[str | None], str],
) -> list[SelectionIssue]:
    """新增的檢查項目、結果或實測值要重新確認；新照片只提示。"""
    issues: list[SelectionIssue] = []
    for item in selected_items:
        title = str(item["title"])
        content, photos = review.new_counts.get(item["id"], (0, 0))
        if content:
            issues.append(
                SelectionIssue(
                    "new_content",
                    str(item["id"]),
                    title,
                    content,
                    True,
                    f"{name(str(item['id']))}有 {content} 筆"
                    "新增的檢查項目、結果或實測值，還沒有收錄。",
                )
            )
        if photos:
            issues.append(
                SelectionIssue(
                    "new_photos",
                    str(item["id"]),
                    title,
                    photos,
                    False,
                    f"{name(str(item['id']))}有 {photos} 張新照片還沒有收錄；"
                    "要放進報告請回到「挑選」。",
                )
            )
    return issues


def _judgment_notes(
    tracked_items: Sequence[Mapping[str, Any]],
    review: SelectionReview,
    name: Callable[[str | None], str],
) -> list[SelectionIssue]:
    """判定改變的檢查項目，以及目前判定不符合卻沒有收錄的檢查項目。

    沒有收錄的不符合一律依目前的判定與勾選推導：取消當時符合、重新
    查核後才改判的也要說得出來，不能只在按下取消的當下提醒。
    """
    issues: list[SelectionIssue] = []
    for item in tracked_items:
        item_id, title = str(item["id"]), str(item["title"])
        changes = [
            f"檢查項目 {change.sequence} 由「{_JUDGMENTS[change.before]}」"
            f"改為「{_JUDGMENTS[change.after]}」"
            for change in review.judgment_changes
            if change.item_id == item_id
        ]
        if changes:
            issues.append(
                SelectionIssue(
                    "judgment_changed",
                    item_id,
                    title,
                    len(changes),
                    False,
                    f"{name(item_id)}在上次確認挑選後判定改變："
                    f"{'、'.join(changes)}。",
                )
            )
        omitted = [
            f"檢查項目 {point['sequence']}"
            + (" 的判定" if point["selected"] else "")
            for point in item["points"]
            if point["result"] is not None
            and point["result"]["outcome"] == "FAIL"
            and not (point["selected"] and point["result"]["selected"])
        ]
        if omitted:
            issues.append(
                SelectionIssue(
                    "nonconforming_omitted",
                    item_id,
                    title,
                    len(omitted),
                    False,
                    f"{name(item_id)}有 {len(omitted)} 個不符合沒有收錄："
                    f"{'、'.join(omitted)}。",
                )
            )
    return issues


def photo_labels(
    items: Sequence[Mapping[str, Any]], photo_ids: Sequence[str]
) -> list[dict[str, str]]:
    """把問題照片轉成「檢查表：總覽／檢查項目 N 的照片」，供錯誤說明。"""
    where: dict[str, str] = {}
    duplicated = duplicate_titles(items)
    for item in items:
        sequence = {point["id"]: point["sequence"] for point in item["points"]}
        for photo in item["photos"]:
            numbers = sorted(
                sequence[pid] for pid in photo["point_ids"] if pid in sequence
            )
            kind = (
                "總覽照片"
                if photo["is_overview"]
                else f"檢查項目 {'、'.join(str(n) for n in numbers)} 的照片"
                if numbers
                else "照片"
            )
            where[photo["id"]] = (
                f"{item['title']}（查驗單：{item.get('task_name')}）：{kind}"
                if str(item["title"]) in duplicated and item.get("task_name")
                else f"{item['title']}：{kind}"
            )
    return [
        {"id": pid, "label": where.get(pid, "已不存在的照片")}
        for pid in photo_ids
    ]
