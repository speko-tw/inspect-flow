"""單張與批次共用的查驗單開立入口（SHT-AC20～22）。"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.services.inspection_planning_open import create_sheets
from app.services.planning_common import PlanningError

router = APIRouter(tags=["inspection-sheets"])


@router.post(
    "/projects/{project_id}/inspection-tasks:create-batch",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.create"),
            scope="function",
        )
    ],
)
def open_sheets(
    project_id: UUID,
    body: dict[str, Any],
    response: Response,
    idempotency_key: Annotated[UUID, Header(alias="Idempotency-Key")],
    db: Annotated[Session, Depends(get_db, scope="function")],
):
    """原子開立最多 50 張；同鍵競爭與死結整筆回滾後重做守門及授權。"""
    for attempt in range(3):
        try:
            result, replay = create_sheets(
                db,
                project_id=project_id,
                request=body,
                idempotency_key=idempotency_key,
            )
            if replay:
                response.status_code = 200
                response.headers["Idempotent-Replay"] = "true"
            return result
        except PlanningError as error:
            if error.code == "authorization.forbidden":
                raise APIError(ErrorCode.PERMISSION_DENIED, 403) from error
            if error.code.startswith("field."):
                raise APIError(
                    ErrorCode.REQUEST_VALIDATION_FAILED,
                    422,
                    fields=error.fields
                    or [{"path": "/rows", "code": error.code}],
                ) from error
            code = ErrorCode(error.code)
            status = (
                409
                if error.code
                in {
                    "inspection_task.idempotency_conflict",
                    "inspection_task.open_request_undone",
                    "project_inspection_item.inactive",
                }
                else 422
            )
            raise APIError(code, status, fields=error.fields) from error
        except (IntegrityError, OperationalError) as error:
            original = error.orig
            sqlstate = getattr(original, "sqlstate", None)
            constraint = getattr(
                getattr(original, "diag", None), "constraint_name", None
            )
            retryable = (
                sqlstate in {"40001", "40P01"}
                or constraint == "uq_idempotency_requests_project_id"
                or "UNIQUE constraint failed: idempotency_requests."
                in str(original)
                or "database is locked" in str(original)
            )
            if not retryable:
                if (
                    sqlstate == "23503"
                    or "FOREIGN KEY constraint failed" in str(original)
                ):
                    raise APIError(
                        ErrorCode.REQUEST_VALIDATION_FAILED,
                        422,
                        fields=[{"path": "/rows", "code": "field.invalid"}],
                    ) from error
                raise
            db.rollback()
            if attempt == 2:
                raise APIError(ErrorCode.SERVER_BUSY, 503) from error
    raise AssertionError("unreachable")
