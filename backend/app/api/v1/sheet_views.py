"""專案查驗單清單與統計端點（SHT 端點 15、16）。"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.errors import APIError, ErrorCode
from app.api.v1.inspection_sheets_open import Db, project_scope
from app.auth.access import require_login_access, require_project_permission
from app.models import Project, User
from app.schemas.inspection_sheet import (
    IntakeQuantities,
    IntakeQuantityQuery,
    SheetListQuery,
    SheetPage,
    SheetStats,
    SheetStatsQuery,
)
from app.services.permissions import calculate_effective_access
from app.services.sheet_queries import (
    SheetFilters,
    list_sheets,
    sheet_stats,
)
from app.services.sheet_scope import viewer_for_project
from app.services.sheet_serialize import sheets_out
from app.services.sheet_summary import intake_quantities

router = APIRouter(tags=["inspection-sheets"])


def project_exists(project_id: UUID, db: Db) -> None:
    """權限通過後才確認專案存在（Admin 指到不存在的專案回 404）。"""
    if db.get(Project, project_id) is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)


def _filters(query: SheetListQuery | SheetStatsQuery) -> SheetFilters:
    return SheetFilters(
        inspection_type=(
            query.inspection_type.value if query.inspection_type else None
        ),
        system_name=query.system_name or None,
        assignee_id=(
            query.assignee_id.value
            if hasattr(query.assignee_id, "value")
            else query.assignee_id
        ),
        dispatched_by_me=bool(query.dispatched_by_me),
        in_report=query.in_report.value if query.in_report else None,
        batch_id=query.batch_id,
        zone_id=query.zone_id,
        q=query.q or None,
        name_exact=query.name_exact,
        view=query.view.value,
    )


@router.get(
    "/projects/{project_id}/inspection-tasks",
    response_model=SheetPage,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.read"),
            scope="function",
        ),
        Depends(project_exists, scope="function"),
    ],
)
def sheets(
    project_id: UUID, query: Annotated[SheetListQuery, Query()], db: Db
):
    """資料庫篩選、排序與 cursor 分頁；草稿只給工程師以上（R58）。

    非成員回 403（沿用原清單的行為）；專案不存在回 404。
    """
    scope = viewer_for_project(db, project_id)
    tasks, next_cursor = list_sheets(
        db,
        scope,
        project_id,
        _filters(query),
        sort=query.sort.value,
        limit=query.limit,
        cursor=query.cursor,
    )
    return {"items": sheets_out(db, tasks, scope), "next_cursor": next_cursor}


@router.get(
    "/projects/{project_id}/inspection-task-stats",
    response_model=SheetStats,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.read"),
            scope="function",
        ),
        Depends(project_exists, scope="function"),
    ],
)
def sheet_counts(
    project_id: UUID, query: Annotated[SheetStatsQuery, Query()], db: Db
):
    """每個維度的張數套用其他維度、排除自己；依可見的單計算。"""
    return sheet_stats(
        db,
        viewer_for_project(db, project_id),
        project_id,
        _filters(query),
    )


@router.get(
    "/projects/{project_id}/intake-quantities",
    response_model=IntakeQuantities,
    dependencies=[Depends(project_scope, scope="function")],
)
def intake_quantity_stats(
    project_id: UUID,
    query: Annotated[IntakeQuantityQuery, Query()],
    db: Db,
    user: Annotated[User, Depends(require_login_access, scope="function")],
):
    """進貨數量統計：只給專案經理、查閱人員與 Admin（SHT-R105）。

    工程師與查核人員回 403，不依逐層包含；非成員由專案範圍檢查回 404。
    """
    access = calculate_effective_access(
        db, user_id=user.id, project_id=project_id
    )
    if not access.is_admin and access.project_roles.get(project_id) not in (
        "manager",
        "viewer",
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return intake_quantities(
        db,
        viewer_for_project(db, project_id),
        project_id,
        q=query.q or None,
        arrival_from=query.arrival_from,
        arrival_to=query.arrival_to,
    )
