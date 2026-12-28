"""Database-backed project workflow summary (Issue #446)."""

from typing import Literal, TypedDict, cast
from uuid import UUID

from sqlalchemy import JSON, Uuid, func, or_, select, true
from sqlalchemy import cast as sql_cast
from sqlalchemy.orm import Session

from app.models import (
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    Report,
    ReportSnapshot,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from app.permission_codes import (
    PermissionCode,
    permission_code_scope,
)
from app.services.inspection_planning_task_queries import (
    inspection_task_visibility_filters,
)
from app.services.operator import get_current_operator
from app.services.permissions import calculate_effective_access
from app.services.planning_common import (
    PlanningError,
)
from app.services.project_member_counts import count_active_project_members
from app.services.sheet_scope import ViewerScope
from app.services.sheet_summary import (
    has_any_sheet,
    summary_cards,
    summary_matrix,
    summary_reports,
)

TaskStatus = Literal[
    "DRAFT", "PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"
]


class TaskCounts(TypedDict):
    """提供固定狀態欄位，讓零筆狀態也有可預期的摘要格式。"""

    DRAFT: int
    PENDING: int
    IN_PROGRESS: int
    COMPLETED: int
    CANCELLED: int


class WorkflowStep(TypedDict):
    """攜帶下一步的數量及待辦判斷，避免前端各自推算。"""

    code: str
    count: int
    pending: bool


class WorkflowProjectIdentity(TypedDict):
    """讓只有摘要讀取權限的成員仍可辨認目前專案。"""

    id: UUID
    project_code: str
    name: str
    company_role: str
    lifecycle_state: str


class ProjectWorkflowSummary(TypedDict):
    """提供專案首頁所需的可見計數、有效權限與流程建議。"""

    project: WorkflowProjectIdentity
    can_update_companies: bool
    can_manage_lifecycle: bool
    viewer_permission_codes: list[str]
    can_apply_templates: bool
    member_count: int
    inspection_item_count: int
    zone_count: int
    task_counts: TaskCounts
    task_counts_visible: bool
    pending_reinspection_task_count: int
    draft_tasks_missing_assignee: int
    primary_step: str | None
    next_steps: list[WorkflowStep]
    cards: dict
    matrix: dict
    draft_count: int | None
    reports: dict
    onboarding: dict
    can_view_intake_quantities: bool
    viewer_project_role: str | None


def count_unreported_completed_tasks(
    session: Session, project_id: UUID, *, issued_only: bool = False
) -> int:
    """沿用報告來源資格，以單次聚合計數尚未成功納入的完成查核。

    選取屬於查核項目；任一合格項目未成功納入就提示該任務一次。
    重查完成時間晚於成功快照時，舊報告不能吃掉本輪完成的提示。

    ``issued_only`` 給看不到未核發報告的角色（SHT-R58）：只認已核發的
    現行版，數量不隨草稿、待核發、產出中的報告變動。
    """
    # #1248：儲存草稿會重建選取列；只能認成功快照中的實際輸出內容。
    # 在資料庫展開項目並彙總時間，避免逐項查詢或載入整份報告 JSON。
    if session.get_bind().dialect.name == "postgresql":
        snapshot_items = func.json_array_elements(
            ReportSnapshot.data_snapshot_json["inspection_items"]
        ).table_valued("value")
        item_id = sql_cast(
            sql_cast(snapshot_items.c.value, JSON)["id"].as_string(), Uuid
        )
    else:
        snapshot_items = func.json_each(
            ReportSnapshot.data_snapshot_json, "$.inspection_items"
        ).table_valued("value")
        # SQLite 的 Uuid 欄位存 32 碼，快照則保留標準 UUID 的連字號。
        item_id = func.replace(
            func.json_extract(snapshot_items.c.value, "$.id"), "-", ""
        )
    # 失敗 attempt 也可能有快照；只有 Report 指向的快照才代表成功。
    latest_inclusion = (
        select(
            item_id.label("item_id"),
            func.max(ReportSnapshot.created_at).label("generated_at"),
        )
        .select_from(Report)
        .join(
            ReportSnapshot,
            (ReportSnapshot.id == Report.snapshot_id)
            & (ReportSnapshot.report_id == Report.id),
        )
        .join(snapshot_items, true())
        .where(
            Report.project_id == project_id,
            Report.status == "ISSUED"
            if issued_only
            else Report.status != "CANCELLED",
        )
        .group_by(item_id)
        .subquery()
    )
    return (
        session.scalar(
            select(func.count(func.distinct(InspectionTask.id)))
            .select_from(InspectionTask)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.task_id == InspectionTask.id,
            )
            .join(
                TaskRequirementSnapshot,
                TaskRequirementSnapshot.task_inspection_item_id
                == TaskInspectionItem.id,
            )
            .outerjoin(
                latest_inclusion,
                latest_inclusion.c.item_id == TaskInspectionItem.id,
            )
            .where(
                InspectionTask.project_id == project_id,
                InspectionTask.status == "COMPLETED",
                TaskInspectionItem.item_status == "COMPLETED",
                TaskInspectionItem.needs_reinspection.is_(False),
                TaskRequirementSnapshot.is_current.is_(True),
                or_(
                    latest_inclusion.c.generated_at.is_(None),
                    latest_inclusion.c.generated_at
                    < InspectionTask.completed_at,
                ),
            )
        )
        or 0
    )


def get_project_workflow_summary(
    session: Session,
    *,
    project_id: UUID,
) -> ProjectWorkflowSummary:
    """依 IP-R30 聚合可見資料，避免首頁載入完整任務集合。"""
    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=project_id
    )
    # IP-R30 回傳的碼供前端判斷入口，來自固定角色（Admin 為全部）。
    permissions = (
        frozenset(
            code.value
            for code in PermissionCode
            if permission_code_scope(code.value) == "project"
        )
        if access.is_admin
        else access.project_permissions
    )
    readable_permissions = {
        "project.read",
        "project_zone.read",
        "inspection_task.read",
        "inspection_task.inspect",
    }

    if not access.is_admin and not readable_permissions & permissions:
        raise PlanningError("authorization.forbidden")

    project = session.get(Project, project_id)
    if project is None:
        raise PlanningError("resource.not_found")

    member_count = count_active_project_members(session, {project_id})[
        project_id
    ]
    item_count = (
        session.scalar(
            select(func.count(ProjectInspectionItem.id)).where(
                ProjectInspectionItem.project_id == project_id,
                ProjectInspectionItem.is_active.is_(True),
            )
        )
        or 0
    )
    zone_count = (
        session.scalar(
            select(func.count(ProjectZone.id)).where(
                ProjectZone.project_id == project_id
            )
        )
        or 0
    )

    task_counts: TaskCounts = {
        "DRAFT": 0,
        "PENDING": 0,
        "IN_PROGRESS": 0,
        "COMPLETED": 0,
        "CANCELLED": 0,
    }
    task_counts_visible = access.is_admin or bool(
        {"inspection_task.read", "inspection_task.inspect"}.intersection(
            permissions
        )
    )
    pending_reinspection_count = 0
    draft_tasks_missing_assignee = 0
    # IP-R30：不可由零筆推斷是否有權；可見性另回旗標，查詢沿用清單規則。
    if task_counts_visible:
        visible_filters = inspection_task_visibility_filters(
            session, project_id=project_id
        )
        rows = session.execute(
            select(InspectionTask.status, func.count(InspectionTask.id))
            .where(*visible_filters)
            .group_by(InspectionTask.status)
        ).all()
        for status, count in rows:
            task_counts[cast(TaskStatus, status)] = count

        available_drafts = select(InspectionTask.id).where(
            *visible_filters,
            InspectionTask.status == "DRAFT",
        )
        draft_count = (
            session.scalar(
                select(func.count()).select_from(available_drafts.subquery())
            )
            or 0
        )
        draft_tasks_missing_assignee = (
            session.scalar(
                select(func.count(InspectionTask.id)).where(
                    *visible_filters,
                    InspectionTask.status == "DRAFT",
                    InspectionTask.assignee_id.is_(None),
                )
            )
            or 0
        )

        # IP-R30：同任務可能有多個待重查項目，只計一次任務。
        pending_reinspection_count = (
            session.scalar(
                select(func.count(func.distinct(TaskInspectionItem.task_id)))
                .join(
                    InspectionTask,
                    InspectionTask.id == TaskInspectionItem.task_id,
                )
                .where(
                    *visible_filters,
                    InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
                    TaskInspectionItem.needs_reinspection.is_(True),
                )
            )
            or 0
        )
    else:
        draft_count = 0

    if project.lifecycle_state != "ACTIVE":
        permissions = frozenset(
            code
            for code in permissions
            if code.endswith((".read", ".read_history"))
            or (
                project.lifecycle_state == "CLOSED"
                and code.startswith("report.")
            )
        )

    # SHT-R58：看不到未核發報告的角色（查閱人員），數量只看已核發。
    sees_unissued_reports = (
        access.is_admin or "report.read_history" in access.project_permissions
    )
    unreported_count = count_unreported_completed_tasks(
        session, project_id, issued_only=not sees_unissued_reports
    )
    # #1267：有檢查表卻沒有任何未取消單時，提示建立
    # 任務。只對能建立任務者計算：總數不受任務可見性過濾，其餘人回 0，
    # 不洩漏他們看不到的任務數。結案與封存專案不再新增任務。
    can_create_tasks = access.is_admin or (
        "inspection_task.create" in access.project_permissions
    )
    live_task_count = (
        session.scalar(
            select(func.count(InspectionTask.id)).where(
                InspectionTask.project_id == project_id,
                InspectionTask.status != "CANCELLED",
            )
        )
        or 0
        if can_create_tasks
        else 0
    )
    create_tasks_pending = (
        can_create_tasks
        and project.lifecycle_state == "ACTIVE"
        and item_count > 0
        and live_task_count == 0
    )
    # IP-R30：準備工作以缺少資料為待辦，派出／重查則以尚有工作為待辦。
    step_data = (
        ("add_members", member_count, member_count == 0),
        ("add_inspection_items", item_count, item_count == 0),
        ("create_tasks", live_task_count, create_tasks_pending),
        ("dispatch_draft_tasks", draft_count, draft_count > 0),
        (
            "complete_reinspection",
            pending_reinspection_count,
            pending_reinspection_count > 0,
        ),
        ("create_report", unreported_count, unreported_count > 0),
    )
    next_steps: list[WorkflowStep] = [
        {"code": code, "count": count, "pending": pending}
        for code, count, pending in step_data
    ]
    primary_step = next(
        (step["code"] for step in next_steps if step["pending"]),
        None,
    )
    scope = ViewerScope(
        operator.id, access.is_admin, {project_id: access.project_permissions}
    )
    role = access.project_roles.get(project_id)
    if task_counts_visible:
        cards = summary_cards(session, scope, project_id)
        matrix, draft_total = summary_matrix(session, scope, project_id)
    else:
        cards = dict.fromkeys(
            (
                "waiting",
                "deficiency_open",
                "reportable",
                "dispatched_by_me_open",
                "overdue",
            ),
            0,
        )
        matrix = {
            "types": ["INTAKE", "BUILD", "TEST"],
            "rows": [],
            "totals": {
                "INTAKE": None,
                "BUILD": None,
                "TEST": None,
                "all": {"done": 0, "total": 0, "deficiency_open": 0},
            },
        }
        draft_total = None
    return {
        "cards": cards,
        "matrix": matrix,
        "draft_count": draft_total,
        "reports": summary_reports(session, scope, project_id),
        "onboarding": {
            "has_members": member_count > 0,
            "has_checklists": item_count > 0,
            "has_sheets": (
                has_any_sheet(session, scope, project_id)
                if task_counts_visible
                else False
            ),
        },
        # 進貨統計只給專案經理、查閱人員與 Admin（SHT-R105）。
        "can_view_intake_quantities": access.is_admin
        or role in ("manager", "viewer"),
        # 原始專案角色：不受結案／封存遮蔽，現場單張頁用它決定入口。
        "viewer_project_role": role,
        "project": {
            "id": project.id,
            "project_code": project.project_code,
            "name": project.name,
            "company_role": project.company_role,
            "lifecycle_state": project.lifecycle_state,
        },
        # 相關公司供結案後報告使用，不能沿用已過濾的 project.update。
        "can_update_companies": (
            project.lifecycle_state != "ARCHIVED"
            and (
                access.is_admin
                or "project.update" in access.project_permissions
            )
        ),
        "can_manage_lifecycle": (
            access.is_admin
            or access.has_all_projects_management
            or "project_member.manage" in access.project_permissions
        ),
        "viewer_permission_codes": sorted(permissions),
        # TPL-R09：與套用端點共用固定角色權限來源（工程師以上）。
        "can_apply_templates": (
            project.lifecycle_state == "ACTIVE"
            and (
                access.is_admin
                or "template.apply" in access.project_permissions
            )
        ),
        "member_count": member_count,
        "inspection_item_count": item_count,
        "zone_count": zone_count,
        "task_counts": task_counts,
        "task_counts_visible": task_counts_visible,
        "pending_reinspection_task_count": pending_reinspection_count,
        "draft_tasks_missing_assignee": draft_tasks_missing_assignee,
        "primary_step": primary_step,
        "next_steps": next_steps,
    }
