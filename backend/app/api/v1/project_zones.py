"""位置清單、整批建立與生命週期管理（SHT-R100～R104）。"""

from uuid import UUID

from fastapi import Depends
from pydantic import Field, StrictBool
from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.v1.inspection_planning_common import (
    StrictBody,
    _db_dependency,
    _project_exists,
    router,
)
from app.auth.access import require_project_permission
from app.auth.dependencies import get_request_effective_access_cache
from app.models import InspectionTask, ProjectZone
from app.services.access_summary import has_project_office_access
from app.services.operator import get_current_operator
from app.services.planning_common import PlanningError
from app.services.project_zones import (
    create_project_zone,
    create_project_zones_bulk,
    delete_project_zone,
    update_project_zone,
)


class ZoneCreate(StrictBody):
    """位置名稱必填，樓層可省略且不推測。"""

    name: str = Field(min_length=1, max_length=128)
    floor: str | None = Field(default=None, max_length=32)


class ZonePatch(StrictBody):
    """只更新有提供的欄位，樓層明確 null 表示清空。"""

    name: str | None = Field(default=None, min_length=1, max_length=128)
    floor: str | None = Field(default=None, max_length=32)
    is_active: StrictBool | None = None


class ZoneBatchCreate(StrictBody):
    """SHT-AC103：同一次貼上最多 100 個位置。"""

    rows: list[ZoneCreate] = Field(min_length=1, max_length=100)


def _write_once(function, db: Session, *args, **kwargs):
    """領域錯誤與資料庫競爭轉穩定錯誤；由請求交易統一回滾。"""
    try:
        return function(db, *args, **kwargs)
    except PlanningError as error:
        if error.code == "authorization.forbidden":
            raise APIError(ErrorCode.PERMISSION_DENIED, 403) from error
        if error.code.endswith("not_found"):
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from error
        if error.fields or error.code.startswith("field."):
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=error.fields,
            ) from error
        code = ErrorCode(error.code)
        raise APIError(
            code,
            409
            if error.code.endswith(("name_conflict", "protected", "in_use"))
            else 422,
            details=getattr(error, "details", None),
        ) from error
    except IntegrityError as error:
        constraint = getattr(
            getattr(error.orig, "diag", None), "constraint_name", None
        )
        if constraint == "uq_project_zones_project_name" or (
            "UNIQUE constraint failed: project_zones.project_id, "
            "project_zones.name_key" in str(error.orig)
        ):
            # 先查再寫之間仍可能同名競爭；整批交易由依賴回滾。
            raise APIError(
                ErrorCode.PROJECT_ZONE_NAME_CONFLICT, 409
            ) from error
        raise
    except OperationalError as error:
        if getattr(error.orig, "sqlstate", None) in {
            "40001",
            "40P01",
            "55P03",
            "57014",
        } or "database is locked" in str(error.orig):
            raise APIError(ErrorCode.SERVER_BUSY, 503) from error
        raise


def _write(function, db: Session, *args, **kwargs):
    """SHT-R50：忙碌最多重試兩次，每次回滾並重新執行守門與授權。"""
    for attempt in range(3):
        try:
            return _write_once(function, db, *args, **kwargs)
        except APIError as error:
            if error.code != ErrorCode.SERVER_BUSY:
                raise
            db.rollback()
            cache = get_request_effective_access_cache()
            if cache is not None:
                cache.clear()
            if attempt == 2:
                raise
    raise AssertionError("unreachable")


def _sheet_counts(db: Session, project_id: UUID) -> dict[UUID, int]:
    statement = select(InspectionTask.zone_id, func.count()).where(
        InspectionTask.project_id == project_id
    )
    if not has_project_office_access(
        db, user_id=get_current_operator(db).id, project_id=project_id
    ):
        statement = statement.where(InspectionTask.status != "DRAFT")
    return {
        identity: count
        for identity, count in db.execute(
            statement.group_by(InspectionTask.zone_id)
        )
        if identity is not None
    }


def _zone_response(zone: ProjectZone, count: int = 0):
    return {
        "id": zone.id,
        "name": zone.name,
        "floor": zone.floor,
        "kind": zone.kind,
        "is_active": zone.is_active,
        "sheet_count": count,
    }


@router.get(
    "/projects/{project_id}/zones",
    dependencies=[
        Depends(
            require_project_permission("project_zone.read"), scope="function"
        )
    ],
)
def zones(
    project_id: UUID,
    include_inactive: bool = False,
    db: Session = _db_dependency,
):
    """內建位置排第一；低角色的張數不包含草稿單（SHT-R58）。"""
    _project_exists(db, project_id)
    statement = select(ProjectZone).where(ProjectZone.project_id == project_id)
    if not include_inactive:
        statement = statement.where(ProjectZone.is_active.is_(True))
    statement = statement.order_by(
        case((ProjectZone.kind == "WHOLE", 0), else_=1),
        ProjectZone.name,
        ProjectZone.id,
    )
    counts = _sheet_counts(db, project_id)
    return {
        "items": [
            _zone_response(zone, counts.get(zone.id, 0))
            for zone in db.scalars(statement)
        ]
    }


@router.post(
    "/projects/{project_id}/zones",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("project_zone.manage"), scope="function"
        )
    ],
)
def add_zone(project_id: UUID, body: ZoneCreate, db: Session = _db_dependency):
    """建立一般位置；內建名稱保留，不能由客戶端建立。"""
    return _zone_response(
        _write(
            create_project_zone,
            db,
            project_id=project_id,
            name=body.name,
            floor=body.floor,
        )
    )


@router.post(
    "/projects/{project_id}/zones:batch-create",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("project_zone.manage"), scope="function"
        )
    ],
)
def add_zones(
    project_id: UUID,
    body: ZoneBatchCreate,
    db: Session = _db_dependency,
):
    """所有列都驗證通過才建立；任一失敗不保留位置或稽核。"""
    created = _write(
        create_project_zones_bulk,
        db,
        project_id=project_id,
        rows=[row.model_dump() for row in body.rows],
    )
    return {"items": [_zone_response(zone) for zone in created]}


def _find_zone(db: Session, project_id: UUID, zone_id: UUID) -> ProjectZone:
    zone = db.scalar(
        select(ProjectZone).where(
            ProjectZone.id == zone_id, ProjectZone.project_id == project_id
        )
    )
    if zone is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return zone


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
    body: ZonePatch,
    db: Session = _db_dependency,
):
    """排他鎖內更新位置，WHOLE 的改名與停用回 409。"""
    changes = body.model_dump(exclude_unset=True)
    if not changes or any(
        changes.get(key, True) is None for key in ("name", "is_active")
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    zone = _write(
        update_project_zone, db, _find_zone(db, project_id, zone_id), **changes
    )
    return _zone_response(zone, _sheet_counts(db, project_id).get(zone.id, 0))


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
def remove_zone(
    project_id: UUID,
    zone_id: UUID,
    db: Session = _db_dependency,
):
    """有引用回 409 與張數，使用者得改為停用以保留既有單。"""
    _write(delete_project_zone, db, _find_zone(db, project_id, zone_id))
