"""Project workflow summary API contract (Issue #446)."""

from sqlalchemy import select

from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectMember,
    ProjectZone,
    TaskInspectionItem,
    User,
)
from app.permission_codes import PermissionCode, permission_code_scope
from tests.api.test_inspection_planning_api import _planning_world
from tests.fixed_roles import grant_role, set_member_role


def _summary_path(project_id):
    return f"/api/v1/projects/{project_id}/workflow-summary"


def _grant_permission(db_session, world, user, permission: str) -> None:
    """給成員涵蓋 ``permission`` 的最低固定角色（只升不降）。"""
    grant_role(
        db_session,
        project_id=world["project"].id,
        user_id=user.id,
        codes=[permission],
    )
    db_session.commit()


def test_summary_reports_company_role_without_a_detail_call(
    db_session, make_client
):
    # IP-R30、ADM-R41：專案首頁的角色取自流程摘要，兩種角色各驗一次。
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    projects = [
        Project(
            project_code=f"SUMMARY-{role}",
            name=f"{role} 專案",
            client_name="示範業主",
            site_location="示範工地",
            company_role=role,
            created_by=admin.id,
            updated_by=admin.id,
        )
        for role in ("contractor", "supervisor")
    ]
    db_session.add_all(projects)
    db_session.commit()

    for project in projects:
        response = world["admin"].get(_summary_path(project.id))
        assert response.status_code == 200, response.text
        assert response.json()["project"]["company_role"] == (
            project.company_role
        )


def test_summary_template_apply_flag_follows_fixed_role(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    plain = world["plain"]

    # 套用範本限專案工程師以上（TPL-R09）。
    _grant_permission(
        db_session, world, world["plain_user"], "project_zone.read"
    )
    response = plain.get(_summary_path(project.id))
    assert response.status_code == 200, response.text
    assert response.json()["can_apply_templates"] is False

    _grant_permission(db_session, world, world["plain_user"], "template.apply")
    response = plain.get(_summary_path(project.id))
    assert response.status_code == 200, response.text
    assert response.json()["can_apply_templates"] is True


def test_empty_project_reports_first_setup_step(db_session, make_client):
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    empty_project = Project(
        project_code="SUMMARY-EMPTY",
        name="空專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(empty_project)
    db_session.commit()

    response = world["admin"].get(_summary_path(empty_project.id))
    assert response.status_code == 200, response.text
    assert response.json()["project"] == {
        "id": str(empty_project.id),
        "project_code": "SUMMARY-EMPTY",
        "name": "空專案",
        "company_role": "contractor",
        "lifecycle_state": "ACTIVE",
    }
    assert set(response.json()["viewer_permission_codes"]) == {
        code.value
        for code in PermissionCode
        if permission_code_scope(code.value) == "project"
    }
    assert response.json()["primary_step"] == "add_members"
    assert response.json()["next_steps"] == [
        {"code": "add_members", "count": 0, "pending": True},
        {
            "code": "add_inspection_items",
            "count": 0,
            "pending": True,
        },
        {"code": "create_plan", "count": 0, "pending": True},
        {"code": "create_tasks", "count": 0, "pending": False},
        {"code": "dispatch_draft_tasks", "count": 0, "pending": False},
        {
            "code": "complete_reinspection",
            "count": 0,
            "pending": False,
        },
        {"code": "create_report", "count": 0, "pending": False},
    ]


def test_summary_counts_only_active_members_and_matches_project_list(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = Project(
        project_code="SUMMARY-MEMBERS",
        name="成員數專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.flush()
    users = [
        User(
            username=f"summary.member.{index}",
            email=f"summary.member.{index}@example.com",
            name_zh=f"成員{index}",
            is_active=index != 2,
            created_by=admin.id,
            updated_by=admin.id,
        )
        for index in range(3)
    ]
    db_session.add_all(users)
    db_session.flush()
    db_session.add_all(
        [
            ProjectMember(
                project_id=project.id,
                user_id=user.id,
                created_by=admin.id,
                updated_by=admin.id,
            )
            for user in users
        ]
    )
    db_session.commit()

    def assert_counts_match() -> int:
        listed = world["admin"].get("/api/v1/projects")
        summary = world["admin"].get(_summary_path(project.id))
        assert listed.status_code == 200, listed.text
        assert summary.status_code == 200, summary.text
        list_count = next(
            row["member_count"]
            for row in listed.json()["items"]
            if row["id"] == str(project.id)
        )
        summary_count = summary.json()["member_count"]
        # 停用的人員不計入成員數，清單與摘要口徑一致。
        assert list_count == summary_count == 2
        return summary_count

    count_before_role = assert_counts_match()
    set_member_role(
        db_session,
        project_id=project.id,
        user_id=users[0].id,
        role="viewer",
    )
    count_after_role = assert_counts_match()
    assert count_before_role == count_after_role


def test_summary_excludes_cancelled_or_archived_rechecks(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin_user"]
    zone = ProjectZone(
        project_id=project.id,
        name="A 區",
        created_by=admin.id,
        updated_by=admin.id,
    )
    plan = InspectionPlan(
        project_id=project.id,
        name="第一計畫",
        created_by=admin.id,
        updated_by=admin.id,
    )
    archived_plan = InspectionPlan(
        project_id=project.id,
        name="封存計畫",
        is_archived=True,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add_all([zone, plan, archived_plan])
    db_session.flush()

    drafts = [
        InspectionTask(
            plan_id=plan.id,
            project_id=project.id,
            status="DRAFT",
            assignee_id=world["field_user"].id,
            created_by=admin.id,
            updated_by=admin.id,
            name="示範任務",
        ),
        InspectionTask(
            plan_id=plan.id,
            project_id=project.id,
            status="DRAFT",
            created_by=admin.id,
            updated_by=admin.id,
            name="示範任務",
        ),
        InspectionTask(
            plan_id=archived_plan.id,
            project_id=project.id,
            status="DRAFT",
            created_by=admin.id,
            updated_by=admin.id,
            name="示範任務",
        ),
    ]
    tasks = {
        status: InspectionTask(
            plan_id=plan.id,
            project_id=project.id,
            status=status,
            cancelled_from_status="PENDING" if status == "CANCELLED" else None,
            cancellation_reason="測試取消" if status == "CANCELLED" else None,
            created_by=admin.id,
            updated_by=admin.id,
            name="示範任務",
        )
        for status in (
            "PENDING",
            "IN_PROGRESS",
            "COMPLETED",
            "CANCELLED",
        )
    }
    archived_recheck = InspectionTask(
        plan_id=archived_plan.id,
        project_id=project.id,
        status="IN_PROGRESS",
        created_by=admin.id,
        updated_by=admin.id,
        name="示範任務",
    )
    db_session.add_all([*drafts, *tasks.values(), archived_recheck])
    db_session.flush()

    for task in (tasks["IN_PROGRESS"], tasks["CANCELLED"], archived_recheck):
        db_session.add(
            TaskInspectionItem(
                task_id=task.id,
                project_id=project.id,
                project_inspection_item_id=world["item"].id,
                needs_reinspection=True,
                created_by=admin.id,
                updated_by=admin.id,
            )
        )
    other_project = Project(
        project_code="SUMMARY-OTHER",
        name="其他專案",
        client_name="示範業主",
        site_location="其他工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(other_project)
    db_session.flush()
    other_plan = InspectionPlan(
        project_id=other_project.id,
        name="其他計畫",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(other_plan)
    db_session.flush()
    db_session.add(
        InspectionTask(
            plan_id=other_plan.id,
            project_id=other_project.id,
            status="PENDING",
            created_by=admin.id,
            updated_by=admin.id,
            name="示範任務",
        )
    )
    db_session.commit()

    response = world["admin"].get(_summary_path(project.id))
    assert response.status_code == 200, response.text
    assert response.json() == {
        "project": {
            "id": str(project.id),
            "project_code": project.project_code,
            "name": project.name,
            "company_role": "contractor",
            "lifecycle_state": "ACTIVE",
        },
        "viewer_permission_codes": sorted(
            code.value
            for code in PermissionCode
            if permission_code_scope(code.value) == "project"
        ),
        "can_apply_templates": True,
        "can_manage_lifecycle": True,
        "can_update_companies": True,
        "member_count": 6,
        "inspection_item_count": 2,
        "zone_count": 1,
        "plan_count": 2,
        "task_counts": {
            "DRAFT": 3,
            "PENDING": 1,
            "IN_PROGRESS": 2,
            "COMPLETED": 1,
            "CANCELLED": 1,
        },
        "task_counts_visible": True,
        "pending_reinspection_task_count": 1,
        "draft_tasks_missing_assignee": 1,
        "primary_step": "dispatch_draft_tasks",
        "next_steps": [
            {"code": "add_members", "count": 6, "pending": False},
            {
                "code": "add_inspection_items",
                "count": 2,
                "pending": False,
            },
            {"code": "create_plan", "count": 2, "pending": False},
            {"code": "create_tasks", "count": 7, "pending": False},
            {"code": "dispatch_draft_tasks", "count": 2, "pending": True},
            {
                "code": "complete_reinspection",
                "count": 1,
                "pending": True,
            },
            {"code": "create_report", "count": 0, "pending": False},
        ],
    }


def test_next_steps_primary_step_moves_through_intermediate_states(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = Project(
        project_code="SUMMARY-STEPS",
        name="流程步驟專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    assert response.json()["primary_step"] == "add_members"

    db_session.add(
        ProjectMember(
            project_id=project.id,
            user_id=admin.id,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    assert response.json()["primary_step"] == "add_inspection_items"

    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="步驟測試項目",
        instruction="檢查步驟測試項目",
        source_template_name="示範範本",
        applied_at=admin.created_at,
        created_by=admin.id,
        updated_by=admin.id,
    )
    plan = InspectionPlan(
        project_id=project.id,
        name="下一步計畫",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add_all([item, plan])
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    # #1267：有項目與計畫但還沒有任何任務時，提示建立任務。
    assert response.json()["primary_step"] == "create_tasks"
    assert [step["pending"] for step in response.json()["next_steps"]] == [
        False,
        False,
        False,
        True,
        False,
        False,
        False,
    ]

    draft = InspectionTask(
        plan_id=plan.id,
        project_id=project.id,
        status="DRAFT",
        created_by=admin.id,
        updated_by=admin.id,
        name="示範任務",
    )
    db_session.add(draft)
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    assert response.json()["primary_step"] == "dispatch_draft_tasks"

    db_session.delete(draft)
    recheck = InspectionTask(
        plan_id=plan.id,
        project_id=project.id,
        status="IN_PROGRESS",
        created_by=admin.id,
        updated_by=admin.id,
        name="示範任務",
    )
    db_session.add(recheck)
    db_session.flush()
    db_session.add(
        TaskInspectionItem(
            task_id=recheck.id,
            project_id=project.id,
            project_inspection_item_id=item.id,
            needs_reinspection=True,
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    assert response.json()["primary_step"] == "complete_reinspection"
    assert response.json()["next_steps"][5]["pending"] is True

    recheck_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == recheck.id
        )
    )
    assert recheck_item is not None
    recheck_item.needs_reinspection = False
    db_session.commit()
    response = world["admin"].get(_summary_path(project.id))
    assert response.json()["primary_step"] is None
    assert not any(step["pending"] for step in response.json()["next_steps"])


def test_task_count_visibility_draft_permissions_and_access_errors(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin_user"]
    plan = InspectionPlan(
        project_id=project.id,
        name="現場計畫",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(plan)
    db_session.flush()
    for status in ("DRAFT", "PENDING"):
        db_session.add(
            InspectionTask(
                plan_id=plan.id,
                project_id=project.id,
                status=status,
                created_by=admin.id,
                updated_by=admin.id,
                name="示範任務",
            )
        )
    db_session.commit()

    field = world["field"].get(_summary_path(project.id))
    assert field.status_code == 200, field.text
    assert field.json()["project"] == {
        "id": str(project.id),
        "project_code": project.project_code,
        "name": project.name,
        "company_role": "contractor",
        "lifecycle_state": "ACTIVE",
    }
    # 查核人員：固定角色逐層包含查閱，能看任務數字。
    assert "inspection_task.inspect" in field.json()["viewer_permission_codes"]
    assert field.json()["task_counts_visible"] is True
    assert field.json()["task_counts"]["DRAFT"] == 0
    assert field.json()["task_counts"]["PENDING"] == 1
    assert field.json()["draft_tasks_missing_assignee"] == 0
    assert field.json()["next_steps"][4]["count"] == 0
    # 沒有建立任務權限的人不會被提示建立任務，也看不到任務總數。
    assert field.json()["next_steps"][3] == {
        "code": "create_tasks",
        "count": 0,
        "pending": False,
    }

    plan_reader = world["reader"].get(_summary_path(project.id))
    assert plan_reader.status_code == 200, plan_reader.text
    assert plan_reader.json()["project"] == field.json()["project"]
    codes = plan_reader.json()["viewer_permission_codes"]
    assert "inspection_plan.read" in codes
    assert "inspection_task.inspect" not in codes
    # 查閱人員同樣看得到任務數（inspection_task.read，AUT-R19）。
    assert plan_reader.json()["task_counts_visible"] is True

    # 尚未轉換、沒有固定角色的成員讀不到摘要。
    plain_member = world["plain"].get(_summary_path(project.id))
    assert plain_member.status_code == 403

    _grant_permission(
        db_session, world, world["plain_user"], "project_zone.read"
    )
    zone_reader = world["plain"].get(_summary_path(project.id))
    assert zone_reader.status_code == 200, zone_reader.text
    assert "project_zone.read" in zone_reader.json()["viewer_permission_codes"]
    assert zone_reader.json()["task_counts_visible"] is True
    assert zone_reader.json()["task_counts"]["DRAFT"] == 0
    assert zone_reader.json()["draft_tasks_missing_assignee"] == 0

    assert world["plain"].get(_summary_path(project.id)).status_code == 200
    assert world["outsider"].get(_summary_path(project.id)).status_code == 403
    missing = world["admin"].get(
        _summary_path("00000000-0000-7000-8000-000000000000")
    )
    assert missing.status_code == 404
    assert missing.json() == {"error": {"code": "resource.not_found"}}
    invalid_uuid = world["admin"].get(_summary_path("not-a-uuid"))
    assert invalid_uuid.status_code == 422


def test_viewer_summary_lists_role_codes_and_task_counts(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    user = world["plain_user"]
    _grant_permission(db_session, world, user, "project.read")

    response = world["plain"].get(_summary_path(world["project"].id))

    assert response.status_code == 200, response.text
    codes = set(response.json()["viewer_permission_codes"])
    assert "project.read" in codes
    # 查閱人員不含更新、核發等代碼。
    assert not codes & {"project.update", "report.issue"}
    assert response.json()["task_counts_visible"] is True


def _create_tasks_step(client, project_id):
    steps = client.get(_summary_path(project_id)).json()["next_steps"]
    return next(step for step in steps if step["code"] == "create_tasks")


def test_create_tasks_step_follows_tasks_plans_and_lifecycle(
    db_session, make_client
):
    # #1267：有項目與可用計畫、沒有任何未取消任務才提示建立任務。
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = Project(
        project_code="SUMMARY-CREATE-TASKS",
        name="建立任務提示專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.commit()
    client = world["admin"]
    assert _create_tasks_step(client, project.id)["pending"] is False

    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="提示項目",
        instruction="檢查提示項目",
        source_template_name="示範範本",
        applied_at=admin.created_at,
        created_by=admin.id,
        updated_by=admin.id,
    )
    archived_plan = InspectionPlan(
        project_id=project.id,
        name="封存計畫",
        is_archived=True,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add_all([item, archived_plan])
    db_session.commit()
    # 只有封存計畫時不能新增任務，不提示。
    assert _create_tasks_step(client, project.id)["pending"] is False

    plan = InspectionPlan(
        project_id=project.id,
        name="可用計畫",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(plan)
    db_session.commit()
    assert _create_tasks_step(client, project.id) == {
        "code": "create_tasks",
        "count": 0,
        "pending": True,
    }

    cancelled = InspectionTask(
        plan_id=plan.id,
        project_id=project.id,
        status="CANCELLED",
        dispatched_at=admin.created_at,
        cancelled_from_status="PENDING",
        cancellation_reason="測試取消",
        created_by=admin.id,
        updated_by=admin.id,
        name="已取消任務",
    )
    db_session.add(cancelled)
    db_session.commit()
    # 取消的任務不算，仍要提示。
    assert _create_tasks_step(client, project.id)["pending"] is True

    db_session.add(
        InspectionTask(
            plan_id=plan.id,
            project_id=project.id,
            status="PENDING",
            created_by=admin.id,
            updated_by=admin.id,
            name="已派出任務",
        )
    )
    db_session.commit()
    assert _create_tasks_step(client, project.id) == {
        "code": "create_tasks",
        "count": 1,
        "pending": False,
    }


def test_create_tasks_step_hidden_when_project_not_active(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = Project(
        project_code="SUMMARY-CLOSED-TASKS",
        name="結案專案",
        client_name="示範業主",
        site_location="示範工地",
        lifecycle_state="CLOSED",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(project)
    db_session.flush()
    db_session.add_all(
        [
            ProjectInspectionItem(
                project_id=project.id,
                sequence=1,
                title="提示項目",
                instruction="檢查提示項目",
                source_template_name="示範範本",
                applied_at=admin.created_at,
                created_by=admin.id,
                updated_by=admin.id,
            ),
            InspectionPlan(
                project_id=project.id,
                name="可用計畫",
                created_by=admin.id,
                updated_by=admin.id,
            ),
        ]
    )
    db_session.commit()
    assert _create_tasks_step(world["admin"], project.id)["pending"] is False
