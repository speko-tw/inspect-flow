"""CMV-R04、R06：逐項作答與安全的現場／內業結果查詢。"""

from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr
from sqlalchemy.orm import Session

from app.api import limits
from app.api.errors import ErrorCode
from app.api.v1.inspection_planning_common import _resource_permission
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import User
from app.services.inspection_results import (
    RevisionConflictError,
    authorize_results,
    read_results,
    voided_results,
    write_result,
)

router = APIRouter(tags=["inspection-results"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")
_limit: Any = Query(default=50, ge=1, le=100)


class MeasurementBody(BaseModel):
    """CMV-R03：請求不收單位；型別錯誤交給共用結構驗證。"""

    model_config = ConfigDict(extra="forbid")
    field_id: UUID
    value: StrictStr = Field(max_length=limits.RESULT_TEXT_MAX * 4)


class ResultBody(BaseModel):
    """CMV-R01：沒有預設結果；傳輸上限保留業務錯誤判斷空間。"""

    model_config = ConfigDict(extra="forbid")
    outcome: Literal["PASS", "FAIL", "NA"]
    severity: StrictStr | None = Field(default=None, max_length=32)
    comment: StrictStr | None = Field(
        default=None, max_length=limits.RESULT_COMMENT_MAX * 4
    )
    na_reason: StrictStr | None = Field(
        default=None, max_length=limits.RESULT_NA_REASON_MAX * 4
    )
    measurements: list[MeasurementBody] = Field(
        default_factory=list, max_length=limits.MEASUREMENT_FIELDS_MAX
    )
    expected_revision: StrictInt | None = None


@router.put(
    "/inspection-tasks/{task_id}/results/{point_id}",
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_task.inspect", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
def put_result(
    task_id: UUID,
    point_id: UUID,
    body: ResultBody,
    db: Session = _db,
    user: User = _login,
) -> JSONResponse:
    """CMV-R04：完整替換一項次，衝突只帶安全的目前內容。"""
    try:
        result, created = write_result(
            db, task_id, point_id, user, body.model_dump()
        )
    except RevisionConflictError as exc:
        # API-R14：details 仍為字串陣列；目前結果是獨立的 current 成員。
        return JSONResponse(
            status_code=409,
            content={
                "error": {
                    "code": ErrorCode.INSPECTION_RESULT_REVISION_CONFLICT.value
                },
                "current": exc.current,
            },
        )
    return JSONResponse(status_code=201 if created else 200, content=result)


@router.get("/field/inspection-tasks/{task_id}/results")
def field_results(
    task_id: UUID,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-R06、FUI-R06：未作答保留空值且隱藏 DRAFT。"""
    task = authorize_results(db, task_id, user, field=True)
    return read_results(db, task, user.id)


@router.get("/inspection-tasks/{task_id}/results")
def office_results(
    task_id: UUID,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-R06：內業另外讀取改善狀態與計數。"""
    task = authorize_results(db, task_id, user)
    return read_results(db, task, user.id, office=True)


@router.get("/inspection-tasks/{task_id}/voided-results")
def office_voided_results(
    task_id: UUID,
    cursor: str | None = None,
    limit: int = _limit,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-R06：作廢結果獨立分頁，不混入有效作答表。"""
    task = authorize_results(db, task_id, user, history=True)
    return voided_results(db, task, user.id, cursor=cursor, limit=limit)
