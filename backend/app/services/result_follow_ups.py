"""CMV-R13：改善登記、照片連結與歷史讀取。"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import page
from app.api.time_format import format_utc
from app.db.base import uuid7
from app.db.clock import utc_now
from app.models import (
    Company,
    Evidence,
    EvidenceVariant,
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    ResultFollowUp,
    User,
)
from app.services.audit import record_audit_event
from app.services.evidence_images import field_image_version
from app.services.permissions import calculate_effective_access
from app.services.project_lifecycle import require_task_writable


def authorize_follow_up(
    db: Session,
    task_id: UUID,
    user: User,
    *,
    write: bool = False,
    improved: bool = False,
) -> InspectionTask:
    """CMV-R16：檢查改善權限，並隱藏草稿任務。

    負責人裁定 10：補拍改善照片與填複查結果（未改善）專案查核人員以上
    即可（``inspection_task.inspect``）；「登記已改善」（``improved``）
    仍限專案工程師以上（``inspection_result.follow_up``）。
    """
    task = db.get(InspectionTask, task_id)
    if task is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    if not write:
        code = "inspection_result.read"
    elif improved:
        code = "inspection_result.follow_up"
    else:
        code = "inspection_task.inspect"
    allowed = access.is_admin or (
        access.is_active
        and task.project_id in access.project_memberships
        and code in access.project_permissions
    )
    if not allowed:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    if task.status == "DRAFT":
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return task


def _identity_snapshot(db: Session, user: User) -> dict:
    """CMV-R22：改善登記保留寫入當下的結構化身分。"""
    company = db.get(Company, user.company_id) if user.company_id else None
    return {
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }


def _lock_completed_task(
    db: Session, task_id: UUID, user: User, *, improved: bool = False
):
    require_task_writable(db, task_id)
    task = authorize_follow_up(
        db, task_id, user, write=True, improved=improved
    )
    plan = db.scalar(
        select(InspectionPlan)
        .where(InspectionPlan.id == task.plan_id)
        .with_for_update()
    )
    task = db.scalar(
        select(InspectionTask)
        .where(InspectionTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if plan is None or plan.is_archived:
        raise APIError(ErrorCode.INSPECTION_PLAN_ARCHIVED, 409)
    if task is None or task.status != "COMPLETED":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    return task


def latest_follow_up_summaries(db: Session, result_ids) -> dict:
    """以批次查詢載入每項結果最新狀態與歷史筆數。"""
    ids = list(result_ids)
    if not ids:
        return {}
    latest = (
        select(
            ResultFollowUp.result_id,
            ResultFollowUp.id,
            ResultFollowUp.outcome,
            ResultFollowUp.note,
            ResultFollowUp.created_at,
            func.row_number()
            .over(
                partition_by=ResultFollowUp.result_id,
                order_by=(
                    ResultFollowUp.created_at.desc(),
                    ResultFollowUp.id.desc(),
                ),
            )
            .label("position"),
        )
        .where(ResultFollowUp.result_id.in_(ids))
        .subquery()
    )
    counts = dict(
        db.execute(
            select(ResultFollowUp.result_id, func.count())
            .where(ResultFollowUp.result_id.in_(ids))
            .group_by(ResultFollowUp.result_id)
        ).all()
    )
    rows = db.execute(
        select(
            latest.c.result_id,
            latest.c.id,
            latest.c.outcome,
            latest.c.note,
            latest.c.created_at,
        ).where(latest.c.position == 1)
    ).all()
    return {
        result_id: {
            "status": outcome,
            "count": counts.get(result_id, 0),
            "latest": {
                "id": str(follow_up_id),
                "outcome": outcome,
                "note": note,
                "created_at": format_utc(created_at),
            },
        }
        for result_id, follow_up_id, outcome, note, created_at in rows
    }


def follow_up_counts(db: Session, task_ids) -> dict:
    """IP-R15／CMV-R14：批次計算最新狀態為 IMPROVED 的結果數。"""
    ids = list(task_ids)
    if not ids:
        return {}
    latest = (
        select(
            ResultFollowUp.task_id,
            ResultFollowUp.result_id,
            ResultFollowUp.outcome,
            func.row_number()
            .over(
                partition_by=ResultFollowUp.result_id,
                order_by=(
                    ResultFollowUp.created_at.desc(),
                    ResultFollowUp.id.desc(),
                ),
            )
            .label("position"),
        )
        .where(ResultFollowUp.task_id.in_(ids))
        .subquery()
    )
    return dict(
        db.execute(
            select(
                latest.c.task_id,
                func.sum(case((latest.c.outcome == "IMPROVED", 1), else_=0)),
            )
            .join(
                InspectionResult,
                InspectionResult.id == latest.c.result_id,
            )
            .where(
                latest.c.position == 1,
                latest.c.outcome == "IMPROVED",
                InspectionResult.voided_at.is_(None),
                InspectionResult.outcome == "FAIL",
            )
            .group_by(latest.c.task_id)
        ).all()
    )


def read_follow_ups(
    db: Session,
    task_id: UUID,
    point_id: UUID,
    user: User,
    *,
    result_id: UUID | None,
    cursor: str | None,
    limit: int,
) -> dict:
    """CMV-AC17：回傳項次複查歷史與照片 metadata，不含儲存鍵。"""
    authorize_follow_up(db, task_id, user)
    statement = select(InspectionResult).where(
        InspectionResult.task_id == task_id,
        InspectionResult.source_point_id == point_id,
        InspectionResult.outcome == "FAIL",
    )
    if result_id is not None:
        statement = statement.where(InspectionResult.id == result_id)
    result = db.scalar(
        statement.order_by(
            case((InspectionResult.voided_at.is_(None), 0), else_=1),
            InspectionResult.created_at.desc(),
            InspectionResult.id.desc(),
        )
    )
    if result is None:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
        )

    def render(rows):
        ids = [row.id for row in rows]
        photos = defaultdict(list)
        if ids:
            for photo, sha256 in db.execute(
                select(Evidence, EvidenceVariant.sha256)
                .join(
                    EvidenceVariant, EvidenceVariant.evidence_id == Evidence.id
                )
                .where(
                    Evidence.follow_up_id.in_(ids),
                    EvidenceVariant.variant_type == "FIELD",
                )
                .order_by(Evidence.created_at, Evidence.id)
            ):
                photos[photo.follow_up_id].append(
                    {
                        "id": str(photo.id),
                        "image_version": field_image_version(sha256),
                        "uploaded_at": format_utc(photo.created_at),
                        "captured_at": (
                            format_utc(photo.captured_at)
                            if photo.captured_at is not None
                            else None
                        ),
                        "caption": photo.caption,
                    }
                )
        return [
            {
                "id": str(row.id),
                "outcome": row.outcome,
                "note": row.note,
                "created_by": row.created_by_snapshot,
                "photos": photos[row.id],
                "created_at": format_utc(row.created_at),
            }
            for row in rows
        ]

    result_page = page(
        db,
        ResultFollowUp,
        cursor=cursor,
        limit=limit,
        serialize_batch=render,
        filters=(
            ResultFollowUp.task_id == task_id,
            ResultFollowUp.result_id == result.id,
        ),
    )
    return result_page


def register_follow_up(
    db: Session,
    task_id: UUID,
    point_id: UUID,
    user: User,
    *,
    outcome: str,
    note: str,
    photo_ids: list[UUID],
) -> dict:
    """CMV-AC17、AC18、AC26：交易內新增複查並掛接已上傳照片。"""
    task = _lock_completed_task(
        db, task_id, user, improved=outcome == "IMPROVED"
    )
    result = db.scalar(
        select(InspectionResult)
        .where(
            InspectionResult.task_id == task.id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.outcome == "FAIL",
            InspectionResult.voided_at.is_(None),
        )
        .with_for_update()
    )
    if result is None:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
        )
    normalized = note.strip()
    errors = []
    if not normalized or len(normalized) > 1000 or "\x00" in normalized:
        errors.append(
            {
                "path": "/note",
                "code": FieldErrorCode.REQUIRED.value
                if not normalized
                else FieldErrorCode.TOO_LONG.value,
            }
        )
    if len(set(photo_ids)) != len(photo_ids):
        errors.append(
            {"path": "/photo_ids", "code": FieldErrorCode.DUPLICATE.value}
        )
    if outcome == "IMPROVED" and not photo_ids:
        errors.append(
            {"path": "/photo_ids", "code": FieldErrorCode.REQUIRED.value}
        )
    photos = (
        db.scalars(
            select(Evidence)
            .where(
                Evidence.id.in_(photo_ids),
                Evidence.task_id == task.id,
                Evidence.result_id == result.id,
                Evidence.follow_up_id.is_(None),
                Evidence.deleted_at.is_(None),
                Evidence.voided_at.is_(None),
            )
            .with_for_update()
        ).all()
        if photo_ids
        else []
    )
    if len(photos) != len(photo_ids):
        errors.append(
            {"path": "/photo_ids", "code": FieldErrorCode.INVALID.value}
        )
    if errors:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_FOLLOW_UP_INVALID,
            422,
            fields=errors,
        )
    follow_up = ResultFollowUp(
        id=uuid7(),
        project_id=task.project_id,
        task_id=task.id,
        result_id=result.id,
        outcome=outcome,
        note=normalized,
        created_by_snapshot=_identity_snapshot(db, user),
        created_by=user.id,
        updated_by=user.id,
    )
    db.add(follow_up)
    db.flush()
    for photo in photos:
        photo.follow_up_id = follow_up.id
        photo.updated_by = user.id
    db.flush()
    record_audit_event(
        db,
        "inspection_result.follow_up_registered",
        entity_id=result.id,
        project_id=task.project_id,
        before=None,
        after={
            "project_id": str(task.project_id),
            "task_id": str(task.id),
            "point_id": str(point_id),
            "outcome": outcome,
            "note": normalized,
            "photo_count": len(photos),
        },
    )
    current = latest_follow_up_summaries(db, [result.id]).get(result.id)
    return {
        "id": str(follow_up.id),
        "outcome": outcome,
        "note": normalized,
        "photos": [{"id": str(photo.id)} for photo in photos],
        "created_at": format_utc(follow_up.created_at or utc_now()),
        "follow_up": current,
    }
