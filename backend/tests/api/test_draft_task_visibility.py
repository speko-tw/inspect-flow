"""#914：現場與唯讀角色的 HTTP 草稿隔離回歸。"""

import socket
import threading
from datetime import date
from time import monotonic, sleep

import httpx
import pytest
import uvicorn
from sqlalchemy import select

from app.main import create_app
from app.models import (
    InspectionTask,
    Project,
    ProjectMember,
    ProjectMemberRole,
    Role,
    RolePermission,
    UserModulePermission,
)
from tests.api.test_admin_dashboard import _grant_task_read
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_overdue_plans import _plan


@pytest.fixture
def live_client(engine):
    """以 loopback 真 HTTP 驗證正式路由、認證與資料庫，不覆寫依賴。"""
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(create_app(), log_level="error"))
    thread = threading.Thread(
        target=server.run, kwargs={"sockets": [listener]}, daemon=True
    )
    thread.start()
    clients = []
    try:
        deadline = monotonic() + 10
        while not server.started and thread.is_alive():
            assert monotonic() < deadline, "HTTP server did not start"
            sleep(0.01)
        assert server.started

        def create_client():
            client = httpx.Client(
                base_url=f"http://127.0.0.1:{listener.getsockname()[1]}",
                trust_env=False,
            )
            clients.append(client)
            return client

        yield create_client
    finally:
        for client in clients:
            client.close()
        server.should_exit = True
        thread.join(timeout=10)
        listener.close()
        assert not thread.is_alive()


@pytest.mark.parametrize("actor", ["field", "field_reader"])
def test_draft_visibility_on_every_http_surface(
    db_session, live_client, actor
):
    """以已派出任務作正向探針，避免拒絕全部資料卻誤判通過。"""
    world = _planning_world(db_session, live_client)
    _grant_task_read(db_session, world, world[f"{actor}_user"])
    plan = _plan(
        db_session, world, "內業計畫", date(2000, 1, 1), ("DRAFT", "PENDING")
    )
    tasks = db_session.scalars(
        select(InspectionTask).where(InspectionTask.plan_id == plan.id)
    ).all()
    draft = next(task for task in tasks if task.status == "DRAFT")
    pending = next(task for task in tasks if task.status == "PENDING")
    client = world[actor]
    project = f"/api/v1/projects/{plan.project_id}"
    task_path = "/api/v1/inspection-tasks"
    assert client.get(f"{task_path}/{pending.id}").status_code == 200
    assert world["admin"].get(f"{task_path}/{draft.id}").status_code == 200
    detail = client.get(f"{task_path}/{draft.id}")
    assert detail.status_code == 404, detail.text
    listing = client.get(f"{project}/inspection-tasks", params={"limit": 1})
    assert listing.status_code == 200, listing.text
    assert [row["id"] for row in listing.json()["items"]] == [str(pending.id)]
    assert listing.json()["next_cursor"] is None
    filtered = client.get(
        f"{project}/inspection-tasks", params={"status": "DRAFT"}
    )
    assert filtered.status_code == 200, filtered.text
    assert filtered.json()["items"] == []
    if actor == "field_reader":
        plan_path = f"/api/v1/inspection-plans/{plan.id}"
        plan_detail = client.get(plan_path)
        assert plan_detail.status_code == 200, plan_detail.text
        assert [row["id"] for row in plan_detail.json()["tasks"]] == [
            str(pending.id)
        ]
        plan_tasks = client.get(f"{plan_path}/tasks")
        assert plan_tasks.status_code == 200, plan_tasks.text
        assert [row["id"] for row in plan_tasks.json()["items"]] == [
            str(pending.id)
        ]
    summary = client.get(f"{project}/workflow-summary")
    assert summary.status_code == 200, summary.text
    assert summary.json()["task_counts"]["DRAFT"] == 0
    dashboard = "/api/v1/admin/dashboard"
    dashboard_tasks = client.get(
        f"{dashboard}/projects/{plan.project_id}/tasks"
    )
    assert dashboard_tasks.status_code == 403, dashboard_tasks.text
    assert (
        client.get(
            f"{dashboard}/projects/{plan.project_id}/tasks/{draft.id}"
        ).status_code
        == 403
    )
    admin_tasks = world["admin"].get(
        f"{dashboard}/projects/{plan.project_id}/tasks"
    )
    assert admin_tasks.status_code == 200, admin_tasks.text
    assert [row["task_id"] for row in admin_tasks.json()["items"]] == [
        str(pending.id)
    ]
    assert (
        world["admin"]
        .get(f"{dashboard}/projects/{plan.project_id}/tasks/{draft.id}")
        .status_code
        == 404
    )
    field_tasks = client.get(
        "/api/v1/field/inspection-tasks",
        params={"assigned_to_me": "false"},
    )
    assert field_tasks.status_code == 200, field_tasks.text
    assert str(draft.id) not in field_tasks.text
    assert (
        client.get(f"/api/v1/field/inspection-tasks/{draft.id}").status_code
        == 404
    )
    counts = client.get(
        f"{dashboard}/summary", params={"project_id": str(plan.project_id)}
    )
    assert counts.status_code == 200, counts.text
    assert counts.json()["pending_count"] == 1
    assert counts.json()["completion_rate"] == 0
    overdue = client.get(
        f"{dashboard}/overdue-plans",
        params={"project_id": str(plan.project_id)},
    )
    assert overdue.status_code == 403, overdue.text


@pytest.mark.parametrize("office", [False, True])
def test_read_only_role_needs_office_operation_for_drafts(
    db_session, make_client, office
):
    """唯讀碼不代表內業；加上有效內業操作碼才可讀草稿。"""
    world = _planning_world(db_session, make_client)
    _grant_task_read(db_session, world, world["field_user"])
    role = db_session.scalar(
        select(Role).where(Role.name == "API field inspector")
    )
    assert role is not None
    role.permission_codes = []
    if office:
        role.permission_codes.append(
            RolePermission(code="inspection_plan.manage")
        )
    db_session.commit()
    plan = _plan(db_session, world, "草稿計畫", None, ("DRAFT",))
    task = db_session.scalar(
        select(InspectionTask).where(InspectionTask.plan_id == plan.id)
    )
    assert task is not None
    response = world["field"].get(f"/api/v1/inspection-tasks/{task.id}")
    assert response.status_code == (200 if office else 404), response.text


@pytest.mark.parametrize("scope", ["same", "other", "disabled"])
def test_office_access_requires_matching_project_and_module(
    db_session, make_client, scope
):
    """內業碼不得跨案借用，亦不可忽略該碼所屬模組總開關。"""
    world = _planning_world(db_session, make_client)
    _grant_task_read(db_session, world, world["field_user"])
    admin = world["admin_user"]
    project = world["project"]
    role = Role(
        name="專案內業",
        created_by=admin.id,
        updated_by=admin.id,
        permission_codes=[RolePermission(code="project.update")],
    )
    db_session.add(role)
    if scope == "other":
        project = Project(
            project_code="OTHER-OFFICE",
            name="其他專案",
            client_name="業主",
            site_location="工地",
            created_by=admin.id,
            updated_by=admin.id,
        )
        db_session.add(project)
    db_session.flush()
    member = db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project.id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    if member is None:
        member = ProjectMember(
            project_id=project.id,
            user_id=world["field_user"].id,
            created_by=admin.id,
            updated_by=admin.id,
        )
        db_session.add(member)
    member.role_assignments.append(ProjectMemberRole(role=role))
    if scope != "disabled":
        db_session.add(
            UserModulePermission(
                user_id=world["field_user"].id,
                permission_code="project.use",
                source="manual",
            )
        )
    db_session.commit()
    plan = _plan(db_session, world, "草稿", None, ("DRAFT",))
    task = db_session.scalar(
        select(InspectionTask).where(InspectionTask.plan_id == plan.id)
    )
    assert task is not None
    response = world["field"].get(f"/api/v1/inspection-tasks/{task.id}")
    assert response.status_code == (200 if scope == "same" else 404)
