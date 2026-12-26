"""SHT-R61、R69：批次載入完成檢查所需資料。"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionResult,
    InspectionTask,
    ResultDraft,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
)
from app.services.evidence_queries import calculate_photo_coverage_batch


def load_completion_data(
    db: Session, tasks: list[InspectionTask]
) -> dict[UUID, dict]:
    """以固定數量查詢載入一頁 Task 的完成驗證資料。"""
    task_ids = [task.id for task in tasks]
    data = {
        task_id: {
            "items": [],
            "snapshots": [],
            "points": [],
            "fields": defaultdict(list),
            "results": [],
            "measurements": defaultdict(list),
            "drafts": set(),
            "historical": set(),
            "photos": {},
        }
        for task_id in task_ids
    }
    if not task_ids:
        return data

    items = db.scalars(
        select(TaskInspectionItem)
        .where(TaskInspectionItem.task_id.in_(task_ids))
        .order_by(TaskInspectionItem.id)
    ).all()
    for item in items:
        data[item.task_id]["items"].append(item)
    item_ids = [item.id for item in items]
    snapshots = db.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id.in_(item_ids),
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).all()
    by_item = {
        snapshot.task_inspection_item_id: snapshot for snapshot in snapshots
    }
    item_task = {item.id: item.task_id for item in items}
    for item in items:
        snapshot = by_item.get(item.id)
        if snapshot is not None:
            data[item.task_id]["snapshots"].append(snapshot)
    snapshot_ids = [snapshot.id for snapshot in snapshots]
    points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id.in_(snapshot_ids))
        .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
    ).all()
    snapshot_task = {
        snapshot.id: item_task[snapshot.task_inspection_item_id]
        for snapshot in snapshots
    }
    for point in points:
        data[snapshot_task[point.snapshot_id]]["points"].append(point)
    point_ids = [point.id for point in points]
    fields = db.scalars(
        select(TaskSnapshotMeasurementField)
        .where(TaskSnapshotMeasurementField.point_id.in_(point_ids))
        .order_by(TaskSnapshotMeasurementField.id)
    ).all()
    point_task = {
        point.id: snapshot_task[point.snapshot_id] for point in points
    }
    for field in fields:
        data[point_task[field.point_id]]["fields"][field.point_id].append(
            field
        )

    results = db.scalars(
        select(InspectionResult).where(
            InspectionResult.task_id.in_(task_ids),
            InspectionResult.voided_at.is_(None),
        )
    ).all()
    for result in results:
        data[result.task_id]["results"].append(result)
    result_ids = [result.id for result in results]
    measurements = db.scalars(
        select(ResultMeasurement)
        .where(ResultMeasurement.result_id.in_(result_ids))
        .order_by(ResultMeasurement.source_field_id)
    ).all()
    result_task = {result.id: result.task_id for result in results}
    for value in measurements:
        data[result_task[value.result_id]]["measurements"][
            value.result_id
        ].append({"field_id": value.source_field_id, "value": value.value})

    for task_id, point_id in db.execute(
        select(ResultDraft.task_id, ResultDraft.source_point_id).where(
            ResultDraft.task_id.in_(task_ids), ResultDraft.voided_at.is_(None)
        )
    ):
        data[task_id]["drafts"].add(point_id)
    for task_id, point_id in db.execute(
        select(
            InspectionResult.task_id, InspectionResult.source_point_id
        ).where(
            InspectionResult.task_id.in_(task_ids),
            InspectionResult.voided_at.is_not(None),
        )
    ):
        data[task_id]["historical"].add(point_id)

    photo_data = calculate_photo_coverage_batch(db, task_ids)
    for task_id, coverage in photo_data.items():
        data[task_id]["photos"] = {
            (item["item_id"], point["id"]): point
            for item in coverage["items"]
            for point in item["points"]
        }
    return data
