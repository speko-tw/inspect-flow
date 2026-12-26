"""專案批次名稱管理，不承載狀態或日期（SHT-R06）。"""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import InspectionBatch, InspectionTask
from app.services.audit import record_audit_event
from app.services.lock_rows import lock_rows
from app.services.planning_common import PlanningError, _require_permission
from app.services.project_lifecycle import require_project_writable


def _name(
    session: Session,
    project_id: UUID,
    value: str,
    identity: UUID | None = None,
) -> str:
    normalized = value.strip()
    if not 1 <= len(normalized) <= 64:
        raise PlanningError(
            "field.invalid",
            fields=[{"path": "/name", "code": "field.invalid"}],
        )
    if (
        session.scalar(
            select(InspectionBatch.id).where(
                InspectionBatch.project_id == project_id,
                InspectionBatch.name_key == normalized.casefold(),
                InspectionBatch.id != identity,
            )
        )
        is not None
    ):
        raise PlanningError("inspection_batch.name_conflict")
    return normalized


def create_inspection_batch(
    session: Session,
    *,
    project_id: UUID,
    name: str,
) -> InspectionBatch:
    """建立批次，名稱於同專案 trim/casefold 後唯一。"""
    require_project_writable(session, project_id)
    operator_id = _require_permission(
        session, project_id, "inspection_task.manage"
    )
    batch = InspectionBatch(
        project_id=project_id,
        name=_name(session, project_id, name),
        created_by=operator_id,
        updated_by=operator_id,
    )
    with session.begin_nested():
        session.add(batch)
        session.flush()
        record_audit_event(
            session,
            "inspection_batch.created",
            entity_id=batch.id,
            project_id=project_id,
            before=None,
            after={"name": batch.name},
        )
    return batch


def rename_inspection_batch(
    session: Session,
    batch: InspectionBatch,
    *,
    name: str,
) -> InspectionBatch:
    """批次以 id 引用，改名直接反映於既有單。"""
    require_project_writable(session, batch.project_id)
    operator_id = _require_permission(
        session, batch.project_id, "inspection_task.manage"
    )
    locked = lock_rows(session, InspectionBatch, [batch.id])
    if not locked:
        raise PlanningError("inspection_batch.not_found")
    batch = locked[0]
    normalized = _name(session, batch.project_id, name, batch.id)
    before = batch.name
    with session.begin_nested():
        if before != normalized:
            batch.name = normalized
            batch.updated_by = operator_id
            session.flush()
            record_audit_event(
                session,
                "inspection_batch.updated",
                entity_id=batch.id,
                project_id=batch.project_id,
                before={"name": before},
                after={"name": batch.name},
            )
    return batch


def delete_inspection_batch(session: Session, batch: InspectionBatch) -> None:
    """已被任何狀態的單使用就保留，不讓標籤消失。"""
    require_project_writable(session, batch.project_id)
    _require_permission(session, batch.project_id, "inspection_task.manage")
    locked = lock_rows(session, InspectionBatch, [batch.id])
    if not locked:
        raise PlanningError("inspection_batch.not_found")
    batch = locked[0]
    if session.scalar(
        select(func.count())
        .select_from(InspectionTask)
        .where(InspectionTask.batch_id == batch.id)
    ):
        raise PlanningError("inspection_batch.in_use")
    with session.begin_nested():
        record_audit_event(
            session,
            "inspection_batch.deleted",
            entity_id=batch.id,
            project_id=batch.project_id,
            before={"name": batch.name},
            after=None,
        )
        session.delete(batch)
        session.flush()
