"""專案查核項目修改時，重算受影響 Task 與 Plan 的規則（KD-55）。"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    InspectionPlan,
    InspectionTask,
    ProjectInspectionItemChange,
    TaskInspectionItem,
)
from app.services.audit import (
    record_audit_event,
)
from app.services.inspection_planning_plans import _refresh_plan_status
from app.services.planning_common import PlanningError, _require_permission


def update_project_item_usage(
    session: Session,
    *,
    item_id: uuid.UUID,
    before_data: dict[str, object],
    reinspection_required: bool,
    after_data: dict[str, object] | None = None,
) -> dict[uuid.UUID, str]:
    """依 KD-55 更新使用此項目的 Task 快照與項目級重查狀態。

    呼叫端須先於同一交易修改來源項目；修訂未遞增或 Plan 封存時拒絕。
    回傳取鎖後、修改前的 Task 狀態，供回應描述實際採用的轉換。
    """
    from app.models import ProjectInspectionItem
    from app.services.inspection_planning_snapshots import (
        load_task_item_refresh_context,
        refresh_task_item,
    )

    with session.no_autoflush:
        source = session.get(ProjectInspectionItem, item_id)
        if source is None:
            raise PlanningError("project_inspection_item.not_found")
        operator_id = _require_permission(
            session, source.project_id, "project_inspection_item.edit"
        )
        supplied_revision = before_data.get("standard_revision")
        before_revision = (
            supplied_revision
            if isinstance(supplied_revision, int)
            else source.standard_revision - 1
        )
        if source.standard_revision <= before_revision:
            raise PlanningError(
                "project_inspection_item.revision_not_increased"
            )
        task_items = session.scalars(
            select(TaskInspectionItem)
            .where(TaskInspectionItem.project_inspection_item_id == item_id)
            .order_by(TaskInspectionItem.task_id, TaskInspectionItem.id)
        ).all()
        task_ids = sorted({task_item.task_id for task_item in task_items})
        tasks = (
            session.scalars(
                select(InspectionTask)
                .where(InspectionTask.id.in_(task_ids))
                .order_by(InspectionTask.plan_id, InspectionTask.id)
            ).all()
            if task_ids
            else []
        )
        # 來源項目已先鎖定；再依 Plan、Task、項目明細的固定順序
        # 取得寫鎖，避免與建立 Task 的快照交易死鎖（IP-R03、#555）。
        plan_ids = sorted({task.plan_id for task in tasks})
        plans = (
            session.scalars(
                select(InspectionPlan)
                .where(InspectionPlan.id.in_(plan_ids))
                .order_by(InspectionPlan.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).all()
            if plan_ids
            else []
        )
        plan_by_id = {plan.id: plan for plan in plans}
        if any(plan.is_archived for plan in plans):
            raise PlanningError("inspection_plan.archived")
        locked_tasks = (
            session.scalars(
                select(InspectionTask)
                .where(InspectionTask.id.in_(task_ids))
                .order_by(InspectionTask.plan_id, InspectionTask.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).all()
            if task_ids
            else []
        )
        task_by_id = {task.id: task for task in locked_tasks}
        task_item_ids = [task_item.id for task_item in task_items]
        if task_item_ids:
            task_items = session.scalars(
                select(TaskInspectionItem)
                .where(TaskInspectionItem.id.in_(task_item_ids))
                .order_by(TaskInspectionItem.task_id, TaskInspectionItem.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).all()

    session.add(
        ProjectInspectionItemChange(
            project_inspection_item_id=item_id,
            before_revision=before_revision,
            after_revision=source.standard_revision,
            reinspection_required=reinspection_required,
            before_data=before_data,
            after_data=after_data
            or {
                "title": source.title,
                "instruction": source.instruction,
                "standard_revision": source.standard_revision,
            },
            created_by=operator_id,
            updated_by=operator_id,
        )
    )
    old_status = {task.id: task.status for task in locked_tasks}
    refreshable_items = [
        task_item
        for task_item in task_items
        if (
            (task := task_by_id.get(task_item.task_id)) is not None
            and task.plan_id in plan_by_id
            and task.status != "CANCELLED"
        )
    ]
    # 同一來源的標準與目前快照只讀一次，避免關聯 Task 數推高 SELECT。
    refresh_context = load_task_item_refresh_context(
        session, task_items=refreshable_items, source_item=source
    )
    from app.services.inspection_results import void_item_results

    # CMV-R15：只處理已派出且未取消的受影響項目；批次 UPDATE
    # 與 FEV 的快照／照片作廢共用目前交易及 Plan→Task 鎖。
    with_results = (
        void_item_results(
            session,
            [
                item.id
                for item in refreshable_items
                if task_by_id[item.task_id].status != "DRAFT"
            ],
        )
        if reinspection_required
        else set()
    )
    plans_to_refresh: dict[uuid.UUID, InspectionPlan] = {}
    for task_item in task_items:
        task = task_by_id.get(task_item.task_id)
        plan = plan_by_id.get(task.plan_id) if task else None
        if task is None or plan is None:
            continue
        # 依 IP-R07，取消中的 Task 到恢復時才套用目前標準。
        if task.status == "CANCELLED":
            continue
        refresh_task_item(
            session,
            task_item=task_item,
            source_item=source,
            operator_id=operator_id,
            superseded_reason=(
                "STANDARD_CHANGED"
                if reinspection_required
                else "TEXT_CORRECTED"
            ),
            retain_history=task.status != "DRAFT",
            context=refresh_context,
        )
        # CMV-AC35：舊完成任務即使無逐項資料，退回時也須標待重查。
        # IP-R04 的無資料不標記適用於尚未完成的任務。
        # DRAFT 原位更新，不標待重查。
        if task.status == "DRAFT":
            task_item.needs_reinspection = False
        elif reinspection_required:
            if (
                task_item.id in with_results
                or old_status[task.id] == "COMPLETED"
            ):
                task_item.needs_reinspection = True
            task_item.item_status = "PENDING"
            if task.status == "COMPLETED":
                task.status = "IN_PROGRESS"
                task.completed_by = None
                task.completed_at = None
                task.completed_by_snapshot = None
                task.proxy_entry = False
                task.actual_inspector = None
                task.actual_inspector_identity_type = None
                task.actual_inspector_project_member_id = None
                task.actual_inspector_user_id = None
        # FEV-AC17／IP-R04：文字更正不清除先前仍待補查的狀態。
        task_item.updated_by = operator_id
        task.updated_by = operator_id
        plans_to_refresh[plan.id] = plan
    # 同一 Plan 的多個受影響 Task 共用一次狀態重算，避免重複載入整份計畫。
    for plan_id in sorted(plans_to_refresh):
        _refresh_plan_status(session, plans_to_refresh[plan_id])
    before: dict[str, str | bool | None] = {
        "reinspection_required": None,
    }
    after: dict[str, str | bool | None] = {
        "reinspection_required": reinspection_required,
    }
    if before_data.get("title") != source.title:
        before["title"] = str(before_data.get("title", ""))
        after["title"] = source.title
    if before_data.get("instruction") != source.instruction:
        before["instruction"] = str(before_data.get("instruction", ""))
        after["instruction"] = source.instruction
    record_audit_event(
        session,
        "project_inspection_item.updated",
        entity_id=item_id,
        project_id=source.project_id,
        before=before,
        after=after,
    )
    session.flush()
    return old_status
