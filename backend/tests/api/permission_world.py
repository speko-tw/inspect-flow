"""固定角色與管理權的共用測試世界（#1071、#1075）。

一個專案 ``project``（另有沒有經理的 ``orphan`` 專案）、四個固定角色
成員各一位、一位不是成員的陌生人、三種管理權各一位純管理權持有者、
一位 Admin，以及兩位「管理權加專案角色」的人。每個人都有自己的
``TestClient``，測試只需要挑人打 API。
"""

from collections.abc import Callable
from dataclasses import dataclass, field

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import Project, User
from app.services.users import create_user
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import add_project_member, create_project


@dataclass
class PermissionWorld:
    db: Session
    make_client: Callable[[], TestClient]
    project: Project
    orphan: Project
    other_project: Project
    users: dict[str, User] = field(default_factory=dict)
    clients: dict[str, TestClient] = field(default_factory=dict)

    def client(self, name: str) -> TestClient:
        return self.clients[name]

    def user(self, name: str) -> User:
        return self.users[name]


_PEOPLE = (
    # 專案內的四個固定角色。
    ("viewer", "viewer"),
    ("inspector", "inspector"),
    ("engineer", "engineer"),
    ("manager", "manager"),
    ("manager2", "manager"),
)
_MANAGEMENT = {
    "people_mgr": "can_manage_people",
    "all_projects_mgr": "can_manage_all_projects",
    "template_mgr": "can_manage_templates",
}


def build_permission_world(db: Session, make_client) -> PermissionWorld:
    admin = create_root_user_with_company(db, "PW-ADMIN")
    admin.is_admin = True
    admin.is_system = True
    admin.username = "admin"
    admin.company_id = None
    admin.employee_no = None
    admin.department = None
    admin.location = None
    admin.name_en = None
    admin.name_zh = None
    admin.email = None
    db.flush()

    def person(name: str) -> User:
        return create_user(
            db,
            username=name,
            email=f"{name}@demo.example",
            name_zh=f"示範{name}",
        )

    project = create_project(
        db,
        project_code="PW-1",
        name="權限示範工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    orphan = create_project(
        db,
        project_code="PW-ORPHAN",
        name="無經理工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    other_project = create_project(
        db,
        project_code="PW-OTHER",
        name="另一示範工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    world = PermissionWorld(
        db=db,
        make_client=make_client,
        project=project,
        orphan=orphan,
        other_project=other_project,
    )
    world.users["admin"] = admin
    for name, role in _PEOPLE:
        user = person(name)
        world.users[name] = user
        add_project_member(
            db, project_id=project.id, user_id=user.id, role=role
        )
    world.users["stranger"] = person("stranger")
    for name, column in _MANAGEMENT.items():
        user = person(name)
        setattr(user, column, True)
        world.users[name] = user
    # 管理權加專案角色：兩者各自生效、取聯集（#1071）。
    both = person("cross_and_manager")
    both.can_manage_all_projects = True
    add_project_member(
        db, project_id=project.id, user_id=both.id, role="manager"
    )
    world.users["cross_and_manager"] = both
    world.users["target"] = person("target")
    templates_and_viewer = person("template_and_viewer")
    templates_and_viewer.can_manage_templates = True
    add_project_member(
        db,
        project_id=project.id,
        user_id=templates_and_viewer.id,
        role="viewer",
    )
    world.users["template_and_viewer"] = templates_and_viewer
    db.commit()
    for name, user in world.users.items():
        _, token = create_session(db, user)
        db.commit()
        client = make_client()
        client.cookies.set(SESSION_COOKIE_NAME, token)
        world.clients[name] = client
    return world
