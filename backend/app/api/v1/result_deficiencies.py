"""缺失資料讀寫 API（SHT-R74～R77）。"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import User
from app.services.result_deficiencies import create_deficiency

router = APIRouter(tags=["deficiencies"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")


@router.post(
    "/inspection-tasks/{task_id}/results/{point_id}/deficiencies",
    status_code=201,
)
def add_deficiency(
    task_id: UUID,
    point_id: UUID,
    body: dict[str, Any],
    db: Session = _db,
    user: User = _login,
):
    """只允許工程師以上在有效 FAIL 結果新增一處缺失。"""
    return create_deficiency(db, task_id, point_id, user, body)
