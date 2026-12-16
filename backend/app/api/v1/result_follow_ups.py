"""CMV-R13、R16：改善照片上傳、複查登記與歷史端點。"""

import json
from typing import Any, Literal
from uuid import UUID

from anyio import to_thread
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictStr
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.datastructures import FormData, UploadFile

from app.api.errors import APIError, ErrorCode
from app.api.v1.evidence import (
    _parse_captured_at,
    _parse_evidence_form,
    _upload_limiter,
)
from app.auth.access import require_login_access
from app.auth.dependencies import (
    get_db,
    get_request_effective_access_cache,
)
from app.models import (
    Evidence,
    InspectionPlan,
    InspectionResult,
    TaskInspectionItem,
    User,
)
from app.services.evidence import (
    _request_fingerprint,
    replay_upload,
    upload_evidence,
)
from app.services.evidence_images import normalize_field_layer
from app.services.result_follow_ups import (
    authorize_follow_up,
    read_follow_ups,
    register_follow_up,
)
from app.storage import get_storage_settings

router = APIRouter(tags=["result-follow-ups"])
_db: Any = Depends(get_db, scope="function")
_login: Any = Depends(require_login_access, scope="function")
_limit: Any = Query(default=50, ge=1, le=100)


class FollowUpBody(BaseModel):
    """CMV-R13：一筆複查不可改寫，照片以已上傳識別掛接。"""

    model_config = ConfigDict(extra="forbid")
    outcome: Literal["IMPROVED", "NOT_IMPROVED"]
    note: StrictStr = Field(max_length=4000)
    photo_ids: list[UUID] = Field(default_factory=list, max_length=100)


def _target(db: Session, task_id: UUID, point_id: UUID, user: User):
    """先確認狀態與目標，再讀 multipart 本文或影像。"""
    task = authorize_follow_up(db, task_id, user, write=True)
    plan = db.get(InspectionPlan, task.plan_id)
    if plan is None or plan.is_archived:
        raise APIError(ErrorCode.INSPECTION_PLAN_ARCHIVED, 409)
    if task.status != "COMPLETED":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    result = db.scalar(
        select(InspectionResult).where(
            InspectionResult.task_id == task_id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.outcome == "FAIL",
            InspectionResult.voided_at.is_(None),
        )
    )
    if result is None:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
        )
    return task, result


def _form_values(form: FormData) -> dict:
    pairs = form.multi_items()
    names = [name for name, _ in pairs]
    allowed = {
        "file",
        "sha256",
        "capture_source",
        "captured_at",
        "caption",
        "field_edit",
        "layer",
    }
    if len(names) != len(set(names)) or set(names) - allowed:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    values = dict(pairs)
    file = values.get("file")
    if not isinstance(file, UploadFile):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    digest = values.get("sha256")
    source = values.get("capture_source")
    if (
        not isinstance(digest, str)
        or len(digest) != 64
        or any(ch not in "0123456789abcdefABCDEF" for ch in digest)
        or source not in {"camera", "library"}
    ):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    caption = values.get("caption")
    if caption is not None and not isinstance(caption, str):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    captured = values.get("captured_at")
    if captured is not None and not isinstance(captured, str):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    try:
        captured_at = _parse_captured_at(captured)
        layer_raw = values.get("layer")
        layer_obj = (
            json.loads(layer_raw)
            if isinstance(layer_raw, str) and layer_raw
            else {}
        )
        layer = normalize_field_layer(layer_obj)
        edit_raw = values.get("field_edit")
        edit = (
            json.loads(edit_raw)
            if isinstance(edit_raw, str) and edit_raw
            else None
        )
        if edit is not None and (
            not isinstance(edit, dict)
            or set(edit) - {"rotation", "brightness"}
            or type(edit.get("rotation", 0)) is not int
            or edit.get("rotation", 0) not in {0, 90, 180, 270}
            or type(edit.get("brightness", 0)) is not int
            or not -100 <= edit.get("brightness", 0) <= 100
        ):
            raise ValueError("invalid edit")
    except (ValueError, TypeError, RecursionError) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    return {
        "file": file,
        "sha256": digest.lower(),
        "capture_source": source,
        "captured_at": captured_at,
        "caption": caption,
        "field_edit": edit,
        "layer": layer,
    }


def _upload(
    db: Session,
    task_id: UUID,
    point_id: UUID,
    user_id: UUID,
    upload_key: str,
    values: dict,
) -> JSONResponse:
    cache = get_request_effective_access_cache()
    if cache is not None:
        cache.clear()
    db.expire_all()
    user = db.get(User, user_id)
    if user is None:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    authorize_follow_up(db, task_id, user, write=True)
    try:
        key = UUID(upload_key)
    except ValueError as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
    existing = db.scalar(
        select(Evidence).where(
            Evidence.task_id == task_id,
            Evidence.upload_key == key,
        )
    )
    if existing is not None:
        old_result = db.get(InspectionResult, existing.result_id)
        if old_result is None or old_result.source_point_id != point_id:
            raise APIError(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)
        fingerprint = _request_fingerprint(
            sha256=values["sha256"],
            item_id=existing.task_inspection_item_id,
            is_overview=False,
            point_ids=[],
            caption=values["caption"],
            captured_at=values["captured_at"],
            field_edit=values["field_edit"],
            layer=values["layer"],
            capture_source=values["capture_source"],
            follow_up_result_id=old_result.id,
        )
        replay = replay_upload(db, task_id, key, fingerprint, user_id)
        if replay is not None:
            return JSONResponse(replay, status_code=200)
    task, result = _target(db, task_id, point_id, user)
    item = db.get(TaskInspectionItem, result.task_inspection_item_id)
    if item is None:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
        )
    settings = get_storage_settings()
    content = values["file"].file.read(settings.max_file_bytes + 1)
    if len(content) > settings.max_file_bytes:
        raise APIError(ErrorCode.EVIDENCE_FILE_TOO_LARGE, 413)
    response, replayed = upload_evidence(
        db,
        task_id=task.id,
        upload_key=key,
        sha256=values["sha256"],
        item_id=item.id,
        is_overview=False,
        point_ids=[],
        caption=values["caption"],
        captured_at=values["captured_at"],
        field_edit=values["field_edit"],
        layer=values["layer"],
        capture_source=values["capture_source"],
        content=content,
        uploader=user,
        follow_up_result_id=result.id,
    )
    return JSONResponse(response, status_code=200 if replayed else 201)


@router.post("/inspection-tasks/{task_id}/results/{point_id}/follow-up-photos")
async def upload_follow_up_photo(
    task_id: UUID,
    point_id: UUID,
    request: Request,
    db: Session = _db,
    user: User = _login,
) -> JSONResponse:
    """CMV-R13：先授權再解析有界 multipart，照片先上傳後掛接。"""
    authorize_follow_up(db, task_id, user, write=True)
    user_id = user.id
    db.commit()
    settings = get_storage_settings()
    form = await _parse_evidence_form(request, settings.max_file_bytes)
    try:
        values = _form_values(form)
        return await to_thread.run_sync(
            _upload,
            db,
            task_id,
            point_id,
            user_id,
            request.headers.get("Idempotency-Key", ""),
            values,
            limiter=_upload_limiter(settings.max_concurrent_uploads),
        )
    finally:
        await form.close()


@router.post(
    "/inspection-tasks/{task_id}/results/{point_id}/follow-ups",
    status_code=201,
)
def post_follow_up(
    task_id: UUID,
    point_id: UUID,
    body: FollowUpBody,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-AC17：一筆新增複查及照片關聯，同交易寫稽核事件。"""
    return register_follow_up(
        db,
        task_id,
        point_id,
        user,
        **body.model_dump(),
    )


@router.get("/inspection-tasks/{task_id}/results/{point_id}/follow-ups")
def get_follow_ups(
    task_id: UUID,
    point_id: UUID,
    cursor: str | None = None,
    limit: int = _limit,
    result_id: UUID | None = None,
    db: Session = _db,
    user: User = _login,
) -> dict:
    """CMV-AC17：以 cursor 讀取只增不改的複查歷史。"""
    return read_follow_ups(
        db,
        task_id,
        point_id,
        user,
        result_id=result_id,
        cursor=cursor,
        limit=limit,
    )
