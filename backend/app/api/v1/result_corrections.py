"""CMV-R11、R16：完成後更正與歷史讀取端點。"""

import json
from typing import Any
from uuid import UUID

from anyio import to_thread
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from app.api import limits
from app.api.errors import APIError, ErrorCode
from app.api.v1.evidence import (
    _parse_captured_at,
    _parse_evidence_form,
    _upload_limiter,
)
from app.api.v1.inspection_planning_common import _resource_permission
from app.auth.access import require_login_access
from app.auth.dependencies import get_db, get_request_effective_access_cache
from app.models import User
from app.services.inspection_results import RevisionConflictError
from app.services.result_corrections import (
    authorize_correction,
    correct_caption,
    correct_result,
    read_corrections,
    replace_field,
)
from app.storage import get_storage_settings

router = APIRouter(tags=["result-corrections"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")
_limit: Any = Query(default=50, ge=1, le=100)


class MeasurementCorrection(BaseModel):
    """CMV-R11：只列欲更正的穩定欄位識別。"""

    model_config = ConfigDict(extra="forbid")
    field_id: UUID
    value: StrictStr = Field(max_length=limits.RESULT_TEXT_MAX * 4)


class ResultCorrection(BaseModel):
    """CMV-R11：省略保留，結果與嚴重度交由業務規則明確拒絕。"""

    model_config = ConfigDict(extra="forbid")
    expected_revision: StrictInt
    comment: StrictStr | None = Field(
        default=None, max_length=limits.RESULT_COMMENT_MAX * 4
    )
    na_reason: StrictStr | None = Field(
        default=None, max_length=limits.RESULT_NA_REASON_MAX * 4
    )
    measurements: list[MeasurementCorrection] = Field(
        default_factory=list, max_length=limits.MEASUREMENT_FIELDS_MAX
    )
    reason: StrictStr | None = Field(
        default=None, max_length=limits.CORRECTION_REASON_MAX * 4
    )
    outcome: Any = None
    severity: Any = None


class CaptionCorrection(BaseModel):
    """CMV-R11：舊註記必填，包括沒有註記的 null。"""

    model_config = ConfigDict(extra="forbid")
    expected_caption: StrictStr | None = Field(
        max_length=limits.PHOTO_CAPTION_MAX * 4
    )
    caption: StrictStr | None = Field(max_length=limits.PHOTO_CAPTION_MAX * 4)
    reason: StrictStr | None = Field(
        default=None, max_length=limits.CORRECTION_REASON_MAX * 4
    )


def _call(function, *args):
    try:
        return function(*args)
    except RevisionConflictError as exc:
        return JSONResponse(
            status_code=409,
            content={
                "error": {
                    "code": ErrorCode.INSPECTION_RESULT_REVISION_CONFLICT.value
                },
                "current": exc.current,
            },
        )


@router.patch(
    "/inspection-tasks/{task_id}/results/{point_id}",
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_task.correct", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
def patch_result(
    task_id: UUID,
    point_id: UUID,
    body: ResultCorrection,
    db: Session = _db,
    user: User = _login,
):
    """CMV-AC13：成功仍在完成狀態，只增加結果版本與更正歷史。"""
    return _call(
        correct_result,
        db,
        task_id,
        point_id,
        user,
        body.model_dump(exclude_unset=True),
    )


@router.put(
    "/inspection-tasks/{task_id}/photos/{photo_id}/caption",
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_task.correct", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
def put_caption(
    task_id: UUID,
    photo_id: UUID,
    body: CaptionCorrection,
    db: Session = _db,
    user: User = _login,
):
    """CMV-AC14：更正註記帶目前值以免覆蓋其他人的更正。"""
    return _call(
        correct_caption, db, task_id, photo_id, user, body.model_dump()
    )


@router.get("/inspection-tasks/{task_id}/corrections")
def get_corrections(
    task_id: UUID,
    cursor: str | None = None,
    limit: int = _limit,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-R11：分頁讀取保存的更正者身分，不回傳儲存鍵。"""
    return read_corrections(db, task_id, user, cursor=cursor, limit=limit)


def _authorize_body(db, task_id, user):
    authorize_correction(db, task_id, user)
    user_id = user.id
    # 避免等候本文或影像名額時占用登入 touch 的寫鎖。
    db.commit()
    return user_id


def _replace(db, task_id, photo_id, user_id, key, raw, file):
    # 等候期間可能撤權；清除請求快取並重新授權。
    cache = get_request_effective_access_cache()
    if cache is not None:
        cache.clear()
    db.expire_all()
    user = db.get(User, user_id)
    if user is None:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    authorize_correction(db, task_id, user)
    content = file.file.read(get_storage_settings().max_file_bytes + 1)
    return _call(replace_field, db, task_id, photo_id, user, key, raw, content)


def _replacement_form(form, idempotency_key):
    pairs = form.multi_items()
    names = [name for name, _ in pairs if name != "point_ids"]
    allowed = {
        "file",
        "sha256",
        "expected_sha256",
        "reason",
        "field_edit",
        "capture_source",
        "captured_at",
        "item_id",
        "is_overview",
        "point_ids",
        "caption",
        "layer",
    }
    if len(names) != len(set(names)) or any(
        name not in allowed for name, _ in pairs
    ):
        raise ValueError("invalid form")
    fields = dict(pairs)
    file = fields.pop("file", None)
    if not isinstance(file, UploadFile) or any(
        not isinstance(value, str) for value in fields.values()
    ):
        raise ValueError("invalid form")
    raw: dict = dict(fields)
    for name in ("sha256", "expected_sha256"):
        value = raw[name]
        if len(value) != 64 or any(
            c not in "0123456789abcdefABCDEF" for c in value
        ):
            raise ValueError("invalid digest")
        raw[name] = value.lower()
    if raw.get("capture_source") not in {"camera", "library"}:
        raise ValueError("invalid source")
    raw["captured_at"] = _parse_captured_at(raw.get("captured_at"))
    edit = json.loads(raw["field_edit"]) if raw.get("field_edit") else None
    if edit is not None:
        if not isinstance(edit, dict) or set(edit) - {
            "rotation",
            "brightness",
        }:
            raise ValueError("invalid edit")
        if (
            type(edit.get("rotation", 0)) is not int
            or edit.get("rotation", 0) not in {0, 90, 180, 270}
            or type(edit.get("brightness", 0)) is not int
            or not -100 <= edit.get("brightness", 0) <= 100
        ):
            raise ValueError("invalid edit")
    raw["field_edit"] = edit
    if "point_ids" in raw:
        raw["point_ids"] = [
            str(UUID(str(v))) for v in form.getlist("point_ids")
        ]
    return UUID(idempotency_key), raw, file


@router.put(
    "/inspection-tasks/{task_id}/photos/{photo_id}/field-version",
    dependencies=[
        Depends(
            _resource_permission(
                "task", "inspection_task.correct", hide_nonmember=False
            ),
            scope="function",
        )
    ],
)
async def put_field_version(
    task_id: UUID,
    photo_id: UUID,
    request: Request,
    db: Session = _db,
    user: User = _login,
):
    """CMV-AC14：沿用 FEV 有界 multipart 與專用影像名額。"""
    user_id = await run_in_threadpool(_authorize_body, db, task_id, user)
    settings = get_storage_settings()
    form = await _parse_evidence_form(request, settings.max_file_bytes)
    try:
        try:
            key, raw, file = _replacement_form(
                form, request.headers.get("Idempotency-Key", "")
            )
        except (ValueError, KeyError, TypeError, RecursionError) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        return await to_thread.run_sync(
            _replace,
            db,
            task_id,
            photo_id,
            user_id,
            key,
            raw,
            file,
            limiter=_upload_limiter(settings.max_concurrent_uploads),
        )
    finally:
        await form.close()
