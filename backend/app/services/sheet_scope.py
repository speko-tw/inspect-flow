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

from sqlalchemy import and_, exists, false, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.db.clock import utc_now
from app.models import (
    DeficiencyFollowUp,
    InspectionResult,
    InspectionTask,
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


def latest_follow_up_state(deficiency_id: Any) -> ColumnElement:
    """缺失最新一筆改善紀錄的狀態（無紀錄為 NULL＝待處理）。"""
    newer = DeficiencyFollowUp.__table__.alias("newer_follow_up")
    return (
        select(DeficiencyFollowUp.state)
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


def in_report_condition(mode: str) -> ColumnElement[bool]:
    """已完成且（未）被未取代的報告收錄。

    TODO(B3)：報告線的 `report_refs_for_tasks` 落地後改接真正的收錄表。
    目前報告尚未以查驗單為單位收錄，所以沒有任何單被收進報告：
    `NONE` 等於所有已完成的單、`ANY` 一張也沒有。
    """
    if mode == "ANY":
        return false()
    return InspectionTask.status == "COMPLETED"


def report_refs_for_tasks(
    session: Session,
    task_ids: list[uuid.UUID],
    *,
    include_unissued: bool,
) -> dict[uuid.UUID, list[dict]]:
    """每張單收進的報告 `{id, number, state}`；沒有紀錄的單不出現。

    TODO(B3)：由報告線（RPT-R42）接上真正的收錄查詢；在那之前回空，
    不編造報告編號或數量。
    """
    del session, task_ids, include_unissued
    return {}
