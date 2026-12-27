"""SHT-R48：逐單比較目前快照，保留未受影響項目的填寫紀錄。"""

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    Evidence,
    EvidencePointLink,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ResultDraft,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
)
from app.services.audit import record_audit_event
from app.services.batch_load import load_grouped
from app.services.inspection_planning_snapshots import _copy_standard
from app.services.lock_rows import lock_rows

_NUMERIC_KEYS = (
    "value",
    "condition",
    "unit",
    "tolerance",
    "range_form",
    "lower_bound",
    "upper_bound",
)


def normalized_point(point: dict[str, Any]) -> dict[str, Any]:
    """以來源 id 比較身分，排序與欄名只屬文字變更。"""
    fields = []
    for field in point["measurement_fields"]:
        fields.append(
            {
                "id": field.get("id"),
                "name": field["name"],
                "field_type": (
                    "text"
                    if field["field_type"] == "datetime"
                    else field["field_type"]
                ),
                "unit": field.get("unit"),
                "required": field.get("required", True),
                "value_format": field.get(
                    "value_format",
                    "DATETIME"
                    if field["field_type"] == "datetime"
                    else "PLAIN",
                ),
                "time_role": field.get("time_role"),
            }
        )
    numeric = point.get("numeric_standard")
    bound = None
    if numeric is not None:
        bound = numeric.get("measurement_field_id")
        if bound is None:
            token = numeric["measurement_field_client_id"]
            bound = next(
                (
                    field.get("id") or field["client_id"]
                    for field in point["measurement_fields"]
                    if token in {field.get("id"), field.get("client_id")}
                ),
                None,
            )
        for field, raw in zip(
            fields, point["measurement_fields"], strict=True
        ):
            if bound in {raw.get("id"), raw.get("client_id")}:
                field["unit"] = numeric["unit"]
    return {
        "id": point.get("id"),
        "sequence": point["sequence"],
        "title": point["title"],
        "instruction": point["instruction"],
        "fields": fields,
        "numeric": {key: numeric.get(key) for key in _NUMERIC_KEYS}
        if numeric is not None
        else None,
        "bound": bound,
        "text": point.get("text_standard"),
        "photos": [r["min_count"] for r in point["evidence_requirements"]],
    }


def snapshot_points(db: Session, snapshot_id: UUID) -> list[dict[str, Any]]:
    """讀取某張單自己的快照，不以目前檢查表推測舊內容。"""
    return _snapshot_points_by_snapshot(db, [snapshot_id])[snapshot_id]


def _snapshot_points_by_snapshot(
    db: Session, snapshot_ids: list[UUID]
) -> dict[UUID, list[dict[str, Any]]]:
    """跨單預載子結構，每份快照仍保留自己的項次與欄位順序。"""
    grouped_points = load_grouped(
        db,
        TaskSnapshotPoint.snapshot_id,
        snapshot_ids,
        TaskSnapshotPoint.sequence,
        TaskSnapshotPoint.id,
    )
    points = [point for rows in grouped_points.values() for point in rows]
    point_ids = [point.id for point in points]
    all_fields = load_grouped(
        db,
        TaskSnapshotMeasurementField.point_id,
        point_ids,
        TaskSnapshotMeasurementField.sort_order,
        TaskSnapshotMeasurementField.id,
    )
    all_texts = load_grouped(db, TaskSnapshotTextStandard.point_id, point_ids)
    all_numeric = load_grouped(
        db, TaskSnapshotNumericStandard.point_id, point_ids
    )
    all_requirements = load_grouped(
        db, TaskSnapshotEvidenceRequirement.point_id, point_ids
    )
    rendered: dict[UUID, list[dict[str, Any]]] = {
        identity: [] for identity in snapshot_ids
    }
    for point in points:
        fields = all_fields.get(point.id, [])
        text = next(iter(all_texts.get(point.id, [])), None)
        numeric = next(iter(all_numeric.get(point.id, [])), None)
        requirements = all_requirements.get(point.id, [])
        rendered[point.snapshot_id].append(
            normalized_point(
                {
                    "id": point.source_point_id,
                    "sequence": point.sequence,
                    "title": point.title,
                    "instruction": point.instruction,
                    "measurement_fields": [
                        {
                            "id": field.source_field_id,
                            "name": field.name,
                            "field_type": field.field_type,
                            "unit": field.unit,
                            "required": field.required,
                            "value_format": field.value_format,
                            "time_role": field.time_role,
                        }
                        for field in fields
                    ],
                    "text_standard": {"text": text.text} if text else None,
                    "numeric_standard": {
                        **{
                            key: getattr(numeric, key) for key in _NUMERIC_KEYS
                        },
                        "measurement_field_id": (
                            numeric.source_measurement_field_id
                        ),
                    }
                    if numeric
                    else None,
                    "evidence_requirements": [
                        {"min_count": r.min_count} for r in requirements
                    ],
                }
            )
        )
    return rendered


def _structure(point: dict[str, Any]) -> tuple:
    fields = {
        field["id"]: {k: v for k, v in field.items() if k != "name"}
        for field in point["fields"]
    }
    # 尚無伺服器 id 的新增欄位不能因同為 None 而被合併。
    return (len(point["fields"]), fields, point["bound"], point["photos"])


def point_changes(
    old: list[dict[str, Any]],
    new: list[dict[str, Any]],
    result_ids: set[UUID],
) -> list[dict[str, Any]]:
    """STRUCTURAL 優先於 STANDARD；相同內容不列為受影響項。"""
    by_id = {point["id"]: point for point in new if point["id"] is not None}
    previous_ids = {point["id"] for point in old}
    changes = []
    for before in old:
        after = by_id.get(before["id"])
        if after is None:
            change = "REMOVED"
        elif _structure(before) != _structure(after):
            change = "STRUCTURAL"
        elif (before["numeric"], before["text"]) != (
            after["numeric"],
            after["text"],
        ):
            change = "STANDARD"
        elif before != after:
            change = "TEXT_ONLY"
        else:
            continue
        changes.append(
            {
                "point_id": before["id"],
                "change": change,
                "has_result": before["id"] in result_ids,
            }
        )
    changes.extend(
        {
            "point_id": point["id"] or f"new:{point['sequence']}",
            "change": "ADDED",
            "has_result": False,
        }
        for point in new
        if point["id"] is None or point["id"] not in previous_ids
    )
    return changes


def sheet_changes(
    db: Session,
    item: ProjectInspectionItem,
    proposed: dict[str, Any],
    *,
    lock: bool,
) -> tuple[dict, list[tuple]]:
    """檢查表鎖持有後，按單 id 升冪取鎖，再讀子列與目前狀態。"""
    associations = db.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.project_inspection_item_id == item.id
        )
    ).all()
    ids = [association.task_id for association in associations]
    tasks = (
        lock_rows(db, InspectionTask, ids)
        if lock
        else list(
            db.scalars(
                select(InspectionTask)
                .where(InspectionTask.id.in_(ids))
                .order_by(InspectionTask.id)
            )
        )
    )
    by_task = {
        association.task_id: association for association in associations
    }
    new = [normalized_point(p) for p in proposed["inspection_points"]]
    preview: dict[str, Any] = {
        "completed_sheet_count": sum(t.status == "COMPLETED" for t in tasks),
        "open_sheets": [],
        "draft_count": 0,
    }
    open_tasks = [
        task
        for task in tasks
        if task.status in {"DRAFT", "PENDING", "IN_PROGRESS"}
    ]
    # Task 鎖取得後才批次讀子列，保留原來的鎖後狀態判斷。
    current_by_association = {
        snapshot.task_inspection_item_id: snapshot
        for snapshot in db.scalars(
            select(TaskRequirementSnapshot).where(
                TaskRequirementSnapshot.task_inspection_item_id.in_(
                    [by_task[task.id].id for task in open_tasks]
                ),
                TaskRequirementSnapshot.is_current.is_(True),
            )
        )
    }
    task_ids = [task.id for task in open_tasks]
    record_points: list[dict[UUID, set[UUID]]] = []
    for model in (InspectionResult, ResultDraft):
        grouped: dict[UUID, set[UUID]] = {}
        for task_id, point_id in db.execute(
            select(model.task_id, model.source_point_id).where(
                model.task_id.in_(task_ids), model.voided_at.is_(None)
            )
        ):
            grouped.setdefault(task_id, set()).add(point_id)
        record_points.append(grouped)
    points_by_snapshot = _snapshot_points_by_snapshot(
        db, [snapshot.id for snapshot in current_by_association.values()]
    )
    affected = []
    for task in open_tasks:
        association = by_task[task.id]
        current = current_by_association[association.id]
        result_ids = record_points[0].get(task.id, set())
        draft_ids = record_points[1].get(task.id, set())
        changes = point_changes(
            points_by_snapshot[current.id], new, result_ids
        )
        # 草稿也是現場已填內容，標準變更時必須要求明確的重查選擇。
        for change in changes:
            change["draft_count"] = int(change["point_id"] in draft_ids)
        preview["draft_count"] += sum(c["draft_count"] for c in changes)
        if not changes and (current.title, current.instruction) == (
            proposed["title"],
            proposed["instruction"],
        ):
            continue
        entry = {
            "id": task.id,
            "name": task.name,
            "status": task.status,
            "points": changes,
        }
        preview["open_sheets"].append(entry)
        affected.append((task, association, current, changes))
    return preview, affected


def apply_sheet_changes(
    db: Session,
    item: ProjectInspectionItem,
    affected: list[tuple],
    *,
    operator_id: UUID,
    reinspect: bool | None,
) -> None:
    """保留所有快照與歷史資料，只作廢需重填項目的有效紀錄及連結。"""
    for task, association, current, changes in affected:
        reset_ids = {
            entry["point_id"]
            for entry in changes
            if (
                entry["change"] in {"STRUCTURAL", "REMOVED"}
                or entry["change"] == "STANDARD"
                and reinspect is True
            )
        }
        now = utc_now()
        # 任務鎖已阻止合法寫入者新增子列；仍依固定順序鎖現有子列。
        for model in (ResultDraft, InspectionResult):
            rows = db.scalars(
                select(model)
                .where(
                    model.task_id == task.id,
                    model.source_point_id.in_(reset_ids),
                    model.voided_at.is_(None),
                )
                .order_by(model.task_id, model.source_point_id, model.id)
            ).all()
            for row in rows:
                lock_rows(db, model, [row.id])
                row.voided_at = now
                row.void_reason = "STANDARD_CHANGED"
                row.updated_by = operator_id
        evidence_ids = set(
            db.scalars(
                select(Evidence.id).where(
                    Evidence.task_id == task.id,
                    Evidence.voided_at.is_(None),
                    Evidence.deleted_at.is_(None),
                )
            )
        )
        links = db.scalars(
            select(EvidencePointLink).where(
                EvidencePointLink.evidence_id.in_(evidence_ids),
                EvidencePointLink.source_point_id.in_(reset_ids),
                EvidencePointLink.voided_at.is_(None),
            )
        ).all()
        changed_evidence = {link.evidence_id for link in links}
        for link in links:
            link.voided_at = now
            link.void_reason = "STANDARD_CHANGED"
            link.updated_by = operator_id
        db.flush()
        for evidence_id in changed_evidence:
            remaining = db.scalar(
                select(EvidencePointLink.id)
                .where(
                    EvidencePointLink.evidence_id == evidence_id,
                    EvidencePointLink.voided_at.is_(None),
                )
                .limit(1)
            )
            if remaining is None:
                evidence = db.get(Evidence, evidence_id)
                assert evidence is not None
                evidence.voided_at = now
                evidence.void_reason = "STANDARD_CHANGED"
                evidence.updated_by = operator_id
        current.is_current = False
        current.superseded_reason = (
            "STANDARD_CHANGED" if reset_ids else "TEXT_CORRECTED"
        )
        current.superseded_at = now
        current.updated_by = operator_id
        db.flush()
        _copy_standard(
            db,
            task_item=association,
            source=item,
            operator_id=operator_id,
            revision=current.revision + 1,
        )
        association.needs_reinspection = False
        if reset_ids or any(c["change"] == "ADDED" for c in changes):
            association.item_status = "PENDING"
        task.row_version += 1
        task.updated_by = operator_id
        record_audit_event(
            db,
            "inspection_task.checklist_applied",
            entity_id=task.id,
            project_id=task.project_id,
            task_id=task.id,
            before={
                "standard_revision": current.source_standard_revision,
                "changes": {},
                "apply_to_open_sheets": False,
                "reinspect": None,
            },
            after={
                "standard_revision": item.standard_revision,
                "changes": {
                    str(change["point_id"]): change["change"]
                    for change in changes
                },
                "apply_to_open_sheets": True,
                "reinspect": reinspect,
            },
        )
