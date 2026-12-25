"""RPT-R03／R12：把報告已存的勾選對回目前的查核來源。

為什麼：勾選存的是結果、量測與照片的 id，但複查會作廢並重建結果，
更正會重建實測值。若直接拿舊 id 比對，已收錄的內容會被當成「沒勾」，
重產就會得到缺判定、缺實測值或缺照片的報告。這裡先用穩定的自然鍵
（查核項目＋來源項次＋來源欄位）把舊 id 對回目前的列；對不回來的
標成問題，交由呼叫端擋下，絕不靜默略過。
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Evidence,
    InspectionResult,
    ReportSelection,
    ReportSnapshot,
    ResultMeasurement,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)

ITEM = "inspection_item"
POINT = "inspection_point"
RESULT = "result"
MEASUREMENT = "measurement"
EVIDENCE = "evidence"
EVIDENCE_CAPTION = "evidence_caption"

# (查核項目 id, 來源項次 id)：複查前後都不變的項次身分。
PointKey = tuple[UUID, UUID]


@dataclass(frozen=True)
class SourceLookup:
    """目前來源的 id 與自然鍵索引，由 load_source_tree 一次建好。"""

    item_ids: frozenset[UUID]
    point_ids: frozenset[UUID]
    result_ids: frozenset[UUID]
    measurement_ids: frozenset[UUID]
    evidence_ids: frozenset[UUID]
    point_by_key: Mapping[PointKey, UUID]
    result_by_key: Mapping[PointKey, UUID]
    # (目前結果 id, 來源欄位 id) → 目前量測 id
    measurement_by_key: Mapping[tuple[UUID, UUID], UUID]

    def current_ids(self, kind: str) -> frozenset[UUID]:
        """回傳某一層級目前有效的 id 集合。"""
        return {
            ITEM: self.item_ids,
            POINT: self.point_ids,
            RESULT: self.result_ids,
            MEASUREMENT: self.measurement_ids,
            EVIDENCE: self.evidence_ids,
            EVIDENCE_CAPTION: self.evidence_ids,
        }[kind]


@dataclass
class Resolution:
    """單份報告的勾選對回結果。"""

    # (層級, 目前 id) → 是否勾選
    selected: dict[tuple[str, UUID], bool] = field(default_factory=dict)
    # 納入來源修訂雜湊的列，順序固定。
    hash_rows: list[tuple[str, str, bool, int]] = field(default_factory=list)
    # 需要改寫成目前 id 的舊列：(列, 目前 id)
    remap: list[tuple[ReportSelection, UUID]] = field(default_factory=list)
    # 改寫後會與既有列重複而要刪除的舊列。
    duplicates: list[ReportSelection] = field(default_factory=list)
    # 已勾選但對不回目前來源的列：(列, 所屬查核項目 id 或 None)
    unresolved: list[tuple[ReportSelection, UUID | None]] = field(
        default_factory=list
    )


def _stale_rows(
    rows_by_report: Mapping[UUID, Sequence[ReportSelection]],
    lookup: SourceLookup,
) -> dict[str, set[UUID]]:
    stale: dict[str, set[UUID]] = defaultdict(set)
    for rows in rows_by_report.values():
        for row in rows:
            if row.source_record_id not in lookup.current_ids(
                row.selection_type
            ):
                stale[row.selection_type].add(row.source_record_id)
    return stale


def _old_point_keys(db: Session, ids: set[UUID]) -> dict[UUID, PointKey]:
    if not ids:
        return {}
    rows = db.execute(
        select(
            TaskSnapshotPoint.id,
            TaskRequirementSnapshot.task_inspection_item_id,
            TaskSnapshotPoint.source_point_id,
        )
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(TaskSnapshotPoint.id.in_(ids))
    ).all()
    return {row[0]: (row[1], row[2]) for row in rows}


def _old_result_keys(db: Session, ids: set[UUID]) -> dict[UUID, PointKey]:
    if not ids:
        return {}
    rows = db.execute(
        select(
            InspectionResult.id,
            InspectionResult.task_inspection_item_id,
            InspectionResult.source_point_id,
        ).where(InspectionResult.id.in_(ids))
    ).all()
    return {row[0]: (row[1], row[2]) for row in rows}


def _old_measurement_keys(
    db: Session, ids: set[UUID]
) -> dict[UUID, tuple[PointKey, UUID]]:
    """舊量測 id → (項次自然鍵, 來源欄位 id)；被更正刪掉的列查不到。"""
    if not ids:
        return {}
    rows = db.execute(
        select(
            ResultMeasurement.id,
            InspectionResult.task_inspection_item_id,
            InspectionResult.source_point_id,
            ResultMeasurement.source_field_id,
        )
        .join(
            InspectionResult,
            InspectionResult.id == ResultMeasurement.result_id,
        )
        .where(ResultMeasurement.id.in_(ids))
    ).all()
    return {row[0]: ((row[1], row[2]), row[3]) for row in rows}


def _old_evidence_items(db: Session, ids: set[UUID]) -> dict[UUID, UUID]:
    if not ids:
        return {}
    rows = db.execute(
        select(Evidence.id, Evidence.task_inspection_item_id).where(
            Evidence.id.in_(ids)
        )
    ).all()
    return {row[0]: row[1] for row in rows}


def _snapshot_measurements(
    db: Session, report_ids: set[UUID]
) -> dict[UUID, dict[UUID, tuple[PointKey, UUID]]]:
    """從各報告最新快照讀出量測 id → 自然鍵，補救被更正刪掉的量測列。"""
    result: dict[UUID, dict[UUID, tuple[PointKey, UUID]]] = {}
    for report_id in report_ids:
        data = db.scalar(
            select(ReportSnapshot.data_snapshot_json)
            .where(ReportSnapshot.report_id == report_id)
            .order_by(
                ReportSnapshot.created_at.desc(), ReportSnapshot.id.desc()
            )
            .limit(1)
        )
        found: dict[UUID, tuple[PointKey, UUID]] = {}
        for item in (data or {}).get("inspection_items", []):
            for point in item.get("points", []):
                for measurement in (point.get("result") or {}).get(
                    "measurements", []
                ):
                    try:
                        found[UUID(measurement["id"])] = (
                            (
                                UUID(item["id"]),
                                UUID(point["source_point_id"]),
                            ),
                            UUID(measurement["field_id"]),
                        )
                    except (KeyError, TypeError, ValueError):
                        continue
        result[report_id] = found
    return result


def resolve_selections(
    db: Session,
    rows_by_report: Mapping[UUID, Sequence[ReportSelection]],
    lookup: SourceLookup,
    *,
    use_snapshot: bool,
) -> dict[UUID, Resolution]:
    """批次對回多份報告的勾選；查詢數只和層級數有關，不隨報告數增加。

    ``use_snapshot`` 只給單份報告的產製與詳情使用：被更正刪掉的量測列
    要讀報告快照才對得回來，列表的批次判斷不需要，也不該讀大 JSON。
    """
    stale = _stale_rows(rows_by_report, lookup)
    old_points = _old_point_keys(db, stale.get(POINT, set()))
    old_results = _old_result_keys(db, stale.get(RESULT, set()))
    old_measurements = _old_measurement_keys(db, stale.get(MEASUREMENT, set()))
    old_evidence = _old_evidence_items(
        db, stale.get(EVIDENCE, set()) | stale.get(EVIDENCE_CAPTION, set())
    )
    snapshot_maps: dict[UUID, dict[UUID, tuple[PointKey, UUID]]] = {}
    if use_snapshot:
        needing = {
            report_id
            for report_id, rows in rows_by_report.items()
            for row in rows
            if row.selection_type == MEASUREMENT
            and row.source_record_id in stale.get(MEASUREMENT, set())
            and row.source_record_id not in old_measurements
        }
        snapshot_maps = _snapshot_measurements(db, needing)

    def measurement_target(
        report_id: UUID, measurement_id: UUID
    ) -> tuple[UUID | None, UUID | None]:
        """回傳 (目前量測 id, 所屬查核項目 id)。"""
        known = old_measurements.get(measurement_id) or snapshot_maps.get(
            report_id, {}
        ).get(measurement_id)
        if known is None:
            return None, None
        key, field_id = known
        result_id = lookup.result_by_key.get(key)
        current = (
            lookup.measurement_by_key.get((result_id, field_id))
            if result_id is not None
            else None
        )
        return current, key[0]

    outcomes: dict[UUID, Resolution] = {}
    for report_id, rows in rows_by_report.items():
        resolution = Resolution()
        merged: dict[tuple[str, UUID], list] = {}
        for row in sorted(rows, key=lambda r: (r.display_order, str(r.id))):
            kind, identifier = row.selection_type, row.source_record_id
            target: UUID | None = identifier
            owner: UUID | None = None
            if identifier not in lookup.current_ids(kind):
                target = None
                if kind == POINT and identifier in old_points:
                    key = old_points[identifier]
                    owner = key[0]
                    target = lookup.point_by_key.get(key)
                elif kind == RESULT and identifier in old_results:
                    key = old_results[identifier]
                    owner = key[0]
                    target = lookup.result_by_key.get(key)
                elif kind == MEASUREMENT:
                    target, owner = measurement_target(report_id, identifier)
                elif kind in {EVIDENCE, EVIDENCE_CAPTION}:
                    owner = old_evidence.get(identifier)
            if target is None:
                resolution.hash_rows.append(
                    (kind, str(identifier), row.selected, row.display_order)
                )
                if row.selected:
                    resolution.unresolved.append((row, owner))
                continue
            slot = merged.get((kind, target))
            if slot is None:
                merged[(kind, target)] = [
                    row.selected,
                    row.display_order,
                    row,
                ]
                if target != identifier:
                    resolution.remap.append((row, target))
            else:
                # 兩列對到同一個目前來源：勾選以任一列為準，舊列待刪。
                slot[0] = slot[0] or row.selected
                slot[1] = min(slot[1], row.display_order)
                resolution.duplicates.append(row)
        for (kind, target), (selected, order, _row) in merged.items():
            resolution.selected[(kind, target)] = selected
            resolution.hash_rows.append((kind, str(target), selected, order))
        resolution.hash_rows.sort()
        outcomes[report_id] = resolution
    return outcomes


@dataclass(frozen=True)
class SeenContent:
    """勾選最後儲存當時，使用者看得到的內容。"""

    # (層級, 查核項目 id, 來源項次 id, 來源欄位 id 或 None)
    keys: frozenset[tuple[str, UUID, UUID, UUID | None]] = frozenset()
    # 當時有效的判定；用來說明重新查核後哪些項次改判。
    judgments: Mapping[PointKey, str] = field(default_factory=dict)


def seen_content(
    db: Session, item_ids: Sequence[UUID], baseline: datetime | None
) -> SeenContent:
    """勾選最後儲存時（含）以前就存在的項次、結果與實測值自然鍵。

    為什麼：複查會換新的項次、結果與量測列，建立時間必然晚於勾選時間，
    但「項次 N」「某欄位的實測值」是使用者先前就看過、有權不收錄的內容。
    判斷「新增」要看自然鍵（項目＋來源項次＋來源欄位）先前有沒有出現過，
    不能只看新列的建立時間。作廢或被取代的舊列仍留在資料庫，可當歷史。
    當時的判定也一併帶回：完成後的更正不能改判定（CMV-R11），判定改變
    只會是重新查核換了新列，所以作廢前的舊列就是使用者當時看到的判定。
    """
    if baseline is None or not item_ids:
        return SeenContent()
    seen: set[tuple[str, UUID, UUID, UUID | None]] = set()
    judgments: dict[PointKey, str] = {}
    for item_id, point_id in db.execute(
        select(
            TaskRequirementSnapshot.task_inspection_item_id,
            TaskSnapshotPoint.source_point_id,
        )
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(
            TaskRequirementSnapshot.task_inspection_item_id.in_(item_ids),
            TaskSnapshotPoint.created_at <= baseline,
        )
    ):
        seen.add((POINT, item_id, point_id, None))
    for item_id, point_id, outcome, voided_at in db.execute(
        select(
            InspectionResult.task_inspection_item_id,
            InspectionResult.source_point_id,
            InspectionResult.outcome,
            InspectionResult.voided_at,
        ).where(
            InspectionResult.task_inspection_item_id.in_(item_ids),
            InspectionResult.created_at <= baseline,
        )
    ):
        seen.add((RESULT, item_id, point_id, None))
        if voided_at is None or voided_at > baseline:
            judgments[(item_id, point_id)] = outcome
    for item_id, point_id, field_id in db.execute(
        select(
            InspectionResult.task_inspection_item_id,
            InspectionResult.source_point_id,
            ResultMeasurement.source_field_id,
        )
        .join(
            InspectionResult,
            InspectionResult.id == ResultMeasurement.result_id,
        )
        .where(
            InspectionResult.task_inspection_item_id.in_(item_ids),
            ResultMeasurement.created_at <= baseline,
        )
    ):
        seen.add((MEASUREMENT, item_id, point_id, field_id))
    return SeenContent(frozenset(seen), judgments)


def persist_remap(db: Session, resolution: Resolution) -> None:
    """把能對回的舊列改寫成目前 id；保留列的建立時間與順序。

    為什麼原地更新而不是整批重建：建立時間是「新增內容」判斷的基準，
    重建會把基準推到現在，讓還沒收錄的新照片從此不再被提示。
    """
    for row in resolution.duplicates:
        db.delete(row)
    db.flush()
    for row, target in resolution.remap:
        row.source_record_id = target
    db.flush()
