"""批次派出回應；以當前單及需求快照回傳完整 Sheet。"""

from datetime import UTC
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    InspectionBatch,
    InspectionTask,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.planning_common import project_permissions_for


def dispatched_sheet(session: Session, task: InspectionTask) -> dict:
    """草稿剛派出時尚無完成紀錄；檢查表名稱取快照而非來源預設。"""
    item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert item is not None
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert snapshot is not None
    count = session.scalar(
        select(func.count())
        .select_from(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
    )
    zone = session.get(ProjectZone, task.zone_id) if task.zone_id else None
    batch = (
        session.get(InspectionBatch, task.batch_id) if task.batch_id else None
    )
    person = session.get(User, task.assignee_id) if task.assignee_id else None
    permissions = project_permissions_for(session, task.project_id)
    actions = [
        action
        for action, permission in (
            ("edit", "inspection_task.manage"),
            ("assign", "inspection_task.assign"),
            ("cancel", "inspection_task.cancel"),
            ("delete", "inspection_task.delete"),
            ("start", "inspection_task.inspect"),
        )
        if permission in permissions
    ]
    days = (
        max(
            0,
            (
                utc_now().astimezone(ZoneInfo("Asia/Taipei")).date()
                - task.due_date
            ).days,
        )
        if task.due_date
        else 0
    )
    return {
        "id": task.id,
        "project_id": task.project_id,
        "name": task.name,
        "inspection_type": task.inspection_type,
        "system": {"name": task.system_name, "code": task.system_code},
        "phase": task.phase,
        "due_date": task.due_date,
        "batch": {"id": batch.id, "name": batch.name} if batch else None,
        "checklist": {
            "id": item.project_inspection_item_id,
            "title": snapshot.title,
        },
        "zone": {
            "id": zone.id,
            "name": zone.name,
            "kind": zone.kind,
            "floor": zone.floor,
            "is_active": zone.is_active,
        }
        if zone
        else None,
        "location_text": task.location_text,
        "intake": {
            "arrival_date": task.arrival_date,
            "delivery_no": task.delivery_no,
            "storage_location": task.storage_location,
            "received_qty": format(task.received_qty, "f")
            if task.received_qty is not None
            else None,
            "received_qty_unit": task.received_qty_unit,
        }
        if task.inspection_type == "INTAKE"
        else None,
        "test": {"medium": task.medium, "test_pressure": task.test_pressure}
        if task.inspection_type == "TEST"
        else None,
        "status": task.status,
        "assignee": {"id": person.id, "name_zh": person.name_zh}
        if person
        else None,
        "dispatched_at": task.dispatched_at.astimezone(UTC).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
        if task.dispatched_at
        else None,
        "started_at": None,
        "completed_at": None,
        "inspection_date": None,
        "cancelled": None,
        "progress": {
            "point_count": count or 0,
            "judged_count": 0,
            "complete_count": 0,
            "draft_count": 0,
            "fail_count": 0,
            "na_count": 0,
        },
        "deficiency": {"total": 0, "open": 0},
        "has_record": False,
        "overdue": {"is_overdue": days > 0, "days": days},
        "report_refs": [],
        "allowed_actions": actions,
        "creation_group_id": task.creation_group_id,
        "row_version": task.row_version,
        "created_at": task.created_at.astimezone(UTC).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
    }
