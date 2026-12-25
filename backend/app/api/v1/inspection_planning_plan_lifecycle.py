"""Plan API：封存與取消封存；由 T6 整檔刪除。"""

from __future__ import annotations

from uuid import UUID

from fastapi import Depends
from sqlalchemy.orm import Session

from app.api.v1.inspection_planning_common import (
    _call,
    _db_dependency,
    _resource_permission,
    router,
)
from app.api.v1.inspection_planning_plans import _one_plan, _plan_summary
from app.auth.access import (
    require_login_access,
)
from app.services.inspection_planning import (
    archive_inspection_plan,
)


@router.post(
    "/inspection-plans/{plan_id}:archive",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.archive"),
            scope="function",
        ),
    ],
)
def archive(plan_id: UUID, db: Session = _db_dependency):
    """依 KD-56 封存 Plan；無封存權限或 Plan 不存在時拒絕。"""
    plan = _one_plan(db, plan_id)
    return _plan_summary(
        db, _call(archive_inspection_plan, db, plan, archived=True)
    )


@router.post(
    "/inspection-plans/{plan_id}:unarchive",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.unarchive"),
            scope="function",
        ),
    ],
)
def unarchive(plan_id: UUID, db: Session = _db_dependency):
    """依 KD-56 取消封存；無取消封存權限時拒絕。"""
    plan = _one_plan(db, plan_id)
    return _plan_summary(
        db, _call(archive_inspection_plan, db, plan, archived=False)
    )
