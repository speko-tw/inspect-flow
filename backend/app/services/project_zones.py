"""位置管理、整批建立與內建位置保護（SHT-R100～R104）。"""

import uuid
from collections.abc import Mapping, Sequence

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode, FieldErrorCode
from app.models import InspectionTask, ProjectZone
from app.services import UNSET, _Unset
from app.services.audit import record_audit_event
from app.services.lock_rows import lock_rows
from app.services.operator import get_current_operator
from app.services.planning_common import PlanningError, _require_permission
from app.services.project_lifecycle import require_project_writable

WHOLE_ZONE_NAME = "跨區／整棟"


class ZoneError(PlanningError):
    """保留位置錯誤的張數資訊，供 API 提示改用停用。"""

    def __init__(self, code: str, *, sheet_count: int | None = None):
        super().__init__(code)
        self.details = (
            {"sheet_count": sheet_count} if sheet_count is not None else None
        )


def _guard(session: Session, project_id: uuid.UUID) -> uuid.UUID:
    require_project_writable(session, project_id)
    return _require_permission(session, project_id, "project_zone.manage")


def _name(name: object) -> str:
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 128:
        raise PlanningError(ErrorCode.PROJECT_ZONE_INVALID_NAME.value)
    return name.strip()


def _floor(floor: object) -> str | None:
    if floor is None:
        return None
    if not isinstance(floor, str) or len(floor.strip()) > 32:
        raise PlanningError(
            FieldErrorCode.INVALID.value,
            fields=[{"path": "/floor", "code": FieldErrorCode.INVALID.value}],
        )
    return floor.strip() or None


def ensure_whole_zone(session: Session, project_id: uuid.UUID) -> ProjectZone:
    """SHT-R101：建專案交易內呼叫；已存在時不重複建立或記錄。"""
    existing = session.scalar(
        select(ProjectZone).where(
            ProjectZone.project_id == project_id, ProjectZone.kind == "WHOLE"
        )
    )
    if existing is not None:
        return existing
    operator_id = get_current_operator(session).id
    zone = ProjectZone(
        project_id=project_id,
        name=WHOLE_ZONE_NAME,
        kind="WHOLE",
        floor=None,
        is_active=True,
        created_by=operator_id,
        updated_by=operator_id,
    )
    session.add(zone)
    session.flush()
    _created(session, zone)
    return zone


def _created(session: Session, zone: ProjectZone) -> None:
    record_audit_event(
        session,
        "project_zone.created",
        entity_id=zone.id,
        project_id=zone.project_id,
        before=None,
        after={
            "project_id": str(zone.project_id),
            "name": zone.name,
            "floor": zone.floor,
            "kind": zone.kind,
        },
    )


def create_project_zones_bulk(
    session: Session,
    *,
    project_id: uuid.UUID,
    rows: Sequence[Mapping[str, object]],
) -> list[ProjectZone]:
    """SHT-AC103：先驗全列，連同稽核用同一 savepoint 全有全無寫入。"""
    operator_id = _guard(session, project_id)
    if not 1 <= len(rows) <= 100:
        raise PlanningError(
            FieldErrorCode.INVALID.value,
            fields=[
                {
                    "path": "/rows",
                    "code": FieldErrorCode.OUT_OF_RANGE.value,
                }
            ],
        )
    known = set(
        session.scalars(
            select(ProjectZone.name_key).where(
                ProjectZone.project_id == project_id
            )
        )
    )
    known.add(WHOLE_ZONE_NAME.casefold())
    keys: dict[str, list[int]] = {}
    normalized: list[tuple[str, str | None]] = []
    errors: list[dict[str, str]] = []
    for index, row in enumerate(rows):
        try:
            name = _name(row.get("name"))
        except PlanningError:
            errors.append(
                {
                    "path": f"/rows/{index}/name",
                    "code": FieldErrorCode.INVALID.value,
                }
            )
            name = ""
        try:
            floor = _floor(row.get("floor"))
        except PlanningError:
            errors.append(
                {
                    "path": f"/rows/{index}/floor",
                    "code": FieldErrorCode.INVALID.value,
                }
            )
            floor = None
        if name:
            keys.setdefault(name.casefold(), []).append(index)
        normalized.append((name, floor))
    for key, indexes in keys.items():
        if key in known or len(indexes) > 1:
            errors.extend(
                {
                    "path": f"/rows/{index}/name",
                    "code": ErrorCode.PROJECT_ZONE_NAME_CONFLICT.value,
                }
                for index in indexes
            )
    if errors:
        raise PlanningError(FieldErrorCode.INVALID.value, fields=errors)
    try:
        with session.begin_nested():
            zones = [
                ProjectZone(
                    project_id=project_id,
                    name=name,
                    floor=floor,
                    kind="ZONE",
                    is_active=True,
                    created_by=operator_id,
                    updated_by=operator_id,
                )
                for name, floor in normalized
            ]
            session.add_all(zones)
            session.flush()
            for zone in zones:
                _created(session, zone)
    except IntegrityError as error:
        constraint = getattr(
            getattr(error.orig, "diag", None), "constraint_name", None
        )
        if constraint != "uq_project_zones_project_name" and (
            "UNIQUE constraint failed: project_zones.project_id, "
            "project_zones.name_key" not in str(error.orig)
        ):
            raise
        # 競爭者可能在預檢後先提交；savepoint 回滾後仍可定位重名列。
        conflicts = set(
            session.scalars(
                select(ProjectZone.name_key).where(
                    ProjectZone.project_id == project_id,
                    ProjectZone.name_key.in_(keys),
                )
            )
        )
        raise PlanningError(
            FieldErrorCode.INVALID.value,
            fields=[
                {
                    "path": f"/rows/{index}/name",
                    "code": ErrorCode.PROJECT_ZONE_NAME_CONFLICT.value,
                }
                for key, indexes in keys.items()
                if key in conflicts
                for index in indexes
            ],
        ) from error
    return zones


def create_project_zone(
    session: Session,
    *,
    project_id: uuid.UUID,
    name: str,
    floor: str | None = None,
) -> ProjectZone:
    """建立位置；名稱 trim/casefold，樓層不從名稱推測。"""
    _guard(session, project_id)
    normalized_name = _name(name)
    try:
        return create_project_zones_bulk(
            session,
            project_id=project_id,
            rows=[{"name": normalized_name, "floor": floor}],
        )[0]
    except PlanningError as error:
        if error.fields and any(
            field["code"] == ErrorCode.PROJECT_ZONE_NAME_CONFLICT.value
            for field in error.fields
        ):
            raise ZoneError(
                ErrorCode.PROJECT_ZONE_NAME_CONFLICT.value
            ) from error
        if error.fields:
            error.fields = [
                {
                    "path": field["path"].replace("/rows/0", "", 1),
                    "code": field["code"],
                }
                for field in error.fields
            ]
        raise


def update_project_zone(
    session: Session,
    zone: ProjectZone,
    *,
    name: str | _Unset = UNSET,
    floor: str | None | _Unset = UNSET,
    is_active: bool | _Unset = UNSET,
) -> ProjectZone:
    """位置取排他鎖；開單共享鎖持有到提交，避免停用穿透驗證。"""
    operator_id = _guard(session, zone.project_id)
    locked = lock_rows(session, ProjectZone, [zone.id])
    if not locked:
        raise ZoneError(ErrorCode.PROJECT_ZONE_NOT_FOUND.value)
    zone = locked[0]
    if zone.kind == "WHOLE" and (name is not UNSET or is_active is False):
        raise ZoneError(ErrorCode.PROJECT_ZONE_PROTECTED.value)
    changes = {}
    if name is not UNSET:
        normalized = _name(name)
        if normalized.casefold() == WHOLE_ZONE_NAME.casefold() or (
            session.scalar(
                select(ProjectZone.id).where(
                    ProjectZone.project_id == zone.project_id,
                    ProjectZone.name_key == normalized.casefold(),
                    ProjectZone.id != zone.id,
                )
            )
            is not None
        ):
            raise ZoneError(ErrorCode.PROJECT_ZONE_NAME_CONFLICT.value)
        changes["name"] = normalized
    if floor is not UNSET:
        changes["floor"] = _floor(floor)
    if is_active is not UNSET:
        if not isinstance(is_active, bool):
            raise PlanningError(FieldErrorCode.INVALID.value)
        changes["is_active"] = is_active
    before = {
        key: getattr(zone, key)
        for key, value in changes.items()
        if getattr(zone, key) != value
    }
    with session.begin_nested():
        for key, value in changes.items():
            setattr(zone, key, value)
        if before:
            zone.updated_by = operator_id
        session.flush()
        for event, fields in (
            ("project_zone.updated", {"name", "floor"}),
            ("project_zone.active_changed", {"is_active"}),
        ):
            selected = before.keys() & fields
            if selected:
                record_audit_event(
                    session,
                    event,
                    entity_id=zone.id,
                    project_id=zone.project_id,
                    before={key: before[key] for key in selected},
                    after={key: getattr(zone, key) for key in selected},
                )
    return zone


def rename_project_zone(
    session: Session, zone: ProjectZone, *, name: str
) -> ProjectZone:
    """沿用服務入口，套用 SHT-R102 的改名與保護規則。"""
    return update_project_zone(session, zone, name=name)


def delete_project_zone(session: Session, zone: ProjectZone) -> None:
    """SHT-R103：全狀態的單都算引用，衝突帶張數並建議停用。"""
    _guard(session, zone.project_id)
    locked = lock_rows(session, ProjectZone, [zone.id])
    if not locked:
        raise ZoneError(ErrorCode.PROJECT_ZONE_NOT_FOUND.value)
    zone = locked[0]
    if zone.kind == "WHOLE":
        raise ZoneError(ErrorCode.PROJECT_ZONE_PROTECTED.value)
    count = (
        session.scalar(
            select(func.count())
            .select_from(InspectionTask)
            .where(InspectionTask.zone_id == zone.id)
        )
        or 0
    )
    if count:
        raise ZoneError(ErrorCode.PROJECT_ZONE_IN_USE.value, sheet_count=count)
    data = {"project_id": str(zone.project_id), "name": zone.name}
    with session.begin_nested():
        record_audit_event(
            session,
            "project_zone.deleted",
            entity_id=zone.id,
            project_id=zone.project_id,
            before=data,
            after=None,
        )
        session.delete(zone)
        session.flush()
