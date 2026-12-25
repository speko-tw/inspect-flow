"""專案分區（IP-R10）的建立、更名與刪除規則。"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionTask,
    Project,
    ProjectZone,
)
from app.services.audit import (
    record_audit_event,
)
from app.services.planning_common import PlanningError, _require_permission


def create_project_zone(
    session: Session, *, project_id: uuid.UUID, name: str
) -> ProjectZone:
    """建立專案分區；無權限、專案不存在或名稱無效／衝突時拒絕。"""
    operator_id = _require_permission(
        session, project_id, "project_zone.manage"
    )
    if session.get(Project, project_id) is None:
        raise PlanningError("project.not_found")
    normalized = name.strip()
    if not normalized or len(normalized) > 128:
        raise PlanningError("project_zone.invalid_name")
    conflict = session.scalar(
        select(ProjectZone.id).where(
            ProjectZone.project_id == project_id,
            ProjectZone.name_key == normalized.casefold(),
        )
    )
    if conflict is not None:
        raise PlanningError("project_zone.name_conflict")
    zone = ProjectZone(
        project_id=project_id,
        name=normalized,
        created_by=operator_id,
        updated_by=operator_id,
    )
    session.add(zone)
    session.flush()
    record_audit_event(
        session,
        "project_zone.created",
        entity_id=zone.id,
        project_id=zone.project_id,
        before=None,
        after={"project_id": str(project_id), "name": zone.name},
    )
    return zone


def rename_project_zone(
    session: Session, zone: ProjectZone, *, name: str
) -> ProjectZone:
    """更名分區；無權限或同專案名稱無效／衝突時拒絕。"""
    operator_id = _require_permission(
        session, zone.project_id, "project_zone.manage"
    )
    normalized = name.strip()
    if not normalized or len(normalized) > 128:
        raise PlanningError("project_zone.invalid_name")
    conflict = session.scalar(
        select(ProjectZone.id).where(
            ProjectZone.project_id == zone.project_id,
            ProjectZone.name_key == normalized.casefold(),
            ProjectZone.id != zone.id,
        )
    )
    if conflict is not None:
        raise PlanningError("project_zone.name_conflict")
    before = zone.name
    zone.name = normalized
    zone.updated_by = operator_id
    session.flush()
    if before != zone.name:
        record_audit_event(
            session,
            "project_zone.updated",
            entity_id=zone.id,
            project_id=zone.project_id,
            before={"name": before},
            after={"name": zone.name},
        )
    return zone


def delete_project_zone(session: Session, zone: ProjectZone) -> None:
    """刪除未被 Task 引用的分區；引用中依 IP-R10 拒絕。"""
    _require_permission(session, zone.project_id, "project_zone.manage")
    if (
        session.scalar(
            select(InspectionTask.id)
            .where(InspectionTask.zone_id == zone.id)
            .limit(1)
        )
        is not None
    ):
        raise PlanningError("project_zone.in_use")
    data = {"project_id": str(zone.project_id), "name": zone.name}
    zone_id = zone.id
    session.delete(zone)
    session.flush()
    record_audit_event(
        session,
        "project_zone.deleted",
        entity_id=zone_id,
        project_id=zone.project_id,
        before=data,
        after=None,
    )
