"""Endpoints about the logged-in user's own data (#290)."""

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import Project, ProjectMember, User
from app.project_roles import ROLE_NAMES
from app.services.access_summary import OFFICE_PERMISSION_CODES
from app.services.permissions import calculate_effective_access

router = APIRouter(prefix="/me", tags=["me"])


class MyProjectResponse(BaseModel):
    """One project the current user takes part in, with the user's
    single fixed project role in it (DOM-R19, DOM-R69). ``role_id`` is
    ``None`` only for legacy rows not yet converted (#1083).
    ``has_office_access`` is true when the role holds an office
    permission code in the project (#480); the office project list
    shows only those projects. ``can_apply_templates`` follows TPL-R09
    (engineer or above, or Admin).
    """

    id: UUID
    lifecycle_state: str
    project_code: str
    name: str
    client_name: str
    site_location: str
    planned_start_date: date | None
    planned_completion_date: date | None
    role_id: str | None
    role_name: str | None
    has_office_access: bool
    can_apply_templates: bool


@router.get("/projects", response_model=list[MyProjectResponse])
def list_my_projects(
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> list[MyProjectResponse]:
    """Projects the current user is a member of (DOM-R25), ordered by
    project code, name, then id. Not paginated: one person's project
    count is small. Admin and the all-projects management right do
    not widen the list (DOM-R69).
    """
    rows = db.execute(
        select(Project, ProjectMember.role)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(ProjectMember.user_id == user.id)
        .order_by(Project.project_code, Project.name, Project.id)
    ).all()
    access = calculate_effective_access(db, user_id=user.id)
    codes_by_project = access.project_permissions_by_project

    result: list[MyProjectResponse] = []
    for project, role in rows:
        project_codes = codes_by_project.get(project.id, frozenset())
        if not access.is_admin and "project.read" not in project_codes:
            continue
        result.append(
            MyProjectResponse(
                id=project.id,
                project_code=project.project_code,
                lifecycle_state=project.lifecycle_state,
                name=project.name,
                client_name=project.client_name,
                site_location=project.site_location,
                planned_start_date=project.planned_start_date,
                planned_completion_date=project.planned_completion_date,
                role_id=role,
                role_name=ROLE_NAMES.get(role) if role else None,
                has_office_access=bool(
                    project_codes & OFFICE_PERMISSION_CODES
                ),
                can_apply_templates=(
                    project.lifecycle_state == "ACTIVE"
                    and (access.is_admin or "template.apply" in project_codes)
                ),
            )
        )
    return result
