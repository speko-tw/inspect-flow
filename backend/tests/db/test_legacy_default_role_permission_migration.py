"""驗證 #1064 舊版預設角色補權與稽核規則（DOM-AC63、ALG-AC33）。"""

from collections.abc import Iterator
from pathlib import Path
from uuid import UUID

import pytest
import sqlalchemy as sa
from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings, dispose_engine
from app.models import AuditLog, Role, RolePermission
from app.services.default_permissions import _role_presets
from tests.db.conftest import create_root_user_with_company, make_system_admin

pytestmark = pytest.mark.usefixtures("historical_user_schema")

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_CONFIG = Config(str(_BACKEND_DIR / "alembic.ini"))
_PARENT_REVISION = "b1034c0a1d2e"
_REVISION = "a64b82e1f309"

# 這些固定值刻意與 migration 快照重複；fixture 來源是 c13 migration
# 或 v0.6.x make init tag，不取自應用程式預設值。
_PROJECT_ENGINEER_C13 = {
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
_PROJECT_ENGINEER_INIT_06 = {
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
_FIELD_ENGINEER_OLD = {
    "project.read",
    "project_inspection_item.read",
    "project_zone.read",
    "inspection_plan.read",
    "inspection_task.read",
    "inspection_task.inspect",
}
_PROJECT_VIEWER_C13 = {
    "project.read",
    "project_inspection_item.read",
    "project_zone.read",
    "inspection_plan.read",
    "inspection_task.read",
}
_PROJECT_VIEWER_INIT_06 = _PROJECT_VIEWER_C13 | {"evidence.read"}

_PROJECT_ENGINEER_TARGET = _PROJECT_ENGINEER_C13 | {
    "evidence.manage",
    "evidence.read",
    "inspection_result.read",
    "inspection_result.follow_up",
    "inspection_task.correct",
}
_FIELD_ENGINEER_TARGET = {
    "project.read",
    "project_inspection_item.read",
    "project_zone.read",
    "inspection_plan.read",
    "inspection_task.read",
    "inspection_task.inspect",
    "inspection_task.correct",
}
_PROJECT_VIEWER_TARGET = _PROJECT_VIEWER_INIT_06 | {"inspection_result.read"}
_ROLE_SPECS = {
    "專案工程師": (False, False, _PROJECT_ENGINEER_TARGET),
    "現場工程師": (True, False, _FIELD_ENGINEER_TARGET),
    "專案查閱人員": (True, True, _PROJECT_VIEWER_TARGET),
}


@pytest.fixture
def migration_database(db_url: str) -> Iterator[Session]:
    """從 migration parent 起始，並隔離資料庫引擎。"""
    command.upgrade(_CONFIG, _PARENT_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            yield session
    finally:
        engine.dispose()
        dispose_engine()


def _make_actor(session: Session, *, system: bool = True):
    actor = create_root_user_with_company(session, "B41064")
    if system:
        make_system_admin(actor)
    session.flush()
    return actor


def _add_role(
    session: Session,
    actor_id: UUID,
    name: str,
    codes: set[str],
    *,
    assignable: bool,
    external_allowed: bool,
) -> Role:
    role = Role(
        name=name,
        is_assignable=assignable,
        is_external_allowed=external_allowed,
        created_by=actor_id,
        updated_by=actor_id,
    )
    role.permission_codes.extend(
        RolePermission(code=code) for code in sorted(codes)
    )
    session.add(role)
    session.flush()
    return role


@pytest.mark.parametrize("origin", ["c13", "make-init-0.6"])
def test_repairs_each_known_role_snapshot_and_audits_once(
    migration_database: Session,
    origin: str,
    db_url: str,
):
    session = migration_database
    actor = _make_actor(session)
    old_sets = (
        {
            "專案工程師": _PROJECT_ENGINEER_C13,
            "現場工程師": _FIELD_ENGINEER_OLD,
            "專案查閱人員": _PROJECT_VIEWER_C13,
        }
        if origin == "c13"
        else {
            "專案工程師": _PROJECT_ENGINEER_INIT_06,
            "現場工程師": _FIELD_ENGINEER_OLD,
            "專案查閱人員": _PROJECT_VIEWER_INIT_06,
        }
    )
    roles = {
        name: _add_role(
            session,
            actor.id,
            name,
            codes,
            assignable=_ROLE_SPECS[name][0],
            external_allowed=_ROLE_SPECS[name][1],
        )
        for name, codes in old_sets.items()
    }
    session.commit()

    command.upgrade(_CONFIG, _REVISION)

    with Session(session.get_bind()) as migrated:
        default_roles = {
            name: (set(codes), assignable, external_allowed)
            for name, codes, assignable, external_allowed in _role_presets()
        }
        for name, role_id in ((name, role.id) for name, role in roles.items()):
            role = migrated.get(Role, role_id)
            assert role is not None
            actual_codes = {item.code for item in role.permission_codes}
            # DOM-AC63：升級後角色須符合初始化預設，並由 wizard 契約核對前端。
            assert actual_codes == _ROLE_SPECS[name][2]
            assert (
                actual_codes,
                role.is_assignable,
                role.is_external_allowed,
            ) == default_roles[name]
            assert role.updated_by == actor.id
        events = list(
            migrated.scalars(
                select(AuditLog).where(AuditLog.event_type == "role.updated")
            )
        )
        assert len(events) == 3
        for event in events:
            role_name = next(
                name
                for name, role in roles.items()
                if role.id == event.entity_id
            )
            assert event.created_by == actor.id
            assert event.actor_snapshot == "admin"
            assert event.before == {
                "permission_codes": sorted(old_sets[role_name])
            }
            assert event.after == {
                "permission_codes": sorted(_ROLE_SPECS[role_name][2])
            }

    # 重套已完成的 revision 不應重複寫稽核或改動補齊後的權限集合。
    command.downgrade(_CONFIG, _PARENT_REVISION)
    command.upgrade(_CONFIG, _REVISION)
    with Session(session.get_bind()) as migrated:
        assert (
            migrated.scalar(select(sa.func.count()).select_from(AuditLog)) == 3
        )


def test_does_not_touch_custom_or_unknown_role_shapes(
    migration_database: Session,
):
    session = migration_database
    actor = _make_actor(session)
    _add_role(
        session,
        actor.id,
        "專案工程師",
        _PROJECT_ENGINEER_C13 | {"evidence.manage"},
        assignable=False,
        external_allowed=False,
    )
    _add_role(
        session,
        actor.id,
        "現場工程師",
        _FIELD_ENGINEER_OLD,
        assignable=False,
        external_allowed=False,
    )
    _add_role(
        session,
        actor.id,
        "現場工程師舊名",
        _FIELD_ENGINEER_OLD,
        assignable=True,
        external_allowed=False,
    )
    _add_role(
        session,
        actor.id,
        "專案查閱人員",
        _PROJECT_VIEWER_C13 | {"inspection_task.inspect"},
        assignable=True,
        external_allowed=True,
    )
    session.commit()

    command.upgrade(_CONFIG, _REVISION)

    with Session(session.get_bind()) as migrated:
        roles = list(migrated.scalars(select(Role)))
        assert len(roles) == 4
        assert all(
            {item.code for item in role.permission_codes}
            in (
                _PROJECT_ENGINEER_C13 | {"evidence.manage"},
                _FIELD_ENGINEER_OLD,
                _PROJECT_VIEWER_C13 | {"inspection_task.inspect"},
            )
            for role in roles
        )
        assert (
            migrated.scalar(select(sa.func.count()).select_from(AuditLog)) == 0
        )


def test_missing_system_actor_rolls_back_pending_role_repairs(
    migration_database: Session,
):
    session = migration_database
    actor = _make_actor(session, system=False)
    role = _add_role(
        session,
        actor.id,
        "現場工程師",
        _FIELD_ENGINEER_OLD,
        assignable=True,
        external_allowed=False,
    )
    role_id = role.id
    session.commit()

    with pytest.raises(RuntimeError, match="without exactly one system user"):
        command.upgrade(_CONFIG, _REVISION)

    with Session(session.get_bind()) as unchanged:
        role = unchanged.get(Role, role_id)
        assert role is not None
        assert {item.code for item in role.permission_codes} == (
            _FIELD_ENGINEER_OLD
        )
        assert (
            unchanged.scalar(select(sa.func.count()).select_from(AuditLog))
            == 0
        )


def test_empty_database_needs_no_system_actor(migration_database: Session):
    assert list(migration_database.scalars(select(Role))) == []
    command.upgrade(_CONFIG, _REVISION)
