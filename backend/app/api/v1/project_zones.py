"""專案分區 API（IP-R10）：列出、建立、更名與刪除。"""

from __future__ import annotations

from uuid import UUID

from fastapi import Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import page
from app.api.v1.inspection_planning_common import (
    NameBody,
    _call,
    _db_dependency,
    _login_dependency,
    _project_exists,
    router,
)
from app.auth.access import (
    require_project_permission,
)
from app.models import (
    ProjectZone,
    User,
)
from app.services.planning_common import (
    project_permissions_for,
)
from app.services.project_zones import (
    create_project_zone,
    delete_project_zone,
    rename_project_zone,
)


@router.get("/projects/{project_id}/zones")
def zones(
    project_id: UUID,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    db: Session = _db_dependency,
    _user: User = _login_dependency,
):
    """依 IP-R10 列出分區；無 Plan 或分區讀取權限時拒絕。"""
    # inspection_plan.read 也可取顯示 Plan 所需的分區名稱。
    permissions = project_permissions_for(db, project_id)
    if (
        not _user.is_admin
        and not {"project_zone.read", "inspection_plan.read"} & permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    _project_exists(db, project_id)
    return page(
        db,
        ProjectZone,
        cursor=cursor,
        limit=limit,
        filters=(ProjectZone.project_id == project_id,),
        serialize=lambda z: {
            "id": z.id,
            "project_id": z.project_id,
            "name": z.name,
        },
    )


_manage_project_zone = require_project_permission("project_zone.manage")


@router.post(
    "/projects/{project_id}/zones",
    status_code=201,
    dependencies=[Depends(_manage_project_zone, scope="function")],
)
def add_zone(project_id: UUID, body: NameBody, db: Session = _db_dependency):
    """建立專案分區；缺管理權限或名稱衝突時拒絕。"""
    return _zone_response(
        _call(create_project_zone, db, project_id=project_id, name=body.name),
        include_project=True,
    )


@router.patch(
    "/projects/{project_id}/zones/{zone_id}",
    dependencies=[
        Depends(
            require_project_permission(
                "project_zone.manage", uuid_path_params=("zone_id",)
            ),
            scope="function",
        )
    ],
)
def patch_zone(
    project_id: UUID,
    zone_id: UUID,
    body: NameBody,
    db: Session = _db_dependency,
):
    """更名專案分區；跨專案或不存在的 id 回 404。"""
    zone = db.scalar(
        select(ProjectZone).where(
            ProjectZone.id == zone_id, ProjectZone.project_id == project_id
        )
    )
    if zone is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return _zone_response(
        _call(rename_project_zone, db, zone, name=body.name),
        include_project=True,
    )


def _zone_response(zone: ProjectZone, *, include_project: bool = False):
    result = {"id": zone.id, "name": zone.name}
    if include_project:
        result["project_id"] = zone.project_id
    return result


@router.delete(
    "/projects/{project_id}/zones/{zone_id}",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission(
                "project_zone.manage", uuid_path_params=("zone_id",)
            ),
            scope="function",
        )
    ],
)
def remove_zone(project_id: UUID, zone_id: UUID, db: Session = _db_dependency):
    """刪除未使用分區；依 IP-R10 拒絕仍被 Task 引用者。"""
    zone = db.scalar(
        select(ProjectZone).where(
            ProjectZone.id == zone_id, ProjectZone.project_id == project_id
        )
    )
    if zone is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    _call(delete_project_zone, db, zone)
