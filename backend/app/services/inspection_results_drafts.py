"""SHT-R60～R69、R98：暫存 CAS、批次不適用與共用完整度資料。"""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.db.clock import utc_now
from app.models import (
    Evidence,
    EvidencePointLink,
    InspectionResult,
    InspectionTask,
    ResultDraft,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
    User,
)
from app.services.audit import record_audit_event
from app.services.inspection_results import (
    authorize_results,
    current_point,
    validate_result,
    write_result,
)
from app.services.lock_rows import lock_rows
from app.services.permissions import calculate_effective_access
from app.services.project_lifecycle import require_task_writable


class DraftConflictError(Exception):
    """版本衝突只回本單、本人可讀的目前草稿。"""

    def __init__(self, current):
        self.current = current
        super().__init__("result_draft.version_conflict")


def lock_fill_task(
    db: Session, user: User, task_id: UUID, *, hide_forbidden=False
):
    """所有填寫動作先守專案生命週期，再鎖單重讀。"""
    authorize_results(
        db, task_id, user, write=True, hide_forbidden=hide_forbidden
    )
    require_task_writable(db, task_id)
    tasks = lock_rows(db, InspectionTask, [task_id])
    if not tasks:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    task = tasks[0]
    if task.status != "IN_PROGRESS":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    return task


def serialize_draft(row: ResultDraft) -> dict:
    """固定輸出儲存當下身分，避免日後改名改寫歷史。"""
    return {
        "point_id": str(row.source_point_id),
        "version": row.version,
        **{
            key: getattr(row, key)
            for key in (
                "comment",
                "outcome",
                "severity",
                "na_kind",
                "na_reason",
                "measurements",
            )
        },
        "saved_by": {
            "id": str(row.saved_by),
            "name_zh": row.saved_by_snapshot.get("name_zh"),
        },
        "updated_at": format_utc(row.updated_at),
    }


def list_drafts(db: Session, user: User, task_id: UUID) -> dict:
    """查核人員以上可讀草稿，草稿不進結果清單。"""
    authorize_results(db, task_id, user, write=True, hide_forbidden=True)
    rows = db.scalars(
        select(ResultDraft)
        .where(
            ResultDraft.task_id == task_id,
            ResultDraft.voided_at.is_(None),
        )
        .order_by(ResultDraft.source_point_id)
    ).all()
    return {"items": [serialize_draft(row) for row in rows]}


def save_result_draft(db, user, task_id, point_id, raw):
    """單鎖內驗版本；只驗內容格式，允許尚未完成判定的輸入。"""
    task = lock_fill_task(db, user, task_id, hide_forbidden=True)
    _, _, point = current_point(db, task, point_id)
    row = db.scalar(
        select(ResultDraft)
        .where(
            ResultDraft.task_id == task.id,
            ResultDraft.source_point_id == point_id,
            ResultDraft.voided_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    if (row.version if row else None) != raw["expected_version"]:
        raise DraftConflictError(serialize_draft(row) if row else None)
    definitions = db.scalars(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == point.id,
        )
    ).all()
    values, measurements = validate_result(raw, definitions, draft=True)
    entries = [
        {"field_id": str(value["source_field_id"]), "value": value["value"]}
        for value in measurements
    ]
    if not any(values.values()) and not entries:
        raise APIError(ErrorCode.RESULT_DRAFT_EMPTY, 422)
    created = row is None
    if row is None:
        row = ResultDraft(
            project_id=task.project_id,
            task_id=task.id,
            source_point_id=point_id,
            version=task.row_version + 1,
            created_by=user.id,
            updated_by=user.id,
        )
        db.add(row)
    else:
        row.version = max(task.row_version, row.version) + 1
    # 單的持久遞增值保留高水位，硬刪草稿後也不會重用版本。
    task.row_version = row.version
    for key, value in values.items():
        setattr(row, key, value)
    row.measurements = entries
    row.saved_by = user.id
    row.saved_by_snapshot = {"name_zh": user.name_zh}
    row.updated_by = user.id
    row.updated_at = utc_now()
    db.flush()
    return serialize_draft(row), created


def delete_result_draft(db, user, task_id, point_id, expected_version):
    """鎖內比對預期版本，避免舊裝置刪掉另一裝置的新內容。"""
    task = lock_fill_task(db, user, task_id, hide_forbidden=True)
    current_point(db, task, point_id)
    row = db.scalar(
        select(ResultDraft).where(
            ResultDraft.task_id == task.id,
            ResultDraft.source_point_id == point_id,
            ResultDraft.voided_at.is_(None),
        )
    )
    if (row.version if row else None) != expected_version:
        raise DraftConflictError(serialize_draft(row) if row else None)
    if row:
        task.row_version = max(task.row_version, row.version) + 1
        db.delete(row)
        db.flush()


def bulk_mark_not_applicable(db, user, task_id, point_ids, reason):
    """先驗整批、再寫入；任何衝突均不覆寫既有結果。"""
    task = lock_fill_task(db, user, task_id)
    if len(set(point_ids)) != len(point_ids):
        raise APIError(
            ErrorCode.INSPECTION_RESULT_INVALID,
            422,
            fields=[{"path": "/point_ids", "code": "field.duplicate"}],
        )
    for point_id in point_ids:
        current_point(db, task, point_id)
    conflicts = db.scalars(
        select(InspectionResult.source_point_id).where(
            InspectionResult.task_id == task.id,
            InspectionResult.source_point_id.in_(point_ids),
            InspectionResult.voided_at.is_(None),
        )
    ).all()
    if conflicts:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_BULK_CONFLICT,
            409,
            details={"point_ids": sorted(map(str, conflicts))},
        )
    raw = {"outcome": "NA", "na_kind": "NONE", "na_reason": reason}
    # 預驗原因長度，確保第一筆寫入前整批都合法。
    validate_result(raw, [])
    cleared = (
        db.scalar(
            select(func.count(ResultDraft.id)).where(
                ResultDraft.task_id == task.id,
                ResultDraft.source_point_id.in_(point_ids),
                ResultDraft.voided_at.is_(None),
            )
        )
        or 0
    )
    items = [
        write_result(db, task.id, point_id, user, raw)[0]
        for point_id in point_ids
    ]
    record_audit_event(
        db,
        "inspection_task.bulk_na",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"point_ids": [], "discarded_draft_count": 0},
        after={
            "point_ids": list(map(str, point_ids)),
            "discarded_draft_count": cleared,
        },
    )
    return {"items": items, "discarded_draft_count": cleared}


def time_order_problems(db, task, *, candidate=None):
    """SHT-R69：跨項目比較同張 TEST 單的 START／END，候選值取代舊值。"""
    if task.inspection_type != "TEST":
        return []
    rows = db.execute(
        select(
            TaskSnapshotMeasurementField,
            TaskSnapshotPoint,
            TaskInspectionItem.id,
        )
        .join(
            TaskSnapshotPoint,
            TaskSnapshotPoint.id == TaskSnapshotMeasurementField.point_id,
        )
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .join(
            TaskInspectionItem,
            TaskInspectionItem.id
            == TaskRequirementSnapshot.task_inspection_item_id,
        )
        .where(
            TaskInspectionItem.task_id == task.id,
            TaskRequirementSnapshot.is_current.is_(True),
            TaskSnapshotMeasurementField.time_role.is_not(None),
        )
    ).all()
    values = dict(
        db.execute(
            select(ResultMeasurement.source_field_id, ResultMeasurement.value)
            .join(
                InspectionResult,
                InspectionResult.id == ResultMeasurement.result_id,
            )
            .where(
                InspectionResult.task_id == task.id,
                InspectionResult.voided_at.is_(None),
                InspectionResult.outcome != "NA",
            )
        ).all()
    )
    if candidate:
        point_id, entries = candidate
        for field, point, _ in rows:
            if point.source_point_id == point_id:
                values.pop(field.source_field_id, None)
        values.update(
            {entry["source_field_id"]: entry["value"] for entry in entries}
        )
    roles = {
        field.time_role: values[field.source_field_id]
        for field, _, _ in rows
        if field.source_field_id in values
    }
    if not (
        roles.get("START")
        and roles.get("END")
        and roles["END"] < roles["START"]
    ):
        return []
    return [
        {
            "kind": "end_before_start",
            "item_id": str(item_id),
            "point_id": str(point.source_point_id),
            "measurement_field_id": str(field.source_field_id),
        }
        for field, point, item_id in rows
        if not candidate or point.source_point_id == candidate[0]
    ]


def fill_progress(db, task):
    """完整度沿用完成預檢，草稿僅計草稿數、不改已判定數。"""
    from app.services.completion_validation import check_completion

    checked = check_completion(db, task)
    draft_count = len(
        db.scalars(
            select(ResultDraft.id).where(
                ResultDraft.task_id == task.id,
                ResultDraft.voided_at.is_(None),
            )
        ).all()
    )
    incomplete = {
        row["point_id"] for row in checked["problems"] if row.get("point_id")
    }
    summary = checked["summary"]
    return {
        "point_count": summary["point_count"],
        "judged_count": summary["answered_count"],
        "complete_count": max(0, summary["point_count"] - len(incomplete)),
        "draft_count": draft_count,
        "fail_count": summary["fail_count"],
        "na_count": summary["na_count"],
    }


def last_photo(db, task_id, viewer_id):
    """只選有效且連到目前項目的非總覽照片，不建立新檔案。"""
    task = db.get(InspectionTask, task_id)
    access = calculate_effective_access(
        db, user_id=viewer_id, project_id=task.project_id
    )
    own_only = not access.is_admin and (
        "evidence.manage" not in access.project_permissions
    )
    row = db.scalar(
        select(Evidence)
        .where(
            Evidence.task_id == task_id,
            *([Evidence.created_by == viewer_id] if own_only else []),
            Evidence.deleted_at.is_(None),
            Evidence.voided_at.is_(None),
            Evidence.is_overview.is_(False),
            Evidence.follow_up_id.is_(None),
            Evidence.deficiency_id.is_(None),
            select(EvidencePointLink.id)
            .where(
                EvidencePointLink.evidence_id == Evidence.id,
                EvidencePointLink.voided_at.is_(None),
            )
            .exists(),
        )
        .order_by(Evidence.created_at.desc(), Evidence.id.desc())
        .limit(1)
    )
    if row is None:
        return None
    point_ids = db.scalars(
        select(EvidencePointLink.source_point_id)
        .where(
            EvidencePointLink.evidence_id == row.id,
            EvidencePointLink.voided_at.is_(None),
        )
        .order_by(EvidencePointLink.source_point_id)
    ).all()
    return {
        "id": str(row.id),
        "point_ids": list(map(str, point_ids)),
        "captured_at": format_utc(row.captured_at)
        if row.captured_at
        else None,
    }
