"""作廢與報告的接點（SHT-R45、RPT-R42；鎖序見 SHT 規格「鎖序」第 2 點）。

查驗單端只呼叫這三個函式，不自己實作報告端的收錄與移出：

- `report_refs_for_tasks`：查單被哪些報告收錄（作廢守門用
  `include_unissued=True`）。
- `lock_open_reports_for_task`：在鎖單之前呼叫，查出收錄該單的草稿、產出中與
  待核發報告並依 `id` 升冪鎖住。
- `detach_task_from_open_reports`：鎖單之後呼叫，在鎖後重查收錄集合並把單
  移出這些報告、標示預覽過期；集合與先前不同要丟可重試例外。

報告線 B3 提供正式版之前，這裡是暫時的實作：前兩個用現有報告的挑選資料，
移出做不到——所以只要單被任何「草稿、產出中、待核發」報告收錄，作廢就回
409，不得靜默作廢，也不留下「已作廢的單仍在待核發報告裡」。B3 合併後把這個
檔案換成呼叫 B3 的函式，測試替身與呼叫順序測試保留。
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Report, ReportSelection, TaskInspectionItem
from app.services.lock_rows import lock_rows
from app.services.sheet_scope import report_refs_for_tasks

__all__ = [
    "ReportDetachUnavailableError",
    "detach_task_from_open_reports",
    "lock_open_reports_for_task",
    "report_refs_for_tasks",
]

_OPEN_STATES = ("DRAFT", "GENERATING", "PENDING_ISSUE")


class ReportDetachUnavailableError(Exception):
    """報告線的「移出收錄」還沒提供（B3 合併前）。"""


def lock_open_reports_for_task(
    db: Session, task_id: uuid.UUID
) -> list[uuid.UUID]:
    """鎖住收錄該單的草稿、產出中與待核發報告（依 `id` 升冪）。"""
    ids = list(
        db.scalars(
            select(Report.id)
            .join(ReportSelection, ReportSelection.report_id == Report.id)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id == ReportSelection.source_record_id,
            )
            .where(
                TaskInspectionItem.task_id == task_id,
                ReportSelection.selection_type == "inspection_item",
                ReportSelection.selected.is_(True),
                Report.status.in_(_OPEN_STATES),
            )
            .distinct()
        )
    )
    return [row.id for row in lock_rows(db, Report, ids)]


def detach_task_from_open_reports(
    db: Session,
    task_id: uuid.UUID,
    report_ids: list[uuid.UUID],
    actor: uuid.UUID,
) -> None:
    """把單移出報告；B3 合併前做不到，沒有報告可移出時什麼都不做。"""
    if report_ids:
        raise ReportDetachUnavailableError(
            "report line has not provided detach_task_from_open_reports"
        )
