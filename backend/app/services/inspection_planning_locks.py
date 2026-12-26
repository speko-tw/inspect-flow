"""查驗單共用鎖入口；狀態判斷前持有生命週期與單鎖。"""

import uuid

from sqlalchemy.orm import Session

from app.models import InspectionTask
from app.services.lock_rows import lock_rows
from app.services.planning_common import PlanningError
from app.services.project_lifecycle import require_task_writable


def _lock_task(session: Session, task_id: uuid.UUID) -> InspectionTask:
    """SHT-R50：SQLite 與 PostgreSQL 都在同一鎖內重新讀取任務。"""
    require_task_writable(session, task_id)
    rows = lock_rows(session, InspectionTask, [task_id])
    if not rows:
        raise PlanningError("inspection_task.not_found")
    return rows[0]
