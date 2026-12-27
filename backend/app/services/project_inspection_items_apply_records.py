"""SHT-R48：持有全部單列鎖後，批次鎖定並作廢需重填的子列。"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from app.models import (
    Evidence,
    EvidencePointLink,
    InspectionResult,
    ResultDraft,
)


def void_changed_point_records(
    db: Session,
    reset_by_task: dict[UUID, set[UUID]],
    *,
    operator_id: UUID,
    now: datetime,
) -> None:
    """先鎖草稿、再鎖結果；每種子列依單、來源項次、列身分升冪。"""
    active = {task: points for task, points in reset_by_task.items() if points}
    if not active:
        return
    # 呼叫端已依序持有全部單鎖，合法寫入者不能在此加入子列。
    for model in (ResultDraft, InspectionResult):
        predicate = or_(
            *(
                and_(model.task_id == task, model.source_point_id.in_(points))
                for task, points in active.items()
            )
        )
        if db.get_bind().dialect.name == "sqlite":
            db.execute(
                update(model)
                .where(predicate, model.voided_at.is_(None))
                .values(updated_at=model.updated_at)
                .execution_options(synchronize_session=False)
            )
        statement = (
            select(model)
            .where(predicate, model.voided_at.is_(None))
            .order_by(model.task_id, model.source_point_id, model.id)
        )
        if db.get_bind().dialect.name != "sqlite":
            statement = statement.with_for_update()
        rows = db.scalars(
            statement.execution_options(populate_existing=True)
        ).all()
        for row in rows:
            row.voided_at = now
            row.void_reason = "STANDARD_CHANGED"
            row.updated_by = operator_id
    photos = db.scalars(
        select(Evidence).where(
            Evidence.task_id.in_(active),
            Evidence.deleted_at.is_(None),
            Evidence.voided_at.is_(None),
        )
    ).all()
    by_id = {photo.id: photo for photo in photos}
    links = (
        db.scalars(
            select(EvidencePointLink).where(
                EvidencePointLink.evidence_id.in_(by_id),
                EvidencePointLink.voided_at.is_(None),
            )
        ).all()
        if by_id
        else []
    )
    remaining = {
        link.evidence_id
        for link in links
        if link.source_point_id not in active[by_id[link.evidence_id].task_id]
    }
    changed = set()
    for link in links:
        if link.source_point_id not in active[by_id[link.evidence_id].task_id]:
            continue
        link.voided_at = now
        link.void_reason = "STANDARD_CHANGED"
        link.updated_by = operator_id
        changed.add(link.evidence_id)
    for identity in changed - remaining:
        photo = by_id[identity]
        photo.voided_at = now
        photo.void_reason = "STANDARD_CHANGED"
        photo.updated_by = operator_id
    db.flush()
