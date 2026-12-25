"""Plan API：請求本體、摘要組裝、清單與建立。

路由註冊順序即 OpenAPI 路徑順序，詳見 ``inspection_planning.py``；
由 T6 整檔刪除。
"""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import Depends, Query
from pydantic import (
    BeforeValidator,
    Field,
)
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    PLANNING_NAME_MAX,
)
from app.api.pagination import page
from app.api.time_format import format_utc
from app.api.v1.inspection_planning_common import (
    NameBody,
    StrictBody,
    _call,
    _db_dependency,
    router,
)
from app.api.v1.inspection_planning_task_views import _task_summaries
from app.auth.access import (
    require_project_permission,
)
from app.models import (
    InspectionPlan,
    InspectionTask,
)
from app.services.inspection_planning import (
    create_inspection_plan,
    get_inspection_plan,
    inspection_task_visibility_filters,
)


def _plan_date_input(value: Any) -> Any:
    """IP-R32：只接受日期字串，拒絕數值時間戳及含時刻的輸入。"""
    if value is not None and (
        not isinstance(value, str)
        or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) is None
    ):
        raise ValueError("expected YYYY-MM-DD or null")
    return value


PlanDate = Annotated[date | None, BeforeValidator(_plan_date_input)]


class PlanCreateBody(NameBody):
    """依 IP-R31 接受人工選填的預定查完日。"""

    planned_completion_date: PlanDate = None


class PlanPatchBody(StrictBody):
    """省略日期表示保留，明確 null 表示清空。"""

    name: str | None = Field(default=None, max_length=PLANNING_NAME_MAX)
    planned_completion_date: PlanDate = None


def _plan_summary(
    db: Session, plan: InspectionPlan, *, with_tasks: bool = False
) -> dict[str, Any]:
    result = {
        "id": plan.id,
        "project_id": plan.project_id,
        "name": plan.name,
        "status": "ARCHIVED" if plan.is_archived else plan.status,
        "archived": plan.is_archived,
        "planned_completion_date": plan.planned_completion_date,
        "created_at": format_utc(plan.created_at),
        "updated_at": format_utc(plan.updated_at),
    }
    if with_tasks:
        tasks = list(
            db.scalars(
                select(InspectionTask)
                .where(
                    InspectionTask.plan_id == plan.id,
                    *inspection_task_visibility_filters(
                        db, project_id=plan.project_id
                    ),
                )
                .order_by(InspectionTask.created_at, InspectionTask.id)
            ).all()
        )
        result["tasks"] = _task_summaries(db, tasks)
    return result


def _one_plan(db: Session, plan_id: UUID) -> InspectionPlan:
    plan = db.get(InspectionPlan, plan_id)
    if plan is None:
        _call(get_inspection_plan, db, plan_id=plan_id)
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return plan


@router.get(
    "/projects/{project_id}/inspection-plans",
    dependencies=[
        Depends(
            require_project_permission("inspection_plan.read"),
            scope="function",
        ),
    ],
)
def plans(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
):
    """列出專案 Plan；缺 inspection_plan.read 時拒絕。"""
    return page(
        db,
        InspectionPlan,
        cursor=cursor,
        limit=limit,
        filters=(InspectionPlan.project_id == project_id,),
        serialize=lambda row: _plan_summary(db, row),
    )


@router.post(
    "/projects/{project_id}/inspection-plans",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("inspection_plan.create"),
            scope="function",
        ),
    ],
)
def create_plan(
    project_id: UUID, body: PlanCreateBody, db: Session = _db_dependency
):
    """建立 DRAFT Plan；缺建立權限或名稱無效時拒絕。"""
    row = _call(
        create_inspection_plan,
        db,
        project_id=project_id,
        name=body.name,
        planned_completion_date=body.planned_completion_date,
    )
    return _plan_summary(db, row)
