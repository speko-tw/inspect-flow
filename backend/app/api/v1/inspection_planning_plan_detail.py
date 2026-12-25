"""Plan API：詳情與修改；由 T6 整檔刪除。"""

from __future__ import annotations

from uuid import UUID

from fastapi import Depends
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.v1.inspection_planning_common import (
    _call,
    _db_dependency,
    _resource_permission,
    router,
)
from app.api.v1.inspection_planning_plans import (
    PlanPatchBody,
    _one_plan,
    _plan_summary,
)
from app.auth.access import (
    require_login_access,
)
from app.services.inspection_planning import (
    get_inspection_plan,
    rename_inspection_plan,
    update_plan_completion_date,
)


@router.get(
    "/inspection-plans/{plan_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.read"),
            scope="function",
        ),
    ],
)
def get_plan(plan_id: UUID, db: Session = _db_dependency):
    """讀取 Plan 與所屬 Task；不存在或無讀取權限時拒絕。"""
    row = _call(get_inspection_plan, db, plan_id=plan_id)
    return _plan_summary(db, row, with_tasks=True)


@router.patch(
    "/inspection-plans/{plan_id}",
    dependencies=[
        Depends(require_login_access, scope="function"),
        Depends(
            _resource_permission("plan", "inspection_plan.manage"),
            scope="function",
        ),
    ],
)
def patch_plan(
    plan_id: UUID, body: PlanPatchBody, db: Session = _db_dependency
):
    """依 IP-R31 修改名稱及日期；封存、空更新與 null 名稱拒絕。"""
    if not body.model_fields_set or (
        "name" in body.model_fields_set and body.name is None
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    row = _one_plan(db, plan_id)
    if body.name is not None:
        row = _call(rename_inspection_plan, db, row, name=body.name)
    if "planned_completion_date" in body.model_fields_set:
        row = _call(
            update_plan_completion_date,
            db,
            row,
            value=body.planned_completion_date,
        )
    return _plan_summary(db, row)
