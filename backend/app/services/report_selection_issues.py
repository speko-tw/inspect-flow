"""RPT-R12／R27：說明已存勾選與目前查核來源的落差。

「擋下」的原則：報告已收錄的內容若對不回目前的查核資料，重產就會缺判定、
缺實測值或缺照片，所以一律不讓產生，並用白話說出是哪個項目、要做什麼。
只有「新照片」例外：它不影響已收錄內容的正確性，只提示、不擋。
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from app.services.report_selection_resolve import (
    EVIDENCE,
    EVIDENCE_CAPTION,
    ITEM,
    MEASUREMENT,
    POINT,
    RESULT,
    Resolution,
)

# (層級, 查核項目 id, 來源項次 id, 來源欄位 id 或 None)
ContentKey = tuple[str, UUID, UUID, UUID | None]

BACK_TO_SELECT = "請回到「挑選」重新確認範圍後再產生。"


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
    """同一個標題用在多個任務的項目；說明時需要再帶上任務名稱。"""
    counts = Counter(str(item["title"]) for item in items)
    return frozenset(title for title, total in counts.items() if total > 1)


def item_label(title: str | None, task_name: object, ambiguous: bool) -> str:
    """錯誤與變動說明裡的項目稱呼；同名項目加上任務名稱才分得出是哪一筆。"""
    if not title:
        return "有些查核項目"
    if ambiguous and task_name:
        return f"「{title}」（任務：{task_name}）"
    return f"「{title}」"


def find_selection_issues(
    *,
    items: Sequence[Mapping[str, object]],
    resolution: Resolution,
    baseline: datetime | None,
    created: Mapping[UUID, datetime],
    keys: Mapping[UUID, ContentKey] | None = None,
    seen: frozenset[ContentKey] = frozenset(),
) -> list[SelectionIssue]:
    """比對目前來源與報告勾選，回傳依項目分組的落差。

    ``baseline`` 是勾選最後一次儲存的時間；晚於它才出現的項次、結果、
    量測與照片，使用者當時不可能看過，才算「新增」。沒勾而早就存在的
    內容是使用者刻意不收錄，不算落差：複查換了新列時，以 ``keys``
    （目前列的自然鍵）對照 ``seen``（勾選當時已有的自然鍵）判斷，
    不能只看新列的建立時間。照片沒有自然鍵，仍只看建立時間。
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
    # 已勾選的項次沒有有效結果（例如結果已作廢、尚未重新作答）：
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
                    f"{name(str(item['id']))}有 {missing} 個項次"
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
    if baseline is not None:
        issues.extend(
            _new_content(
                selected_items,
                resolution,
                baseline,
                created,
                keys or {},
                seen,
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
                "這份報告目前沒有收錄任何查核項目。",
            )
        )
    return issues


def _new_content(
    selected_items: Sequence[Mapping[str, object]],
    resolution: Resolution,
    baseline: datetime,
    created: Mapping[UUID, datetime],
    keys: Mapping[UUID, ContentKey],
    seen: frozenset[ContentKey],
    name: Callable[[str | None], str],
) -> list[SelectionIssue]:
    known = resolution.selected

    def is_new(kind: str, identifier: str) -> bool:
        uid = UUID(identifier)
        if (kind, uid) in known:
            return False
        if created.get(uid, baseline) <= baseline:
            return False
        # 先前就有同一個項次／欄位（只是換了新列）：不是新增。
        return keys.get(uid) not in seen

    issues: list[SelectionIssue] = []
    for item in selected_items:
        if not item["eligible"]:
            continue
        title = str(item["title"])
        content = 0
        photos = 0
        selected_points = set()
        for point in item["points"]:  # type: ignore[attr-defined]
            if point["selected"]:
                selected_points.add(point["id"])
            elif is_new(POINT, point["id"]):
                content += 1
                continue
            result = point["result"]
            if not point["selected"] or result is None:
                continue
            if not result["selected"]:
                if is_new(RESULT, result["id"]):
                    content += 1
                continue
            content += sum(
                1
                for measurement in result["measurements"]
                if not measurement["selected"]
                and is_new(MEASUREMENT, measurement["id"])
            )
        for photo in item["photos"]:  # type: ignore[attr-defined]
            if photo["selected"] or not is_new(EVIDENCE, photo["id"]):
                continue
            # 與挑選畫面一致：總覽照片，或連到本項目某個項次的照片。
            if photo["is_overview"] or selected_points.intersection(
                photo["point_ids"]
            ):
                photos += 1
        if content:
            issues.append(
                SelectionIssue(
                    "new_content",
                    str(item["id"]),
                    title,
                    content,
                    True,
                    f"{name(str(item['id']))}有 {content} 筆"
                    "新增的項次、結果或實測值，還沒有收錄。",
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


def photo_labels(
    items: Sequence[Mapping[str, Any]], photo_ids: Sequence[str]
) -> list[dict[str, str]]:
    """把問題照片的 id 轉成「項目：總覽照片／項次 N 的照片」，供錯誤說明。"""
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
                else f"項次 {'、'.join(str(n) for n in numbers)} 的照片"
                if numbers
                else "照片"
            )
            where[photo["id"]] = (
                f"{item['title']}（任務：{item.get('task_name')}）：{kind}"
                if str(item["title"]) in duplicated and item.get("task_name")
                else f"{item['title']}：{kind}"
            )
    return [
        {"id": pid, "label": where.get(pid, "已不存在的照片")}
        for pid in photo_ids
    ]
