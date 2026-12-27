"""缺失與改善登記服務（SHT-R74～R77）。"""

import hashlib
import json
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.db.base import uuid7
from app.models import (
    Company,
    IdempotencyRequest,
    InspectionResult,
    InspectionTask,
    ResultDeficiency,
    User,
)
from app.services.audit import record_audit_event
from app.services.inspection_results import authorize_results
from app.services.lock_rows import lock_rows
from app.services.permissions import (
    EffectiveAccess,
    calculate_effective_access,
)
from app.services.project_lifecycle import require_task_writable


def create_deficiency(
    db: Session,
    task_id: UUID,
    point_id: UUID,
    user: User,
    raw: dict,
    key: UUID,
) -> tuple[dict, bool]:
    """在已完成單的有效 FAIL 結果下，原子新增另一處缺失。"""
    task = authorize_results(db, task_id, user, write=True)
    require_task_writable(db, task_id)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    if not access.is_admin and (
        "inspection_result.follow_up" not in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)

    task = lock_rows(db, InspectionTask, [task_id])[0]
    if task.status != "COMPLETED":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    if set(raw) - {"place_note", "description", "severity"}:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    severity = raw.get("severity")
    if not isinstance(severity, str) or severity not in {
        "MINOR",
        "MODERATE",
        "SEVERE",
    }:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/severity", "code": "field.invalid"}],
        )
    description = raw.get("description")
    place_note = raw.get("place_note")
    if not isinstance(description, str) or not description.strip():
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "/description", "code": "field.required"}],
        )
    description = description.strip()
    if len(description) > 1000:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if place_note is not None:
        if not isinstance(place_note, str) or len(place_note.strip()) > 200:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        place_note = place_note.strip() or None

    result = db.scalar(
        select(InspectionResult).where(
            InspectionResult.task_id == task_id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.voided_at.is_(None),
        )
    )
    if result is None or result.outcome != "FAIL":
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if result.severity not in {"MINOR", "MODERATE", "SEVERE"}:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)

    fingerprint = hashlib.sha256(
        json.dumps(
            {"task_id": str(task_id), "point_id": str(point_id), "body": raw},
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    predicate = (
        IdempotencyRequest.project_id == task.project_id,
        IdempotencyRequest.created_by == user.id,
        IdempotencyRequest.purpose == "DEFICIENCY_CREATE",
        IdempotencyRequest.idempotency_key == key,
    )
    previous = db.scalar(select(IdempotencyRequest).where(*predicate))
    if previous is not None:
        if previous.request_fingerprint != fingerprint:
            raise APIError(ErrorCode.DEFICIENCY_IDEMPOTENCY_CONFLICT, 409)
        return previous.response, True
    replay = IdempotencyRequest(
        project_id=task.project_id,
        purpose="DEFICIENCY_CREATE",
        idempotency_key=key,
        request_fingerprint=fingerprint,
        response={},
        created_by=user.id,
        updated_by=user.id,
    )
    try:
        # 同單由單鎖序列化；跨單同鍵由共用唯一鍵在新增缺失前守住。
        with db.begin_nested():
            db.add(replay)
            db.flush()
    except IntegrityError as error:
        previous = db.scalar(select(IdempotencyRequest).where(*predicate))
        if previous is None:
            raise
        if previous.request_fingerprint != fingerprint:
            raise APIError(
                ErrorCode.DEFICIENCY_IDEMPOTENCY_CONFLICT, 409
            ) from error
        return previous.response, True

    next_seq = db.scalar(
        select(func.coalesce(func.max(ResultDeficiency.seq), 0) + 1).where(
            ResultDeficiency.result_id == result.id
        )
    )
    company = db.get(Company, user.company_id) if user.company_id else None
    identity = {
        "user_id": str(user.id),
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }
    deficiency = ResultDeficiency(
        id=uuid7(),
        project_id=task.project_id,
        task_id=task.id,
        result_id=result.id,
        source_point_id=point_id,
        seq=next_seq,
        place_note=place_note,
        description=description,
        severity=severity,
        origin="MANUAL",
        created_by_snapshot=identity,
        created_by=user.id,
        updated_by=user.id,
    )
    db.add(deficiency)
    db.flush()
    record_audit_event(
        db,
        "inspection_result.deficiency_registered",
        entity_id=result.id,
        project_id=task.project_id,
        task_id=task.id,
        before=None,
        after={
            "project_id": str(task.project_id),
            "task_id": str(task.id),
            "point_id": str(point_id),
            "deficiency_id": str(deficiency.id),
            "place_note": place_note,
            "description": description,
            "severity": severity,
        },
    )
    db.flush()
    response = {
        "id": str(deficiency.id),
        "result_id": str(result.id),
        "point_id": str(point_id),
        "seq": deficiency.seq,
        "place_note": place_note,
        "description": description,
        "severity": deficiency.severity,
        "origin": deficiency.origin,
        "state": "OPEN",
        "follow_ups": [],
        "allowed_actions": deficiency_actions(
            access,
            task.project_id,
            task.status,
            project_active=True,
            result_valid=True,
        ),
    }

    replay.response = response
    replay.resource_group_id = deficiency.id
    db.flush()
    return response, False


def deficiency_actions(
    access: EffectiveAccess,
    project_id: UUID,
    task_status: str,
    *,
    project_active: bool,
    result_valid: bool,
) -> list[str]:
    """依專案角色、狀態與結果有效性回傳缺失可用操作。"""
    if task_status != "COMPLETED" or not project_active or not result_valid:
        return []
    actions = []
    if access.is_admin or access.has_role_at_least(project_id, "inspector"):
        actions.append("register_improving")
    if access.is_admin or access.has_role_at_least(project_id, "engineer"):
        actions.extend(("register_improved", "add_place"))
    return actions
