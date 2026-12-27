"""RPT-R01：組合查驗單來源 DTO 與報告挑選提醒。"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionResult,
    ResultDeficiency,
)
from app.services.report_selection import SourceTree, load_source_tree
from app.services.report_task_references import report_refs_for_tasks
from app.services.result_deficiency_core import _records


def _open_defect_counts(db: Session, task_ids: set[UUID]) -> dict[UUID, int]:
    """沿用 T11 的改善紀錄順序，批次計算尚未改善完成的缺失。"""
    if not task_ids:
        return {}
    deficiencies = list(
        db.scalars(
            select(ResultDeficiency)
            .join(
                InspectionResult,
                InspectionResult.id == ResultDeficiency.result_id,
            )
            .where(
                ResultDeficiency.task_id.in_(task_ids),
                InspectionResult.voided_at.is_(None),
                InspectionResult.outcome == "FAIL",
            )
        )
    )
    records = _records(db, [row.id for row in deficiencies])
    counts: dict[UUID, int] = defaultdict(int)
    for row in deficiencies:
        history = records[row.id]
        if not history or history[-1].state != "IMPROVED":
            counts[row.task_id] += 1
    return dict(counts)


def source_items(
    db: Session,
    project_id: UUID,
    *,
    inspection_type: str | None = None,
    system_name: str | None = None,
    zone_id: UUID | None = None,
    checklist_id: UUID | None = None,
    batch_id: UUID | None = None,
    inspection_date_from=None,
    inspection_date_to=None,
    in_report: str | None = None,
) -> list[dict]:
    """查詢篩選後的查驗單，單次批次載入項次、照片、缺失與報告引用。"""
    tree = load_source_tree(
        db,
        project_id,
        inspection_type=inspection_type,
        system_name=system_name,
        zone_id=zone_id,
        checklist_id=checklist_id,
        batch_id=batch_id,
        inspection_date_from=inspection_date_from,
        inspection_date_to=inspection_date_to,
    )
    task_ids = {UUID(item["task_id"]) for item in tree.items}
    refs = report_refs_for_tasks(db, list(task_ids), include_unissued=True)
    items = tree.items
    if in_report == "NONE":
        items = [
            item for item in tree.items if not refs.get(UUID(item["task_id"]))
        ]
    elif in_report == "ANY":
        items = [
            item for item in tree.items if refs.get(UUID(item["task_id"]))
        ]
    defect_counts = _open_defect_counts(db, task_ids)
    grouped: dict[str, list[dict]] = defaultdict(list)
    for item in items:
        grouped[item["task_id"]].append(item)
    return [
        _public_source(items, refs, defect_counts)
        for _task_id, items in sorted(grouped.items())
    ]


def _public_source(
    items: list[dict],
    refs: dict[UUID, list[dict[str, str]]],
    defect_counts: dict[UUID, int],
) -> dict:
    """聚合單張查驗單的內部節點並回傳安全公開 DTO。"""
    item = items[0]
    task_id = UUID(item["task_id"])
    outcomes = [
        point["result"]["outcome"]
        for source in items
        for point in source["points"]
        if point["result"] is not None
    ]
    points = [point for source in items for point in source["points"]]
    photos = [photo for source in items for photo in source["photos"]]
    return {
        "id": item["task_id"],
        "task_id": item["task_id"],
        "name": item["task_name"],
        "checklist_name": "、".join(
            dict.fromkeys(source["title"] for source in items)
        ),
        "inspection_type": item["inspection_type"],
        "system": {
            "name": item["system_name"],
            "code": item["system_code"],
        },
        "batch": (
            {"id": item["batch_id"], "name": item["batch_name"]}
            if item["batch_id"] is not None
            else None
        ),
        "location": {
            "zone_id": item["zone_id"],
            "name": item["zone_name"],
            "floor": item["zone_floor"],
            "text": item["location_text"],
        },
        "inspection_level": (
            1 if item["inspection_level"] == "self_inspection" else 2
        ),
        "inspection_date": item["inspection_date"],
        "eligible": all(source["eligible"] for source in items),
        "ineligible_reason": next(
            (
                source["ineligible_reason"]
                for source in items
                if source["ineligible_reason"] is not None
            ),
            None,
        ),
        "result_summary": {
            "conforming": outcomes.count("PASS"),
            "nonconforming": outcomes.count("FAIL"),
            "not_applicable": outcomes.count("NA"),
        },
        "open_defects": defect_counts.get(task_id, 0),
        "report_refs": refs.get(task_id, []),
        # 一張單可含多個內部項目；取消個別項次與照片要用項目的識別，
        # 所以逐項列出它的項次與照片（RPT-R03、R41）。
        "items": [
            {
                "id": source["id"],
                "title": source["title"],
                "eligible": source["eligible"],
                "ineligible_reason": source["ineligible_reason"],
                "point_ids": [point["id"] for point in source["points"]],
                "photo_ids": [photo["id"] for photo in source["photos"]],
            }
            for source in items
        ],
        "points": [
            {
                "id": point["id"],
                "sequence": point["sequence"],
                "title": point["title"],
                "instruction": point["instruction"],
                "result_id": (
                    point["result"]["id"]
                    if point["result"] is not None
                    else None
                ),
                "measurement_ids": [
                    measurement["id"]
                    for measurement in (
                        point["result"]["measurements"]
                        if point["result"] is not None
                        else []
                    )
                ],
                "judgment": (
                    point["result"]["outcome"]
                    if point["result"] is not None
                    else None
                ),
                "severity": (
                    point["result"]["severity"]
                    if point["result"] is not None
                    else None
                ),
            }
            for point in points
        ],
        "photos": [
            {
                "id": photo["id"],
                "overview": photo["is_overview"],
                "point_ids": photo["point_ids"],
                "caption": photo["caption"],
                "thumbnail_url": (
                    f"/api/v1/inspection-tasks/{item['task_id']}/photos/"
                    f"{photo['id']}/image?variant=office&max_edge=320"
                ),
                "image_url": (
                    f"/api/v1/inspection-tasks/{item['task_id']}/photos/"
                    f"{photo['id']}/image?variant=office"
                ),
            }
            for photo in photos
        ],
    }


def expand_selections(tree: SourceTree, task_ids: list[UUID]) -> list[dict]:
    """把選取的整張查驗單展成全選 SelectionEntry 列表。"""
    wanted = {str(task_id) for task_id in task_ids}
    selections = []
    for item in tree.items:
        if item["task_id"] not in wanted:
            continue
        selections.append(_entry("inspection_item", item["id"]))
        for point in item["points"]:
            selections.append(_entry("inspection_point", point["id"]))
            result = point["result"]
            if result is not None:
                selections.append(_entry("result", result["id"]))
                selections.extend(
                    _entry("measurement", row["id"])
                    for row in result["measurements"]
                )
            for photo in point["photos"]:
                selections.append(_entry("evidence", photo["id"]))
                selections.append(_entry("evidence_caption", photo["id"]))
        for photo in item["photos"]:
            selections.append(_entry("evidence", photo["id"]))
            selections.append(_entry("evidence_caption", photo["id"]))
    unique = {}
    for row in selections:
        unique[(row["selection_type"], row["source_record_id"])] = row
    return list(unique.values())


def _entry(kind: str, source_record_id: str) -> dict:
    return {
        "selection_type": kind,
        "source_record_id": source_record_id,
        "selected": True,
    }
