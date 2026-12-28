"""查驗單讀取端共用的檢視者範圍與逾期、缺失、報告判定（SHT-R58）。

清單、統計、單張、現場清單與概況用同一套「呼叫者看得到哪些單」與
「缺失待處理」「逾期」的判定，數字才會一致（SHT-R83）。
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.db.clock import utc_now
from app.models import (
    DeficiencyFollowUp,
    InspectionResult,
    InspectionTask,
    Report,
    ResultDeficiency,
)
from app.permission_codes import PermissionCode, permission_code_scope
from app.services.access_summary import OFFICE_PERMISSION_CODES
from app.services.operator import get_current_operator
from app.services.overdue_sheets import (
    UNFINISHED_TASK_STATUSES,
    taipei_today,
)
from app.services.permissions import calculate_effective_access
from app.services.report_task_references import task_report_linked

ALL_PROJECT_CODES: frozenset[str] = frozenset(
    code.value
    for code in PermissionCode
    if permission_code_scope(code.value) == "project"
)


@dataclass(frozen=True)
class ViewerScope:
    """呼叫者在各專案的有效權限；Admin 視為全部專案碼。"""

    user_id: uuid.UUID
    is_admin: bool
    by_project: Mapping[uuid.UUID, frozenset[str]] = field(
        default_factory=dict
    )

    def permissions(self, project_id: uuid.UUID) -> frozenset[str]:
        if self.is_admin:
            return ALL_PROJECT_CODES
        return self.by_project.get(project_id, frozenset())

    def can_office(self, project_id: uuid.UUID) -> bool:
        """工程師以上才看得到草稿單（SHT-R58）。"""
        return self.is_admin or bool(
            self.permissions(project_id) & OFFICE_PERMISSION_CODES
        )

    def can_inspect(self, project_id: uuid.UUID) -> bool:
        """查核人員以上才看得到暫存草稿與未核發報告（SHT-R58）。"""
        return "inspection_task.inspect" in self.permissions(project_id)


def viewer_for_project(session: Session, project_id: uuid.UUID) -> ViewerScope:
    """單一專案的檢視者範圍。"""
    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=project_id
    )
    return ViewerScope(
        operator.id,
        access.is_admin,
        {project_id: access.project_permissions},
    )


def viewer_for_all_projects(session: Session) -> ViewerScope:
    """跨專案（我的查驗單）的檢視者範圍。"""
    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=None
    )
    return ViewerScope(
        operator.id,
        access.is_admin,
        dict(access.project_permissions_by_project),
    )


def valid_fail_results() -> ColumnElement[bool]:
    """缺失只屬於仍有效的不符合結果；失效結果的缺失留為歷史。"""
    return and_(
        InspectionResult.voided_at.is_(None),
        InspectionResult.outcome == "FAIL",
    )


def _latest_follow_up(deficiency_id: Any, column: Any) -> ColumnElement:
    """缺失最新一筆改善紀錄的某一欄（無紀錄為 NULL）。"""
    newer = DeficiencyFollowUp.__table__.alias("newer_follow_up")
    return (
        select(column)
        .where(
            DeficiencyFollowUp.deficiency_id == deficiency_id,
            ~exists(
                select(1).where(
                    # 只和上一層的列相關，避免跨兩層自動關聯失效。
                    newer.c.deficiency_id == DeficiencyFollowUp.deficiency_id,
                    or_(
                        newer.c.created_at > DeficiencyFollowUp.created_at,
                        and_(
                            newer.c.created_at
                            == DeficiencyFollowUp.created_at,
                            newer.c.id > DeficiencyFollowUp.id,
                        ),
                    ),
                )
            ),
        )
        .limit(1)
        .scalar_subquery()
    )


def latest_follow_up_state(deficiency_id: Any) -> ColumnElement:
    """缺失最新一筆改善紀錄的狀態（無紀錄為 NULL＝待處理）。"""
    return _latest_follow_up(deficiency_id, DeficiencyFollowUp.state)


def latest_follow_up_id(deficiency_id: Any) -> ColumnElement:
    """缺失最新一筆改善紀錄（＝本輪）的識別；照片靠它判斷是不是本輪的。"""
    return _latest_follow_up(deficiency_id, DeficiencyFollowUp.id)


def deficiency_unimproved() -> ColumnElement[bool]:
    """缺失尚未 IMPROVED（含無紀錄、改善中）。"""
    state = latest_follow_up_state(ResultDeficiency.id)
    return or_(state.is_(None), state != "IMPROVED")


def has_open_deficiency() -> ColumnElement[bool]:
    """這張單至少一筆有效缺失尚未改善完成（SHT-R85）。"""
    return exists(
        select(1)
        .select_from(ResultDeficiency)
        .join(
            InspectionResult,
            InspectionResult.id == ResultDeficiency.result_id,
        )
        .where(
            ResultDeficiency.task_id == InspectionTask.id,
            valid_fail_results(),
            deficiency_unimproved(),
        )
    )


def today_taipei() -> date:
    """臺灣今天；逾期的唯一日期基準（SHT-R86）。"""
    return taipei_today(utc_now())


def overdue_condition(today: date) -> ColumnElement[bool]:
    """逾期＝預定完成日早於臺灣今天且尚未完成（待填或進行中）。"""
    return and_(
        InspectionTask.status.in_(UNFINISHED_TASK_STATUSES),
        InspectionTask.due_date.is_not(None),
        InspectionTask.due_date < today,
    )


def overdue_info(task: InspectionTask, today: date) -> dict:
    """單的逾期事實；沒有預定日或不是待填、進行中就不算。"""
    if (
        task.status in UNFINISHED_TASK_STATUSES
        and task.due_date is not None
        and task.due_date < today
    ):
        return {"is_overdue": True, "days": (today - task.due_date).days}
    return {"is_overdue": False, "days": 0}


_OPEN_REPORT_STATES = ("DRAFT", "GENERATING", "PENDING_ISSUE")


def in_report_condition(mode: str, scope: ViewerScope) -> ColumnElement[bool]:
    """已完成且（未）被報告收錄（SHT-R80 的 `in_report`）。

    未核發的報告（草稿、產出中、待核發）只有查核人員以上推得出來
    （SHT-R58）：查閱人員只看得到已核發現行版，所以對他們而言，只被
    草稿報告收錄的單仍是「還沒收進報告」。
    """
    if scope.is_admin:
        states: ColumnElement[bool] = Report.status.in_(
            ("ISSUED", *_OPEN_REPORT_STATES)
        )
    else:
        inspectors = [
            project_id
            for project_id in scope.by_project
            if scope.can_inspect(project_id)
        ]
        states = or_(
            Report.status == "ISSUED",
            and_(
                Report.status.in_(_OPEN_REPORT_STATES),
                InspectionTask.project_id.in_(inspectors),
            ),
        )
    linked = task_report_linked(states)
    completed = InspectionTask.status == "COMPLETED"
    return and_(completed, linked if mode == "ANY" else ~linked)
