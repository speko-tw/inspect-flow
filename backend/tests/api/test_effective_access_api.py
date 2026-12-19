"""Admin 有效權限唯讀查詢 API（ADM-R45、ADM-AC46）。"""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app.auth.access import AccessLevel, iter_route_access
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.main import create_app
from app.models import ProjectMember, User
from app.services.users import create_user
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import add_project_member, create_project


def _client_for(user: User, db_session, make_client) -> TestClient:
    _, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _user(db_session, username: str) -> User:
    return create_user(
        db_session,
        username=username,
        email=f"{username}@example.test",
        name_zh=username,
    )


def _admin(db_session) -> User:
    user = create_root_user_with_company(db_session, "ACCESS-702")
    user.username = "admin"
    user.company_id = None
    user.employee_no = None
    user.department = None
    user.location = None
    user.name_en = None
    user.name_zh = None
    user.email = None
    user.is_admin = True
    user.is_system = True
    return user


def _project(db_session):
    return create_project(
        db_session,
        project_code="ACCESS-702",
        name="權限診斷工程",
        client_name="測試業主",
        site_location="測試地點",
    )


def _member(db_session, project, user, role):
    return add_project_member(
        db_session,
        project_id=project.id,
        user_id=user.id,
        role=role,
    )


def _url(user_id: UUID, project_id: UUID) -> str:
    return f"/api/v1/users/{user_id}/effective-access?project_id={project_id}"


def test_effective_access_route_is_admin_only() -> None:
    routes = {
        (item.method, item.path): item.declaration.level
        for item in iter_route_access(create_app())
        if item.declaration is not None
    }
    assert (
        routes[("GET", "/api/v1/users/{user_id}/effective-access")]
        == AccessLevel.ADMIN_REQUIRED
    )


def test_removed_module_and_role_routes_are_gone() -> None:
    paths = {item.path for item in iter_route_access(create_app())}
    for removed in (
        "/api/v1/roles",
        "/api/v1/module-permissions",
        "/api/v1/permission-bundles",
        "/api/v1/users/{user_id}/module-permissions",
        "/api/v1/module-delegate/users",
    ):
        assert not any(path.startswith(removed) for path in paths), removed


def test_participating_projects_is_admin_only_and_lists_single_role(
    db_session, make_client
):
    admin = _admin(db_session)
    target = _user(db_session, "participating-target")
    other = _user(db_session, "participating-other")
    first = _project(db_session)
    second = create_project(
        db_session,
        project_code="ACCESS-703-B",
        name="無角色工程",
        client_name="測試業主",
        site_location="測試地點",
    )
    _member(db_session, first, target, "viewer")
    # 尚未轉換的舊成員沒有角色（#1083）。
    db_session.add(
        ProjectMember(
            project_id=second.id,
            user_id=target.id,
            role=None,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db_session.commit()

    response = _client_for(admin, db_session, make_client).get(
        f"/api/v1/users/{target.id}/participating-projects"
    )
    assert response.status_code == 200
    assert response.json() == {
        "items": [
            {
                "id": str(first.id),
                "project_code": first.project_code,
                "name": first.name,
                "roles": [{"id": "viewer", "name": "專案查閱人員"}],
            },
            {
                "id": str(second.id),
                "project_code": second.project_code,
                "name": second.name,
                "roles": [],
            },
        ]
    }
    for visitor in (other, target):
        assert (
            _client_for(visitor, db_session, make_client)
            .get(f"/api/v1/users/{target.id}/participating-projects")
            .status_code
            == 403
        )


def test_admin_diagnostics_show_role_and_management_grants(
    db_session, make_client
):
    admin = _admin(db_session)
    target = _user(db_session, "access-target")
    manager_target = _user(db_session, "access-manager-target")
    cross = _user(db_session, "access-cross-target")
    cross.can_manage_all_projects = True
    cross.can_manage_templates = True
    project = _project(db_session)
    _member(db_session, project, target, "viewer")
    _member(db_session, project, manager_target, "manager")
    db_session.commit()
    client = _client_for(admin, db_session, make_client)

    body = client.get(_url(target.id, project.id)).json()
    assert body["user"] == {
        "id": str(target.id),
        "is_active": True,
        "is_admin": False,
    }
    assert body["management_grants"] == []
    assert body["project_role"] == {"id": "viewer", "name": "專案查閱人員"}
    diagnostics = {item["action"]: item for item in body["diagnostics"]}
    assert diagnostics["task_list"]["allowed"] is True
    assert diagnostics["inspect_tasks"] == {
        "action": "inspect_tasks",
        "allowed": False,
        "missing_conditions": ["project_role"],
    }
    assert diagnostics["manage_project_members"]["allowed"] is False
    assert diagnostics["create_project"]["allowed"] is False
    assert diagnostics["manage_template_library"]["allowed"] is False

    manager_body = client.get(_url(manager_target.id, project.id)).json()
    manager_diagnostics = {
        item["action"]: item["allowed"] for item in manager_body["diagnostics"]
    }
    assert manager_diagnostics["manage_project_members"] is True
    assert manager_diagnostics["create_project"] is False

    cross_body = client.get(_url(cross.id, project.id))
    # 管理權持有者不是成員，沒有專案身分可診斷（不帶出內容權限）。
    assert cross_body.status_code == 404
    overview = client.get(f"/api/v1/users/{cross.id}/effective-access").json()
    assert overview["management_grants"] == ["all_projects", "templates"]
    assert "project_role" not in overview
    assert {
        item["action"]: item["allowed"] for item in overview["diagnostics"]
    } == {"create_project": True, "manage_template_library": True}
    # 舊制欄位不再出現。
    for key in ("module_permissions", "project_roles"):
        assert key not in body


def test_effective_access_resource_errors_and_permissions(
    db_session, make_client
):
    admin = _admin(db_session)
    target = _user(db_session, "access-errors-target")
    deleted = _user(db_session, "access-deleted-target")
    deleted.deleted_at = admin.created_at
    deleted.is_active = False
    people = _user(db_session, "access-people")
    people.can_manage_people = True
    project = _project(db_session)
    db_session.commit()
    admin_client = _client_for(admin, db_session, make_client)

    assert (
        admin_client.get(
            f"/api/v1/users/{uuid4()}/effective-access"
        ).status_code
        == 404
    )
    assert admin_client.get(_url(target.id, project.id)).status_code == 404
    assert (
        admin_client.get(
            f"/api/v1/users/{target.id}/effective-access?project_id=bad"
        ).status_code
        == 422
    )
    assert (
        admin_client.get(
            f"/api/v1/users/{deleted.id}/effective-access"
        ).status_code
        == 422
    )
    # 人員管理權不能讀有效權限診斷（僅 Admin）。
    for visitor in (people, target):
        assert (
            _client_for(visitor, db_session, make_client)
            .get(f"/api/v1/users/{target.id}/effective-access")
            .status_code
            == 403
        )
