"""Task 的建立與狀態轉換規則（指派、地點、查核項目、派出、取消、完成）。"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.company_roles import company_role_inspection_level
from app.db.clock import utc_now
from app.models import (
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
from app.services.inspection_planning_locks import _lock_task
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


def _current_inspection_level(session: Session, project_id: uuid.UUID) -> str:
    """IP-R16：取專案**當下**的 ``company_role`` 對應的檢查層級。

    以共享鎖讀取專案列：與改角色的 PATCH 並行時，兩邊會序列化，
    新任務不會帶入剛被取代的舊層級；開單的正式鎖序由
    inspection_planning_open 統一管理。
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
    locked_task = _lock_task(session, task.id)
    if locked_task.status not in {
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
        task_id=locked_task.id,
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
    """設定建議指派人；專案不可寫或無效候選人時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.assign"
    )
    locked_task = _lock_task(session, task.id)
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
    task = _lock_task(session, task.id)
    if task.status not in {"DRAFT", "PENDING", "IN_PROGRESS"}:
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
            task_id=task.id,
            before=before,
            after={**after, "task_name": task.name},
        )
    return task


def dispatch_inspection_task(
    session: Session, task: InspectionTask
) -> InspectionTask:
    """依 IP-R09 派出 DRAFT Task；封存或非草稿時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.dispatch"
    )
    task = _lock_task(session, task.id)
    if task.status != "DRAFT":
        raise PlanningError("inspection_task.invalid_transition")
    task.status = "PENDING"
    if task.dispatched_at is None:
        task.dispatched_at = utc_now()
    task.dispatched_by = operator_id
    task.updated_by = operator_id
    session.flush()
    return task


def delete_draft_inspection_task(
    session: Session, task: InspectionTask
) -> None:
    """依 IP-R07 刪除未派 Task；封存或已派出時拒絕。"""
    _require_permission(session, task.project_id, "inspection_task.delete")
    task = _lock_task(session, task.id)
    if task.status != "DRAFT":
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
        task_id=task_id,
        before=before,
        after=None,
    )


def cancel_inspection_task(
    session: Session, task: InspectionTask, *, reason: str
) -> InspectionTask:
    """依 IP-R07 取消已派出且未完成的 Task；封存、狀態或原因無效時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.cancel"
    )
    task = _lock_task(session, task.id)
    normalized = reason.strip()
    if task.status not in {"PENDING", "IN_PROGRESS"}:
        raise PlanningError("inspection_task.invalid_transition")
    if not normalized:
        raise PlanningError("inspection_task.reason_required")
    before_status = task.status
    task.cancelled_from_status = before_status
    task.cancellation_reason = normalized
    task.status = "CANCELLED"
    task.cancelled_at = utc_now()
    task.cancelled_by = operator_id
    task.updated_by = operator_id
    session.flush()
    record_audit_event(
        session,
        "inspection_task.cancelled",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"status": before_status},
        after={
            "status": "CANCELLED",
            "cancellation_reason": normalized,
            "task_name": task.name,
        },
    )
    return task


def restore_inspection_task(
    session: Session, task: InspectionTask
) -> InspectionTask:
    """依 IP-R07 恢復 Task；封存或非取消狀態時拒絕。"""
    operator_id = _require_permission(
        session, task.project_id, "inspection_task.cancel"
    )
    task = _lock_task(session, task.id)
    if task.status != "CANCELLED":
        raise PlanningError("inspection_task.invalid_transition")
    restored = task.cancelled_from_status
    if restored not in {"PENDING", "IN_PROGRESS"}:
        raise PlanningError("inspection_task.invalid_transition")
    before_status = task.status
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
                task_item.needs_reinspection = False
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
    task.cancelled_at = None
    task.cancelled_by = None
    task.updated_by = operator_id
    session.flush()
    record_audit_event(
        session,
        "inspection_task.restored",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"status": before_status},
        after={"status": restored, "task_name": task.name},
    )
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
    from app.services.lock_rows import lock_rows
    from app.services.project_lifecycle import require_task_writable

    require_task_writable(session, task.id)
    tasks = lock_rows(session, InspectionTask, [task.id])
    if not tasks:
        raise PlanningError("inspection_task.not_found")
    task = tasks[0]
    if task.status != "PENDING":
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
    return task


def complete_inspection_task(
    session: Session,
    task: InspectionTask,
    *,
    proxy_entry: bool = False,
    actual_inspector: str | None = None,
    actual_inspector_identity_type: str | None = None,
    actual_inspector_project_member_id: str | None = None,
    inspection_date: str | None = None,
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
        inspection_date=inspection_date,
        proxy_entry=proxy_entry,
        actual_inspector=actual_inspector,
        actual_inspector_identity_type=actual_inspector_identity_type,
        actual_inspector_project_member_id=(
            actual_inspector_project_member_id
        ),
    )
