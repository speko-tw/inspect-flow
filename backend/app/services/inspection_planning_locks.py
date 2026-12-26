"""Plan 與 Task 的列鎖取得函式，固定先鎖 Plan 再鎖 Task（#555）。"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionPlan,
    InspectionTask,
)
from app.services.planning_common import PlanningError


def _lock_plan(session: Session, plan_id: uuid.UUID) -> InspectionPlan | None:
    return session.scalar(
        select(InspectionPlan)
        .where(InspectionPlan.id == plan_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _lock_task(session: Session, task_id: uuid.UUID) -> InspectionTask | None:
    return session.scalar(
        select(InspectionTask)
        .where(InspectionTask.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _lock_plan_and_task(
    session: Session, task_id: uuid.UUID
) -> tuple[InspectionPlan | None, InspectionTask]:
    # 先鎖 Plan 再鎖 Task，與 _refresh_plan_status 及項目修改同序，
    # 避免並行轉換死鎖（#555）。
    task_reference = session.get(InspectionTask, task_id)
    if task_reference is None:
        raise PlanningError("inspection_task.not_found")
    plan = _lock_plan(session, task_reference.plan_id)
    task = _lock_task(session, task_id)
    if task is None:
        raise PlanningError("inspection_task.not_found")
    return plan, task
