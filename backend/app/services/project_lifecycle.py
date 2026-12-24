"""DOM-R94：專案生命週期的交易、鎖定與寫入政策。"""

from hashlib import sha256
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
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


def lock_lifecycle(
    session: Session, project_id: UUID, *, exclusive: bool = True
) -> Project:
    """先取得生命週期交易鎖再讀狀態，保留內容既有的細粒度鎖序。

    PostgreSQL 內容寫入共用 advisory lock，狀態轉換獨占同一把鎖；
    不先鎖專案列，避免阻塞既有項目／任務的鎖序。SQLite 維持
    no-op UPDATE 取得寫鎖，並保留 updated_at，避免變更顯示時間。
    """
    if session.get_bind().dialect.name == "postgresql":
        digest = sha256(f"project-lifecycle:{project_id}".encode()).digest()
        key = int.from_bytes(digest[:8], "big", signed=True)
        lock = (
            func.pg_advisory_xact_lock
            if exclusive
            else func.pg_advisory_xact_lock_shared
        )
        session.execute(select(lock(key)))
    else:
        session.execute(
            update(Project)
            .where(Project.id == project_id)
            .values(
                lifecycle_revision=Project.lifecycle_revision,
                updated_at=Project.updated_at,
            )
            .execution_options(synchronize_session=False)
        )
    project = session.scalars(
        select(Project)
        .where(Project.id == project_id)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if project is None:
        raise LifecycleError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return project


def require_project_writable(
    session: Session,
    project_id: UUID,
    *,
    report: bool = False,
    companies: bool = False,
) -> Project:
    """在寫入交易持鎖到提交；結案保留報告與相關公司，封存拒絕所有內容寫入。"""
    project = lock_lifecycle(session, project_id, exclusive=False)
    if project.lifecycle_state == "ARCHIVED":
        raise LifecycleError(ErrorCode.PROJECT_ARCHIVED)
    if project.lifecycle_state == "CLOSED" and not (report or companies):
        raise LifecycleError(ErrorCode.PROJECT_CLOSED)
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
        raise LifecycleError(ErrorCode.PROJECT_LIFECYCLE_CONFLICT)
    event_type = _TRANSITIONS.get((before_state, state))
    if event_type is None:
        raise LifecycleError(ErrorCode.PROJECT_INVALID_TRANSITION)
    reason = (reason or "").strip()
    if event_type == "project.restored" and not reason:
        raise LifecycleError(ErrorCode.PROJECT_RESTORE_REASON_REQUIRED, 422)
    if len(reason) > 1000:
        raise LifecycleError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    operator = get_current_operator(session)
    if state == "ARCHIVED":
        # 產製分段提交；先在已持有的生命週期鎖內回收已過租約的紀錄
        # （中斷或升版會留下永遠不結束的 RUNNING），晚到的 worker 因此
        # 搶不到終態寫入；仍有未逾時的才拒絕，避免中途凍結後仍落檔。
        from app.services.report_generation import recover_expired_attempts

        recover_expired_attempts(
            session,
            actor_id=operator.id,
            project_id=project_id,
            commit=False,
        )
        if session.scalar(
            select(ReportGenerationAttempt.id)
            .join(Report, Report.id == ReportGenerationAttempt.report_id)
            .where(
                Report.project_id == project_id,
                ReportGenerationAttempt.status == "RUNNING",
            )
            .limit(1)
        ):
            raise LifecycleError(ErrorCode.PROJECT_GENERATION_IN_PROGRESS)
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
        raise LifecycleError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    require_project_writable(session, task.project_id)
