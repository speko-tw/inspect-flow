"""Task 的建立與狀態轉換規則（指派、地點、查核項目、派出、取消、完成）。"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.company_roles import company_role_inspection_level
from app.db.clock import utc_now
from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    User,
)
from app.services.audit import (
    record_audit_event,
)
from app.services.inspection_planning_locks import (
    _lock_plan,
    _lock_plan_and_task,
    _lock_task,
)
from app.services.inspection_planning_plans import _refresh_plan_status
from app.services.operator import get_current_operator
from app.services.permissions import (
    calculate_effective_access,
)
from app.services.planning_common import PlanningError, _require_permission


def _validate_location(
    session: Session,
    *,
    project_id: uuid.UUID,
    zone_id: uuid.UUID | None,
    location_text: str | None,
) -> str | None:
    # 依 IP-R10，專案一旦建立分區，Task 必須選同專案分區。
    normalized = location_text.strip() if location_text is not None else None
    normalized = normalized or None
    if normalized is not None and len(normalized) > 256:
        raise PlanningError("inspection_task.invalid_location")
    zone_ids = session.scalars(
        select(ProjectZone.id).where(ProjectZone.project_id == project_id)
    ).all()
    if zone_ids:
        if zone_id is None or zone_id not in zone_ids:
            raise PlanningError("inspection_task.invalid_zone")
    elif zone_id is not None:
        raise PlanningError("inspection_task.invalid_zone")
    return normalized


def _validate_assignee(
    session: Session,
    *,
    project_id: uuid.UUID,
    assignee_id: uuid.UUID | None,
) -> None:
    if assignee_id is None:
        return
    # 中央權限快照同時保留無角色成員身分，避免本服務直接查人員與成員表。
    access = calculate_effective_access(
        session, user_id=assignee_id, project_id=project_id
    )
    if (
        project_id not in access.project_memberships
        or not access.is_active
        or access.is_admin
        or "inspection_task.inspect" not in access.project_permissions
    ):
        raise PlanningError("inspection_task.invalid_assignee")
    # DOM-R97：待接受邀請者可先加入專案，但不能被指派新任務。
    assignee = session.get(User, assignee_id)
    if assignee is None or assignee.account_activation != "ready":
        raise PlanningError("inspection_task.invalid_assignee")


def _lock_project_items_for_snapshot(
    session: Session,
    *,
    project_id: uuid.UUID,
    item_ids: list[uuid.UUID],
    allow_inactive: bool = False,
    check_points: bool = True,
) -> list[uuid.UUID]:
    """依 IP-R03 先鎖來源項目再鎖 Plan，避免快照讀到舊標準。

    項目編輯會先鎖來源項目、再鎖其 Plan；此處沿用相同的鎖順序（#555），
    讓快照複製得以序列化，避免 Plan 與項目之間發生死結。

    以下情況會拒絕建立（IP-R02、IP-R14）：
    - ``item_ids`` 為空：``inspection_task.items_required``。
    - 任一項目不屬於該專案或不存在：
      ``inspection_task.invalid_project_item``。
    - 任一項目沒有任何點位：``inspection_task.item_without_points``。
    """
    from app.models import ProjectInspectionItem

    unique_ids = list(dict.fromkeys(item_ids))
    if not unique_ids:
        raise PlanningError("inspection_task.items_required")
    sources = session.scalars(
        select(ProjectInspectionItem)
        .where(
            ProjectInspectionItem.project_id == project_id,
            ProjectInspectionItem.id.in_(unique_ids),
        )
        .order_by(ProjectInspectionItem.id)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    ).all()
    if {source.id for source in sources} != set(unique_ids):
        raise PlanningError("inspection_task.invalid_project_item")
    if not allow_inactive and any(not source.is_active for source in sources):
        raise APIError(ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE, 409)
    if check_points:
        _ensure_project_items_have_points(session, unique_ids)
    return unique_ids


def _ensure_project_items_have_points(
    session: Session, item_ids: list[uuid.UUID]
) -> None:
    """IP-R20：持有來源鎖且確認可選用後，才檢查點位完整性。"""
    from app.models import ProjectInspectionPoint

    source_ids_with_points = set(
        session.scalars(
            select(ProjectInspectionPoint.project_inspection_item_id).where(
                ProjectInspectionPoint.project_inspection_item_id.in_(item_ids)
            )
        ).all()
    )
    # IP-R14：先鎖住來源項目再查點位，避免與項目 PATCH 並行時建立空快照。
    if source_ids_with_points != set(item_ids):
        raise PlanningError("inspection_task.item_without_points")


def _current_inspection_level(session: Session, project_id: uuid.UUID) -> str:
    """IP-R16：取專案**當下**的 ``company_role`` 對應的檢查層級。

    以共享鎖讀取專案列：與改角色的 PATCH 並行時，兩邊會序列化，
    新任務不會帶入剛被取代的舊層級。這裡排在 Plan 鎖之後，維持
    「來源項目 → Plan → 專案」的取鎖順序。
    """
    role = session.scalar(
        select(Project.company_role)
        .where(Project.id == project_id)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    level = company_role_inspection_level(role) if role else None
    if level is None:
        # 登記表在 ORM 寫入前就擋下未登記的角色（DOM-R76），正常不會到這。
        raise RuntimeError(
            f"Project {project_id} has no registered inspection level"
        )
    return level


def create_inspection_task(
    session: Session,
    *,
    plan: InspectionPlan,
    name: str,
    project_inspection_item_ids: list[uuid.UUID],
    zone_id: uuid.UUID | None = None,
    location_text: str | None = None,
    assignee_id: uuid.UUID | None = None,
) -> InspectionTask:
    """依 IP-R02 建立多項目 DRAFT Task；名稱與來源無效時拒絕。"""
    operator_id = _require_permission(
        session, plan.project_id, "inspection_task.create"
    )
    normalized_name = _validate_task_name(name)
    project_inspection_item_ids = _lock_project_items_for_snapshot(
        session,
        project_id=plan.project_id,
        item_ids=project_inspection_item_ids,
    )
    locked_plan = _lock_plan(session, plan.id)
    if locked_plan is None or locked_plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    _validate_assignee(
        session,
        project_id=locked_plan.project_id,
        assignee_id=assignee_id,
    )
    normalized_location = _validate_location(
        session,
        project_id=locked_plan.project_id,
        zone_id=zone_id,
        location_text=location_text,
    )
    task = InspectionTask(
        plan_id=locked_plan.id,
        project_id=locked_plan.project_id,
        zone_id=zone_id,
        name=normalized_name,
        location_text=normalized_location,
        inspection_level=_current_inspection_level(
            session, locked_plan.project_id
        ),
        assignee_id=assignee_id,
        created_by=operator_id,
        updated_by=operator_id,
    )
    session.add(task)
    session.flush()
    from app.services.inspection_planning_snapshots import create_task_items

    create_task_items(
        session,
        task=task,
        project_inspection_item_ids=project_inspection_item_ids,
        operator_id=operator_id,
    )
    _refresh_plan_status(session, locked_plan)
    return task


def _validate_task_name(name: str) -> str:
    """依 IP-R17 將任務名稱 trim 後限制為 1～128 字元。"""
    normalized = name.strip()
    if not normalized or len(normalized) > 128:
        raise PlanningError("inspection_task.invalid_name")
    return normalized


def rename_inspection_task(
    session: Session,
    task: InspectionTask,
    *,
    name: str,
) -> InspectionTask:
    """依 IP-R17 修改未完成任務名稱並留下修改前後值。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.manage"
    )
    normalized = _validate_task_name(name)
    plan, locked_task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or locked_task.status not in {
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
    }:
        raise PlanningError("inspection_task.invalid_transition")
    before = locked_task.name
    if before == normalized:
        # 名稱未變等於沒有修改：不動 updated_by／updated_at，也不寫稽核，
        # 避免不同操作者的空改名被誤記為最後修改人（IP-R17）。
        return locked_task
    locked_task.name = normalized
    locked_task.updated_by = operator_id
    session.flush()
    record_audit_event(
        session,
        "inspection_task.renamed",
        entity_id=locked_task.id,
        project_id=locked_task.project_id,
        before={"name": before},
        after={"name": normalized},
    )
    return locked_task


def assign_inspection_task(
    session: Session,
    task: InspectionTask,
    *,
    assignee_id: uuid.UUID | None,
) -> InspectionTask:
    """設定建議指派人；封存 Plan 或無效候選人時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.assign"
    )
    plan, locked_task = _lock_plan_and_task(session, task.id)
    if plan is None or plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    _validate_assignee(
        session,
        project_id=locked_task.project_id,
        assignee_id=assignee_id,
    )
    locked_task.assignee_id = assignee_id
    locked_task.updated_by = operator_id
    session.flush()
    return locked_task


def update_task_location(
    session: Session,
    task: InspectionTask,
    *,
    zone_id: uuid.UUID | None,
    location_text: str | None,
) -> InspectionTask:
    """依 IP-R10 更新 Task 地點；封存或狀態已鎖定時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.manage"
    )
    plan, task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status not in {"DRAFT", "PENDING", "IN_PROGRESS"}:
        raise PlanningError("inspection_task.location_locked")
    normalized = _validate_location(
        session,
        project_id=task.project_id,
        zone_id=zone_id,
        location_text=location_text,
    )
    before: dict[str, object] = {}
    after: dict[str, object] = {}
    if task.zone_id != zone_id:
        before["zone_id"] = task.zone_id
        after["zone_id"] = zone_id
    if task.location_text != normalized:
        before["location_text"] = task.location_text
        after["location_text"] = normalized
    task.zone_id = zone_id
    task.location_text = normalized
    task.updated_by = operator_id
    session.flush()
    if before:
        record_audit_event(
            session,
            "inspection_task.location_updated",
            entity_id=task.id,
            project_id=task.project_id,
            before=before,
            after={**after, "task_name": task.name},
        )
    return task


def _ensure_draft_task_editable(
    plan: InspectionPlan | None, task: InspectionTask
) -> None:
    """依 IP-R20 檢查 Plan 未封存且 Task 仍為 DRAFT；封存優先。"""
    if plan is None or plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if task.status != "DRAFT":
        raise PlanningError("inspection_task.invalid_transition")


def update_draft_task_items(
    session: Session,
    task: InspectionTask,
    *,
    item_ids: list[uuid.UUID],
) -> InspectionTask:
    """依 IP-R20 僅重建未派出 Task 的項目與快照。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.manage"
    )
    task_reference = session.get(InspectionTask, task.id)
    if task_reference is None:
        raise PlanningError("inspection_task.not_found")
    # 規格要求先判斷 Plan 與 Task 狀態、再驗證項目；入口先做無鎖預檢，
    # 讓封存 Plan 或已派出 Task 送壞項目時也穩定回 409。鎖後會再複檢。
    _ensure_draft_task_editable(
        session.get(InspectionPlan, task_reference.plan_id), task_reference
    )
    if not item_ids:
        raise PlanningError("inspection_task.items_required")
    if len(item_ids) > 200 or len(set(item_ids)) != len(item_ids):
        raise PlanningError("request.validation_failed")

    # 鎖序為來源項目 → Plan → Task，與建立任務及修改來源項目相同，
    # 重建快照才不會讀到併發修改前的標準（#555）。
    _lock_project_items_for_snapshot(
        session,
        project_id=task.project_id,
        item_ids=item_ids,
        allow_inactive=True,
        check_points=False,
    )
    plan = _lock_plan(session, task_reference.plan_id)
    locked_task = _lock_task(session, task.id)
    if plan is None or locked_task is None:
        raise PlanningError("inspection_task.not_found")
    # 取得鎖前的預檢可能已過時，鎖後必須複檢。
    _ensure_draft_task_editable(plan, locked_task)

    # 等鎖期間同一 Task 的項目可能已被其他請求取代，舊項目集合一律
    # 在持鎖後重讀，稽核的 before 與是否有變動才會正確。
    old_items = session.scalars(
        select(TaskInspectionItem)
        .where(TaskInspectionItem.task_id == locked_task.id)
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
        .execution_options(populate_existing=True)
    ).all()
    old_ids = [row.project_inspection_item_id for row in old_items]
    # IP-R24：持鎖後以真正的舊集合判定保留，不能新加入停用項目。
    newly_selected = set(item_ids) - set(old_ids)
    if (
        newly_selected
        and session.scalar(
            select(ProjectInspectionItem.id)
            .where(
                ProjectInspectionItem.id.in_(newly_selected),
                ProjectInspectionItem.is_active.is_(False),
            )
            .limit(1)
        )
        is not None
    ):
        raise APIError(ErrorCode.PROJECT_INSPECTION_ITEM_INACTIVE, 409)
    _ensure_project_items_have_points(session, item_ids)
    # 集合相同就不重建：DRAFT 的快照由 IP-R04 隨來源項目修改同步，
    # 內容必已是最新；重建只會換掉 id 並留下沒有意義的稽核。
    if set(old_ids) == set(item_ids):
        return locked_task

    titles = dict(
        session.execute(
            select(ProjectInspectionItem.id, ProjectInspectionItem.title)
            .where(ProjectInspectionItem.id.in_(set(old_ids) | set(item_ids)))
            .execution_options(populate_existing=True)
        ).all()
    )
    # 稽核欄位用 {項目 id: 名稱} 對照：ALG-R10 會把 list 排序，元素是
    # dict 時無法比較；對照表既保留 id 與名稱，也不依賴順序。
    before_items = {str(item_id): titles[item_id] for item_id in old_ids}
    after_items = {str(item_id): titles[item_id] for item_id in item_ids}
    # DRAFT 沒有結果，舊 Snapshot 不保留；資料庫 FK cascade 會一併
    # 清除其下的點位、標準與證據需求，避免留下過期快照。
    for row in old_items:
        session.delete(row)
    session.flush()
    from app.services.inspection_planning_snapshots import create_task_items

    create_task_items(
        session,
        task=locked_task,
        project_inspection_item_ids=item_ids,
        operator_id=operator_id,
    )
    locked_task.updated_by = operator_id
    # 同一人連續修改時 updated_by 不變，onupdate 不會觸發，故顯式更新。
    locked_task.updated_at = utc_now()
    session.flush()
    record_audit_event(
        session,
        "inspection_task.items_updated",
        entity_id=locked_task.id,
        project_id=locked_task.project_id,
        before={"items": before_items},
        after={"items": after_items, "task_name": locked_task.name},
    )
    return locked_task


def dispatch_inspection_task(
    session: Session, task: InspectionTask
) -> InspectionTask:
    """依 IP-R09 派出 DRAFT Task；封存或非草稿時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.dispatch"
    )
    plan, task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status != "DRAFT":
        raise PlanningError("inspection_task.invalid_transition")
    task.status = "PENDING"
    if task.dispatched_at is None:
        task.dispatched_at = utc_now()
    task.updated_by = operator_id
    session.flush()
    _refresh_plan_status(session, plan)
    return task


def delete_draft_inspection_task(
    session: Session, task: InspectionTask
) -> None:
    """依 IP-R07 刪除未派 Task；封存或已派出時拒絕。"""
    _require_permission(
        session, task.project_id, "inspection_task.delete_draft"
    )
    plan, task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status != "DRAFT":
        raise PlanningError("inspection_task.invalid_transition")
    item_count = (
        session.scalar(
            select(func.count())
            .select_from(TaskInspectionItem)
            .where(TaskInspectionItem.task_id == task.id)
        )
        or 0
    )
    task_id = task.id
    before = {
        "project_id": str(task.project_id),
        "status": task.status,
        "item_count": item_count,
        "task_name": task.name,
    }
    session.delete(task)
    session.flush()
    record_audit_event(
        session,
        "inspection_task.deleted",
        entity_id=task_id,
        project_id=task.project_id,
        before=before,
        after=None,
    )
    _refresh_plan_status(session, plan)


def cancel_inspection_task(
    session: Session, task: InspectionTask, *, reason: str
) -> InspectionTask:
    """依 IP-R07 取消已派出且未完成的 Task；封存、狀態或原因無效時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.cancel"
    )
    plan, task = _lock_plan_and_task(session, task.id)
    normalized = reason.strip()
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status not in {"PENDING", "IN_PROGRESS"}:
        raise PlanningError("inspection_task.invalid_transition")
    if not normalized:
        raise PlanningError("inspection_task.reason_required")
    before_status = task.status
    task.cancelled_from_status = before_status
    task.cancellation_reason = normalized
    task.status = "CANCELLED"
    task.updated_by = operator_id
    session.flush()
    record_audit_event(
        session,
        "inspection_task.cancelled",
        entity_id=task.id,
        project_id=task.project_id,
        before={"status": before_status},
        after={
            "status": "CANCELLED",
            "cancellation_reason": normalized,
            "task_name": task.name,
        },
    )
    _refresh_plan_status(session, plan)
    return task


def restore_inspection_task(
    session: Session, task: InspectionTask
) -> InspectionTask:
    """依 IP-R07 恢復 Task；封存或非取消狀態時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.cancel"
    )
    plan, task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status != "CANCELLED":
        raise PlanningError("inspection_task.invalid_transition")
    restored = task.cancelled_from_status
    if restored not in {"PENDING", "IN_PROGRESS"}:
        raise PlanningError("inspection_task.invalid_transition")
    before_status = task.status
    from app.models import ProjectInspectionItem
    from app.services.inspection_planning_snapshots import refresh_task_item
    from app.services.inspection_results import void_item_results

    # 依 IP-R07，取消期間不改快照；恢復時依修訂紀錄辨別
    # KD-55 的重查與文字更正，保留受影響項目的歷史。
    task_items = session.scalars(
        select(TaskInspectionItem)
        .where(TaskInspectionItem.task_id == task.id)
        .order_by(TaskInspectionItem.id)
        .with_for_update()
    ).all()
    refreshes = []
    for task_item in task_items:
        snapshot_revision = session.scalar(
            select(
                func.max(TaskRequirementSnapshot.source_standard_revision)
            ).where(
                TaskRequirementSnapshot.task_inspection_item_id
                == task_item.id,
                TaskRequirementSnapshot.is_current.is_(True),
            )
        )
        source_item = session.get(
            ProjectInspectionItem, task_item.project_inspection_item_id
        )
        if source_item is None or snapshot_revision is None:
            continue
        if snapshot_revision >= source_item.standard_revision:
            continue
        changes = session.scalars(
            select(ProjectInspectionItemChange)
            .where(
                ProjectInspectionItemChange.project_inspection_item_id
                == source_item.id,
                ProjectInspectionItemChange.after_revision > snapshot_revision,
            )
            .order_by(ProjectInspectionItemChange.after_revision)
        ).all()
        refreshes.append(
            (
                task_item,
                source_item,
                any(change.reinspection_required for change in changes),
            )
        )
    # CMV-R15：先收集重查項目，在恢復鎖內以一次 UPDATE 作廢結果。
    with_results = void_item_results(
        session, [item.id for item, _, reinspect in refreshes if reinspect]
    )
    for task_item, source_item, reinspect in refreshes:
        if reinspect:
            if task_item.id in with_results:
                task_item.needs_reinspection = True
            task_item.item_status = "PENDING"
        refresh_task_item(
            session,
            task_item=task_item,
            source_item=source_item,
            operator_id=operator_id,
            superseded_reason=(
                "STANDARD_CHANGED" if reinspect else "TEXT_CORRECTED"
            ),
        )
        task_item.updated_by = operator_id
    task.status = restored
    task.cancelled_from_status = None
    task.cancellation_reason = None
    task.updated_by = operator_id
    session.flush()
    record_audit_event(
        session,
        "inspection_task.restored",
        entity_id=task.id,
        project_id=task.project_id,
        before={"status": before_status},
        after={"status": restored, "task_name": task.name},
    )
    _refresh_plan_status(session, plan)
    return task


def start_inspection_task(
    session: Session, task: InspectionTask
) -> InspectionTask:
    """開始待辦 Task；無查核權限、封存或狀態不符時拒絕。"""
    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=task.project_id
    )
    if (
        not access.is_admin
        and "inspection_task.inspect" not in access.project_permissions
    ):
        raise PlanningError("authorization.forbidden")
    plan, task = _lock_plan_and_task(session, task.id)
    if plan is not None and plan.is_archived:
        raise PlanningError("inspection_plan.archived")
    if plan is None or task.status != "PENDING":
        raise PlanningError("inspection_task.invalid_transition")
    task.status = "IN_PROGRESS"
    task.started_by = operator.id
    task.started_by_snapshot = {
        "name_zh": operator.name_zh,
        "source": "event_time",
    }
    task.started_at = utc_now()
    task.updated_by = operator.id
    session.flush()
    _refresh_plan_status(session, plan)
    return task


def complete_inspection_task(
    session: Session,
    task: InspectionTask,
    *,
    proxy_entry: bool = False,
    actual_inspector: str | None = None,
    actual_inspector_identity_type: str | None = None,
    actual_inspector_project_member_id: str | None = None,
) -> InspectionTask:
    """CMV-R09：預檢與完成使用同一驗證器，保留既有服務入口。"""
    from app.services.completion_validation import complete_task

    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=task.project_id
    )
    if not access.is_admin and (
        not access.is_active
        or "inspection_task.inspect" not in access.project_permissions
        or task.project_id not in access.project_memberships
    ):
        raise PlanningError("authorization.forbidden")
    return complete_task(
        session,
        task,
        proxy_entry=proxy_entry,
        actual_inspector=actual_inspector,
        actual_inspector_identity_type=actual_inspector_identity_type,
        actual_inspector_project_member_id=(
            actual_inspector_project_member_id
        ),
    )
