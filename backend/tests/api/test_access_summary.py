"""Issue #480 / #1075: ``/auth/me`` and ``/auth/login`` carry an
office/field access summary built from the fixed project roles and the
three management rights, so the frontend never guesses the landing page.
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import User
from app.services.access_summary import (
    FIELD_PERMISSION_CODES,
    OFFICE_PERMISSION_CODES,
    UNCLASSIFIED_PERMISSION_CODES,
)
from app.services.users import create_user
from tests.api.query_count import select_count
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import add_project_member, create_project

ME = "/api/v1/auth/me"
ME_PROJECTS = "/api/v1/me/projects"


def _client_for(db_session: Session, make_client, user: User) -> TestClient:
    _session, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _access(body: dict) -> tuple[bool, bool, bool]:
    return (
        body["has_office_access"],
        body["has_field_access"],
        body["has_template_access"],
    )


@pytest.fixture
def world(db_session: Session, make_client):
    root = create_root_user_with_company(db_session, "ROOT480")
    root.username = "admin"
    root.is_system = True
    root.is_admin = True
    root.company_id = None
    root.employee_no = None
    root.department = None
    root.location = None
    root.name_en = None
    root.name_zh = None
    root.email = None
    db_session.flush()

    def person(name: str) -> User:
        return create_user(
            db_session,
            username=name,
            email=f"{name}@demo.example",
            name_zh=name,
        )

    project_a = create_project(
        db_session,
        project_code="DEMO-480-A",
        name="示範工程甲",
        client_name="示範業主",
        site_location="示範工地甲",
    )
    project_b = create_project(
        db_session,
        project_code="DEMO-480-B",
        name="示範工程乙",
        client_name="示範業主",
        site_location="示範工地乙",
    )
    people = {
        name: person(name)
        for name in (
            "viewer",
            "inspector",
            "engineer",
            "manager",
            "split",
            "nobody",
            "people",
            "allprojects",
            "templates",
            "everything",
        )
    }
    people["people"].can_manage_people = True
    people["allprojects"].can_manage_all_projects = True
    people["templates"].can_manage_templates = True
    for user in (people["everything"],):
        user.can_manage_people = True
        user.can_manage_all_projects = True
        user.can_manage_templates = True
    for name in ("viewer", "inspector", "engineer", "manager"):
        add_project_member(
            db_session,
            project_id=project_a.id,
            user_id=people[name].id,
            role=name,
        )
    # 同一人在兩個專案各有不同的單一角色。
    add_project_member(
        db_session,
        project_id=project_a.id,
        user_id=people["split"].id,
        role="manager",
    )
    add_project_member(
        db_session,
        project_id=project_b.id,
        user_id=people["split"].id,
        role="viewer",
    )
    db_session.commit()

    def client(user: User) -> TestClient:
        return _client_for(db_session, make_client, user)

    clients = {name: client(user) for name, user in people.items()}
    clients["admin"] = client(root)
    return {
        **clients,
        "project_a": project_a,
        "project_b": project_b,
        "make_client": make_client,
        "db": db_session,
        "users": people,
    }


def test_permission_classification_covers_project_codes_once() -> None:
    from app.permission_codes import PermissionCode

    registered = {code.value for code in PermissionCode}
    read_codes = {
        code
        for code in registered
        if code
        not in OFFICE_PERMISSION_CODES
        | FIELD_PERMISSION_CODES
        | UNCLASSIFIED_PERMISSION_CODES
    }
    # 唯讀與歷史讀取碼不算內業或現場權限。
    assert all(
        code.endswith((".read", ".read_history", ".apply"))
        for code in read_codes
    ), read_codes
    assert OFFICE_PERMISSION_CODES.isdisjoint(FIELD_PERMISSION_CODES)
    assert FIELD_PERMISSION_CODES == {"inspection_task.inspect"}


@pytest.mark.parametrize(
    ("who", "expected"),
    [
        ("admin", (True, True, True)),
        ("viewer", (False, False, False)),
        ("inspector", (False, True, False)),
        ("engineer", (True, True, False)),
        ("manager", (True, True, False)),
        ("split", (True, True, False)),
        ("nobody", (False, False, False)),
        # 管理權不帶出任何專案內容入口（DOM-R60）。
        ("people", (False, False, False)),
        ("allprojects", (False, False, False)),
        ("templates", (False, False, True)),
        ("everything", (False, False, True)),
    ],
)
def test_me_reports_access_summary(world, who, expected) -> None:
    resp = world[who].get(ME)

    assert resp.status_code == 200
    assert _access(resp.json()) == expected


@pytest.mark.parametrize(
    ("who", "roles"),
    [
        ("viewer", ["viewer"]),
        ("inspector", ["inspector"]),
        ("engineer", ["engineer"]),
        ("manager", ["manager"]),
        ("split", ["manager", "viewer"]),
        ("nobody", []),
        ("allprojects", []),
    ],
)
def test_me_reports_project_roles_highest_first(world, who, roles) -> None:
    body = world[who].get(ME).json()
    assert body["project_roles"] == roles


@pytest.mark.parametrize(
    ("who", "expected"),
    [
        ("admin", True),
        ("viewer", False),
        ("inspector", True),
        ("engineer", True),
        ("manager", True),
        ("everything", False),
        ("nobody", False),
    ],
)
def test_me_reports_task_inspection_capability(
    world, who: str, expected: bool
) -> None:
    response = world[who].get(ME)

    assert response.status_code == 200
    assert response.json()["can_inspect_tasks"] is expected


def test_me_removed_legacy_fields(world) -> None:
    body = world["admin"].get(ME).json()
    for key in (
        "module_permissions",
        "delegated_modules",
        "is_external_collaborator",
        "can_manage_project_planning_or_members",
    ):
        assert key not in body


def test_me_reports_project_creation_and_project_access(world) -> None:
    admin = world["admin"].get(ME).json()
    assert admin["can_create_project"] is True
    assert admin["has_project_access"] is True

    viewer = world["viewer"].get(ME).json()
    assert viewer["has_project_access"] is True
    assert viewer["can_create_project"] is False

    cross = world["allprojects"].get(ME).json()
    assert cross["can_create_project"] is True
    assert cross["has_project_access"] is False
    assert cross["management_rights"] == {
        "people": False,
        "all_projects": True,
        "templates": False,
    }
    assert cross["management_grants"] == cross["management_rights"]

    people = world["people"].get(ME).json()
    assert people["can_create_project"] is False
    assert people["management_rights"]["people"] is True


def test_access_summary_select_count_is_constant(world) -> None:
    few, _ = select_count(world["engineer"], ME)
    many, _ = select_count(world["split"], ME)

    assert many == few


def test_my_projects_lists_member_projects_with_single_role(world) -> None:
    body = world["split"].get(ME_PROJECTS).json()

    assert {item["project_code"]: item["role_id"] for item in body} == {
        "DEMO-480-A": "manager",
        "DEMO-480-B": "viewer",
    }
    assert {
        item["project_code"]: item["has_office_access"] for item in body
    } == {"DEMO-480-A": True, "DEMO-480-B": False}
    assert {item["role_name"] for item in body} == {
        "專案經理",
        "專案查閱人員",
    }


@pytest.mark.parametrize("who", ["allprojects", "people", "templates"])
def test_management_rights_do_not_widen_my_projects(world, who) -> None:
    assert world[who].get(ME_PROJECTS).json() == []


def test_admin_my_projects_only_lists_own_memberships(world) -> None:
    assert world["admin"].get(ME_PROJECTS).json() == []


def test_permission_views_agree_across_project_endpoints(world):
    project_id = world["project_a"].id
    cases = {
        "admin": (200, 200, 200),
        "viewer": (200, 200, 200),
        "manager": (200, 200, 200),
        "nobody": (403, 403, 403),
        # 管理權持有者不是成員：專案內容一律 403。
        "allprojects": (403, 403, 403),
        "people": (403, 403, 403),
        "templates": (403, 403, 403),
    }
    for who, (
        project_status,
        workflow_status,
        members_status,
    ) in cases.items():
        client = world[who]
        project = client.get(f"/api/v1/projects/{project_id}")
        workflow = client.get(
            f"/api/v1/projects/{project_id}/workflow-summary"
        )
        members = client.get(f"/api/v1/projects/{project_id}/members")
        assert project.status_code == project_status, (who, project.text)
        assert workflow.status_code == workflow_status, (who, workflow.text)
        assert members.status_code == members_status, (who, members.text)
    codes = set(
        world["viewer"]
        .get(f"/api/v1/projects/{project_id}/workflow-summary")
        .json()["viewer_permission_codes"]
    )
    assert "project.read" in codes
    assert "project_member.manage" not in codes
    manager_codes = set(
        world["manager"]
        .get(f"/api/v1/projects/{project_id}/workflow-summary")
        .json()["viewer_permission_codes"]
    )
    assert "project_member.manage" in manager_codes


def test_legacy_member_without_role_can_read_templates_but_not_project(
    world,
) -> None:
    db = world["db"]
    legacy = create_user(
        db,
        username="legacy-member",
        email="legacy-member@demo.example",
        name_zh="尚未轉換",
    )
    from app.models import ProjectMember

    db.add(
        ProjectMember(
            project_id=world["project_a"].id,
            user_id=legacy.id,
            role=None,
            created_by=legacy.id,
            updated_by=legacy.id,
        )
    )
    db.commit()
    client = _client_for(db, world["make_client"], legacy)
    project_id = world["project_a"].id
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 403
    assert client.get(ME_PROJECTS).json() == []
    body = client.get(ME).json()
    assert body["has_project_access"] is False
    assert body["project_roles"] == []
    assert body["can_browse_templates"] is True
    assert client.get("/api/v1/template-categories").status_code == 200
    assert client.get("/api/v1/templates").status_code == 200


def test_responses_match_frontend_contract_fixture(world) -> None:
    """RG-M22: the shapes the frontend tests mock are the real ones."""
    contract = json.loads(
        (
            Path(__file__).parents[3]
            / "frontend/src/auth/fixtures"
            / "current-user-contract.json"
        ).read_text(encoding="utf-8")
    )

    for who in ("admin", "engineer", "inspector", "nobody"):
        assert sorted(world[who].get(ME).json()) == sorted(
            contract["current_user_keys"]
        )
    projects = world["split"].get(ME_PROJECTS).json()
    assert projects
    for item in projects:
        assert sorted(item) == contract["my_project_keys"]


def test_template_capabilities_match_effective_permissions(world) -> None:
    admin = world["admin"].get(ME).json()
    assert admin["can_browse_templates"] is True
    assert admin["can_manage_template_library"] is True
    assert admin["has_template_access"] is True

    manager = world["templates"].get(ME).json()
    assert manager["can_browse_templates"] is True
    assert manager["can_manage_template_library"] is True
    assert manager["has_template_access"] is True

    # 任一專案成員可讀範本庫，但只有工程師以上可套用（TPL-R09）。
    for who, can_apply in (
        ("viewer", False),
        ("inspector", False),
        ("engineer", True),
        ("manager", True),
    ):
        access = world[who].get(ME).json()
        assert access["can_browse_templates"] is True
        assert access["can_manage_template_library"] is False
        assert access["has_template_access"] is False
        project = world[who].get(ME_PROJECTS).json()[0]
        assert project["can_apply_templates"] is can_apply, who

    # 只有人員／跨專案管理權、沒有專案身分者不能讀範本庫。
    for who in ("people", "allprojects", "nobody"):
        assert world[who].get(ME).json()["can_browse_templates"] is False


def test_inspector_has_field_but_not_office_access_per_project(world) -> None:
    body = world["inspector"].get(ME_PROJECTS).json()
    assert [item["has_office_access"] for item in body] == [False]
    me = world["inspector"].get(ME).json()
    assert me["has_field_access"] is True
    assert me["has_office_access"] is False
