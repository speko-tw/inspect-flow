"""Repair only the known legacy snapshots of the three default roles.

Revision ID: a64b82e1f309
Revises: b1034c0a1d2e
Create Date: 2026-12-13

The legacy role sets and current targets are frozen here. A role is changed
only when its complete old permission set and both assignment flags match.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from sqlalchemy.engine import RowMapping

from alembic import op

revision: str = "a64b82e1f309"
down_revision: str | Sequence[str] | None = "b1034c0a1d2e"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_PROJECT_ENGINEER_C13 = frozenset(
    {
        "project_member.manage",
        "project.update",
        "project.read",
        "project_inspection_item.edit",
        "project_inspection_item.read",
        "project_zone.read",
        "project_zone.manage",
        "inspection_plan.read",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.archive",
        "inspection_plan.unarchive",
        "inspection_task.read",
        "inspection_task.manage",
        "inspection_task.create",
        "inspection_task.dispatch",
        "inspection_task.assign",
        "inspection_task.delete_draft",
        "inspection_task.cancel",
    }
)
_PROJECT_ENGINEER_INIT_06 = frozenset(
    {
        "evidence.manage",
        "evidence.read",
        "inspection_plan.archive",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.read",
        "inspection_plan.unarchive",
        "inspection_task.assign",
        "inspection_task.cancel",
        "inspection_task.create",
        "inspection_task.delete_draft",
        "inspection_task.dispatch",
        "inspection_task.manage",
        "inspection_task.read",
        "project.read",
        "project.update",
        "project_inspection_item.edit",
        "project_inspection_item.read",
        "project_member.manage",
        "project_zone.manage",
        "project_zone.read",
    }
)
_FIELD_ENGINEER_LEGACY = frozenset(
    {
        "project.read",
        "project_inspection_item.read",
        "project_zone.read",
        "inspection_plan.read",
        "inspection_task.read",
        "inspection_task.inspect",
    }
)
_PROJECT_VIEWER_C13 = frozenset(
    {
        "project.read",
        "project_inspection_item.read",
        "project_zone.read",
        "inspection_plan.read",
        "inspection_task.read",
    }
)
_PROJECT_VIEWER_INIT_06 = frozenset(
    {
        *_PROJECT_VIEWER_C13,
        "evidence.read",
    }
)

_PROJECT_ENGINEER_TARGET = frozenset(
    {
        *_PROJECT_ENGINEER_C13,
        "evidence.manage",
        "evidence.read",
        "inspection_result.read",
        "inspection_result.follow_up",
        "inspection_task.correct",
    }
)
_FIELD_ENGINEER_TARGET = frozenset(
    {
        "project.read",
        "project_inspection_item.read",
        "project_zone.read",
        "inspection_plan.read",
        "inspection_task.read",
        "inspection_task.inspect",
        "inspection_task.correct",
    }
)
_PROJECT_VIEWER_TARGET = frozenset(
    {
        *_PROJECT_VIEWER_INIT_06,
        "inspection_result.read",
    }
)

_ROLE_PATCHES = (
    (
        "專案工程師",
        False,
        False,
        (_PROJECT_ENGINEER_C13, _PROJECT_ENGINEER_INIT_06),
        _PROJECT_ENGINEER_TARGET,
    ),
    (
        "現場工程師",
        True,
        False,
        (_FIELD_ENGINEER_LEGACY,),
        _FIELD_ENGINEER_TARGET,
    ),
    (
        "專案查閱人員",
        True,
        True,
        (_PROJECT_VIEWER_C13, _PROJECT_VIEWER_INIT_06),
        _PROJECT_VIEWER_TARGET,
    ),
)

_USERS = sa.table(
    "users",
    sa.column("id", sa.Uuid()),
    sa.column("is_system", sa.Boolean()),
    sa.column("username", sa.String()),
    sa.column("name_zh", sa.String()),
    sa.column("company_id", sa.Uuid()),
    sa.column("is_external_collaborator", sa.Boolean()),
)
_COMPANIES = sa.table(
    "companies",
    sa.column("id", sa.Uuid()),
    sa.column("name", sa.String()),
)
_ROLES = sa.table(
    "roles",
    sa.column("id", sa.Uuid()),
    sa.column("name", sa.String(64)),
    sa.column("is_assignable", sa.Boolean()),
    sa.column("is_external_allowed", sa.Boolean()),
    sa.column("updated_by", sa.Uuid()),
    sa.column("updated_at", sa.DateTime(timezone=True)),
)
_ROLE_PERMISSIONS = sa.table(
    "role_permissions",
    sa.column("id", sa.Uuid()),
    sa.column("role_id", sa.Uuid()),
    sa.column("code", sa.String(64)),
    sa.column("created_at", sa.DateTime(timezone=True)),
    sa.column("updated_at", sa.DateTime(timezone=True)),
)
_AUDIT_LOGS = sa.table(
    "audit_logs",
    sa.column("id", sa.Uuid()),
    sa.column("created_at", sa.DateTime(timezone=True)),
    sa.column("created_by", sa.Uuid()),
    sa.column("event_type", sa.String()),
    sa.column("entity_type", sa.String()),
    sa.column("entity_id", sa.Uuid()),
    sa.column("before", sa.JSON()),
    sa.column("after", sa.JSON()),
    sa.column("actor_snapshot", sa.Text()),
)


def _timestamp() -> datetime:
    return datetime.now(UTC)


def _find_roles_to_patch(
    connection,
) -> list[tuple[RowMapping, set[str], set[str]]]:
    """Return only roles whose complete stored shape matches a frozen set."""
    patches = []
    for name, assignable, external_allowed, old_sets, target in _ROLE_PATCHES:
        rows = (
            connection.execute(
                sa.select(_ROLES)
                .where(sa.func.lower(_ROLES.c.name) == name.lower())
                .with_for_update()
            )
            .mappings()
            .all()
        )
        if len(rows) != 1:
            continue
        role = rows[0]
        if (
            role["is_assignable"] is not assignable
            or role["is_external_allowed"] is not external_allowed
        ):
            continue
        current = set(
            connection.execute(
                sa.select(_ROLE_PERMISSIONS.c.code).where(
                    _ROLE_PERMISSIONS.c.role_id == role["id"]
                )
            ).scalars()
        )
        if current in old_sets:
            patches.append((role, current, set(target)))
    return patches


def _system_actor(connection) -> tuple[uuid.UUID, str] | None:
    """Resolve the built-in system user without falling back to a person."""
    rows = (
        connection.execute(
            sa.select(
                _USERS.c.id,
                _USERS.c.username,
                _USERS.c.name_zh,
                _USERS.c.company_id,
                _USERS.c.is_external_collaborator,
            )
            .where(_USERS.c.is_system.is_(True))
            .limit(2)
        )
        .mappings()
        .all()
    )
    if len(rows) != 1:
        return None
    actor = rows[0]
    name_zh = actor["name_zh"] or ""
    name = name_zh if name_zh.strip() else actor["username"]
    company_name = None
    if actor["company_id"] is not None:
        company_name = connection.execute(
            sa.select(_COMPANIES.c.name).where(
                _COMPANIES.c.id == actor["company_id"]
            )
        ).scalar_one_or_none()
    if actor["is_external_collaborator"]:
        if company_name is None and name_zh.strip():
            snapshot = "外部協作人員（未填單位）"
        elif company_name is None:
            snapshot = name
        else:
            snapshot = f"{name}．外部協作人員．{company_name}"
    elif company_name is None:
        snapshot = name
    else:
        snapshot = f"{name}．{company_name}"
    return actor["id"], snapshot


def _write_role_update(
    connection,
    *,
    role_id: uuid.UUID,
    before_codes: set[str],
    after_codes: set[str],
    actor_id: uuid.UUID,
    actor_snapshot: str,
    now: datetime,
) -> None:
    """Append the same changed-field shape as a service role.updated event."""
    before = {"permission_codes": sorted(before_codes)}
    after = {"permission_codes": sorted(after_codes)}
    connection.execute(
        _AUDIT_LOGS.insert().values(
            id=uuid.uuid4(),
            created_at=now,
            created_by=actor_id,
            event_type="role.updated",
            entity_type="role",
            entity_id=role_id,
            before=before,
            after=after,
            actor_snapshot=actor_snapshot,
        )
    )


def upgrade() -> None:
    """Patch known old default roles atomically and audit each changed role."""
    connection = op.get_bind()
    patches = _find_roles_to_patch(connection)
    if not patches:
        return
    actor = _system_actor(connection)
    if actor is None:
        raise RuntimeError(
            "Cannot repair legacy default roles without exactly one "
            "system user"
        )
    actor_id, actor_snapshot = actor
    now = _timestamp()
    for role, before_codes, after_codes in patches:
        missing = after_codes - before_codes
        if missing:
            connection.execute(
                _ROLE_PERMISSIONS.insert(),
                [
                    {
                        "id": uuid.uuid4(),
                        "role_id": role["id"],
                        "code": code,
                        "created_at": now,
                        "updated_at": now,
                    }
                    for code in sorted(missing)
                ],
            )
        connection.execute(
            _ROLES.update()
            .where(_ROLES.c.id == role["id"])
            .values(updated_by=actor_id, updated_at=now)
        )
        _write_role_update(
            connection,
            role_id=role["id"],
            before_codes=before_codes,
            after_codes=after_codes,
            actor_id=actor_id,
            actor_snapshot=actor_snapshot,
            now=now,
        )


def downgrade() -> None:
    """Keep repaired role permissions and immutable audit records."""
    pass
