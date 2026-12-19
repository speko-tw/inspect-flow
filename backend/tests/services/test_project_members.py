"""Tests for ``app/services/project_members.py`` (DOM-R19、DOM-R25、
DOM-R36、DOM-R64～R70、#1075).

Fixtures (``session``, ``operator``) come from this directory's
``conftest.py``.
"""

from typing import Any

import pytest
from sqlalchemy import select

from app.models import AuditLog, Project, ProjectMember
from app.services.project_members import (
    IneligibleMemberError,
    InvalidProjectRoleError,
    ManagerAlreadyAssignedError,
    ManagerProtectedError,
    ManagerTransferInvalidError,
    SelfManagerAssignmentError,
    SelfRoleChangeError,
    add_project_member,
    assign_project_manager,
    list_project_members,
    remove_project_member,
    set_project_member_role,
    transfer_project_manager,
)
from tests.db.conftest import create_root_user_with_company


def _project(creator, code: str) -> Project:
    return Project(
        project_code=code,
        name="示範廠機電工程",
        client_name="示範業主",
        site_location="示範工地",
        created_by=creator.id,
        updated_by=creator.id,
    )


def _audit(session, event_type: str, entity_id=None) -> list[AuditLog]:
    statement = select(AuditLog).where(AuditLog.event_type == event_type)
    if entity_id is not None:
        statement = statement.where(AuditLog.entity_id == entity_id)
    return list(session.scalars(statement.order_by(AuditLog.created_at)))


def _field(payload: object, key: str) -> Any:
    assert isinstance(payload, dict)
    return payload[key]


@pytest.fixture
def world(session, operator):
    project = _project(operator, "PM-1")
    session.add(project)
    session.flush()
    people = {
        name: create_root_user_with_company(session, f"PM-{name}")
        for name in ("viewer", "engineer", "boss", "other", "target")
    }
    session.commit()
    return project, people


class TestAdd:
    def test_add_records_single_role_and_audit(self, session, operator, world):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["viewer"].id,
            role="viewer",
        )
        assert member.role == "viewer"
        events = _audit(session, "project_member.roles_changed", member.id)
        assert len(events) == 1
        assert _field(events[0].before, "role") is None
        assert _field(events[0].after, "role") == "viewer"
        assert _field(events[0].after, "project_id") == str(project.id)
        assert events[0].project_id == project.id

    @pytest.mark.parametrize("role", ["", "admin", "Viewer", None, 3])
    def test_rejects_non_fixed_role(self, session, world, role):
        project, people = world
        with pytest.raises(InvalidProjectRoleError):
            add_project_member(
                session,
                project_id=project.id,
                user_id=people["viewer"].id,
                role=role,  # type: ignore[arg-type]
            )

    def test_rejects_inactive_and_system_users(self, session, operator, world):
        project, people = world
        people["viewer"].is_active = False
        session.commit()
        with pytest.raises(IneligibleMemberError):
            add_project_member(
                session,
                project_id=project.id,
                user_id=people["viewer"].id,
                role="viewer",
            )
        with pytest.raises(IneligibleMemberError):
            add_project_member(
                session,
                project_id=project.id,
                user_id=operator.id,
                role="viewer",
            )

    def test_listing_is_oldest_first(self, session, world):
        project, people = world
        for name in ("viewer", "engineer"):
            add_project_member(
                session,
                project_id=project.id,
                user_id=people[name].id,
                role="viewer",
            )
        assert [
            m.user_id for m in list_project_members(session, project.id)
        ] == [
            people["viewer"].id,
            people["engineer"].id,
        ]


class TestSetRole:
    def test_change_writes_before_after_and_same_value_is_silent(
        self, session, world
    ):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["viewer"].id,
            role="viewer",
        )
        session.commit()
        set_project_member_role(session, member, "engineer")
        assert member.role == "engineer"
        set_project_member_role(session, member, "engineer")
        events = _audit(session, "project_member.roles_changed", member.id)
        assert len(events) == 2
        assert _field(events[1].before, "role") == "viewer"
        assert _field(events[1].after, "role") == "engineer"

    def test_non_admin_cannot_change_own_role_and_denial_is_audited(
        self, session, operator, world
    ):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["engineer"].id,
            role="engineer",
        )
        session.commit()
        with pytest.raises(SelfRoleChangeError):
            set_project_member_role(
                session,
                member,
                "manager",
                actor_user_id=people["engineer"].id,
            )
        session.rollback()
        denied = _audit(session, "project_member.assignment_denied")
        assert len(denied) == 1
        assert _field(denied[0].after, "reason") == "self_role_change"
        assert _field(denied[0].after, "role") == "manager"
        member = session.get(ProjectMember, member.id)
        assert member is not None and member.role == "engineer"

    def test_manager_cannot_be_demoted_even_by_admin(
        self, session, operator, world
    ):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        session.commit()
        with pytest.raises(ManagerProtectedError):
            set_project_member_role(
                session, member, "engineer", actor_user_id=operator.id
            )
        session.rollback()
        assert session.get(ProjectMember, member.id).role == "manager"  # type: ignore[union-attr]
        denied = _audit(session, "project_member.assignment_denied")
        assert _field(denied[0].after, "reason") == "manager_protected"


class TestRemove:
    def test_remove_deletes_row_and_records_role(self, session, world):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["viewer"].id,
            role="inspector",
        )
        session.commit()
        member_id = member.id
        remove_project_member(session, member)
        assert session.get(ProjectMember, member_id) is None
        events = _audit(session, "project_member.removed", member_id)
        assert len(events) == 1
        assert _field(events[0].before, "role") == "inspector"
        assert events[0].after is None

    def test_manager_cannot_be_removed(self, session, world):
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        session.commit()
        with pytest.raises(ManagerProtectedError):
            remove_project_member(session, member)
        session.rollback()
        assert session.get(ProjectMember, member.id) is not None


class TestTransfer:
    def _setup(self, session, world):
        project, people = world
        boss = add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        target = add_project_member(
            session,
            project_id=project.id,
            user_id=people["target"].id,
            role="viewer",
        )
        session.commit()
        return project, people, boss, target

    def test_transfer_swaps_roles_in_one_event(self, session, world):
        project, people, boss, target = self._setup(session, world)
        changes_before = len(_audit(session, "project_member.roles_changed"))
        source, new_manager = transfer_project_manager(
            session,
            project_id=project.id,
            from_user_id=people["boss"].id,
            to_user_id=people["target"].id,
        )
        assert source.role == "engineer"
        assert new_manager.role == "manager"
        events = _audit(session, "project.manager_transferred")
        assert len(events) == 1
        assert _field(events[0].before, "to_role") == "viewer"
        assert _field(events[0].after, "to_role") == "manager"
        assert _field(events[0].after, "from_role") == "engineer"
        # 不另寫一般角色變更事件。
        assert (
            len(_audit(session, "project_member.roles_changed"))
            == changes_before
        )

    @pytest.mark.parametrize(
        "case",
        ["same", "target_not_member", "source_not_manager", "target_manager"],
    )
    def test_invalid_transfer_changes_nothing(self, session, world, case):
        project, people, boss, target = self._setup(session, world)
        arguments = {
            "same": (people["boss"].id, people["boss"].id),
            "target_not_member": (people["boss"].id, people["other"].id),
            "source_not_manager": (people["target"].id, people["boss"].id),
            "target_manager": (people["boss"].id, people["boss"].id),
        }[case]
        with pytest.raises(ManagerTransferInvalidError):
            transfer_project_manager(
                session,
                project_id=project.id,
                from_user_id=arguments[0],
                to_user_id=arguments[1],
            )
        session.rollback()
        assert session.get(ProjectMember, boss.id).role == "manager"  # type: ignore[union-attr]
        assert session.get(ProjectMember, target.id).role == "viewer"  # type: ignore[union-attr]
        assert not _audit(session, "project.manager_transferred")

    def test_previous_manager_cannot_stay_manager(self, session, world):
        project, people, *_ = self._setup(session, world)
        with pytest.raises(ManagerTransferInvalidError):
            transfer_project_manager(
                session,
                project_id=project.id,
                from_user_id=people["boss"].id,
                to_user_id=people["target"].id,
                previous_manager_role="manager",
            )

    def test_inactive_target_is_rejected(self, session, world):
        project, people, *_ = self._setup(session, world)
        people["target"].is_active = False
        session.commit()
        with pytest.raises(ManagerTransferInvalidError):
            transfer_project_manager(
                session,
                project_id=project.id,
                from_user_id=people["boss"].id,
                to_user_id=people["target"].id,
            )


class TestAssignManager:
    def test_assigns_non_member_and_member(self, session, operator, world):
        project, people = world
        first = assign_project_manager(
            session, project_id=project.id, user_id=people["target"].id
        )
        assert first.role == "manager"
        second_project = _project(operator, "PM-2")
        session.add(second_project)
        session.commit()
        add_project_member(
            session,
            project_id=second_project.id,
            user_id=people["viewer"].id,
            role="viewer",
        )
        promoted = assign_project_manager(
            session, project_id=second_project.id, user_id=people["viewer"].id
        )
        assert promoted.role == "manager"
        events = _audit(session, "project_member.roles_changed", promoted.id)
        assert _field(events[-1].before, "role") == "viewer"

    def test_cannot_assign_self_and_denial_is_audited(
        self, session, operator, world
    ):
        project, people = world
        session.commit()
        with pytest.raises(SelfManagerAssignmentError):
            assign_project_manager(
                session,
                project_id=project.id,
                user_id=people["other"].id,
                actor_user_id=people["other"].id,
            )
        session.rollback()
        denied = _audit(session, "project_member.assignment_denied")
        assert _field(denied[0].after, "reason") == "self_assignment"

    def test_rejected_when_an_active_manager_exists(self, session, world):
        project, people = world
        add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        with pytest.raises(ManagerAlreadyAssignedError):
            assign_project_manager(
                session, project_id=project.id, user_id=people["target"].id
            )

    def test_inactive_manager_does_not_count(self, session, world):
        project, people = world
        add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        people["boss"].is_active = False
        session.commit()
        member = assign_project_manager(
            session, project_id=project.id, user_id=people["target"].id
        )
        assert member.role == "manager"
