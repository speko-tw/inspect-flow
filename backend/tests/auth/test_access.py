"""Tests for AUT-R18~AUT-R23's access-level dependencies
(``app/auth/access.py``) under the fixed-role model (#1075).

Every scenario below is built with plain demo values (``DEMO``-style
company/project codes, throwaway employee numbers) -- none of it
names a real organization.

The probe application mounts one test-only route per access level,
each counting how many times its handler actually ran, so a rejected
request (401/403) can be proven never to reach it.
"""

import uuid

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.auth.access import (
    require_admin,
    require_all_projects_management,
    require_all_projects_management_or_any_project_permission,
    require_any_project_member_or_template_management,
    require_login_access,
    require_named_project_permission,
    require_people_management,
    require_project_permission,
    require_project_permission_or_all_projects_management,
    require_self_or_admin,
    require_template_management,
)
from app.auth.passwords import hash_password
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.main import create_app
from app.models import Project, ProjectMember, User, UserPassword
from tests.auth.conftest import DEFAULT_TEST_PASSWORD, make_local_user
from tests.db.conftest import create_root_user_with_company, make_system_admin

PASSWORD = DEFAULT_TEST_PASSWORD
_ANY_UUID = str(uuid.uuid4())

# 路由名稱 -> (路徑樣板, 依賴)；專案路徑帶 {project_id}。
_PROJECT_ROUTES = {
    "viewer": "project.read",
    "inspector": "inspection_task.inspect",
    "engineer": "project.update",
    "manager": "project_member.manage",
}


def _make_project(session: Session, creator: User, code: str) -> Project:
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


def _add_member(
    session: Session,
    creator: User,
    project: Project,
    user: User,
    role: str | None,
) -> ProjectMember:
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


def _login(client: TestClient, user: User) -> str:
    response = client.post(
        "/api/v1/auth/login",
        json={"login": user.email, "password": PASSWORD},
    )
    assert response.status_code == 200
    return response.cookies[SESSION_COOKIE_NAME]


@pytest.fixture
def probe() -> tuple[FastAPI, dict[str, int]]:
    calls: dict[str, int] = {}
    app = create_app()
    router = APIRouter()

    def register(name: str, path: str, dependency) -> None:
        calls[name] = 0

        def handler(
            user: User = Depends(dependency, scope="function"),  # noqa
        ) -> dict[str, str]:
            calls[name] += 1
            return {"user_id": str(user.id)}

        router.add_api_route(path, handler, methods=["GET"])

    register("login", "/api/v1/test/needs-login", require_login_access)
    register("admin", "/api/v1/test/needs-admin", require_admin)
    register("people", "/api/v1/test/needs-people", require_people_management)
    register(
        "all_projects",
        "/api/v1/test/needs-all-projects",
        require_all_projects_management,
    )
    register(
        "templates",
        "/api/v1/test/needs-templates",
        require_template_management,
    )
    register(
        "template_read",
        "/api/v1/test/template-read",
        require_any_project_member_or_template_management,
    )
    register(
        "dashboard",
        "/api/v1/test/dashboard",
        require_all_projects_management_or_any_project_permission(
            "inspection_task.read"
        ),
    )
    register(
        "self_or_admin",
        "/api/v1/test/self-or-admin/{user_id}",
        require_self_or_admin(),
    )
    for name, code in _PROJECT_ROUTES.items():
        register(
            f"role_{name}",
            f"/api/v1/test/role-{name}/{{project_id}}",
            require_project_permission(code),
        )
    register(
        "lifecycle",
        "/api/v1/test/lifecycle/{project_id}",
        require_project_permission_or_all_projects_management(
            "project_member.manage"
        ),
    )
    # 核發／作廢報告（report.issue）：具名帳號才行（負責人裁定 8）。
    register(
        "named_issue",
        "/api/v1/test/named-issue/{project_id}",
        require_named_project_permission("report.issue"),
    )
    app.include_router(router)
    return app, calls


@pytest.fixture
def probe_client(probe) -> tuple[TestClient, dict[str, int]]:
    app, calls = probe
    return TestClient(app, base_url="https://testserver"), calls


def _client_for(probe_client, db_session, user: User) -> TestClient:
    client, _ = probe_client
    client.cookies.set(SESSION_COOKIE_NAME, _login(client, user))
    return client


# -- AUT-AC17 --------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/test/needs-login",
        "/api/v1/test/needs-admin",
        "/api/v1/test/needs-people",
        "/api/v1/test/needs-all-projects",
        "/api/v1/test/needs-templates",
        "/api/v1/test/template-read",
        "/api/v1/test/dashboard",
        f"/api/v1/test/role-viewer/{_ANY_UUID}",
        f"/api/v1/test/lifecycle/{_ANY_UUID}",
        f"/api/v1/test/self-or-admin/{_ANY_UUID}",
    ],
)
def test_aut_ac17_no_cookie_is_rejected_before_the_handler_runs(
    probe_client, path: str
) -> None:
    client, calls = probe_client
    response = client.get(path)
    assert response.status_code == 401
    assert (
        response.json()["error"]["code"]
        == ErrorCode.AUTH_NOT_AUTHENTICATED.value
    )
    assert sum(calls.values()) == 0


# -- AUT-AC18：固定角色逐層包含 -----------------------------------------


_ROLE_ORDER = ["viewer", "inspector", "engineer", "manager"]


@pytest.mark.parametrize("member_role", _ROLE_ORDER)
def test_aut_ac18_each_role_passes_its_level_and_below(
    db_session: Session, probe_client, member_role: str
) -> None:
    admin = create_root_user_with_company(db_session, "AC18-ADMIN")
    user = make_local_user(db_session, f"AC18-{member_role}")
    project = _make_project(db_session, admin, f"PRJ-{member_role}")
    _add_member(db_session, admin, project, user, member_role)
    db_session.commit()
    client = _client_for(probe_client, db_session, user)
    _, calls = probe_client

    for route_role in _ROLE_ORDER:
        response = client.get(f"/api/v1/test/role-{route_role}/{project.id}")
        expected = _ROLE_ORDER.index(member_role) >= _ROLE_ORDER.index(
            route_role
        )
        assert (response.status_code == 200) is expected, (
            member_role,
            route_role,
        )
        if not expected:
            assert response.status_code == 403
            assert (
                response.json()["error"]["code"]
                == ErrorCode.PERMISSION_DENIED.value
            )
    assert calls["role_viewer"] == 1


def test_aut_ac18_role_is_per_project_and_non_member_is_denied(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "AC18B-ADMIN")
    user = make_local_user(db_session, "AC18B-U")
    project_p = _make_project(db_session, admin, "PRJ-P")
    project_q = _make_project(db_session, admin, "PRJ-Q")
    _add_member(db_session, admin, project_p, user, "manager")
    _add_member(db_session, admin, project_q, user, "viewer")
    db_session.commit()
    client = _client_for(probe_client, db_session, user)

    assert (
        client.get(f"/api/v1/test/role-manager/{project_p.id}").status_code
        == 200
    )
    assert (
        client.get(f"/api/v1/test/role-manager/{project_q.id}").status_code
        == 403
    )
    assert (
        client.get(f"/api/v1/test/role-viewer/{uuid.uuid4()}").status_code
        == 403
    )


def test_legacy_member_without_role_is_denied_everywhere(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "LEGACY-ADMIN")
    user = make_local_user(db_session, "LEGACY-U")
    project = _make_project(db_session, admin, "PRJ-LEGACY")
    _add_member(db_session, admin, project, user, None)
    db_session.commit()
    client = _client_for(probe_client, db_session, user)
    assert (
        client.get(f"/api/v1/test/role-viewer/{project.id}").status_code == 403
    )


def test_aut_ac19_role_change_is_effective_on_the_next_request(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "AC19-ADMIN")
    user = make_local_user(db_session, "AC19-U")
    project = _make_project(db_session, admin, "PRJ-AC19")
    member = _add_member(db_session, admin, project, user, "viewer")
    db_session.commit()
    client = _client_for(probe_client, db_session, user)
    path = f"/api/v1/test/role-engineer/{project.id}"
    assert client.get(path).status_code == 403
    member.role = "engineer"
    db_session.commit()
    assert client.get(path).status_code == 200
    db_session.delete(member)
    db_session.commit()
    assert client.get(path).status_code == 403


def test_aut_r19_admin_passes_roles_but_invalid_project_id_is_422(
    db_session: Session, probe_client
) -> None:
    admin = make_local_user(db_session, "R19-ADMIN")
    admin.is_admin = True
    db_session.commit()
    client = _client_for(probe_client, db_session, admin)
    assert (
        client.get(f"/api/v1/test/role-manager/{uuid.uuid4()}").status_code
        == 200
    )
    assert (
        client.get("/api/v1/test/role-manager/not-a-uuid").status_code == 422
    )


# -- 管理權：三種獨立、與專案角色互不帶出 ---------------------------------


@pytest.mark.parametrize(
    ("right", "path"),
    [
        ("can_manage_people", "/api/v1/test/needs-people"),
        ("can_manage_all_projects", "/api/v1/test/needs-all-projects"),
        ("can_manage_templates", "/api/v1/test/needs-templates"),
    ],
)
def test_each_management_right_unlocks_only_its_own_route(
    db_session: Session, probe_client, right: str, path: str
) -> None:
    holder = make_local_user(db_session, "RT-" + right[11:14])
    setattr(holder, right, True)
    db_session.commit()
    client = _client_for(probe_client, db_session, holder)
    all_paths = {
        "/api/v1/test/needs-people",
        "/api/v1/test/needs-all-projects",
        "/api/v1/test/needs-templates",
    }
    assert client.get(path).status_code == 200
    for other in all_paths - {path}:
        assert client.get(other).status_code == 403, other
    assert client.get("/api/v1/test/needs-admin").status_code == 403


def test_management_rights_do_not_grant_project_role_routes(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "MGMT-ADMIN")
    holder = make_local_user(db_session, "MGMT-U")
    holder.can_manage_people = True
    holder.can_manage_all_projects = True
    holder.can_manage_templates = True
    project = _make_project(db_session, admin, "PRJ-MGMT")
    db_session.commit()
    client = _client_for(probe_client, db_session, holder)
    for role in _ROLE_ORDER:
        assert (
            client.get(f"/api/v1/test/role-{role}/{project.id}").status_code
            == 403
        )


def test_template_read_needs_membership_or_template_management(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "TPLR-ADMIN")
    member = make_local_user(db_session, "TPLR-M")
    template_manager = make_local_user(db_session, "TPLR-T")
    template_manager.can_manage_templates = True
    people_only = make_local_user(db_session, "TPLR-P")
    people_only.can_manage_people = True
    all_projects_only = make_local_user(db_session, "TPLR-A")
    all_projects_only.can_manage_all_projects = True
    project = _make_project(db_session, admin, "PRJ-TPLR")
    _add_member(db_session, admin, project, member, "viewer")
    db_session.commit()
    path = "/api/v1/test/template-read"
    for user, expected in (
        (member, 200),
        (template_manager, 200),
        (people_only, 403),
        (all_projects_only, 403),
    ):
        client, _ = probe_client
        client.cookies.clear()
        client = _client_for(probe_client, db_session, user)
        assert client.get(path).status_code == expected, user.username


def test_dashboard_entry_is_management_or_any_progress_role(
    db_session: Session, probe_client
) -> None:
    admin = create_root_user_with_company(db_session, "DASH-ADMIN")
    manager = make_local_user(db_session, "DASH-M")
    manager.can_manage_all_projects = True
    member = make_local_user(db_session, "DASH-V")
    stranger = make_local_user(db_session, "DASH-S")
    project = _make_project(db_session, admin, "PRJ-DASH")
    _add_member(db_session, admin, project, member, "viewer")
    db_session.commit()
    for user, expected in ((manager, 200), (member, 200), (stranger, 403)):
        client, _ = probe_client
        client.cookies.clear()
        client = _client_for(probe_client, db_session, user)
        assert client.get("/api/v1/test/dashboard").status_code == expected


# -- 兩條路徑任一成立（結案封存／恢復專案的授權形狀，DOM-R94） ------------


def test_either_path_guard_allows_role_or_all_projects_management_or_admin(
    db_session: Session, probe_client
) -> None:
    admin_user = make_local_user(db_session, "UNION-ADMIN")
    admin_user.is_admin = True
    owner = create_root_user_with_company(db_session, "UNION-OWNER")
    manager = make_local_user(db_session, "UNION-M")
    cross = make_local_user(db_session, "UNION-C")
    cross.can_manage_all_projects = True
    engineer = make_local_user(db_session, "UNION-E")
    people = make_local_user(db_session, "UNION-P")
    people.can_manage_people = True
    templates = make_local_user(db_session, "UNION-T")
    templates.can_manage_templates = True
    both = make_local_user(db_session, "UNION-B")
    both.can_manage_all_projects = True
    project = _make_project(db_session, owner, "PRJ-UNION")
    _add_member(db_session, owner, project, manager, "manager")
    _add_member(db_session, owner, project, engineer, "engineer")
    _add_member(db_session, owner, project, both, "viewer")
    db_session.commit()
    path = f"/api/v1/test/lifecycle/{project.id}"
    for user, expected in (
        (admin_user, 200),
        (manager, 200),
        (cross, 200),
        (both, 200),
        (engineer, 403),
        (people, 403),
        (templates, 403),
    ):
        client, _ = probe_client
        client.cookies.clear()
        client = _client_for(probe_client, db_session, user)
        assert client.get(path).status_code == expected, user.username


# -- AUT-AC20 / AC21 -------------------------------------------------


def test_aut_ac20_admin_required(db_session: Session, probe_client) -> None:
    admin = make_local_user(db_session, "AC20-ADMIN")
    admin.is_admin = True
    plain = make_local_user(db_session, "AC20-U")
    db_session.commit()
    client = _client_for(probe_client, db_session, plain)
    assert client.get("/api/v1/test/needs-admin").status_code == 403
    client.cookies.clear()
    client = _client_for(probe_client, db_session, admin)
    assert client.get("/api/v1/test/needs-admin").status_code == 200


def test_aut_ac21_self_or_admin(db_session: Session, probe_client) -> None:
    user = make_local_user(db_session, "AC21-U")
    other = make_local_user(db_session, "AC21-O")
    admin = make_local_user(db_session, "AC21-A")
    admin.is_admin = True
    db_session.commit()
    client = _client_for(probe_client, db_session, user)
    assert (
        client.get(f"/api/v1/test/self-or-admin/{user.id}").status_code == 200
    )
    assert (
        client.get(f"/api/v1/test/self-or-admin/{other.id}").status_code == 403
    )
    assert (
        client.get("/api/v1/test/self-or-admin/not-a-uuid").status_code == 403
    )
    client.cookies.clear()
    client = _client_for(probe_client, db_session, admin)
    assert (
        client.get(f"/api/v1/test/self-or-admin/{other.id}").status_code == 200
    )
    assert (
        client.get("/api/v1/test/self-or-admin/not-a-uuid").status_code == 403
    )


# -- AUT-AC43 --------------------------------------------------------


def test_aut_ac43_temporary_password_blocks_every_access_level(
    db_session: Session, probe_client
) -> None:
    client, calls = probe_client
    account = create_root_user_with_company(db_session, "E9430")
    account.is_admin = True
    db_session.add(
        UserPassword(
            user_id=account.id,
            password_hash=hash_password(PASSWORD),
            must_change_password=True,
            created_by=account.id,
            updated_by=account.id,
        )
    )
    db_session.commit()
    project = _make_project(db_session, account, "PRJ-AC43")
    _add_member(db_session, account, project, account, "manager")
    db_session.commit()

    login_response = client.post(
        "/api/v1/auth/login",
        json={"login": account.email, "password": PASSWORD},
    )
    assert login_response.status_code == 200
    assert login_response.json()["must_change_password"] is True
    cookies = {
        SESSION_COOKIE_NAME: login_response.cookies[SESSION_COOKIE_NAME]
    }

    paths = [
        "/api/v1/test/needs-login",
        "/api/v1/test/needs-admin",
        "/api/v1/test/needs-people",
        "/api/v1/test/needs-all-projects",
        "/api/v1/test/needs-templates",
        f"/api/v1/test/role-viewer/{project.id}",
        f"/api/v1/test/lifecycle/{project.id}",
        f"/api/v1/test/self-or-admin/{account.id}",
    ]
    for path in paths:
        response = client.get(path, cookies=cookies)
        assert response.status_code == 403, path
        assert (
            response.json()["error"]["code"]
            == ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED.value
        ), path
    assert sum(calls.values()) == 0

    db_session.expire_all()
    stored = db_session.query(UserPassword).filter_by(user_id=account.id).one()
    stored.must_change_password = False
    db_session.commit()
    for path in paths:
        assert client.get(path, cookies=cookies).status_code == 200, path


# -- AUT-AC44：Admin 例外、查閱人員不能做較高動作 -----------------------


def test_aut_ac44_admin_bypasses_every_role_level(
    db_session: Session, probe_client
) -> None:
    admin = make_local_user(db_session, "AC44-ADMIN")
    admin.is_admin = True
    owner = create_root_user_with_company(db_session, "AC44-OWNER")
    project = _make_project(db_session, owner, "PRJ-AC44")
    db_session.commit()
    client = _client_for(probe_client, db_session, admin)
    for role in _ROLE_ORDER:
        assert (
            client.get(f"/api/v1/test/role-{role}/{project.id}").status_code
            == 200
        )


def test_aut_ac44_viewer_is_denied_every_higher_level(
    db_session: Session, probe_client
) -> None:
    owner = create_root_user_with_company(db_session, "AC44B-OWNER")
    viewer = make_local_user(db_session, "AC44B-V")
    project = _make_project(db_session, owner, "PRJ-AC44B")
    _add_member(db_session, owner, project, viewer, "viewer")
    db_session.commit()
    client = _client_for(probe_client, db_session, viewer)
    for role in _ROLE_ORDER[1:]:
        assert (
            client.get(f"/api/v1/test/role-{role}/{project.id}").status_code
            == 403
        )


def test_builtin_admin_cannot_issue_or_void_reports_but_named_accounts_can(
    db_session: Session, probe_client
) -> None:
    """負責人裁定 8：內建 admin 不得核發、作廢報告；具名 Admin 與該專案
    經理可以，專案工程師仍是 403。
    """
    builtin = create_root_user_with_company(db_session, "NAMED-BUILTIN")
    make_system_admin(builtin)
    named_admin = make_local_user(db_session, "NAMED-ADM")
    named_admin.is_admin = True
    manager = make_local_user(db_session, "NAMED-MGR")
    engineer = make_local_user(db_session, "NAMED-ENG")
    project = _make_project(db_session, named_admin, "PRJ-NAMED")
    _add_member(db_session, named_admin, project, manager, "manager")
    _add_member(db_session, named_admin, project, engineer, "engineer")
    db_session.commit()
    path = f"/api/v1/test/named-issue/{project.id}"

    client, _ = probe_client
    _, token = create_session(db_session, builtin)
    db_session.commit()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    denied = client.get(path)
    assert denied.status_code == 403
    error = denied.json()["error"]
    assert error["code"] == "report.builtin_admin_not_allowed"
    assert error["details"] == [
        "請用你本人的帳號操作；需要系統管理員權限請建立具名管理員帳號"
    ]
    assert (
        _client_for(probe_client, db_session, named_admin)
        .get(path)
        .status_code
        == 200
    )
    assert (
        _client_for(probe_client, db_session, manager).get(path).status_code
        == 200
    )
    engineer_denied = _client_for(probe_client, db_session, engineer).get(path)
    assert engineer_denied.status_code == 403
    assert engineer_denied.json()["error"]["code"] == "permission.denied"
