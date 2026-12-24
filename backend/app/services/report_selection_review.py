"""RPT-R03／R12：已存勾選對照目前來源後，需要讓使用者知道的事。

勾選紀錄只有三種意思，全站都照這裡解讀：

- ``selected=true``：有收錄。
- ``selected=false``：使用者個別取消。
- 沒有紀錄：上層沒收時，只是跟著上層，不代表使用者取消過它；
  上層有收時，上次確認當時就看得到的是刻意不收，之後才出現的是新增。

挑選畫面、產製前的提示與變動說明都從同一份結果取得，才不會有的說
刻意取消、有的說新增。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from app.services.report_selection_resolve import (
    EVIDENCE,
    EVIDENCE_CAPTION,
    MEASUREMENT,
    POINT,
    RESULT,
    Resolution,
    SeenContent,
)

# (層級, 查核項目 id, 來源項次 id, 來源欄位 id 或 None)
ContentKey = tuple[str, UUID, UUID, UUID | None]
# (層級, 目前來源 id)
SourceRef = tuple[str, str]


@dataclass(frozen=True)
class JudgmentChange:
    """重新查核後判定不同的項次；不論目前有沒有收錄都要列出。"""

    item_id: str
    point_id: str
    sequence: int
    before: str
    after: str


@dataclass(frozen=True)
class SelectionReview:
    """單份報告的勾選與目前來源的差異。"""

    # 上層有收、上次確認時就看得到，卻沒有紀錄：視為刻意不收。
    not_collected: tuple[SourceRef, ...] = ()
    # 上次確認後才出現、還沒決定要不要收的內容。
    new_sources: tuple[SourceRef, ...] = ()
    judgment_changes: tuple[JudgmentChange, ...] = ()
    # 項目 id → (新增的項次、結果或實測值筆數, 新增的照片張數)
    new_counts: Mapping[str, tuple[int, int]] = field(default_factory=dict)

    def as_dict(self) -> dict[str, object]:
        """序列化給詳情 API；挑選畫面靠它還原使用者的選擇。"""

        def refs(rows: tuple[SourceRef, ...]) -> list[dict[str, str]]:
            return [
                {"selection_type": kind, "source_record_id": identifier}
                for kind, identifier in rows
            ]

        return {
            "not_collected": refs(self.not_collected),
            "new_sources": refs(self.new_sources),
            "judgment_changes": [
                {
                    "point_id": change.point_id,
                    "before": change.before,
                    "after": change.after,
                }
                for change in self.judgment_changes
            ],
        }


def is_tracked(item: Mapping[str, Any], resolution: Resolution) -> bool:
    """要不要說明這個項目裡的判定：有收錄，或項次被逐一取消到不剩。

    後者存檔時項目本身是沒收，但不符合是使用者個別取消的，重開草稿
    仍要提醒；整個項目沒勾的，只是這份報告不收它，不提醒。
    """
    if not item["eligible"]:
        return False
    return bool(item["selected"]) or (
        bool(item["points"])
        and all(
            resolution.selected.get((POINT, UUID(point["id"]))) is False
            for point in item["points"]
        )
    )


def review_selection(
    *,
    items: Sequence[Mapping[str, Any]],
    resolution: Resolution,
    baseline: datetime | None,
    created: Mapping[UUID, datetime],
    keys: Mapping[UUID, ContentKey],
    seen: SeenContent,
) -> SelectionReview:
    """逐層分出刻意不收、新增與判定改變；沒勾或不能用的項目不看。

    ``baseline`` 是勾選最後一次儲存的時間；晚於它才出現的內容，使用者
    當時不可能看過。複查會換新的列，所以項次、結果與量測要以 ``keys``
    （目前列的自然鍵）對照 ``seen``，不能只看新列的建立時間；照片沒有
    自然鍵，只看建立時間。
    """
    if baseline is None:
        return SelectionReview()
    decided = resolution.selected
    not_collected: list[SourceRef] = []
    new_sources: list[SourceRef] = []
    changes: list[JudgmentChange] = []
    counts: dict[str, tuple[int, int]] = {}

    def is_new(kind: str, identifier: str) -> bool:
        """沒有紀錄的內容歸到新增或刻意不收，回傳是否為新增。"""
        uid = UUID(identifier)
        if (kind, uid) in decided:
            return False
        fresh = (
            created.get(uid, baseline) > baseline
            and keys.get(uid) not in seen.keys
        )
        (new_sources if fresh else not_collected).append((kind, identifier))
        return fresh

    for item in items:
        if not is_tracked(item, resolution):
            continue
        content = photos = 0
        # 有收錄或剛新增的項次；其餘是取消的項次，下層跟著不收即可。
        open_points: set[str] = set()
        for point in item["points"]:
            fresh_point = is_new(POINT, point["id"])
            result = point["result"]
            if result is not None:
                key = keys.get(UUID(result["id"]))
                before = seen.judgments.get(key[1:3]) if key else None
                if before is not None and before != result["outcome"]:
                    changes.append(
                        JudgmentChange(
                            item["id"],
                            point["id"],
                            point["sequence"],
                            before,
                            result["outcome"],
                        )
                    )
            if not point["selected"] and not fresh_point:
                continue
            open_points.add(point["id"])
            content += fresh_point
            if result is None:
                continue
            fresh_result = is_new(RESULT, result["id"])
            # 新項次底下的結果與實測值是同一件事，只算一筆。
            content += fresh_result and not fresh_point
            if not result["selected"] and not fresh_result:
                continue
            fresh_values = [
                is_new(MEASUREMENT, measurement["id"])
                for measurement in result["measurements"]
            ]
            if not fresh_point and not fresh_result:
                content += sum(fresh_values)
        for photo in item["photos"] if item["selected"] else ():
            # 與挑選畫面一致：總覽照片，或連到有收錄的項次的照片。
            if not photo["is_overview"] and not open_points.intersection(
                photo["point_ids"]
            ):
                continue
            photos += is_new(EVIDENCE, photo["id"])
            if photo["selected"]:
                is_new(EVIDENCE_CAPTION, photo["id"])
        counts[item["id"]] = (content, photos)
    return SelectionReview(
        tuple(not_collected), tuple(new_sources), tuple(changes), counts
    )
