"""RPT-R42：提供查驗單作廢與報告收錄間的鎖定接點。"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.models import (
    Evidence,
    InspectionResult,
    InspectionTask,
    Report,
    ReportSelection,
    ReportSeries,
    ReportTemplateVersion,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)
from app.services.report_state import lock_report_row, lock_template_row

_OPEN_STATES = ("DRAFT", "GENERATING", "PENDING_ISSUE")
_VISIBLE_STATES = (*_OPEN_STATES, "ISSUED")


class ReportReferenceChangedError(RuntimeError):
    """鎖單後報告收錄集合改變，呼叫端應回滾並重試整筆交易。"""


def _task_item_ids(db: Session, task_ids: list[UUID]) -> dict[UUID, set[UUID]]:
    """批次取出查驗單內部 TaskInspectionItem 的 ID。"""
    result: dict[UUID, set[UUID]] = defaultdict(set)
    if not task_ids:
        return result
    for task_id, item_id in db.execute(
        select(TaskInspectionItem.task_id, TaskInspectionItem.id).where(
            TaskInspectionItem.task_id.in_(task_ids)
        )
    ):
        result[task_id].add(item_id)
    return result


def report_refs_for_tasks(
    db: Session,
    task_ids: list[UUID],
    *,
    include_unissued: bool,
) -> dict[UUID, list[dict[str, str]]]:
    """回傳每張單目前可見的報告引用，依角色控制草稿可見性。"""
    item_ids = _task_item_ids(db, task_ids)
    output = {task_id: [] for task_id in task_ids}
    source_to_task = {
        item_id: task_id
        for task_id, ids in item_ids.items()
        for item_id in ids
    }
    if not source_to_task:
        return output
    states = _VISIBLE_STATES if include_unissued else ("ISSUED",)
    rows = db.execute(
        select(ReportSelection.source_record_id, Report, ReportSeries)
        .join(Report, Report.id == ReportSelection.report_id)
        .join(ReportSeries, ReportSeries.id == Report.series_id)
        .where(
            ReportSelection.selection_type == "inspection_item",
            ReportSelection.selected.is_(True),
            ReportSelection.source_record_id.in_(source_to_task),
            Report.status.in_(states),
        )
        .order_by(Report.created_at, Report.id)
    ).all()
    seen: set[tuple[UUID, UUID]] = set()
    for item_id, report, series in rows:
        task_id = source_to_task[item_id]
        if (task_id, report.id) in seen:
            continue
        seen.add((task_id, report.id))
        output[task_id].append(
            {
                "id": str(report.id),
                "number": series.document_number,
                "state": report.status,
            }
        )
    return output


def _open_report_ids(db: Session, task_id: UUID) -> list[UUID]:
    item_ids = _task_item_ids(db, [task_id]).get(task_id, set())
    if not item_ids:
        return []
    return list(
        db.scalars(
            select(Report.id)
            .join(ReportSelection, ReportSelection.report_id == Report.id)
            .where(
                ReportSelection.selection_type == "inspection_item",
                ReportSelection.selected.is_(True),
                ReportSelection.source_record_id.in_(item_ids),
                Report.status.in_(_OPEN_STATES),
            )
            .distinct()
            .order_by(Report.id)
        )
    )


def lock_open_reports_for_task(db: Session, task_id: UUID) -> list[UUID]:
    """在鎖查驗單前，按 UUID 順序鎖住收錄它的工作版報告。"""
    project_id = db.scalar(
        select(InspectionTask.project_id).where(InspectionTask.id == task_id)
    )
    if project_id is None:
        return []
    try:
        require_project_writable(db, project_id)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc
    report_ids = _open_report_ids(db, task_id)
    if report_ids:
        version_ids = set(
            db.scalars(
                select(Report.template_version_id).where(
                    Report.id.in_(report_ids)
                )
            )
        )
        template_ids = set(
            db.scalars(
                select(ReportTemplateVersion.template_id).where(
                    ReportTemplateVersion.id.in_(version_ids)
                )
            )
        )
        # RPT-R42：沿用生命週期 → 樣板 → 報告的共用鎖序。
        for template_id in sorted(template_ids, key=str):
            lock_template_row(db, template_id, shared=True)
    locked: list[UUID] = []
    for report_id in sorted(report_ids, key=str):
        report = lock_report_row(db, report_id)
        if report is None:
            raise ReportReferenceChangedError("報告已移除，請重試作廢。")
        if report.status == "ISSUED":
            number = db.scalar(
                select(ReportSeries.document_number).where(
                    ReportSeries.id == report.series_id
                )
            )
            raise APIError(
                ErrorCode.INSPECTION_TASK_IN_ISSUED_REPORT,
                409,
                details={"report_id": str(report.id), "report_number": number},
            )
        if report.status in _OPEN_STATES:
            locked.append(report.id)
    for reference in report_refs_for_tasks(
        db, [task_id], include_unissued=True
    )[task_id]:
        if reference["state"] == "ISSUED":
            raise APIError(
                ErrorCode.INSPECTION_TASK_IN_ISSUED_REPORT,
                409,
                details={
                    "report_id": reference["id"],
                    "report_number": reference["number"],
                },
            )
    return locked


def _source_record_ids(db: Session, task_id: UUID) -> set[UUID]:
    """取得單與其目前收錄節點 ID，避免留下隱藏的子節點選擇。"""
    item_ids = _task_item_ids(db, [task_id]).get(task_id, set())
    if not item_ids:
        return set()
    source_ids = set(item_ids)
    snapshots = set(
        db.scalars(
            select(TaskRequirementSnapshot.id).where(
                TaskRequirementSnapshot.task_inspection_item_id.in_(item_ids)
            )
        )
    )
    if snapshots:
        source_ids.update(
            db.scalars(
                select(TaskSnapshotPoint.id).where(
                    TaskSnapshotPoint.snapshot_id.in_(snapshots)
                )
            )
        )
    result_ids = set(
        db.scalars(
            select(InspectionResult.id).where(
                InspectionResult.task_inspection_item_id.in_(item_ids)
            )
        )
    )
    source_ids.update(result_ids)
    if result_ids:
        source_ids.update(
            db.scalars(
                select(ResultMeasurement.id).where(
                    ResultMeasurement.result_id.in_(result_ids)
                )
            )
        )
    source_ids.update(
        db.scalars(
            select(Evidence.id).where(
                Evidence.task_inspection_item_id.in_(item_ids)
            )
        )
    )
    return source_ids


def detach_task_from_open_reports(
    db: Session,
    task_id: UUID,
    report_ids: list[UUID],
    actor: UUID,
) -> None:
    """鎖單後重查收錄，移出工作版來源並使既有預覽失效。"""
    if set(_open_report_ids(db, task_id)) != set(report_ids):
        raise ReportReferenceChangedError("作廢期間報告收錄集合已改變。")
    source_ids = _source_record_ids(db, task_id)
    if not source_ids or not report_ids:
        return
    rows = list(
        db.scalars(
            select(ReportSelection).where(
                ReportSelection.report_id.in_(report_ids),
                ReportSelection.source_record_id.in_(source_ids),
            )
        )
    )
    for row in rows:
        db.delete(row)
    for report_id in report_ids:
        report = db.get(Report, report_id)
        if report is not None and report.status in _OPEN_STATES:
            report.preview_stale = True
            report.updated_by = actor
    db.flush()
