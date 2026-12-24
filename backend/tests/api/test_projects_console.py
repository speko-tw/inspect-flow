"""#1080：跨專案管理台的分頁、彙總與最小投影。"""

from datetime import timedelta
from time import perf_counter

from sqlalchemy import event

from app.db.clock import utc_now
from app.models import InspectionPlan, InspectionTask, Project, ProjectMember
from app.services.projects_console import get_console
from tests.api.test_admin_dashboard import _dashboard_fixture

PATH = "/api/v1/admin/dashboard/console"


def test_console_scope_and_lifecycle(db_session, make_client):
    world = _dashboard_fixture(db_session, make_client)
    project = world["project"]
    plan = InspectionPlan(
        project_id=project.id,
        name="DEMO 待派出計畫",
        planned_completion_date=utc_now().date() - timedelta(days=2),
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(plan)
    db_session.flush()
    task = InspectionTask(
        project_id=project.id,
        plan_id=plan.id,
        name="DEMO 停滯任務",
        status="PENDING",
        dispatched_at=utc_now() - timedelta(days=8),
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(task)
    db_session.commit()
    response = world["admin"].get(PATH)
    assert response.status_code == 200, response.text
    data = response.json()
    row = next(p for p in data["items"] if p["project_id"] == str(project.id))
    assert row["overdue_count"] == 1
    assert row["stalled_count"] == 1
    assert row["pending_count"] == 2
    assert data["summary"]["active_project_count"] >= 1
    assert world["field"].get(PATH).status_code == 403

    project.lifecycle_state = "CLOSED"
    db_session.commit()
    row = next(
        p
        for p in world["admin"].get(PATH).json()["items"]
        if p["project_id"] == str(project.id)
    )
    # #1239 更新：結案仍列工作量與逾期，只有封存排除。
    assert row["pending_count"] == 2
    assert row["stalled_count"] == 1
    assert row["overdue_count"] == 1
    summary = world["admin"].get("/api/v1/admin/dashboard/summary").json()
    assert summary["pending_count"] == row["pending_count"]
    assert row["completed_count"] == 2
    project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    assert not any(
        p["project_id"] == str(project.id)
        for p in world["admin"].get(PATH).json()["items"]
    )
    archived = world["admin"].get(PATH, params={"lifecycle": "ARCHIVED"})
    assert archived.status_code == 200
    assert archived.json()["items"][0]["project_id"] == str(project.id)


def test_console_200_projects_fixed_queries(db_session, make_client):
    world = _dashboard_fixture(db_session, make_client)
    admin_id = world["admin_user"].id

    def measure(view="projects"):
        queries = []

        def record(conn, cursor, statement, params, context, many):
            if statement.lstrip().upper().startswith("SELECT"):
                queries.append(statement)

        event.listen(db_session.bind, "before_cursor_execute", record)
        start = perf_counter()
        try:
            result = get_console(
                db_session, user_id=admin_id, limit=10, view=view
            )
        finally:
            elapsed = perf_counter() - start
            event.remove(db_session.bind, "before_cursor_execute", record)
        assert queries, "正向探針必須收集到實際 SELECT"
        assert result["items"]
        return len(queries), elapsed

    small, small_time = measure()
    smaller = {view: measure(view) for view in ("managers", "people")}
    for n in range(199):
        project = Project(
            project_code=f"DEMO-{n:03}",
            name=f"DEMO 工程 {n:03}",
            client_name="DEMO 示範公司",
            site_location="DEMO 示範工區",
            created_by=admin_id,
            updated_by=admin_id,
        )
        db_session.add(project)
        db_session.flush()
        plan = InspectionPlan(
            project_id=project.id,
            name=f"DEMO 計畫 {n}",
            created_by=admin_id,
            updated_by=admin_id,
        )
        db_session.add(plan)
        db_session.flush()
        db_session.add(
            InspectionTask(
                project_id=project.id,
                plan_id=plan.id,
                name=f"DEMO 任務 {n}",
                status="PENDING",
                assignee_id=world["field_user"].id,
                created_by=admin_id,
                updated_by=admin_id,
            )
        )
        db_session.add(
            ProjectMember(
                project_id=project.id,
                user_id=world["field_user_two"].id,
                role="manager",
                created_by=admin_id,
                updated_by=admin_id,
            )
        )
    db_session.commit()
    for view, (count, duration) in smaller.items():
        total, elapsed = measure(view)
        assert total == count
        print(
            f"{view} SELECT={count}/{total}; "
            f"seconds={duration:.4f}/{elapsed:.4f}"
        )
    large, large_time = measure()
    assert large == small
    print(
        f"console SELECT: small={small}, 200={large}; "
        f"seconds={small_time:.4f}/{large_time:.4f}"
    )
    seen = []
    cursor = None
    while True:
        result = get_console(
            db_session, user_id=admin_id, limit=37, cursor=cursor
        )
        seen.extend(row["project_id"] for row in result["items"])
        cursor = result["next_cursor"]
        if cursor is None:
            break
    assert len(seen) == len(set(seen)) == 200


def test_console_groups_and_cursor_context(db_session, make_client):
    world = _dashboard_fixture(db_session, make_client)
    client = world["admin"]
    actor = world["admin_user"].id
    db_session.add(
        Project(
            project_code="DEMO-CURSOR",
            name="DEMO 游標工程",
            client_name="DEMO 公司",
            site_location="DEMO 工區",
            created_by=actor,
            updated_by=actor,
        )
    )
    db_session.commit()
    response = client.get(PATH, params={"view": "managers", "limit": 1})
    assert response.status_code == 200, response.text
    assert response.json()["items"]
    people = client.get(PATH, params={"view": "people"})
    assert people.status_code == 200, people.text
    assert any(p["completed_by_count"] == 1 for p in people.json()["items"])
    assert client.get(PATH, params={"cursor": "bad"}).status_code == 422
    rows = client.get(PATH, params={"limit": 1}).json()
    assert rows["next_cursor"], "正向案例必須實際產生續頁游標"
    assert (
        client.get(
            PATH,
            params={
                "cursor": rows["next_cursor"],
                "sort": "name",
            },
        ).status_code
        == 422
    )


def test_nonmember_console_has_no_content(db_session, make_client):
    world = _dashboard_fixture(db_session, make_client)
    person = world["field_user"]
    person.can_manage_all_projects = True
    for member in db_session.query(ProjectMember).filter_by(user_id=person.id):
        db_session.delete(member)
    db_session.commit()
    client = world["field"]
    response = client.get(PATH)
    assert response.status_code == 200, response.text
    row = response.json()["items"][0]
    assert row["can_open_project"] is False
    project_id = row["project_id"]
    tasks = client.get(f"/api/v1/admin/dashboard/projects/{project_id}/tasks")
    assert tasks.status_code == 200
    assert tasks.json()["items"]
    allowed = {
        "task_id",
        "name",
        "status",
        "plan_archived",
        "location",
        "suggested_assignee",
    }
    assert all(set(t) == allowed for t in tasks.json()["items"])
    for forbidden in (
        "photos",
        "evidence",
        "results",
        "reports",
        "storage_key",
        "download_url",
    ):
        assert forbidden not in response.text
        assert forbidden not in tasks.text


def test_console_empty_plans_and_multiple_managers(db_session, make_client):
    """零任務計畫與草稿分開計件，多經理不倍增任務統計。"""
    world = _dashboard_fixture(db_session, make_client)
    project = world["project"]
    actor = world["admin_user"].id
    for name, status in (
        ("DEMO 空計畫", "DRAFT"),
        ("DEMO 已取消", "CANCELLED"),
    ):
        db_session.add(
            InspectionPlan(
                project_id=project.id,
                name=name,
                status=status,
                created_by=actor,
                updated_by=actor,
            )
        )
    # 既有成員改角色，不新增重複 membership。
    members = db_session.query(ProjectMember).filter_by(project_id=project.id)
    for member in members:
        if member.user_id in (
            world["field_user"].id,
            world["field_user_two"].id,
        ):
            member.role = "manager"
    db_session.commit()
    client = world["admin"]
    data = client.get(PATH, params={"anomaly": "undispatched"}).json()
    row = next(p for p in data["items"] if p["project_id"] == str(project.id))
    assert row["undispatched_count"] == 1
    assert row["completed_count"] == 2
    assert len(row["managers"]) >= 2
    grouped = client.get(PATH, params={"view": "managers"}).json()["items"]
    for manager in row["managers"]:
        group = next(
            g
            for g in grouped
            if g["manager_id"].replace("-", "")
            == manager["user_id"].replace("-", "")
        )
        assert group["completed_count"] == 2


def test_console_people_same_actor_and_separate_tasks(db_session, make_client):
    """同人同任務不重算，不同任務即使欄位相同也不能被 UNION 吃掉。"""
    world = _dashboard_fixture(db_session, make_client)
    actor = world["admin_user"].id
    person = world["field_user"].id
    project = world["project"].id
    plan = InspectionPlan(
        project_id=project,
        name="DEMO 多人歸屬",
        created_by=actor,
        updated_by=actor,
    )
    db_session.add(plan)
    db_session.flush()
    for _ in range(2):
        db_session.add(
            InspectionTask(
                project_id=project,
                plan_id=plan.id,
                name="DEMO 同名任務",
                status="IN_PROGRESS",
                assignee_id=person,
                started_by=person,
                started_at=utc_now() - timedelta(days=8),
                created_by=actor,
                updated_by=actor,
            )
        )
    db_session.commit()
    data = world["admin"].get(PATH, params={"view": "people"}).json()
    row = next(p for p in data["items"] if p["user_id"] == str(person))
    assert row["assigned_in_progress_count"] == 3
    assert row["started_in_progress_count"] == 2
    assert row["stalled_count"] == 2


def test_console_validation_and_revocation(db_session, make_client):
    """管理權即時收回、未登入及無效參數不能沿用既有存取。"""
    world = _dashboard_fixture(db_session, make_client)
    assert make_client().get(PATH).status_code == 401
    person = world["field_user"]
    person.can_manage_all_projects = True
    db_session.commit()
    client = world["field"]
    assert client.get(PATH).status_code == 200
    person.can_manage_all_projects = False
    db_session.commit()
    assert client.get(PATH).status_code == 403
    for params in (
        {"view": "invalid"},
        {"lifecycle": "invalid"},
        {"manager_id": "not-a-uuid"},
        {"limit": 0},
        {"limit": 101},
        {"anomaly": "invalid"},
    ):
        result = world["admin"].get(PATH, params=params)
        assert result.status_code == 422, result.text
        assert result.json()["error"]["code"]


def test_console_manager_eligibility_uses_permission_service(
    db_session, make_client
):
    """尚未完成邀請的經理不算可履責，與成員保護共用母體。"""
    from app.services.permissions import active_project_manager_ids

    world = _dashboard_fixture(db_session, make_client)
    pid = world["project"].id
    person = world["field_user"]
    for member in db_session.query(ProjectMember).filter_by(project_id=pid):
        member.role = "manager" if member.user_id == person.id else "viewer"
    person.account_activation = "pending_invitation"
    db_session.commit()
    assert active_project_manager_ids(db_session, project_id=pid) == set()
    response = world["admin"].get(PATH, params={"manager_id": "none"})
    assert response.status_code == 200, response.text
    row = next(
        p for p in response.json()["items"] if p["project_id"] == str(pid)
    )
    assert row["manager_count"] == 0
    assert row["managers"] == []
    person.account_activation = "ready"
    db_session.commit()
    assert active_project_manager_ids(db_session, project_id=pid) == {
        person.id
    }
    response = world["admin"].get(PATH)
    row = next(
        p for p in response.json()["items"] if p["project_id"] == str(pid)
    )
    assert row["manager_count"] == 1
    assert row["managers"][0]["user_id"] == str(person.id)


def test_review_people_population_matches_engineers(db_session, make_client):
    """R1：非指派人完成、封存計畫待開始皆不能產生零工作量列。"""
    world = _dashboard_fixture(db_session, make_client)
    person = world["field_user"]
    tasks = db_session.query(InspectionTask).all()
    for task in tasks:
        if task.assignee_id == person.id:
            task.assignee_id = None
    plan = (
        db_session.query(InspectionPlan).filter_by(is_archived=False).first()
    )
    assert plan
    for archived, status in ((False, "COMPLETED"), (True, "PENDING")):
        extra = InspectionPlan(
            project_id=world["project"].id,
            name="DEMO 人員母體",
            is_archived=archived,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        db_session.add(extra)
        db_session.flush()
        db_session.add(
            InspectionTask(
                project_id=world["project"].id,
                plan_id=extra.id,
                name="DEMO 歸屬",
                status=status,
                assignee_id=person.id,
                completed_by=(
                    world["field_user_two"].id
                    if status == "COMPLETED"
                    else None
                ),
                created_by=world["admin_user"].id,
                updated_by=world["admin_user"].id,
            )
        )
    db_session.commit()
    console = world["admin"].get(PATH, params={"view": "people"})
    existing = world["admin"].get("/api/v1/admin/dashboard/engineers")
    assert console.status_code == existing.status_code == 200
    assert {p["user_id"] for p in console.json()["items"]} == {
        p["user_id"] for p in existing.json()["items"]
    }


def test_review_chips_do_not_filter_overview(db_session, make_client):
    """R2：單選晶片只篩清單，其他晶片數不因當前選取消失。"""
    world = _dashboard_fixture(db_session, make_client)
    actor = world["admin_user"].id
    db_session.add(
        Project(
            project_code="DEMO-NO-PM",
            name="DEMO 待指定",
            client_name="DEMO",
            site_location="DEMO",
            created_by=actor,
            updated_by=actor,
        )
    )
    db_session.commit()
    client = world["admin"]
    baseline = client.get(PATH).json()["summary"]
    assert baseline["no_manager_count"] > 0
    filtered = client.get(PATH, params={"anomaly": "overdue"}).json()
    assert filtered["summary"] == baseline
    assert filtered["filtered_project_count"] == len(filtered["items"])


def test_review_active_member_count_and_completion_total(
    db_session, make_client
):
    """R3/R4：只計啟用成員，歷史完成率須提供真正分母。"""
    world = _dashboard_fixture(db_session, make_client)
    world["field_user"].is_active = False
    pid = world["project"].id
    member = (
        db_session.query(ProjectMember)
        .filter_by(project_id=pid, user_id=world["field_user_two"].id)
        .one()
    )
    member.role = "manager"
    db_session.commit()
    client = world["admin"]
    original = client.get("/api/v1/projects").json()["items"]
    expected = next(p for p in original if p["id"] == str(pid))
    row = client.get(PATH).json()["items"][0]
    assert row["member_count"] == expected["member_count"]
    assert row["completion_denominator_count"] == 4
    group = client.get(PATH, params={"view": "managers"}).json()["items"][0]
    assert group["completion_denominator_count"] == 4


def test_review_archived_overview_and_closed_anomaly(db_session, make_client):
    """ADM-R62：封存列保留歷史，概況永遠排除；結案不列缺經理。"""
    world = _dashboard_fixture(db_session, make_client)
    project = world["project"]
    client = world["admin"]
    project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    data = client.get(PATH, params={"lifecycle": "all"}).json()
    assert data["summary"]["completed_count"] == 0
    assert data["items"][0]["completed_count"] == 2
    project.lifecycle_state = "CLOSED"
    for member in db_session.query(ProjectMember):
        member.role = "viewer"
    db_session.commit()
    data = client.get(PATH, params={"anomaly": "no_manager"}).json()
    assert data["items"] == []
    assert data["summary"]["no_manager_count"] == 0


def test_review_cursor_overflow_and_nul_rejected(db_session, make_client):
    """不信任游標中的整數、識別字或PostgreSQL不接受的NUL。"""
    from app.services.projects_console import _encode

    world = _dashboard_fixture(db_session, make_client)
    context = ["projects", "current", None, "anomalies", None, None, None]
    for params in (
        {"q": "DEMO\x00"},
        {
            "cursor": _encode(
                [context, 2**100, "DEMO", str(world["project"].id)]
            )
        },
        {"cursor": _encode([context, 0, "DEMO", "not-an-id"])},
        {
            "cursor": _encode(
                [context, 0, "DEMO\x00", str(world["project"].id)]
            )
        },
    ):
        result = world["admin"].get(PATH, params=params)
        assert result.status_code == 422, result.text


def test_cursor_beyond_database_integer_or_lone_surrogate_rejected(
    db_session, make_client
):
    """排序值超出資料庫整數欄位、或含不成對代理字元，一律回422而非500。"""
    from app.services.projects_console import _encode

    world = _dashboard_fixture(db_session, make_client)
    project_id = str(world["project"].id)
    context = ["projects", "current", None, "anomalies", None, None, None]
    for cursor in (
        _encode([context, 2**31, "DEMO", project_id]),
        _encode([context, 2**62, "DEMO", project_id]),
        _encode([context, 0, "DEMO\ud800", project_id]),
    ):
        result = world["admin"].get(PATH, params={"cursor": cursor})
        assert result.status_code == 422, (cursor, result.text)


def test_review_unmanaged_and_field_activity(db_session, make_client):
    """共用經理母體與現場時間，不以基本資料更新偽裝最後動靜。"""
    world = _dashboard_fixture(db_session, make_client)
    person = world["field_user"]
    project = world["project"]
    for member in db_session.query(ProjectMember):
        member.role = "manager" if member.user_id == person.id else "viewer"
    person.account_activation = "pending_invitation"
    task = (
        db_session.query(InspectionTask).filter_by(status="IN_PROGRESS").one()
    )
    when = utc_now() - timedelta(hours=1)
    task.started_at = when
    db_session.commit()
    client = world["admin"]
    unmanaged = client.get("/api/v1/admin/projects/unmanaged")
    assert unmanaged.status_code == 200, unmanaged.text
    assert str(project.id) in {p["id"] for p in unmanaged.json()["items"]}
    row = client.get(PATH).json()["items"][0]
    from datetime import datetime

    assert (
        datetime.fromisoformat(row["last_activity_at"].replace("Z", "+00:00"))
        == when
    )
    project.lifecycle_state = "CLOSED"
    db_session.commit()
    assert client.get("/api/v1/admin/projects/unmanaged").json()["items"] == []
