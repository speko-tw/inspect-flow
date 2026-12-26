"""缺失資料讀寫 API（SHT-R74～R77）。"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from sqlalchemy.orm import Session

from app.api.sheet_transactions import retry_sheet_write
from app.api.v1.inspection_planning_common import _resource_permission
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import User
from app.schemas.inspection_sheet import DeficiencyCreate
from app.services.result_deficiencies import create_deficiency

router = APIRouter(tags=["deficiencies"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")


@router.post(
    "/inspection-tasks/{task_id}/results/{point_id}/deficiencies",
    status_code=201,
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_result.follow_up", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
def add_deficiency(
    task_id: UUID,
    point_id: UUID,
    body: DeficiencyCreate,
    response: Response,
    idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
    db: Session = _db,
    user: User = _login,
):
    """只允許工程師以上在有效 FAIL 結果新增一處缺失。"""
    result, replay = retry_sheet_write(
        db,
        lambda: create_deficiency(
            db, task_id, point_id, user, body.model_dump(), idempotency_key
        ),
    )
    if replay:
        response.status_code = 200
        response.headers["Idempotent-Replay"] = "true"
    return result
