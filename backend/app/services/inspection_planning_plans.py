"""Plan 的建立、更名、完成日期與衍生狀態規則。"""

import uuid
from collections.abc import Sequence
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
)
from app.services.audit import (
    AuditEventKind,
    record_audit_event,
    register_audit_event,
)
from app.services.inspection_planning_locks import _lock_plan
from app.services.operator import get_current_operator
from app.services.planning_common import PlanningError, _require_permission


def create_inspection_plan(
    session: Session,
    *,
    project_id: uuid.UUID,
    name: str,
    planned_completion_date: date | None = None,
) -> InspectionPlan:
    """建立 DRAFT Plan；無權限、專案不存在或名稱無效時拒絕。"""
    operator_id = _require_permission(
        session, project_id, "inspection_plan.create"
    )
    if session.get(Project, project_id) is None:
        raise PlanningError("project.not_found")
    try:
        plan = InspectionPlan(
            project_id=project_id,
            name=name,
            planned_completion_date=planned_completion_date,
            created_by=operator_id,
            updated_by=operator_id,
        )
    except ValueError as exc:
        raise PlanningError("inspection_plan.invalid_name") from exc
    session.add(plan)
    session.flush()
    return plan


def get_inspection_plan(
    session: Session, *, plan_id: uuid.UUID
) -> InspectionPlan:
    """取得 Plan；不存在或缺少專案讀取權限時拒絕。"""
    plan = session.get(InspectionPlan, plan_id)
    if plan is None:
        raise PlanningError("inspection_plan.not_found")
    _require_permission(session, plan.project_id, "inspection_plan.read")
    return plan


def rename_inspection_plan(
    session: Session, plan: InspectionPlan, *, name: str
) -> InspectionPlan:
    """修改 Plan 名稱；依 KD-56 拒絕封存中的 Plan。"""
    operator_id = _require_permission(
        session, plan.project_id, "inspection_plan.manage"
    )
    locked_plan = _lock_plan(session, plan.id)
    if locked_plan is None or locked_plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    try:
        locked_plan.name = name
    except ValueError as exc:
        raise PlanningError("inspection_plan.invalid_name") from exc
    locked_plan.updated_by = operator_id
    session.flush()
    return locked_plan


register_audit_event(
    "inspection_plan.completion_date_changed",
    entity_type="inspection_plan",
    kind=AuditEventKind.UPDATED,
    fields=("planned_completion_date",),
    nullable_fields=("planned_completion_date",),
    project_scoped=True,
)


def update_plan_completion_date(
    session: Session, plan: InspectionPlan, *, value: date | None
) -> InspectionPlan:
    """依 IP-R31／ALG-R33 在同一交易保存改期及前後值。"""
    operator_id = _require_permission(
        session, plan.project_id, "inspection_plan.manage"
    )
    locked = _lock_plan(session, plan.id)
    if locked is None or locked.is_archived:
        raise PlanningError("inspection_plan.archived")
    before = locked.planned_completion_date
    if before == value:
        return locked
    locked.planned_completion_date = value
    locked.updated_by = operator_id
    record_audit_event(
        session,
        event_type="inspection_plan.completion_date_changed",
        entity_id=locked.id,
        project_id=locked.project_id,
        before={"planned_completion_date": before},
        after={"planned_completion_date": value},
    )
    session.flush()
    return locked


def derive_plan_status(task_statuses: Sequence[str]) -> str:
    """依 KD-56 衍生 Plan 有效狀態；DRAFT Task 阻止完成。"""
    if not task_statuses:
        return "DRAFT"
    active = [status for status in task_statuses if status != "CANCELLED"]
    if not active:
        return "CANCELLED"
    if all(status == "COMPLETED" for status in active):
        return "COMPLETED"
    if any(status != "DRAFT" for status in active):
        return "IN_PROGRESS"
    return "DRAFT"


def _refresh_plan_status(session: Session, plan: InspectionPlan) -> None:
    # 依 KD-56 衍生狀態前先鎖定所有 Task，避免併發轉換覆寫結果。
    locked_plan = _lock_plan(session, plan.id)
    if locked_plan is None:
        raise PlanningError("inspection_plan.not_found")
    tasks = session.scalars(
        select(InspectionTask)
        .where(InspectionTask.plan_id == locked_plan.id)
        .order_by(InspectionTask.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    locked_plan.status = derive_plan_status([task.status for task in tasks])
    locked_plan.updated_by = get_current_operator(session).id
    session.flush()


def archive_inspection_plan(
    session: Session, plan: InspectionPlan, *, archived: bool
) -> InspectionPlan:
    """切換 Plan 封存；無權限或 Plan 不存在時拒絕。"""
    operator_id = _require_permission(
        session,
        plan.project_id,
        "inspection_plan.archive" if archived else "inspection_plan.unarchive",
    )
    locked_plan = _lock_plan(session, plan.id)
    if locked_plan is None:
        raise PlanningError("inspection_plan.not_found")
    locked_plan.is_archived = archived
    locked_plan.updated_by = operator_id
    session.flush()
    if not archived:
        _refresh_plan_status(session, locked_plan)
    return locked_plan
