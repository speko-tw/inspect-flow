"""#1083：權限切換是否已執行過（供轉換指令擋下意外重跑）。

獨立成服務層函式，讓維運 CLI 不必直接讀操作紀錄表。
"""

import logging

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db.engine import get_session_factory
from app.models import AuditLog, ProjectMember

CONVERSION_EVENT = "user.permission_migrated"
logger = logging.getLogger(__name__)


def warn_if_permission_cutover_pending() -> None:
    """#1237：僅提醒整庫尚未轉換的舊成員；檢查失敗也不阻擋啟動。"""
    try:
        with get_session_factory()() as session:
            has_members = session.scalar(select(ProjectMember.id).limit(1))
            if has_members is None:
                return
            has_roles = session.scalar(
                select(ProjectMember.id)
                .where(ProjectMember.role.is_not(None))
                .limit(1)
            )
            if has_roles is not None or prior_conversion_events(session):
                return
    except (SQLAlchemyError, OSError):
        # 不輸出例外：資料庫錯誤可能夾帶連線資訊或參數。
        logger.warning(
            "無法檢查權限轉換狀態，請確認資料庫連線、存取權限與升版狀態。"
        )
        return
    logger.warning(
        "資料庫仍有專案成員，但尚未完成權限轉換，成員可能看不到專案。"
        "請依 docs/deployment/permission-cutover.md 完成檢查與轉換。"
    )


def prior_conversion_events(session: Session) -> int:
    """資料庫中已存在的轉換事件筆數；大於 0 代表曾經執行過轉換。"""
    return (
        session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.event_type == CONVERSION_EVENT)
        )
        or 0
    )
