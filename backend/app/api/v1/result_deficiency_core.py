"""缺失讀取與改善登記入口，沿用結果歷史的授權分層。"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from sqlalchemy.orm import Session

from app.api.sheet_transactions import retry_sheet_write
from app.api.v1.inspection_planning_common import _resource_permission
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import User
from app.services.result_deficiency_core import (
    read_deficiencies,
    register_follow_up,
)

router = APIRouter(tags=["deficiencies"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")


@router.get("/inspection-tasks/{task_id}/deficiencies")
def deficiencies(task_id: UUID, db: Session = _db, user: User = _login):
    """有效與歷史缺失分開判斷授權，不能由改善歷史側門取得舊結果。"""
    return read_deficiencies(db, task_id, user)


@router.post(
    "/inspection-tasks/{task_id}/deficiencies/{deficiency_id}/follow-ups",
    status_code=201,
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_task.inspect", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
def follow_up(
    task_id: UUID,
    deficiency_id: UUID,
    body: dict[str, Any],
    response: Response,
    idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
    db: Session = _db,
    user: User = _login,
):
    """單鎖內驗證冪等鍵並登記改善；重送原樣回放。"""
    result, replay = retry_sheet_write(
        db,
        lambda: register_follow_up(
            db, task_id, deficiency_id, user, body, idempotency_key
        ),
    )
    if replay:
        response.status_code = 200
        response.headers["Idempotent-Replay"] = "true"
    return result
