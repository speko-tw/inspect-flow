"""固定角色授權的集中計算（DOM-R19、DOM-R26、DOM-R59、DOM-R60）。

涵蓋：

- 專案權限只來自該專案成員的唯一固定角色，逐層包含；
- 三項全域管理權與專案角色互不帶出、同一人兼具時各自生效；
- ``role`` 為空的舊資料（#1083 轉換前）不持有任何專案權限；
- 讀取入口不 flush、不寫入。
"""

from contextlib import contextmanager

import pytest
from sqlalchemy import event

from app.models import Project, ProjectMember, User
from app.project_roles import (
    ROLE_ORDER,
    role_at_least,
    role_has_permission,
    role_permission_codes,
)
from app.services.permissions import (
    active_project_manager_ids,
    calculate_effective_access,
    effective_permissions,
    project_member_ids_with_permission,
)
from tests.db.conftest import create_root_user_with_company


def _project(session, creator: User, code: str = "PERM-1") -> Project:
    project = Project(
        name="示範廠機電工程",
        client_name="示範業主",
        site_location="示範工地",
        project_code=code,
        created_by=creator.id,
        updated_by=creator.id,
    )
    session.add(project)
    session.flush()
    return project


def _member(session, creator, project, user, role) -> ProjectMember:
    member = ProjectMember(
        project_id=project.id,
        user_id=user.id,
        role=role,
        created_by=creator.id,
        updated_by=creator.id,
    )
    session.add(member)
    session.flush()
    return member


def test_roles_are_cumulative() -> None:
    previous: frozenset[str] = frozenset()
    for role in ROLE_ORDER:
        codes = role_permission_codes(role.value)
        assert previous <= codes
        previous = codes
    assert role_permission_codes(ROLE_ORDER[0].value)
    assert role_permission_codes(None) == frozenset()
    assert role_permission_codes("custom") == frozenset()


# 手寫的期望表（不從 permission_codes.json 推導）：每個專案權限代碼的
# 最低固定角色。新增代碼時必須在這裡明確釘一個，否則完整性測試失敗。
MINIMUM_ROLE_BY_CODE: dict[str, str] = {
    "project.read": "viewer",
    "project_inspection_item.read": "viewer",
    "project_zone.read": "viewer",
    "inspection_task.read": "viewer",
    "inspection_result.read": "viewer",
    "evidence.read": "viewer",
    "report.read": "viewer",
    "inspection_task.inspect": "inspector",
    "inspection_task.correct": "inspector",
    "evidence.read_history": "inspector",
    "inspection_result.read_history": "inspector",
    "report.read_history": "inspector",
    "project.update": "engineer",
    "project_inspection_item.edit": "engineer",
    "project_zone.manage": "engineer",
    "inspection_task.create": "engineer",
    "inspection_task.manage": "engineer",
    "inspection_task.dispatch": "engineer",
    "inspection_task.assign": "engineer",
    "inspection_task.cancel": "engineer",
    "inspection_task.delete": "engineer",
    "evidence.manage": "engineer",
    "inspection_result.follow_up": "engineer",
    "report.generate": "engineer",
    "template.apply": "engineer",
    "inspection_task.delete_started": "manager",
    "inspection_task.void_completed": "manager",
    "project_member.manage": "manager",
    "report.issue": "manager",
}


def test_every_project_code_has_a_pinned_minimum_role() -> None:
    from app.permission_codes import PERMISSION_DEFINITIONS

    registered = {
        code
        for code, definition in PERMISSION_DEFINITIONS.items()
        if definition.scope == "project"
    }
    assert registered == set(MINIMUM_ROLE_BY_CODE)


@pytest.mark.parametrize(
    ("code", "minimum"), sorted(MINIMUM_ROLE_BY_CODE.items())
)
def test_minimum_role_per_action(code: str, minimum: str) -> None:
    for role in ROLE_ORDER:
        assert role_has_permission(role.value, code) is role_at_least(
            role.value, minimum
        )


def test_effective_access_uses_single_role_per_project(session, operator):
    user = create_root_user_with_company(session, "PERM-U1")
    first = _project(session, operator, "PERM-A")
    second = _project(session, operator, "PERM-B")
    _member(session, operator, first, user, "inspector")
    _member(session, operator, second, user, "manager")
    session.flush()

    in_first = calculate_effective_access(
        session, user_id=user.id, project_id=first.id
    )
    in_second = calculate_effective_access(
        session, user_id=user.id, project_id=second.id
    )
    assert in_first.project_role == "inspector"
    assert "inspection_task.inspect" in in_first.project_permissions
    assert "project_member.manage" not in in_first.project_permissions
    assert in_second.project_role == "manager"
    assert "project_member.manage" in in_second.project_permissions
    # 沒指定專案時不回單一專案的權限，但保留各專案角色。
    overview = calculate_effective_access(session, user_id=user.id)
    assert overview.project_permissions == frozenset()
    assert overview.project_roles == {
        first.id: "inspector",
        second.id: "manager",
    }
    assert effective_permissions(
        session, user_id=user.id, project_id=first.id
    ) == role_permission_codes("inspector")


def test_non_member_and_legacy_member_have_no_project_permissions(
    session, operator
):
    stranger = create_root_user_with_company(session, "PERM-U2")
    legacy = create_root_user_with_company(session, "PERM-U3")
    project = _project(session, operator)
    _member(session, operator, project, legacy, None)

    outsider = calculate_effective_access(
        session, user_id=stranger.id, project_id=project.id
    )
    assert outsider.project_permissions == frozenset()
    assert outsider.project_memberships == frozenset()
    converted_later = calculate_effective_access(
        session, user_id=legacy.id, project_id=project.id
    )
    assert converted_later.project_permissions == frozenset()
    assert project.id in converted_later.project_memberships


def test_management_rights_do_not_grant_project_content(session, operator):
    manager = create_root_user_with_company(session, "PERM-U4")
    manager.can_manage_people = True
    manager.can_manage_all_projects = True
    manager.can_manage_templates = True
    project = _project(session, operator)
    session.flush()

    access = calculate_effective_access(
        session, user_id=manager.id, project_id=project.id
    )
    assert access.has_people_management
    assert access.has_all_projects_management
    assert access.has_template_management
    assert access.project_permissions == frozenset()
    assert access.project_memberships == frozenset()


def test_management_rights_and_project_role_are_a_union(session, operator):
    user = create_root_user_with_company(session, "PERM-U5")
    user.can_manage_all_projects = True
    project = _project(session, operator)
    _member(session, operator, project, user, "engineer")
    session.flush()

    access = calculate_effective_access(
        session, user_id=user.id, project_id=project.id
    )
    assert access.has_all_projects_management
    assert "project.update" in access.project_permissions
    assert not access.has_people_management
    assert not access.has_template_management


def test_unknown_user_has_no_access(session):
    import uuid

    access = calculate_effective_access(session, user_id=uuid.uuid4())
    assert access.is_active is False
    assert access.is_admin is False
    assert not access.has_all_projects_management


def test_candidate_and_manager_queries_follow_fixed_roles(session, operator):
    project = _project(session, operator)
    viewer = create_root_user_with_company(session, "PERM-V")
    inspector = create_root_user_with_company(session, "PERM-I")
    engineer = create_root_user_with_company(session, "PERM-E")
    manager = create_root_user_with_company(session, "PERM-M")
    disabled_manager = create_root_user_with_company(session, "PERM-D")
    disabled_manager.is_active = False
    for user, role in (
        (viewer, "viewer"),
        (inspector, "inspector"),
        (engineer, "engineer"),
        (manager, "manager"),
        (disabled_manager, "manager"),
    ):
        _member(session, operator, project, user, role)
    session.flush()

    candidates = project_member_ids_with_permission(
        session,
        project_id=project.id,
        permission_code="inspection_task.inspect",
        active_only=True,
    )
    assert candidates == {inspector.id, engineer.id, manager.id}
    managers = active_project_manager_ids(session, project_id=project.id)
    assert managers == {manager.id}


class TestReadOnly:
    @contextmanager
    def _no_writes(self, session):
        statements: list[str] = []

        def record(conn, cursor, statement, *_):
            statements.append(statement)

        bind = session.get_bind()
        event.listen(bind, "before_cursor_execute", record)
        try:
            yield statements
        finally:
            event.remove(bind, "before_cursor_execute", record)

    def test_calculation_neither_flushes_nor_writes(self, session, operator):
        user = create_root_user_with_company(session, "PERM-RO")
        project = _project(session, operator)
        _member(session, operator, project, user, "viewer")
        session.commit()
        with self._no_writes(session) as statements:
            calculate_effective_access(
                session, user_id=user.id, project_id=project.id
            )
        # 先確認真的有讀取（否則空清單會讓下面的 all() 空轉通過）。
        assert any(
            statement.lstrip().upper().startswith("SELECT")
            for statement in statements
        )
        assert all(
            not statement.lstrip()
            .upper()
            .startswith(("INSERT", "UPDATE", "DELETE"))
            for statement in statements
        )
        assert not session.dirty


class TestNoAutoflushOnRead:
    """讀取入口不得把呼叫端尚未 flush 的變更寫出去：呼叫端手上可能有
    進行中的角色或管理權修改，唯讀的授權計算與成員查詢不能替它 flush。
    """

    def test_pending_edits_are_not_autoflushed(self, session, operator):
        project = _project(session, operator, "PERM-NOFLUSH")
        user = create_root_user_with_company(session, "PERM-NF")
        member = _member(session, operator, project, user, "viewer")
        session.commit()
        # 先取好識別碼：commit 後讀屬性會重新載入，那是測試自己的 flush。
        user_id, project_id = user.id, project.id
        statements: list[str] = []

        def record(conn, cursor, statement, *_):
            statements.append(statement)

        # 有尚未 flush 的變更：這正是要測的狀態。
        member.role = "engineer"
        user.can_manage_templates = True
        assert member in session.dirty and user in session.dirty
        bind = session.get_bind()
        event.listen(bind, "before_cursor_execute", record)
        try:
            calculate_effective_access(
                session, user_id=user_id, project_id=project_id
            )
            project_member_ids_with_permission(
                session,
                project_id=project_id,
                permission_code="inspection_task.inspect",
                active_only=True,
            )
            active_project_manager_ids(session, project_id=project_id)
        finally:
            event.remove(bind, "before_cursor_execute", record)
        assert statements, "讀取入口應該有查詢"
        assert [
            statement
            for statement in statements
            if statement.lstrip()
            .upper()
            .startswith(("INSERT", "UPDATE", "DELETE"))
        ] == []
        assert member in session.dirty and user in session.dirty


@pytest.mark.parametrize(
    "code",
    [
        "inspection_task.delete_draft",
        "inspection_plan.read",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.archive",
        "inspection_plan.unarchive",
    ],
)
def test_sht_ac44_retired_codes_are_not_registered_or_granted(code):
    """SHT-AC44：撤回碼不能透過任何固定角色或登記表繼續使用。"""
    from app.permission_codes import (
        PERMISSION_DEFINITIONS,
        is_permission_code_registered,
        permission_code_min_role,
    )

    assert code not in PERMISSION_DEFINITIONS
    assert not is_permission_code_registered(code)
    assert permission_code_min_role(code) is None
    for role in ROLE_ORDER:
        assert not role_has_permission(role.value, code)
        assert code not in role_permission_codes(role.value)


def test_sht_ac44_office_classification_matches_the_current_registry():
    """SHT-R44：新增碼提供內業入口，撤回碼不得殘留於入口摘要。"""
    from app.permission_codes import PERMISSION_DEFINITIONS
    from app.services.access_summary import OFFICE_PERMISSION_CODES
    from tests.permission_conversion_fixtures import (
        RETIRED_SHEET_PERMISSION_CODES,
        SHEET_ACTION_MINIMUM_ROLES,
    )

    assert set(SHEET_ACTION_MINIMUM_ROLES) <= OFFICE_PERMISSION_CODES
    assert OFFICE_PERMISSION_CODES <= set(PERMISSION_DEFINITIONS)
    assert not RETIRED_SHEET_PERMISSION_CODES & OFFICE_PERMISSION_CODES
