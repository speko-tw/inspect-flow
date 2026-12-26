"""查驗單逾期的唯一判定入口，供管理台與彙整信共用。"""

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.sql.elements import ColumnElement

from app.models import InspectionTask, Project

# 尚未完成的 Task 狀態；取消與完成不計（ADM-R57）。
UNFINISHED_TASK_STATUSES = ("PENDING", "IN_PROGRESS")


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


def unfinished_sheet_filters() -> list[ColumnElement[bool]]:
    """SHT：只計非封存專案的待填與進行中單，草稿不算逾期。"""
    return [
        InspectionTask.project_id.in_(
            select(Project.id).where(Project.lifecycle_state != "ARCHIVED")
        ),
        InspectionTask.status.in_(UNFINISHED_TASK_STATUSES),
    ]


def overdue_deadline_filter(today: date) -> ColumnElement[bool]:
    """日期嚴格早於臺灣當日才逾期；未設日期不計。"""
    return InspectionTask.due_date < today
