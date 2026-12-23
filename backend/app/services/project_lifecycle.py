"""DOM-R94：專案生命週期的交易、鎖定與寫入政策。"""

from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import InspectionTask, Project, Report, ReportGenerationAttempt
from app.services.audit import record_audit_event
from app.services.operator import get_current_operator

STATES = ("ACTIVE", "CLOSED", "ARCHIVED")
_TRANSITIONS = {
    ("ACTIVE", "CLOSED"): "project.closed",
    ("CLOSED", "ARCHIVED"): "project.archived",
    ("ARCHIVED", "CLOSED"): "project.restored",
    ("CLOSED", "ACTIVE"): "project.restored",
}


class LifecycleError(ValueError):
    """由 API 邊界轉為穩定錯誤碼，CLI 也使用同一政策。"""

    def __init__(self, code: str, status: int = 409):
        self.code = code
        self.status = status
        super().__init__(code)


def lock_lifecycle(session: Session, project_id: UUID) -> Project:
    """先取得交易寫鎖再讀狀態；SQLite 與 PostgreSQL 共用同一路徑。

    no-op UPDATE 同時取得 SQLite 寫鎖與 PostgreSQL 列鎖。明確保留
    updated_at，避免一般寫入守門改變專案顯示的修改時間。
    """
    found = session.scalar(
        update(Project)
        .where(Project.id == project_id)
        .values(
            lifecycle_revision=Project.lifecycle_revision,
            updated_at=Project.updated_at,
        )
        .returning(Project.id)
        .execution_options(synchronize_session=False)
    )
    if found is None:
        raise LifecycleError("resource.not_found", 404)
    return session.scalars(
        select(Project)
        .where(Project.id == project_id)
        .execution_options(populate_existing=True)
    ).one()


def require_project_writable(
    session: Session, project_id: UUID, *, report: bool = False
) -> Project:
    """在寫入交易持鎖到提交；結案保留報告、封存拒絕所有內容寫入。"""
    project = lock_lifecycle(session, project_id)
    if project.lifecycle_state == "ARCHIVED":
        raise LifecycleError("project.archived")
    if project.lifecycle_state == "CLOSED" and not report:
        raise LifecycleError("project.closed")
    return project


def cancel_pending_removal(session: Session, project_id: UUID) -> None:
    """#1109 接點：恢復或內容變動時取消待移出申請。

    目前尚無申請資料；後續切片只在這裡接取消與同交易稽核，不預建表。
    後續刪除裁定若取代申請流程，亦只需調整此接點。
    """


def transition_project(
    session: Session,
    project_id: UUID,
    *,
    state: str,
    expected_revision: int,
    reason: str | None,
) -> Project:
    """DOM-R94：僅沿合法路徑轉換，恢復必填原因且同交易記錄稽核。"""
    project = lock_lifecycle(session, project_id)
    before_state = project.lifecycle_state
    if project.lifecycle_revision != expected_revision:
        raise LifecycleError("project.lifecycle_conflict")
    event_type = _TRANSITIONS.get((before_state, state))
    if event_type is None:
        raise LifecycleError("project.invalid_transition")
    reason = (reason or "").strip()
    if event_type == "project.restored" and not reason:
        raise LifecycleError("project.restore_reason_required", 422)
    if len(reason) > 1000:
        raise LifecycleError("request.validation_failed", 422)
    # 產製分段提交；RUNNING 租約結束前不能封存，避免中途凍結後仍落檔。
    if state == "ARCHIVED" and session.scalar(
        select(ReportGenerationAttempt.id)
        .join(Report, Report.id == ReportGenerationAttempt.report_id)
        .where(
            Report.project_id == project_id,
            ReportGenerationAttempt.status == "RUNNING",
        )
        .limit(1)
    ):
        raise LifecycleError("project.generation_in_progress")
    operator = get_current_operator(session)
    project.lifecycle_state = state
    project.lifecycle_revision += 1
    project.archived_at = utc_now() if state == "ARCHIVED" else None
    project.updated_by = operator.id
    cancel_pending_removal(session, project_id)
    record_audit_event(
        session,
        event_type,
        entity_id=project_id,
        project_id=project_id,
        before={"state": before_state},
        after={"state": state, **({"reason": reason} if reason else {})},
    )
    session.flush()
    return project


def require_task_writable(session: Session, task_id: UUID) -> None:
    """串流本文或影像排隊後重取專案鎖，避免沿用已釋放交易的守門結果。"""
    task = session.get(InspectionTask, task_id)
    if task is None:
        raise LifecycleError("resource.not_found", 404)
    require_project_writable(session, task.project_id)
