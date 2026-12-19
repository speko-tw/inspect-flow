"""Project and ProjectMember management API checks."""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TypedDict
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, func, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.engine import get_engine
from app.models import (
    AuditLog,
    Project,
    User,
)
from app.services.companies import create_company
from app.services.users import create_user
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import add_project_member, create_project


class ProjectApiContext(TypedDict):
    admin: User
    actor: User
    target: User
    project: Project
    other_project: Project
    cross: User
    cross_client: TestClient
    plain_client: TestClient
    admin_client: TestClient
    actor_client: TestClient
    anonymous_client: TestClient


@contextmanager
def _select_statements(engine: Engine) -> Iterator[list[str]]:
    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _make_user_client(
    db_session: Session,
    make_client,
    user: User,
) -> TestClient:
    _session, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _audit_field(payload: object, key: str) -> object:
    assert isinstance(payload, dict)
    return payload[key]


@pytest.fixture
def project_api(
    db_session: Session,
    make_client,
) -> ProjectApiContext:
    admin = create_root_user_with_company(db_session, "ADM275")
    admin.is_system = True
    admin.is_admin = True
    admin.username = "admin"
    admin.company_id = None
    admin.employee_no = None
    admin.department = None
    admin.location = None
    admin.name_en = None
    admin.name_zh = None
    db_session.flush()

    actor = create_user(
        db_session,
        username="project.manager",
        email="manager@demo.example",
        name_zh="專案管理者",
    )
    target = create_user(
        db_session,
        username="project.member",
        email="member@demo.example",
        name_zh="專案成員",
    )
    plain = create_user(
        db_session,
        username="project.viewer",
        email="viewer@demo.example",
        name_zh="一般檢視者",
    )
    project = create_project(
        db_session,
        project_code="DEMO-275",
        name="示範工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    other_project = create_project(
        db_session,
        project_code="DEMO-OTHER-275",
        name="另一示範工程",
        client_name="示範業主",
        site_location="另一示範工地",
    )
    cross = create_user(
        db_session,
        username="project.cross",
        email="cross@demo.example",
        name_zh="跨專案管理者",
    )
    cross.can_manage_all_projects = True
    add_project_member(
        db_session,
        project_id=project.id,
        user_id=actor.id,
        role="manager",
    )
    db_session.commit()

    return {
        "admin": admin,
        "actor": actor,
        "target": target,
        "project": project,
        "other_project": other_project,
        "cross": cross,
        "cross_client": _make_user_client(db_session, make_client, cross),
        "plain_client": _make_user_client(db_session, make_client, plain),
        "admin_client": _make_user_client(db_session, make_client, admin),
        "actor_client": _make_user_client(db_session, make_client, actor),
        "anonymous_client": make_client(),
    }


def _same_company(db_session: Session, project_api: ProjectApiContext):
    """Give the manager and add-target company data for related assertions."""
    company = create_company(db_session, name="示範同公司")
    for key in ("actor", "target"):
        user = project_api[key]
        assert isinstance(user, User)
        user.company_id = company.id
    db_session.commit()
    return company


def test_project_crud_duplicate_code_warning_and_dates(project_api):
    client = project_api["admin_client"]
    first = client.post(
        "/api/v1/projects",
        json={
            "manager_user_id": str(project_api["actor"].id),
            "project_code": "DEMO-DUP",
            "name": "示範工程甲",
            "client_name": "示範業主",
            "site_location": "示範工地",
            "planned_start_date": "2026-10-01",
            "planned_completion_date": "2027-04-01",
        },
    )
    assert first.status_code == 201
    first_body = first.json()
    assert first_body["warnings"] == []
    assert first_body["planned_start_date"] == "2026-10-01"
    assert first_body["planned_completion_date"] == "2027-04-01"

    second = client.post(
        "/api/v1/projects",
        json={
            "manager_user_id": str(project_api["actor"].id),
            "project_code": "DEMO-DUP",
            "name": "示範工程乙",
            "client_name": "示範業主",
            "site_location": "另一示範工地",
        },
    )
    assert second.status_code == 201
    assert second.json()["warnings"] == [{"code": "project_code.duplicate"}]

    edited = client.patch(
        f"/api/v1/projects/{first_body['id']}",
        json={"name": "修改後工程"},
    )
    assert edited.status_code == 200
    assert edited.json()["name"] == "修改後工程"
    assert edited.json()["warnings"] == [{"code": "project_code.duplicate"}]
    listed = client.get("/api/v1/projects")
    assert listed.status_code == 200
    assert len(listed.json()["items"]) == 4
    fetched = client.get(f"/api/v1/projects/{first_body['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["warnings"] == [{"code": "project_code.duplicate"}]


def test_project_list_query_count_does_not_grow(
    project_api, db_session: Session
):
    client = project_api["admin_client"]
    with _select_statements(get_engine()) as baseline:
        first = client.get("/api/v1/projects")
    assert first.status_code == 200
    assert len(first.json()["items"]) == 2

    for index in range(8):
        create_project(
            db_session,
            project_code="DEMO-DUP" if index < 2 else f"DEMO-{index}",
            name=f"示範工程 {index}",
            client_name="示範業主",
            site_location="示範工地",
        )
    db_session.commit()

    with _select_statements(get_engine()) as expanded:
        listed = client.get("/api/v1/projects")
    assert listed.status_code == 200
    rows = listed.json()
    assert len(rows["items"]) == 10
    assert sum(bool(row["warnings"]) for row in rows["items"]) == 2
    assert baseline
    assert len(expanded) == len(baseline)
    assert all("member_count" in row for row in rows["items"])


def test_project_list_counts_only_active_members(project_api, db_session):
    project = project_api["project"]
    other_project = project_api["other_project"]
    target = project_api["target"]
    assert isinstance(target, User)

    inactive = create_user(
        db_session,
        username="inactive.project.member",
        email="inactive.project.member@demo.example",
        name_zh="停用專案成員",
    )
    active = create_user(
        db_session,
        username="active.project.member",
        email="active.project.member@demo.example",
        name_zh="啟用專案成員",
    )
    add_project_member(
        db_session, project_id=project.id, user_id=target.id, role="viewer"
    )
    add_project_member(
        db_session, project_id=project.id, user_id=active.id, role="engineer"
    )
    add_project_member(
        db_session, project_id=project.id, user_id=inactive.id, role="viewer"
    )
    inactive.is_active = False
    db_session.commit()

    response = project_api["admin_client"].get("/api/v1/projects")
    assert response.status_code == 200
    counts = {
        row["id"]: row["member_count"] for row in response.json()["items"]
    }
    # 專案經理 actor、viewer target、engineer；停用的不計。
    assert counts[str(project.id)] == 3
    assert counts[str(other_project.id)] == 0


def test_project_list_search_cursor_and_validation(project_api):
    client = project_api["admin_client"]
    first = client.get("/api/v1/projects", params={"limit": 1})
    assert first.status_code == 200
    assert first.json()["next_cursor"]
    last = client.get(
        "/api/v1/projects",
        params={"limit": 1, "cursor": first.json()["next_cursor"]},
    )
    assert last.status_code == 200
    assert last.json()["items"][0]["id"] != first.json()["items"][0]["id"]
    assert last.json()["next_cursor"] is None
    assert (
        client.get("/api/v1/projects", params={"q": "demo-other"}).json()[
            "items"
        ][0]["project_code"]
        == "DEMO-OTHER-275"
    )
    project_name = project_api["project"].name
    assert client.get("/api/v1/projects", params={"q": project_name}).json()[
        "items"
    ]

    duplicate_first = client.post(
        "/api/v1/projects",
        json={
            "manager_user_id": str(project_api["actor"].id),
            "project_code": "SAME-NAME-A",
            "name": "同名分頁測試",
            "client_name": "測試業主",
            "site_location": "測試地點",
        },
    )
    duplicate_second = client.post(
        "/api/v1/projects",
        json={
            "manager_user_id": str(project_api["actor"].id),
            "project_code": "SAME-NAME-B",
            "name": "同名分頁測試",
            "client_name": "測試業主",
            "site_location": "測試地點",
        },
    )
    assert duplicate_first.status_code == duplicate_second.status_code == 201
    first_same = client.get(
        "/api/v1/projects", params={"q": "同名分頁測試", "limit": 1}
    ).json()
    second_same = client.get(
        "/api/v1/projects",
        params={
            "q": "同名分頁測試",
            "limit": 1,
            "cursor": first_same["next_cursor"],
        },
    ).json()
    assert [
        row["id"] for row in first_same["items"] + second_same["items"]
    ] == sorted([duplicate_first.json()["id"], duplicate_second.json()["id"]])
    assert second_same["next_cursor"] is None
    max_page = client.get("/api/v1/projects", params={"limit": 100})
    assert max_page.status_code == 200
    for params in (
        {"limit": 0},
        {"limit": 101},
        {"cursor": "invalid!"},
        {"q": "x" * 257},
    ):
        assert client.get("/api/v1/projects", params=params).status_code == 422


def test_project_update_permission_is_scoped_and_audited(
    project_api, db_session: Session
):
    project = project_api["project"]
    other_project = project_api["other_project"]
    actor = project_api["actor"]
    # 專案經理（固定角色）本來就能修改專案資料（DOM-R66）。
    response = project_api["actor_client"].patch(
        f"/api/v1/projects/{project.id}", json={"name": "更新後名稱"}
    )

    assert response.status_code == 200, response.text
    assert response.json()["name"] == "更新後名稱"
    [event] = _events(db_session, "project.updated", str(project.id))
    assert event.before == {"name": "示範工程"}
    assert event.after == {"name": "更新後名稱"}
    assert event.created_by == actor.id

    denied = project_api["actor_client"].patch(
        f"/api/v1/projects/{other_project.id}",
        json={"name": "不得跨專案修改"},
    )

    assert denied.status_code == 403
    db_session.expire_all()
    unchanged = db_session.get(Project, other_project.id)
    assert unchanged is not None
    assert unchanged.name == "另一示範工程"
    assert _events(db_session, "project.updated", str(other_project.id)) == []


def test_project_read_response_depends_on_effective_update_permission(
    project_api, db_session: Session, make_client
):
    project = project_api["project"]
    reader = project_api["target"]
    add_project_member(
        db_session,
        project_id=project.id,
        user_id=reader.id,
        role="viewer",
    )
    db_session.commit()
    reader_client = _make_user_client(db_session, make_client, reader)

    full = project_api["actor_client"].get(f"/api/v1/projects/{project.id}")
    admin = project_api["admin_client"].get(f"/api/v1/projects/{project.id}")
    basic = reader_client.get(f"/api/v1/projects/{project.id}")

    assert full.status_code == admin.status_code == 200
    assert basic.status_code == 200
    assert full.json()["client_name"] == admin.json()["client_name"]
    assert full.json()["site_location"] == admin.json()["site_location"]
    assert basic.json()["name"] == project.name
    assert "client_name" not in basic.json()
    assert "site_location" not in basic.json()


def _create_body(api, **extra):
    return {
        "manager_user_id": str(api["actor"].id),
        "project_code": "ROLE-1",
        "name": "角色示範工程",
        "client_name": "示範業主",
        "site_location": "示範工地",
        **extra,
    }


def _events(db_session: Session, event_type: str, project_id: str):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AuditLog)
            .where(
                AuditLog.event_type == event_type,
                AuditLog.project_id == UUID(project_id),
            )
            .order_by(AuditLog.created_at, AuditLog.id)
        )
    )


def test_company_role_defaults_and_is_returned_with_audit(
    project_api, db_session
):
    client = project_api["admin_client"]

    omitted = client.post("/api/v1/projects", json=_create_body(project_api))
    explicit = client.post(
        "/api/v1/projects",
        json=_create_body(
            project_api, project_code="ROLE-2", company_role="supervisor"
        ),
    )

    assert omitted.status_code == 201, omitted.text
    assert omitted.json()["company_role"] == "contractor"
    assert explicit.status_code == 201, explicit.text
    assert explicit.json()["company_role"] == "supervisor"
    [event] = _events(db_session, "project.created", explicit.json()["id"])
    assert event.after == {
        "project_code": "ROLE-2",
        "name": "角色示範工程",
        "company_role": "supervisor",
        "manager_user_id": str(project_api["actor"].id),
    }
    fetched = client.get(f"/api/v1/projects/{explicit.json()['id']}")
    assert fetched.json()["company_role"] == "supervisor"
    listed = client.get("/api/v1/projects?q=ROLE-2")
    assert listed.json()["items"][0]["company_role"] == "supervisor"


@pytest.mark.parametrize("bad", [None, "unknown", ""])
def test_company_role_create_rejects_null_and_unregistered(
    project_api, db_session, bad
):
    client = project_api["admin_client"]

    response = client.post(
        "/api/v1/projects", json=_create_body(project_api, company_role=bad)
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "request.validation_failed"
    db_session.expire_all()
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(Project)
            .where(Project.project_code == "ROLE-1")
        )
        == 0
    )


def test_company_role_change_needs_a_reason(project_api, db_session):
    client = project_api["admin_client"]
    project = project_api["project"]
    url = f"/api/v1/projects/{project.id}"

    for body in (
        {"company_role": "supervisor"},
        {"company_role": "supervisor", "company_role_change_reason": None},
        {"company_role": "supervisor", "company_role_change_reason": "  "},
    ):
        response = client.patch(url, json=body)
        assert response.status_code == 422, response.text
        assert (
            response.json()["error"]["code"]
            == "project.company_role_reason_required"
        )
    db_session.expire_all()
    assert db_session.get(Project, project.id).company_role == "contractor"
    assert _events(db_session, "project.updated", str(project.id)) == []

    changed = client.patch(
        url,
        json={
            "company_role": "supervisor",
            "company_role_change_reason": "合約改為監造",
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["company_role"] == "supervisor"
    [event] = _events(db_session, "project.updated", str(project.id))
    assert event.before == {"company_role": "contractor"}
    assert event.after == {
        "company_role": "supervisor",
        "company_role_change_reason": "合約改為監造",
    }
    assert event.created_by == project_api["admin"].id


def test_company_role_reason_length_and_same_value(project_api, db_session):
    client = project_api["admin_client"]
    project = project_api["project"]
    url = f"/api/v1/projects/{project.id}"

    too_long = client.patch(
        url,
        json={
            "company_role": "supervisor",
            "company_role_change_reason": "字" * 257,
        },
    )
    assert too_long.status_code == 422
    assert too_long.json()["error"] == {
        "code": ErrorCode.REQUEST_VALIDATION_FAILED.value,
        "fields": [
            {"path": "/company_role_change_reason", "code": "field.too_long"}
        ],
    }
    exact = client.patch(
        url,
        json={
            "company_role": "supervisor",
            "company_role_change_reason": "字" * 256,
        },
    )
    assert exact.status_code == 200, exact.text

    # 相同值不需原因、不寫稽核。
    same = client.patch(url, json={"company_role": "supervisor"})
    assert same.status_code == 200, same.text
    assert len(_events(db_session, "project.updated", str(project.id))) == 1

    # 改回承攬方同樣要原因；只改名稱的事件不含原因欄。
    back = client.patch(
        url,
        json={
            "company_role": "contractor",
            "company_role_change_reason": "改回承攬",
        },
    )
    assert back.status_code == 200, back.text
    renamed = client.patch(url, json={"name": "只改名稱"})
    assert renamed.status_code == 200, renamed.text
    events = _events(db_session, "project.updated", str(project.id))
    assert [event.after for event in events][-1] == {"name": "只改名稱"}
    assert len(events) == 3


@pytest.mark.parametrize("bad", [None, "unknown"])
def test_company_role_patch_rejects_null_and_unregistered(
    project_api, db_session, bad
):
    client = project_api["admin_client"]
    project = project_api["project"]

    response = client.patch(
        f"/api/v1/projects/{project.id}",
        json={"company_role": bad, "company_role_change_reason": "原因"},
    )

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "request.validation_failed"
    # 未登記的值指到 /company_role；null 沒有欄位指標。
    assert error.get("fields") == (
        None
        if bad is None
        else [{"path": "/company_role", "code": "field.invalid"}]
    )
    db_session.expire_all()
    assert db_session.get(Project, project.id).company_role == "contractor"


@pytest.mark.parametrize("padding", [3, 257, 5000])
def test_blank_reason_is_required_error_at_any_length(
    project_api, db_session, padding
):
    """DOM-R76：全空白原因不論多長，都是專用錯誤碼而非長度錯誤。"""
    project = project_api["project"]

    response = project_api["admin_client"].patch(
        f"/api/v1/projects/{project.id}",
        json={
            "company_role": "supervisor",
            "company_role_change_reason": " " * padding,
        },
    )

    assert response.status_code == 422
    assert response.json()["error"] == {
        "code": ErrorCode.PROJECT_COMPANY_ROLE_REASON_REQUIRED.value
    }
    db_session.expire_all()
    assert db_session.get(Project, project.id).company_role == "contractor"


def test_padded_reason_within_limit_is_not_rejected_by_request_cap(
    project_api, db_session
):
    """去空白後 256 字元的原因，前後有再多空白也不被請求上限誤擋。"""
    project = project_api["project"]
    reason = "字" * 256

    response = project_api["admin_client"].patch(
        f"/api/v1/projects/{project.id}",
        json={
            "company_role": "supervisor",
            "company_role_change_reason": f"{' ' * 600}{reason}{' ' * 600}",
        },
    )

    assert response.status_code == 200, response.text
    [event] = _events(db_session, "project.updated", str(project.id))
    assert event.after == {
        "company_role": "supervisor",
        "company_role_change_reason": reason,
    }


def test_create_with_unregistered_role_points_at_the_role_field(project_api):
    response = project_api["admin_client"].post(
        "/api/v1/projects",
        json=_create_body(project_api, company_role="unknown"),
    )

    assert response.status_code == 422
    assert response.json()["error"] == {
        "code": ErrorCode.REQUEST_VALIDATION_FAILED.value,
        "fields": [{"path": "/company_role", "code": "field.invalid"}],
    }


def test_company_role_api_matches_frontend_contract_fixture(
    project_api, db_session
):
    """RG-M22：前端 mock 用的角色清單、請求本體與錯誤形狀都是真的。"""
    fixture = _company_role_contract()
    client = project_api["admin_client"]
    project = project_api["project"]
    url = f"/api/v1/projects/{project.id}"

    listed = client.get("/api/v1/project-company-roles")
    assert listed.status_code == 200
    assert listed.json() == fixture["roles_response"]
    assert all(
        sorted(item) == fixture["role_item_keys"]
        for item in listed.json()["items"]
    )

    def error_of(body: dict) -> tuple[int, dict]:
        response = client.patch(url, json=body)
        return response.status_code, response.json()["error"]

    patch_body = fixture["patch_request"]
    status, error = error_of({"company_role": patch_body["company_role"]})
    expected = fixture["reason_required_error"]
    assert (status, error) == (
        expected["status"],
        {"code": expected["code"]},
    )

    status, error = error_of({**patch_body, "company_role": "unknown"})
    expected = fixture["invalid_role_error"]
    assert (status, error) == (
        expected["status"],
        {"code": expected["code"], "fields": expected["fields"]},
    )

    status, error = error_of(
        {**patch_body, "company_role_change_reason": "字" * 257}
    )
    expected = fixture["reason_too_long_error"]
    assert (status, error) == (
        expected["status"],
        {"code": expected["code"], "fields": expected["fields"]},
    )

    changed = client.patch(url, json=patch_body)
    assert changed.status_code == 200, changed.text
    assert changed.json()["company_role"] == patch_body["company_role"]


def test_company_role_change_requires_project_update_permission(
    project_api, db_session
):
    project = project_api["project"]

    response = project_api["plain_client"].patch(
        f"/api/v1/projects/{project.id}",
        json={
            "company_role": "supervisor",
            "company_role_change_reason": "不得修改",
        },
    )

    assert response.status_code == 403
    db_session.expire_all()
    assert db_session.get(Project, project.id).company_role == "contractor"


def test_project_company_roles_endpoint_lists_registry(
    project_api, extra_company_role
):
    expected = [
        {
            "value": "contractor",
            "label": "承攬施工方",
            "inspection_level": "self_inspection",
        },
        {
            "value": "supervisor",
            "label": "監造方",
            "inspection_level": "spot_check",
        },
        {
            "value": extra_company_role,
            "label": "專案管理顧問",
            "inspection_level": "spot_check",
        },
    ]

    anonymous = project_api["anonymous_client"].get(
        "/api/v1/project-company-roles"
    )
    plain = project_api["plain_client"].get("/api/v1/project-company-roles")

    assert anonymous.status_code == 401
    assert plain.status_code == 200
    assert plain.json() == {"items": expected}


def test_project_company_roles_endpoint_default_registry(project_api):
    response = project_api["plain_client"].get("/api/v1/project-company-roles")

    assert [item["value"] for item in response.json()["items"]] == [
        "contractor",
        "supervisor",
    ]


def test_system_role_assignment_routes_are_removed(project_api):
    target = project_api["target"]
    assert isinstance(target, User)
    url = f"/api/v1/system-role-assignments/template_admin/{target.id}"

    assert project_api["admin_client"].put(url).status_code == 404
    assert project_api["admin_client"].delete(url).status_code == 404


def test_invalid_project_fields_are_422_and_missing_project_is_404(
    project_api,
):
    client = project_api["admin_client"]
    response = client.post(
        "/api/v1/projects",
        json={
            "project_code": "TOO-LONG" * 5,
            "name": "示範工程",
            "client_name": "示範業主",
            "site_location": "示範工地",
        },
    )
    assert response.status_code == 422
    assert (
        response.json()["error"]["code"]
        == ErrorCode.REQUEST_VALIDATION_FAILED.value
    )

    missing = client.get(
        "/api/v1/projects/00000000-0000-7000-8000-000000000002"
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "resource.not_found"


def test_project_patch_null_required_field_and_empty_body_are_422(project_api):
    client = project_api["admin_client"]
    project = project_api["project"]
    assert isinstance(project, Project)

    null_required_field = client.patch(
        f"/api/v1/projects/{project.id}", json={"name": None}
    )
    assert null_required_field.status_code == 422
    assert (
        null_required_field.json()["error"]["code"]
        == ErrorCode.REQUEST_VALIDATION_FAILED.value
    )

    empty_body = client.patch(f"/api/v1/projects/{project.id}", json={})
    assert empty_body.status_code == 422
    assert (
        empty_body.json()["error"]["code"]
        == ErrorCode.REQUEST_VALIDATION_FAILED.value
    )


def _contract_fixture() -> dict:
    return json.loads(
        (
            Path(__file__).parents[3]
            / "frontend/src/admin/projects/fixtures"
            / "member-roles-contract.json"
        ).read_text(encoding="utf-8")
    )


def _company_role_contract() -> dict:
    """前後端共用的本公司角色契約（RG-M22）。"""
    return json.loads(
        (
            Path(__file__).parents[3]
            / "frontend/src/admin/projects/fixtures"
            / "company-role-contract.json"
        ).read_text(encoding="utf-8")
    )


def _candidate_world(db_session: Session, project_api: ProjectApiContext):
    """The manager joins company A; users around them cover each rule."""
    company_a = create_company(db_session, name="示範公司甲")
    company_b = create_company(db_session, name="示範公司乙")
    actor = project_api["actor"]
    project = project_api["project"]
    assert isinstance(actor, User)
    assert isinstance(project, Project)
    actor.company_id = company_a.id
    users = {}
    for key, company, active in (
        ("same_b", company_a, True),
        ("same_a", company_a, True),
        ("same_joined", company_a, True),
        ("same_inactive", company_a, False),
        ("other_company", company_b, True),
    ):
        users[key] = create_user(
            db_session,
            username=f"cand.{key}",
            email=f"cand.{key}@demo.example",
            name_zh=f"候選 {key}",
            company_id=company.id,
            is_active=active,
        )
    add_project_member(
        db_session, project_id=project.id, user_id=users["same_joined"].id
    )
    db_session.commit()
    return users
