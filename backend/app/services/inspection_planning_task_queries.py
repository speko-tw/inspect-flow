"""Task 的可見範圍篩選與單筆讀取規則。"""

import uuid

from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.models import (
    InspectionTask,
)
from app.services.access_summary import has_project_office_access
from app.services.operator import get_current_operator
from app.services.permissions import (
    calculate_effective_access,
)
from app.services.planning_common import PlanningError, _project_permissions


def inspection_task_visibility_filters(
    session: Session, *, project_id: uuid.UUID
) -> tuple[ColumnElement[bool], ...]:
    """依 IP-R09 在資料庫層排除現場不可見的 DRAFT Task。"""
    filters: list[ColumnElement[bool]] = [
        InspectionTask.project_id == project_id
    ]
    if not has_project_office_access(
        session,
        user_id=get_current_operator(session).id,
        project_id=project_id,
    ):
        filters.append(InspectionTask.status != "DRAFT")
    return tuple(filters)


def inspection_task_list_filters(
    session: Session, *, project_id: uuid.UUID
) -> tuple[ColumnElement[bool], ...]:
    """建立專案 Task 篩選；無讀取或現場權限時拒絕。"""
    permissions = _project_permissions(session, project_id)
    if not {"inspection_task.read", "inspection_task.inspect"} & permissions:
        raise PlanningError("authorization.forbidden")
    return inspection_task_visibility_filters(session, project_id=project_id)


def get_inspection_task(
    session: Session, *, task_id: uuid.UUID
) -> InspectionTask:
    """依 IP-R09 隱藏現場不可見的 DRAFT Task。"""
    task = session.get(InspectionTask, task_id)
    if task is None:
        raise PlanningError("inspection_task.not_found")
    permissions = _project_permissions(session, task.project_id)
    if not {"inspection_task.read", "inspection_task.inspect"} & permissions:
        raise PlanningError("authorization.forbidden")
    if task.status == "DRAFT" and not has_project_office_access(
        session,
        user_id=get_current_operator(session).id,
        project_id=task.project_id,
    ):
        raise PlanningError("inspection_task.not_found")
    return task


def field_inspection_task_filters(
    session: Session,
    *,
    user_id: uuid.UUID,
    is_admin: bool,
    assigned_to_me: bool,
    project_id: uuid.UUID | None = None,
    status: str | None = None,
) -> tuple[ColumnElement[bool], ...]:
    """建立未完成或近期已完成的現場任務篩選（FUI-R05）。"""
    access = calculate_effective_access(
        session, user_id=user_id, project_id=project_id
    )
    is_admin = access.is_admin
    if project_id is None:
        permissioned_projects = {
            member_project_id
            for (
                member_project_id,
                permissions,
            ) in access.project_permissions_by_project.items()
            if "inspection_task.inspect" in permissions
        }
    else:
        permissioned_projects = (
            {project_id}
            if "inspection_task.inspect" in access.project_permissions
            else set()
        )
    if not is_admin:
        if not permissioned_projects:
            raise PlanningError("authorization.forbidden")

    if project_id is not None:
        if is_admin:
            project_filter = InspectionTask.project_id == project_id
        else:
            project_filter = InspectionTask.project_id.in_(
                permissioned_projects
            )
    elif not is_admin:
        project_filter = InspectionTask.project_id.in_(permissioned_projects)
    else:
        project_filter = None
    if status == "COMPLETED":
        filters: list[ColumnElement[bool]] = [
            InspectionTask.status == "COMPLETED",
            InspectionTask.completed_at.is_not(None),
        ]
    else:
        filters = [
            InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
        ]
    if project_filter is not None:
        filters.append(project_filter)
    if status is not None:
        filters.append(InspectionTask.status == status)
    if assigned_to_me:
        filters.append(InspectionTask.assignee_id == user_id)
    filters.append(InspectionTask.dispatched_at.is_not(None))
    return tuple(filters)


def get_field_inspection_task(
    session: Session,
    *,
    task_id: uuid.UUID,
    user_id: uuid.UUID,
) -> InspectionTask:
    """讀取現場任務；不存在、DRAFT 或無專案權限均隱藏。"""
    task = session.get(InspectionTask, task_id)
    if task is None or task.status == "DRAFT":
        raise PlanningError("inspection_task.not_found")
    access = calculate_effective_access(
        session, user_id=user_id, project_id=task.project_id
    )
    if not access.is_admin and (
        task.project_id not in access.project_memberships
        or "inspection_task.inspect" not in access.project_permissions
    ):
        raise PlanningError("inspection_task.not_found")
    return task
