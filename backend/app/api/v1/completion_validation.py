"""CMV-R07：現場唯讀完成預檢與完成請求結構。"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr
from sqlalchemy.orm import Session

from app.api.limits import ACTUAL_INSPECTOR_MAX
from app.auth.access import require_login_access
from app.auth.dependencies import get_db
from app.models import User
from app.services.completion_validation import check_completion
from app.services.inspection_results import authorize_results

router = APIRouter(tags=["completion-validation"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")


class CompleteBody(BaseModel):
    """CMV-R22：只收代登欄位與身分鍵；業務長度與空白由 service 驗證。"""

    model_config = ConfigDict(extra="forbid")
    inspection_date: StrictStr | None = None
    proxy_entry: StrictBool = False
    actual_inspector: StrictStr | None = Field(
        default=None, max_length=ACTUAL_INSPECTOR_MAX * 4
    )
    # 列舉與 UUID 格式由 service 驗證，錯誤才能指到欄位（422）。
    actual_inspector_identity_type: StrictStr | None = Field(
        default=None, max_length=32
    )
    actual_inspector_project_member_id: StrictStr | None = Field(
        default=None, max_length=64
    )


@router.get("/field/inspection-tasks/{task_id}/completion-check")
def completion_check(
    task_id: UUID,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """依 FUI-R06 隱藏草稿及無權存取的任務，不修改完成狀態。"""
    task = authorize_results(db, task_id, user, field=True)
    return check_completion(db, task)
