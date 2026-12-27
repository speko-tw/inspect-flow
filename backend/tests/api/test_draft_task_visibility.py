"""#914：現場與唯讀角色的 HTTP 草稿隔離回歸。"""

import socket
import threading
from time import monotonic, sleep
from uuid import UUID, uuid4

import httpx
import pytest
import uvicorn

from app.main import create_app
from app.models import InspectionTask, Project, ProjectMember
from tests.api.test_admin_dashboard import _grant_task_read
from tests.api.test_inspection_planning_api import _planning_world
from tests.fixed_roles import set_member_role


def _sheets(db, world, statuses):
    """以新開單 API 建立權限探針，不依賴撤回的計畫路由。"""
    rows = []
    for index, status in enumerate(statuses):
        response = world["admin"].post(
            f"/api/v1/projects/{world['project'].id}"
            "/inspection-tasks:create-batch",
            json={
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": f"DEMO {index}",
                        "inspection_type": "TEST",
                        "system": {"name": "DEMO"},
                        "checklist_id": str(world["item"].id),
                        "locations": [{"zone_id": None}],
                        "due_date": "2000-01-01",
                        "assignee_id": str(world["field_user"].id),
                    }
                ],
            },
            headers={"Idempotency-Key": str(uuid4())},
        )
        assert response.status_code == 201, response.text
        task_id = response.json()["items"][0]["sheet"]["id"]
        if status == "PENDING":
            dispatched = world["admin"].post(
                f"/api/v1/inspection-tasks/{task_id}:dispatch"
            )
            assert dispatched.status_code == 200, dispatched.text
        db.expire_all()
        rows.append(db.get(InspectionTask, UUID(task_id)))
    return rows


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
    tasks = _sheets(db_session, world, ("DRAFT", "PENDING"))
    draft = next(task for task in tasks if task.status == "DRAFT")
    pending = next(task for task in tasks if task.status == "PENDING")
    client = world[actor]
    project_id = world["project"].id
    project = f"/api/v1/projects/{project_id}"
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
        f"{project}/inspection-tasks", params={"view": "DRAFT"}
    )
    assert filtered.status_code == 200, filtered.text
    assert filtered.json()["items"] == []
    if actor == "field_reader":
        withdrawn = f"/api/v1/inspection-plans/{uuid4()}"
        assert client.get(withdrawn).status_code == 404
        assert client.get(f"{withdrawn}/tasks").status_code == 404
    summary = client.get(f"{project}/workflow-summary")
    assert summary.status_code == 200, summary.text
    assert summary.json()["task_counts"]["DRAFT"] == 0
    dashboard = "/api/v1/admin/dashboard"
    # 總覽的任務明細只給跨專案管理權者（ADM-R06），專案角色不夠。
    dashboard_tasks = client.get(f"{dashboard}/projects/{project_id}/tasks")
    assert dashboard_tasks.status_code == 403, dashboard_tasks.text
    hidden = client.get(f"{dashboard}/projects/{project_id}/tasks/{draft.id}")
    missing = client.get(f"{dashboard}/projects/{project_id}/tasks/{uuid4()}")
    # 草稿與不存在的 ID 必須完全一致，不能從拒絕碼判斷是否有草稿。
    assert missing.status_code == 404, missing.text
    assert hidden.status_code == missing.status_code
    assert hidden.content == missing.content
    assert hidden.headers["content-type"] == missing.headers["content-type"]
    admin_tasks = world["admin"].get(
        f"{dashboard}/projects/{project_id}/tasks"
    )
    assert admin_tasks.status_code == 200, admin_tasks.text
    assert [row["task_id"] for row in admin_tasks.json()["items"]] == [
        str(pending.id)
    ]
    assert (
        world["admin"]
        .get(f"{dashboard}/projects/{project_id}/tasks/{draft.id}")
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
        f"{dashboard}/summary", params={"project_id": str(project_id)}
    )
    assert counts.status_code == 200, counts.text
    assert counts.json()["pending_count"] == 1
    assert counts.json()["completion_rate"] == 0
    overdue = client.get(
        f"{dashboard}/overdue-sheets",
        params={"project_id": str(project_id)},
    )
    assert overdue.status_code == 403, overdue.text


@pytest.mark.parametrize("role", ["inspector", "engineer"])
def test_only_office_role_reads_drafts(db_session, make_client, role):
    """查核人員以下看不到草稿；專案工程師（內業）才可讀。"""
    world = _planning_world(db_session, make_client)
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role=role,
    )
    task = _sheets(db_session, world, ("DRAFT",))[0]
    assert task is not None
    response = world["field"].get(f"/api/v1/inspection-tasks/{task.id}")
    expected = 200 if role == "engineer" else 404
    assert response.status_code == expected, response.text


@pytest.mark.parametrize("scope", ["same", "other"])
def test_office_role_must_belong_to_the_same_project(
    db_session, make_client, scope
):
    """內業角色不得跨案借用：只在別的專案是工程師，本案仍看不到草稿。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = world["project"]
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
        db_session.add(
            ProjectMember(
                project_id=project.id,
                user_id=world["field_user"].id,
                created_by=admin.id,
                updated_by=admin.id,
                role="engineer",
            )
        )
    else:
        set_member_role(
            db_session,
            project_id=project.id,
            user_id=world["field_user"].id,
            role="engineer",
        )
    db_session.commit()
    task = _sheets(db_session, world, ("DRAFT",))[0]
    assert task is not None
    response = world["field"].get(f"/api/v1/inspection-tasks/{task.id}")
    assert response.status_code == (200 if scope == "same" else 404)
