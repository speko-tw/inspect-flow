"""#1083：權限切換是否已執行過（供轉換指令擋下意外重跑）。

獨立成服務層函式，讓維運 CLI 不必直接讀操作紀錄表。
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import AuditLog

CONVERSION_EVENT = "user.permission_migrated"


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
