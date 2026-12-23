"""查核計畫逾期的唯一判定入口（ADM-R57、ADM-R86）。

管理台總覽與逾期彙整信都呼叫這裡，不各自重寫「臺灣當日」與
「未完成／未取消／未封存」的條件；日後 Project 生命週期（ADM-R62）
落地時也只在這一處排除封存專案。
"""

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import or_, select
from sqlalchemy.sql.elements import ColumnElement

from app.models import InspectionPlan, InspectionTask, Project

# 尚未完成的 Task 狀態；取消與完成不計（ADM-R57）。
UNFINISHED_TASK_STATUSES = ("DRAFT", "PENDING", "IN_PROGRESS")


def taipei_local(now: datetime) -> datetime:
    """UTC 時刻換成臺灣當地時間；缺 IANA 資料時退回固定 UTC+8。"""
    try:
        taipei = ZoneInfo("Asia/Taipei")
    except ZoneInfoNotFoundError:
        # 臺灣現行民用時間固定 UTC+8；精簡映像缺 IANA 資料仍可判日。
        taipei = timezone(timedelta(hours=8))
    return now.astimezone(taipei)


def taipei_today(now: datetime) -> date:
    """臺灣當日；逾期與每日彙整的日期鍵都以它為準。"""
    return taipei_local(now).date()


def unfinished_plan_filters() -> list[ColumnElement[bool]]:
    """未封存、未完成、未取消的 Plan 範圍；逾期與未設日期共用。

    不以已派出任務作分母：零 Task 草稿仍屬未完成，全部取消或有效
    Task 全完成不計。
    """
    has_tasks = (
        select(InspectionTask.id)
        .where(InspectionTask.plan_id == InspectionPlan.id)
        .exists()
    )
    unfinished = (
        select(InspectionTask.id)
        .where(
            InspectionTask.plan_id == InspectionPlan.id,
            InspectionTask.status.in_(UNFINISHED_TASK_STATUSES),
        )
        .exists()
    )
    # ADM-R62：只排除封存 Project；結案 Project 仍計入逾期。
    return [
        InspectionPlan.project_id.in_(
            select(Project.id).where(Project.lifecycle_state != "ARCHIVED")
        ),
        InspectionPlan.is_archived.is_(False),
        InspectionPlan.status.not_in(("COMPLETED", "CANCELLED")),
        or_(~has_tasks, unfinished),
    ]


def overdue_deadline_filter(today: date) -> ColumnElement[bool]:
    """日期嚴格早於臺灣當日才逾期；今天與未來、未設日期都不是。"""
    return InspectionPlan.planned_completion_date < today
