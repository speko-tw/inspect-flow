"""Task 回應的組裝：摘要、現場摘要、快照渲染與影響清單。"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.api.v1.inspection_planning_common import _call, _zone
from app.models import (
    InspectionTask,
    Project,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
    User,
)
from app.services.batch_load import load_by_id, load_grouped
from app.services.inspection_planning_task_queries import (
    get_inspection_task,
)
from app.services.task_inspector import resolve_task_inspector


def _task_summary(db: Session, task: InspectionTask) -> dict[str, Any]:
    from app.services.inspection_results_drafts import (
        fill_progress,
        last_photo,
    )
    from app.services.operator import get_current_operator
    from app.services.permissions import calculate_effective_access

    result = _task_summaries(db, [task])[0]
    access = calculate_effective_access(
        db, user_id=get_current_operator(db).id, project_id=task.project_id
    )
    can_fill = (
        access.is_admin
        or "inspection_task.inspect" in access.project_permissions
    )
    result["row_version"] = task.row_version
    result["progress"] = fill_progress(db, task)
    if not can_fill:
        result["progress"]["draft_count"] = None
    result["last_photo"] = (
        last_photo(db, task.id, get_current_operator(db).id)
        if can_fill
        else None
    )
    result["inspection_date"] = (
        task.inspection_date.isoformat() if task.inspection_date else None
    )
    return result


def _task_summaries(
    db: Session, tasks: Sequence[InspectionTask]
) -> list[dict[str, Any]]:
    """Serialize tasks with a fixed number of batched queries (#462)."""
    associations = load_grouped(
        db,
        TaskInspectionItem.task_id,
        [task.id for task in tasks],
        TaskInspectionItem.created_at,
        TaskInspectionItem.id,
    )
    snapshots = load_grouped(
        db,
        TaskRequirementSnapshot.task_inspection_item_id,
        [row.id for rows in associations.values() for row in rows],
        TaskRequirementSnapshot.revision,
        TaskRequirementSnapshot.id,
    )
    rendered = _render_snapshots(
        db, [row for rows in snapshots.values() for row in rows]
    )
    users_by_id = load_by_id(
        db,
        User,
        [
            user_id
            for task in tasks
            for user_id in (
                task.assignee_id,
                task.completed_by if not task.completed_by_snapshot else None,
            )
            if user_id is not None
        ],
    )
    zones = load_by_id(
        db,
        ProjectZone,
        [task.zone_id for task in tasks if task.zone_id is not None],
    )
    from app.services.completion_validation import defect_counts
    from app.services.result_deficiency_core import follow_up_counts

    defects = defect_counts(db, [task.id for task in tasks])
    improved = follow_up_counts(db, [task.id for task in tasks])
    result = []
    for task in tasks:
        details = []
        for association in associations.get(task.id, ()):
            rows = snapshots.get(association.id, ())
            current = next((row for row in rows if row.is_current), None)
            details.append(
                {
                    "id": association.project_inspection_item_id,
                    "status": association.item_status,
                    "needs_reinspection": association.needs_reinspection,
                    "snapshots": [rendered[row.id] for row in rows],
                    "current_snapshot": rendered[current.id]
                    if current
                    else None,
                }
            )
        assignee = users_by_id.get(task.assignee_id)
        zone = zones.get(task.zone_id)
        result.append(
            {
                "id": task.id,
                "project_id": task.project_id,
                "item_summary": {
                    "first_title": (
                        details[0]["current_snapshot"]["title"]
                        if details and details[0]["current_snapshot"]
                        else None
                    ),
                    "count": len(details),
                },
                "name": task.name,
                "status": task.status,
                "inspection_level": task.inspection_level,
                "zone_id": task.zone_id,
                "zone": {"id": zone.id, "name": zone.name} if zone else None,
                "location_text": task.location_text,
                "assignee_id": task.assignee_id,
                "assignee": (
                    {**_person(assignee), "is_active": assignee.is_active}
                    if assignee
                    else None
                ),
                "started_by": task.started_by,
                "completed_by": task.completed_by,
                "completed_by_user": (
                    {
                        "id": task.completed_by,
                        "name_zh": task.completed_by_snapshot["name_zh"],
                    }
                    if task.completed_by and task.completed_by_snapshot
                    else (
                        {
                            "id": users_by_id[task.completed_by].id,
                            "name_zh": users_by_id[task.completed_by].name_zh,
                        }
                        if task.completed_by in users_by_id
                        else None
                    )
                ),
                "has_defects": defects.get(task.id, 0) > 0,
                "defect_count": defects.get(task.id, 0),
                "improved_count": improved.get(task.id, 0),
                "cancellation_reason": task.cancellation_reason,
                "cancelled_from": task.cancelled_from_status,
                "dispatched_at": (
                    format_utc(task.dispatched_at)
                    if task.dispatched_at is not None
                    else None
                ),
                "items": details,
                "created_at": format_utc(task.created_at),
                "updated_at": format_utc(task.updated_at),
            }
        )
    return result


def _field_task_summary(
    db: Session,
    task: InspectionTask,
    *,
    detail: bool,
    viewer_id: UUID | None = None,
    progress: dict[str, Any] | None = None,
) -> dict[str, Any]:
    project = db.get(Project, task.project_id)
    assignee = db.get(User, task.assignee_id) if task.assignee_id else None
    # IP-R12：清單已排除封存計畫；詳情需讀封存狀態以中性呈現歷史任務。
    result: dict[str, Any] = {
        "id": task.id,
        "project_id": task.project_id,
        "project_name": project.name if project else None,
        "project_lifecycle_state": (
            project.lifecycle_state if project else "ACTIVE"
        ),
        "name": task.name,
        "status": task.status,
        "dispatched_at": (
            format_utc(task.dispatched_at)
            if task.dispatched_at is not None
            else None
        ),
        "location": {
            "zone_name": (_zone(db, task.zone_id) or {}).get("name"),
            "location_text": task.location_text,
        },
        "suggested_assignee": (
            {"name_zh": assignee.name_zh, "is_active": assignee.is_active}
            if assignee
            else None
        ),
    }
    from app.services.inspection_results_drafts import (
        fill_progress,
        last_photo,
    )

    result["row_version"] = task.row_version
    result["progress"] = progress or fill_progress(db, task)
    result["inspection_date"] = (
        task.inspection_date.isoformat() if task.inspection_date else None
    )
    if not detail:
        return result
    result["last_photo"] = last_photo(db, task.id, viewer_id)
    # IP-R12：現場保留 is_active 與封存狀態，才能區分待改派與歷史紀錄。
    # 顯示名稱足以辨認建議人；省略帳號與 id，避免推測他人身分。
    # is_me 讓使用者辨認自己，而不必用可能重複的名稱比較。
    if assignee is not None and result["suggested_assignee"] is not None:
        result["suggested_assignee"]["is_me"] = assignee.id == viewer_id
    starter = db.get(User, task.started_by) if task.started_by else None
    started_name = (
        task.started_by_snapshot.get("name_zh")
        if task.started_by_snapshot
        else starter.name_zh
        if starter
        else None
    )
    result["started_by"] = (
        {
            "name_zh": started_name,
            "is_me": task.started_by == viewer_id,
            "name_source": (
                task.started_by_snapshot.get("source")
                if task.started_by_snapshot
                else None
            ),
        }
        if task.started_by and started_name is not None
        else None
    )
    # CMV-R22：完成者使用完成當下快照；不能由作答者或改名後資料推測。
    completer = db.get(User, task.completed_by) if task.completed_by else None
    # 檢查人員的判斷與報告共用（#1264）；舊任務沒有快照時，現場畫面
    # 沿用目前帳號姓名，報告則不猜。
    inspector = resolve_task_inspector(
        task,
        legacy_recorder_name=completer.name_zh if completer else None,
        include_last_known_name=True,
    )
    name = (
        task.completed_by_snapshot.get("name_zh")
        if task.completed_by_snapshot
        else completer.name_zh
        if completer
        else None
    )
    completed = task.status == "COMPLETED"
    result["completed_by"] = (
        {
            "name_zh": name,
            "is_me": task.completed_by == viewer_id,
            "name_source": (
                task.completed_by_snapshot.get("name_source")
                if task.completed_by_snapshot
                else None
            ),
        }
        if completed and task.completed_by
        else None
    )
    result["proxy_entry"] = completed and task.proxy_entry
    result["actual_inspector"] = inspector.name if completed else None
    result["cancellation_reason"] = (
        task.cancellation_reason if task.status == "CANCELLED" else None
    )
    summary = _task_summary(db, task)
    result["has_defects"] = summary["has_defects"]
    result["defect_count"] = summary["defect_count"]
    result["items"] = []
    for item in summary["items"]:
        current = item["current_snapshot"]
        if current is None:
            continue
        points = []
        for point in current["inspection_points"]:
            numeric = point["numeric_standard"]
            points.append(
                {
                    "sequence": point["sequence"],
                    "title": point["title"],
                    "instruction": point["instruction"],
                    "text_standard": point["text_standard"],
                    "numeric_standard": numeric,
                    "measurement_fields": [
                        {
                            key: field[key]
                            for key in (
                                "id",
                                "name",
                                "field_type",
                                "unit",
                            )
                        }
                        for field in point["measurement_fields"]
                    ],
                    "evidence_requirements": point["evidence_requirements"],
                }
            )
        result["items"].append(
            {
                "title": current["title"],
                "instruction": current["instruction"],
                "inspection_points": points,
            }
        )
    return result


def _person(user: User) -> dict[str, Any]:
    return {"id": user.id, "username": user.username, "name_zh": user.name_zh}


def _render_snapshots(
    db: Session, snapshots: Sequence[TaskRequirementSnapshot]
) -> dict[UUID, dict[str, Any]]:
    """Render snapshots keyed by id, loading child rows in batches."""
    points = load_grouped(
        db,
        TaskSnapshotPoint.snapshot_id,
        [snapshot.id for snapshot in snapshots],
        TaskSnapshotPoint.sequence,
        TaskSnapshotPoint.id,
    )
    point_ids = [row.id for rows in points.values() for row in rows]
    texts = load_grouped(db, TaskSnapshotTextStandard.point_id, point_ids)
    numerics = load_grouped(
        db, TaskSnapshotNumericStandard.point_id, point_ids
    )
    fields = load_grouped(
        db,
        TaskSnapshotMeasurementField.point_id,
        point_ids,
        TaskSnapshotMeasurementField.sort_order,
        TaskSnapshotMeasurementField.id,
    )
    evidences = load_grouped(
        db,
        TaskSnapshotEvidenceRequirement.point_id,
        point_ids,
        TaskSnapshotEvidenceRequirement.id,
    )
    result: dict[UUID, dict[str, Any]] = {}
    for snapshot in snapshots:
        rendered = []
        for point in points.get(snapshot.id, ()):
            text = next(iter(texts.get(point.id, ())), None)
            numeric = next(iter(numerics.get(point.id, ())), None)
            rendered.append(
                {
                    "sequence": point.sequence,
                    "title": point.title,
                    "instruction": point.instruction,
                    "text_standard": {"text": text.text} if text else None,
                    "numeric_standard": {
                        "value": numeric.value,
                        "condition": numeric.condition,
                        "unit": numeric.unit,
                        "tolerance": numeric.tolerance,
                        "range_form": numeric.range_form,
                        "lower_bound": numeric.lower_bound,
                        "upper_bound": numeric.upper_bound,
                        "measurement_field_id": (
                            numeric.source_measurement_field_id
                        ),
                    }
                    if numeric
                    else None,
                    "measurement_fields": [
                        {
                            "id": f.source_field_id,
                            "name": f.name,
                            "field_type": f.field_type,
                            "unit": f.unit,
                        }
                        for f in fields.get(point.id, ())
                    ],
                    "evidence_requirements": [
                        {
                            "evidence_type": e.evidence_type,
                            "required": e.required,
                            "min_count": e.min_count,
                            "max_count": e.max_count,
                        }
                        for e in evidences.get(point.id, ())
                    ],
                }
            )
        result[snapshot.id] = {
            "revision": snapshot.revision,
            "source_standard_revision": snapshot.source_standard_revision,
            "title": snapshot.title,
            "instruction": snapshot.instruction,
            "source_template_name": snapshot.source_template_name,
            "is_current": snapshot.is_current,
            "superseded_reason": snapshot.superseded_reason,
            "superseded_at": format_utc(snapshot.superseded_at)
            if snapshot.superseded_at
            else None,
            "inspection_points": rendered,
        }
    return result


def _one_task(db: Session, task_id: UUID) -> InspectionTask:
    task = db.get(InspectionTask, task_id)
    if task is None:
        _call(get_inspection_task, db, task_id=task_id)
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return task


def _impact_summaries(
    db: Session, tasks: Sequence[InspectionTask], source_item_id: UUID
):
    from app.models import Evidence, InspectionResult

    # CMV-R15／FEV-R20：以受影響項目批次查有效照片或結果，
    # 不誤算同 Task 的其他項目，亦不隨 Task 數增加查詢。
    with_photos = (
        set(
            db.scalars(
                select(TaskInspectionItem.task_id)
                .join(
                    Evidence,
                    Evidence.task_inspection_item_id == TaskInspectionItem.id,
                )
                .where(
                    TaskInspectionItem.task_id.in_(
                        [task.id for task in tasks]
                    ),
                    TaskInspectionItem.project_inspection_item_id
                    == source_item_id,
                    Evidence.deleted_at.is_(None),
                    Evidence.voided_at.is_(None),
                )
                .distinct()
            )
        )
        if tasks
        else set()
    )
    with_results = (
        set(
            db.scalars(
                select(TaskInspectionItem.task_id)
                .join(
                    InspectionResult,
                    InspectionResult.task_inspection_item_id
                    == TaskInspectionItem.id,
                )
                .where(
                    TaskInspectionItem.task_id.in_(
                        [task.id for task in tasks]
                    ),
                    TaskInspectionItem.project_inspection_item_id
                    == source_item_id,
                    InspectionResult.voided_at.is_(None),
                )
                .distinct()
            )
        )
        if tasks
        else set()
    )
    summaries = _task_summaries(db, tasks)
    for task, summary in zip(tasks, summaries, strict=True):
        summary.update(
            {
                "has_result": task.id in with_photos | with_results,
            }
        )
    return summaries
