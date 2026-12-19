"""DOM-R67：未管理專案、停用提醒與重新啟用生命週期。"""

import pytest
from sqlalchemy import event, select

from app.models import AuditLog, Project, ProjectMember, User
from app.services.companies import create_company
from app.services.user_lifecycle import (
    deactivation_check,
    reactivate_user,
    reactivation_preview,
    unmanaged_project_ids,
)
from app.services.users import create_user, set_is_active
from tests.db.conftest import create_root_user_with_company


def test_unmanaged_project_query_count_does_not_grow_with_projects(
    session, operator
):
    """DOM-R75: determine unmanaged projects with one aggregate query."""

    def add_project(code: str) -> Project:
        project = Project(
            project_code=code,
            name=code,
            client_name="業主",
            site_location="工地",
            created_by=operator.id,
            updated_by=operator.id,
        )
        session.add(project)
        return project

    baseline = [add_project(f"UNM712-{index}") for index in range(2)]
    session.commit()

    def read_with_select_count():
        statements: list[str] = []

        def before_cursor_execute(
            _connection, _cursor, statement, _parameters, _context, _many
        ):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        engine = session.get_bind()
        event.listen(engine, "before_cursor_execute", before_cursor_execute)
        try:
            result = unmanaged_project_ids(session)
        finally:
            event.remove(
                engine, "before_cursor_execute", before_cursor_execute
            )
        return result, len(statements)

    baseline_ids = {project.id for project in baseline}
    small_result, small_query_count = read_with_select_count()
    assert small_result == baseline_ids
    assert small_query_count > 0

    added = [add_project(f"UNM712-{index}") for index in range(2, 10)]
    manager = create_root_user_with_company(session, "UNM712MGR")
    managed = add_project("UNM712-MANAGED")
    session.flush()
    member = ProjectMember(
        project_id=managed.id,
        user_id=manager.id,
        created_by=operator.id,
        updated_by=operator.id,
        role="manager",
    )
    session.add(member)
    session.commit()

    large_result, large_query_count = read_with_select_count()
    expected_unmanaged = baseline_ids | {project.id for project in added}
    assert large_result == expected_unmanaged
    assert large_query_count == small_query_count, (
        f"SELECT count grew from {small_query_count} to "
        f"{large_query_count} for {len(expected_unmanaged)} projects"
    )


@pytest.mark.parametrize(
    ("active", "role", "expected_unmanaged"),
    [
        (False, "manager", True),
        (True, "manager", False),
        (True, "engineer", True),
        (True, "viewer", True),
        (True, None, True),
    ],
)
def test_unmanaged_projects_need_an_active_manager(
    session, operator, active, role, expected_unmanaged
):
    """DOM-R67：只有啟用中的專案經理算有人管理專案。"""
    member_user = create_root_user_with_company(session, "UNM286")
    member_user.is_active = active
    project = Project(
        project_code="UNM286",
        name="帳號狀態測試",
        client_name="業主",
        site_location="工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(project)
    session.flush()
    session.add(
        ProjectMember(
            project_id=project.id,
            user_id=member_user.id,
            created_by=operator.id,
            updated_by=operator.id,
            role=role,
        )
    )
    session.commit()

    assert (project.id in unmanaged_project_ids(session)) == expected_unmanaged
    session.refresh(member_user)
    assert member_user.is_active is active


def test_deactivation_check_lists_only_sole_active_manager_projects(
    session, operator
):
    sole = create_root_user_with_company(session, "DEACT-SOLE")
    shared = create_root_user_with_company(session, "DEACT-SHARED")
    peer = create_root_user_with_company(session, "DEACT-PEER")
    solo_project = Project(
        project_code="DEACT-1",
        name="單一經理專案",
        client_name="業主",
        site_location="工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    shared_project = Project(
        project_code="DEACT-2",
        name="兩位經理專案",
        client_name="業主",
        site_location="工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add_all([solo_project, shared_project])
    session.flush()
    for project, user in (
        (solo_project, sole),
        (shared_project, shared),
        (shared_project, peer),
    ):
        session.add(
            ProjectMember(
                project_id=project.id,
                user_id=user.id,
                role="manager",
                created_by=operator.id,
                updated_by=operator.id,
            )
        )
    session.commit()

    assert [p.id for p in deactivation_check(session, sole)] == [
        solo_project.id
    ]
    assert deactivation_check(session, shared) == []


def test_reactivation_preview_is_read_only_and_choices_are_applied(
    session, operator
):
    company = create_company(session, name="Restore Test")
    user = create_user(
        session,
        username="restore.user",
        name_zh="恢復人員",
        email="restore.user@example.test",
        company_id=company.id,
    )
    project = Project(
        project_code="RESTORE-1",
        name="恢復測試專案",
        client_name="業主",
        site_location="工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(project)
    session.flush()
    session.add(
        ProjectMember(
            project_id=project.id,
            user_id=user.id,
            role="engineer",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.commit()

    set_is_active(session, user, False)
    session.commit()
    event_query = select(AuditLog).where(AuditLog.entity_id == user.id)
    prior_events = len(list(session.scalars(event_query)))
    preview = reactivation_preview(session, user)
    assert preview["project_memberships"] == [
        {
            "project_id": project.id,
            "project_code": "RESTORE-1",
            "project_name": "恢復測試專案",
            "role_id": "engineer",
            "role_name": "專案工程師",
            "restored_role_id": "engineer",
            "restored_role_name": "專案工程師",
        }
    ]
    # 啟用前要看得到將恢復的管理權與擔任經理的專案數（裁定 9）。
    assert preview["management_rights"] == {
        "people": False,
        "all_projects": False,
        "templates": False,
    }
    assert preview["manager_project_count"] == 0
    assert preview["is_admin"] is False
    assert "permission_codes" not in preview
    assert "delegated_modules" not in preview
    assert len(list(session.scalars(event_query))) == prior_events

    reactivate_user(session, user_id=user.id, project_ids=[], task_ids=[])
    session.commit()
    assert session.get(User, user.id).is_active is True
    # 沒勾選的成員身分被移除。
    assert (
        session.scalar(
            select(ProjectMember.id).where(ProjectMember.user_id == user.id)
        )
        is None
    )
    activation = [
        event
        for event in session.scalars(event_query)
        if event.event_type == "user.active_changed"
        and event.after.get("is_active") is True
    ]
    assert len(activation) == 1
    assert activation[0].after["removed_project_ids"] == [str(project.id)]


def _project(session, operator, code):
    project = Project(
        project_code=code,
        name=f"專案 {code}",
        client_name="業主",
        site_location="工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(project)
    session.flush()
    return project


def _member(session, operator, project, user, role):
    session.add(
        ProjectMember(
            project_id=project.id,
            user_id=user.id,
            role=role,
            created_by=operator.id,
            updated_by=operator.id,
        )
    )


def test_reactivation_demotes_manager_only_when_another_manager_is_active(
    session, operator
):
    """負責人裁定 2026-12-19（#1071）：有其他經理→工程師、沒有→維持
    經理、原本不是經理→不變；預覽與稽核同步。
    """
    returning = create_root_user_with_company(session, "RESTORE-RET")
    successor = create_root_user_with_company(session, "RESTORE-SUC")
    taken = _project(session, operator, "RR-TAKEN")
    vacant = _project(session, operator, "RR-VACANT")
    plain = _project(session, operator, "RR-PLAIN")
    _member(session, operator, taken, returning, "manager")
    _member(session, operator, taken, successor, "manager")
    _member(session, operator, vacant, returning, "manager")
    _member(session, operator, plain, returning, "inspector")
    session.commit()
    set_is_active(session, returning, False)
    session.commit()

    preview = reactivation_preview(session, returning)
    assert {
        item["project_code"]: (
            item["role_id"],
            item["restored_role_id"],
            item["restored_role_name"],
        )
        for item in preview["project_memberships"]
    } == {
        "RR-TAKEN": ("manager", "engineer", "專案工程師"),
        "RR-VACANT": ("manager", "manager", "專案經理"),
        "RR-PLAIN": ("inspector", "inspector", "專案查核人員"),
    }
    assert preview["manager_project_count"] == 2
    summary = reactivation_preview(session, returning, summary_only=True)
    assert summary["manager_project_count"] == 2
    assert summary["manager_demoted_count"] == 1
    # 摘要只有數量，不洩漏專案名稱或代碼。
    assert "RR-" not in repr(summary)
    assert "專案 RR" not in repr(summary)

    reactivate_user(
        session,
        user_id=returning.id,
        project_ids=[],
        task_ids=[],
        restore_all=True,
    )
    session.commit()

    roles = {
        row.project_id: row.role
        for row in session.scalars(
            select(ProjectMember).where(ProjectMember.user_id == returning.id)
        )
    }
    assert roles == {
        taken.id: "engineer",
        vacant.id: "manager",
        plain.id: "inspector",
    }
    # 接任的經理不受影響，已接任的專案不會有兩位經理。
    assert (
        session.scalar(
            select(ProjectMember.role).where(
                ProjectMember.user_id == successor.id
            )
        )
        == "manager"
    )
    activation = [
        event
        for event in session.scalars(
            select(AuditLog).where(AuditLog.entity_id == returning.id)
        )
        if event.event_type == "user.active_changed"
        and event.after.get("is_active") is True
    ]
    assert len(activation) == 1
    assert activation[0].after["demoted_project_ids"] == [str(taken.id)]
    assert sorted(activation[0].after["restored_project_ids"]) == sorted(
        str(project.id) for project in (taken, vacant, plain)
    )
    member_events = [
        event
        for event in session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "project_member.roles_changed",
                AuditLog.project_id == taken.id,
            )
        )
        if event.before.get("user_id") == str(returning.id)
    ]
    assert [
        (event.before["role"], event.after["role"]) for event in member_events
    ] == [("manager", "engineer")]
    assert not [
        event
        for event in session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "project_member.roles_changed",
                AuditLog.project_id.in_((vacant.id, plain.id)),
            )
        )
        if event.before.get("user_id") == str(returning.id)
    ]


def test_reactivation_without_demotion_records_empty_demoted_list(
    session, operator
):
    user = create_root_user_with_company(session, "RESTORE-EMPTY")
    project = _project(session, operator, "RE-1")
    _member(session, operator, project, user, "manager")
    session.commit()
    set_is_active(session, user, False)
    session.commit()

    reactivate_user(
        session,
        user_id=user.id,
        project_ids=[project.id],
        task_ids=[],
    )
    session.commit()

    event = [
        event
        for event in session.scalars(
            select(AuditLog).where(AuditLog.entity_id == user.id)
        )
        if event.event_type == "user.active_changed"
        and event.after.get("is_active") is True
    ][0]
    assert event.after["demoted_project_ids"] == []
    assert (
        session.scalar(
            select(ProjectMember.role).where(ProjectMember.user_id == user.id)
        )
        == "manager"
    )
