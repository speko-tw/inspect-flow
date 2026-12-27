"""缺失與改善核心；只增的改善紀錄及歷史資料分層（SHT-R74、CMV-R16）。"""

import hashlib
import json
from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.db.base import uuid7
from app.db.clock import utc_now
from app.models import (
    Company,
    DeficiencyFollowUp,
    Evidence,
    InspectionResult,
    InspectionTask,
    Project,
    ResultDeficiency,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.audit import record_audit_event
from app.services.inspection_results import authorize_results
from app.services.lock_rows import lock_rows
from app.services.permissions import calculate_effective_access
from app.services.project_lifecycle import require_task_writable
from app.services.result_deficiencies import deficiency_actions


def _records(db: Session, deficiency_ids):
    rows = db.scalars(
        select(DeficiencyFollowUp)
        .where(DeficiencyFollowUp.deficiency_id.in_(deficiency_ids))
        .order_by(DeficiencyFollowUp.created_at, DeficiencyFollowUp.id)
    ).all()
    grouped = defaultdict(list)
    for row in rows:
        grouped[row.deficiency_id].append(row)
    return grouped


def read_deficiencies(db: Session, task_id: UUID, user: User) -> dict:
    """查閱人員只看有效結果，已失效結果的改善亦受歷史權限保護。"""
    task = authorize_results(db, task_id, user)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    statement = (
        select(ResultDeficiency)
        .join(
            InspectionResult, InspectionResult.id == ResultDeficiency.result_id
        )
        .where(ResultDeficiency.task_id == task_id)
    )
    if not access.is_admin and (
        "inspection_result.read_history" not in access.project_permissions
    ):
        statement = statement.where(InspectionResult.voided_at.is_(None))
    statement = statement.join(
        TaskRequirementSnapshot,
        (
            TaskRequirementSnapshot.task_inspection_item_id
            == InspectionResult.task_inspection_item_id
        )
        & (
            TaskRequirementSnapshot.revision
            == InspectionResult.snapshot_revision
        ),
    ).join(
        TaskSnapshotPoint,
        (TaskSnapshotPoint.snapshot_id == TaskRequirementSnapshot.id)
        & (
            TaskSnapshotPoint.source_point_id
            == ResultDeficiency.source_point_id
        ),
    )
    project = db.get(Project, task.project_id)
    rows = db.execute(
        statement.add_columns(InspectionResult.voided_at).order_by(
            TaskSnapshotPoint.sequence,
            ResultDeficiency.seq,
            ResultDeficiency.id,
        )
    ).all()
    deficiencies = [row for row, _ in rows]
    records = _records(db, [row.id for row in deficiencies])
    return {
        "items": [
            {
                "id": str(row.id),
                "result_id": str(row.result_id),
                "point_id": str(row.source_point_id),
                "seq": row.seq,
                "place_note": row.place_note,
                "description": row.description,
                "severity": row.severity,
                "origin": row.origin,
                "state": records[row.id][-1].state
                if records[row.id]
                else "OPEN",
                "follow_ups": [
                    record.response for record in reversed(records[row.id])
                ],
                "allowed_actions": deficiency_actions(
                    access,
                    task.project_id,
                    task.status,
                    project_active=(
                        project is not None
                        and project.lifecycle_state == "ACTIVE"
                    ),
                    result_valid=voided_at is None,
                ),
            }
            for (row, voided_at) in rows
        ]
    }


def register_follow_up(
    db: Session,
    task_id: UUID,
    deficiency_id: UUID,
    user: User,
    raw: dict,
    key: UUID,
) -> tuple[dict, bool]:
    """鎖單後回放冪等紀錄；新改善、照片綁定與稽核同交易。"""
    require_task_writable(db, task_id)
    task = authorize_results(db, task_id, user, write=True)
    tasks = lock_rows(db, InspectionTask, [task_id])
    if not tasks:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    task = tasks[0]
    deficiency = db.scalar(
        select(ResultDeficiency).where(
            ResultDeficiency.id == deficiency_id,
            ResultDeficiency.task_id == task_id,
        )
    )
    if deficiency is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if task.status != "COMPLETED":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    result = db.get(InspectionResult, deficiency.result_id)
    if result is None or result.voided_at is not None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if set(raw) - {"state", "method", "note", "photo_ids"}:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    state = raw.get("state")
    if not isinstance(state, str) or state not in {"IMPROVING", "IMPROVED"}:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    note = raw.get("note")
    if not isinstance(note, str) or not note.strip():
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/note", "code": "field.required"}],
        )
    note = note.strip()
    if len(note) > 1000:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    if (
        state == "IMPROVED"
        and not access.is_admin
        and "inspection_result.follow_up" not in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    methods = {
        "INTAKE": {"RETURN", "EXCHANGE", "RECHECK", "OTHER", None},
        "BUILD": {"REPAIR", "REWORK", "OTHER", None},
        "TEST": {"RETEST", "OTHER", None},
    }
    method = raw.get("method")
    if method is not None and not isinstance(method, str):
        raise APIError(
            ErrorCode.DEFICIENCY_METHOD_NOT_ALLOWED,
            422,
            fields=[{"path": "/method", "code": "field.invalid"}],
        )
    if method not in methods[task.inspection_type]:
        raise APIError(
            ErrorCode.DEFICIENCY_METHOD_NOT_ALLOWED,
            422,
            fields=[{"path": "/method", "code": "field.invalid"}],
        )
    photo_ids = raw.get("photo_ids", [])
    try:
        if not isinstance(photo_ids, list):
            raise ValueError("photos")
        parsed_photo_ids = [UUID(str(identity)) for identity in photo_ids]
        photo_ids = set(parsed_photo_ids)
    except (AttributeError, TypeError, ValueError) as error:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/photo_ids", "code": "field.invalid"}],
        ) from error
    duplicate_indexes = [
        index
        for index, identity in enumerate(parsed_photo_ids)
        if identity in parsed_photo_ids[:index]
    ]
    if duplicate_indexes:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": f"/photo_ids/{index}",
                    "code": "field.invalid",
                }
                for index in duplicate_indexes
            ],
        )
    if state == "IMPROVED" and not photo_ids:
        raise APIError(
            ErrorCode.DEFICIENCY_PHOTO_REQUIRED,
            422,
            fields=[{"path": "/photo_ids", "code": "field.required"}],
        )
    fingerprint = hashlib.sha256(
        json.dumps(
            raw,
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    previous = db.scalar(
        select(DeficiencyFollowUp).where(
            DeficiencyFollowUp.deficiency_id == deficiency_id,
            DeficiencyFollowUp.upload_key == key,
        )
    )
    if previous is not None:
        if previous.request_fingerprint != fingerprint:
            raise APIError(ErrorCode.DEFICIENCY_IDEMPOTENCY_CONFLICT, 409)
        return previous.response, True
    photos = db.scalars(
        select(Evidence).where(
            Evidence.id.in_(photo_ids),
            Evidence.task_id == task_id,
            Evidence.deficiency_id == deficiency_id,
            Evidence.follow_up_id.is_(None),
            Evidence.deleted_at.is_(None),
            Evidence.voided_at.is_(None),
        )
    ).all()
    if {photo.id for photo in photos} != photo_ids:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": f"/photo_ids/{index}",
                    "code": "field.invalid",
                }
                for index, identity in enumerate(parsed_photo_ids)
                if identity not in {photo.id for photo in photos}
            ],
        )
    company = db.get(Company, user.company_id) if user.company_id else None
    identity = {
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }
    record_id, created_at = uuid7(), utc_now()
    response = {
        "id": str(record_id),
        "state": state,
        "method": method,
        "note": note,
        "photos": sorted(str(value) for value in photo_ids),
        "created_by": identity,
        "created_at": format_utc(created_at),
    }
    db.add(
        DeficiencyFollowUp(
            id=record_id,
            created_at=created_at,
            deficiency_id=deficiency_id,
            state=state,
            method=method,
            note=note,
            upload_key=key,
            request_fingerprint=fingerprint,
            response=response,
            created_by_snapshot=identity,
            created_by=user.id,
            updated_by=user.id,
        )
    )
    db.flush()
    for photo in photos:
        photo.follow_up_id = record_id
        photo.updated_by = user.id
    record_audit_event(
        db,
        "inspection_result.follow_up_registered",
        entity_id=deficiency.result_id,
        project_id=task.project_id,
        task_id=task.id,
        before=None,
        after={
            "project_id": str(task.project_id),
            "task_id": str(task.id),
            "point_id": str(deficiency.source_point_id),
            "deficiency_id": str(deficiency.id),
            "state": state,
            "method": method,
            "note": note,
            "photo_count": len(photos),
        },
    )
    db.flush()
    return response, False


def latest_follow_up_summaries(db: Session, result_ids) -> dict:
    """結果層舊顯示欄位由缺失改善資料推導，沒有舊表的相容寫入。"""
    deficiencies = db.scalars(
        select(ResultDeficiency).where(
            ResultDeficiency.result_id.in_(result_ids)
        )
    ).all()
    records = _records(db, [row.id for row in deficiencies])
    grouped = defaultdict(list)
    for deficiency in deficiencies:
        grouped[deficiency.result_id].extend(records[deficiency.id])
    output = {}
    for result_id, entries in grouped.items():
        entries.sort(key=lambda row: (row.created_at, row.id))
        if entries:
            latest = entries[-1]
            output[result_id] = {
                "status": latest.state,
                "count": len(entries),
                "latest": {
                    "id": str(latest.id),
                    "outcome": latest.state,
                    "note": latest.note,
                    "created_at": format_utc(latest.created_at),
                },
            }
    return output


def follow_up_counts(db: Session, task_ids) -> dict:
    """批次計算有效不符合結果中，所有缺失皆已改善的結果數。"""
    deficiencies = db.scalars(
        select(ResultDeficiency)
        .join(
            InspectionResult, InspectionResult.id == ResultDeficiency.result_id
        )
        .where(
            ResultDeficiency.task_id.in_(task_ids),
            InspectionResult.voided_at.is_(None),
            InspectionResult.outcome == "FAIL",
        )
    ).all()
    records = _records(db, [row.id for row in deficiencies])
    states = defaultdict(list)
    for row in deficiencies:
        states[(row.task_id, row.result_id)].append(
            bool(records[row.id]) and records[row.id][-1].state == "IMPROVED"
        )
    counts = defaultdict(int)
    for (task_id, _), improved in states.items():
        if all(improved):
            counts[task_id] += 1
    return dict(counts)
