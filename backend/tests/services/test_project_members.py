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
    LastProjectManagerError,
    ManagerAlreadyAssignedError,
    ManagerChangeReasonRequiredError,
    ManagerChangeReasonTooLongError,
    ManagerProtectedError,
    ManagerTransferInvalidError,
    SelfCreatedAccountAssignmentError,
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

    def test_manager_demotion_is_admin_only_with_reason_and_a_successor(
        self, session, operator, world
    ):
        project, people = world
        boss = add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        second = add_project_member(
            session,
            project_id=project.id,
            user_id=people["other"].id,
            role="manager",
        )
        session.commit()
        # 經理（非 Admin）不能降級另一位經理。
        with pytest.raises(ManagerProtectedError):
            set_project_member_role(
                session,
                second,
                "engineer",
                actor_user_id=people["boss"].id,
                reason="想換人",
            )
        session.rollback()
        denied = _audit(session, "project_member.assignment_denied")
        assert _field(denied[0].after, "reason") == "manager_protected"
        # Admin 沒有原因不行。
        with pytest.raises(ManagerChangeReasonRequiredError):
            set_project_member_role(
                session, second, "engineer", actor_user_id=operator.id
            )
        session.rollback()
        # Admin 帶原因可以，原因寫進稽核。
        set_project_member_role(
            session,
            second,
            "engineer",
            actor_user_id=operator.id,
            reason="  調整人力  ",
        )
        session.commit()
        event = _audit(session, "project_member.roles_changed", second.id)[-1]
        assert _field(event.after, "reason") == "調整人力"
        # 剩最後一位經理：連 Admin 也不能降級。
        with pytest.raises(LastProjectManagerError):
            set_project_member_role(
                session,
                boss,
                "engineer",
                actor_user_id=operator.id,
                reason="調整人力",
            )
        session.rollback()
        kept = session.get(ProjectMember, boss.id)
        assert kept is not None and kept.role == "manager"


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

    def test_non_admin_cannot_remove_themselves(self, session, world):
        """非 Admin 把自己移出專案一律拒絕（與改自己的角色同一規則），
        成員列保留，並以獨立交易留一筆拒絕稽核。
        """
        project, people = world
        member = add_project_member(
            session,
            project_id=project.id,
            user_id=people["viewer"].id,
            role="viewer",
        )
        session.commit()
        member_id = member.id
        with pytest.raises(SelfRoleChangeError):
            remove_project_member(
                session, member, actor_user_id=people["viewer"].id
            )
        session.rollback()
        assert session.get(ProjectMember, member_id) is not None
        denied = _audit(session, "project_member.assignment_denied", member_id)
        assert [_field(e.after, "reason") for e in denied] == [
            "self_role_change"
        ]
        assert _audit(session, "project_member.removed", member_id) == []

    def test_manager_removal_is_admin_only_with_reason_and_a_successor(
        self, session, operator, world
    ):
        project, people = world
        boss = add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        second = add_project_member(
            session,
            project_id=project.id,
            user_id=people["other"].id,
            role="manager",
        )
        session.commit()
        with pytest.raises(ManagerProtectedError):
            remove_project_member(
                session, second, actor_user_id=people["boss"].id, reason="x"
            )
        session.rollback()
        with pytest.raises(ManagerChangeReasonRequiredError):
            remove_project_member(session, second, actor_user_id=operator.id)
        session.rollback()
        remove_project_member(
            session, second, actor_user_id=operator.id, reason="調離專案"
        )
        session.commit()
        removed = _audit(session, "project_member.removed")[-1]
        assert _field(removed.before, "reason") == "調離專案"
        with pytest.raises(LastProjectManagerError):
            remove_project_member(
                session, boss, actor_user_id=operator.id, reason="調離專案"
            )
        session.rollback()
        assert session.get(ProjectMember, boss.id) is not None

    def test_reason_over_500_characters_is_too_long_not_missing(
        self, session, operator, world
    ):
        """Service 層自己擋：501 字是「過長」，與「沒填」是不同例外，
        API 才能對應 field.too_long 與 field.required（DOM-R67）。
        """
        project, people = world
        add_project_member(
            session,
            project_id=project.id,
            user_id=people["boss"].id,
            role="manager",
        )
        second = add_project_member(
            session,
            project_id=project.id,
            user_id=people["other"].id,
            role="manager",
        )
        session.commit()
        too_long = "因" * 501
        with pytest.raises(ManagerChangeReasonTooLongError):
            set_project_member_role(
                session,
                second,
                "engineer",
                actor_user_id=operator.id,
                reason=too_long,
            )
        session.rollback()
        with pytest.raises(ManagerChangeReasonTooLongError):
            remove_project_member(
                session, second, actor_user_id=operator.id, reason=too_long
            )
        session.rollback()
        # 被拒後資料不變；剛好 500 字仍可通過。
        assert session.get(ProjectMember, second.id).role == "manager"
        set_project_member_role(
            session,
            second,
            "engineer",
            actor_user_id=operator.id,
            reason="因" * 500,
        )
        session.commit()
        assert session.get(ProjectMember, second.id).role == "engineer"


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
        assert source is not None and source.role == "engineer"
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
            # 接任者本來就是另一位經理（不是交棒者本人）。
            "target_manager": (people["boss"].id, people["other"].id),
        }[case]
        if case == "target_manager":
            add_project_member(
                session,
                project_id=project.id,
                user_id=people["other"].id,
                role="manager",
            )
            session.commit()
        with pytest.raises(ManagerTransferInvalidError):
            transfer_project_manager(
                session,
                project_id=project.id,
                from_user_id=arguments[0],
                to_user_id=arguments[1],
            )
        session.rollback()
        kept = session.get(ProjectMember, boss.id)
        assert kept is not None and kept.role == "manager"
        kept_target = session.get(ProjectMember, target.id)
        assert kept_target is not None and kept_target.role == "viewer"
        assert not _audit(session, "project.manager_transferred")

    def test_target_that_is_already_another_manager_is_rejected(
        self, session, world
    ):
        project, people, boss, _target = self._setup(session, world)
        other_manager = add_project_member(
            session,
            project_id=project.id,
            user_id=people["other"].id,
            role="manager",
        )
        session.commit()
        with pytest.raises(ManagerTransferInvalidError):
            transfer_project_manager(
                session,
                project_id=project.id,
                from_user_id=people["boss"].id,
                to_user_id=people["other"].id,
            )
        session.rollback()
        kept = session.get(ProjectMember, boss.id)
        assert kept is not None and kept.role == "manager"
        assert session.get(ProjectMember, other_manager.id) is not None
        assert not _audit(session, "project.manager_transferred")

    def test_previous_manager_may_leave_the_project(self, session, world):
        project, people, boss, _target = self._setup(session, world)
        source, new_manager = transfer_project_manager(
            session,
            project_id=project.id,
            from_user_id=people["boss"].id,
            to_user_id=people["target"].id,
            previous_manager_role=None,
        )
        session.commit()
        assert source is None and new_manager.role == "manager"
        assert session.get(ProjectMember, boss.id) is None
        event = _audit(session, "project.manager_transferred")[0]
        assert _field(event.after, "from_role") is None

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
        # 只寫一筆「指定經理」事件（含指定者、是否原為成員），不另寫一般
        # 角色變更。
        assigned = _audit(session, "project.manager_assigned")
        assert [_field(e.after, "was_member") for e in assigned] == [
            False,
            True,
        ]
        assert all(
            _field(e.after, "assigned_by") == str(operator.id)
            for e in assigned
        )
        # 一般角色事件只剩當初加入那一筆。
        assert (
            len(_audit(session, "project_member.roles_changed", promoted.id))
            == 1
        )

    def test_cross_project_manager_cannot_assign_an_account_they_created(
        self, session, operator, world
    ):
        project, people = world
        creator = people["other"]
        creator.can_manage_all_projects = True
        own = people["target"]
        own.created_by = creator.id
        session.commit()
        with pytest.raises(SelfCreatedAccountAssignmentError):
            assign_project_manager(
                session,
                project_id=project.id,
                user_id=own.id,
                actor_user_id=creator.id,
            )
        session.rollback()
        denied = _audit(session, "project_member.assignment_denied")
        assert _field(denied[-1].after, "reason") == "self_created_account"
        # 別人建立的帳號可以；Admin 不受此限。
        assert (
            assign_project_manager(
                session,
                project_id=project.id,
                user_id=people["viewer"].id,
                actor_user_id=creator.id,
            ).role
            == "manager"
        )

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
