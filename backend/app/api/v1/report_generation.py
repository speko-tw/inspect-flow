"""R2 API：一次產製及預覽 DOCX／PDF 下載。"""

from __future__ import annotations

from typing import Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import Report, ReportSnapshot, User
from app.services.report_generation import (
    GenerationFailure,
    generate_report,
    recover_expired_attempts,
    regenerate_report,
)
from app.services.report_selection import detect_stale_preview
from app.services.report_state import ReportStateError, can_read_preview
from app.storage import LocalStorage, get_storage_settings

router = APIRouter(tags=["report-generation"])
# B4／RPT-R24：產製、編輯與重產限專案工程師以上；草稿與歷史版本預覽
# 下載限專案查核人員以上。
_DB = Depends(get_db, scope="function")
_USER = Depends(
    require_project_permission("report.generate"), scope="function"
)
_HISTORY_USER = Depends(
    require_project_permission("report.read_history"), scope="function"
)


class RegenerationResponse(BaseModel):
    """R3 同份報告重產成功契約。"""

    report_id: UUID
    attempt_id: UUID
    status: str
    snapshot_sha256: str
    source_revision_hash: str
    downloads: dict[str, str]


class SelectionEntry(BaseModel):
    """RPT-R03：產製請求中的單一來源勾選。"""

    model_config = ConfigDict(extra="forbid")
    selection_type: Literal[
        "inspection_item",
        "inspection_point",
        "result",
        "measurement",
        "evidence",
        "evidence_caption",
    ]
    source_record_id: UUID
    selected: StrictBool


# 單一請求的勾選筆數上限：一個查核項目連同項次、結果、量測、照片與註記
# 約 10～30 筆，1 萬筆可涵蓋數百個項目；再大的請求多半是誤用，
# 在進入資料庫查詢與快照之前就擋下。
MAX_SELECTIONS = 10_000


class GenerateReportBody(BaseModel):
    """R2 一次產製只接受已確認的來源選取，不接受自訂樣板。"""

    model_config = ConfigDict(extra="forbid")
    selections: list[SelectionEntry] = Field(max_length=MAX_SELECTIONS)


@router.post(
    "/projects/{project_id}/reports:generate",
    status_code=201,
    response_model=None,
)
def generate_project_report(
    project_id: UUID,
    body: GenerateReportBody,
    db: Session = _DB,
    user: User = _USER,
) -> dict | JSONResponse:
    """R2：每次產製建立新 Report、attempt 與兩份預覽檔。"""
    storage = LocalStorage(get_storage_settings().root)
    result = generate_report(
        db,
        storage,
        project_id=project_id,
        actor_id=user.id,
        selections=[item.model_dump() for item in body.selections],
    )
    if isinstance(result, GenerationFailure):
        return JSONResponse(
            status_code=result.status_code,
            content={
                "error": {
                    "code": result.error_code.value,
                    "details": result.details,
                }
            },
            headers=result.headers,
        )
    result["downloads"] = {
        extension: (
            f"/api/v1/projects/{project_id}/reports/{result['report_id']}"
            f"/preview.{extension}"
        )
        for extension in ("docx", "pdf")
    }
    return result


@router.post(
    "/projects/{project_id}/reports/{report_id}:generate",
    response_model=RegenerationResponse,
)
def regenerate_project_report(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _USER,
) -> dict | JSONResponse:
    """R3：不改表單或版次，對同一 Report 重新產製預覽。"""
    try:
        result = regenerate_report(
            db,
            LocalStorage(get_storage_settings().root),
            project_id=project_id,
            report_id=report_id,
            actor_id=user.id,
        )
    except ReportStateError as exc:
        db.rollback()
        code = str(exc)
        if code in {"INVALID_STATE", "INVALID_ATTEMPT"}:
            status_code = 409
        elif code in {"TEMPLATE_NOT_ACTIVE", "STALE_PREVIEW"}:
            status_code = 422
        else:
            raise
        if status_code == 422:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                status_code,
                fields=[{"path": "/report_id", "code": code}],
            ) from exc
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            status_code,
            details={"path": "report_id", "code": code},
        ) from exc
    if isinstance(result, GenerationFailure):
        return JSONResponse(
            status_code=result.status_code,
            content={
                "error": {
                    "code": result.error_code.value,
                    "details": result.details,
                }
            },
            headers=result.headers,
        )
    result["downloads"] = {
        extension: (
            f"/api/v1/projects/{project_id}/reports/{report_id}"
            f"/preview.{extension}"
        )
        for extension in ("docx", "pdf")
    }
    return result


def _preview_response(
    db: Session,
    storage: LocalStorage,
    *,
    project_id: UUID,
    report_id: UUID,
    actor_id: UUID,
    extension: Literal["docx", "pdf"],
) -> Response:
    """只從該專案報告已提交的預覽鍵讀取檔案。"""
    report = db.get(Report, report_id)
    if report is None or report.project_id != project_id:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    # 讀取時順手回收已過 lease 的卡死產製，讓狀態回到可重試的起始狀態。
    recover_expired_attempts(
        db, actor_id=actor_id, report_id=report_id, skip_archived=True
    )
    report = db.get(Report, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if report.status in {"DRAFT", "PENDING_ISSUE"}:
        detect_stale_preview(db, report.id)
    key_value = (
        report.preview_docx_storage_key
        if extension == "docx"
        else report.preview_pdf_storage_key
    )
    if not can_read_preview(report) or not key_value:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    try:
        key = UUID(key_value)
        with storage.open(key) as source:
            content = source.read()
    except (ValueError, OSError) as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    media_type = (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if extension == "docx"
        else "application/pdf"
    )
    snapshot = (
        db.get(ReportSnapshot, report.snapshot_id)
        if (report.snapshot_id is not None)
        else None
    )
    snapshot_report = (
        snapshot.data_snapshot_json.get("report", {}) if snapshot else {}
    )
    download_number = snapshot_report.get(
        "document_number", report.document_number
    )
    download_name = (
        f"{download_number}_{report.revision_label}_預覽.{extension}"
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": (
                f'inline; filename="report-{report.id}-preview.{extension}"; '
                f"filename*=UTF-8''{quote(download_name, safe='')}"
            ),
            # 與 evidence_read 一致：不讓瀏覽器猜測內容型別。
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/projects/{project_id}/reports/{report_id}/preview.docx",
)
def download_preview_docx(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _HISTORY_USER,
) -> Response:
    """下載或預覽報告 DOCX。"""
    return _preview_response(
        db,
        LocalStorage(get_storage_settings().root),
        project_id=project_id,
        report_id=report_id,
        actor_id=user.id,
        extension="docx",
    )


@router.get(
    "/projects/{project_id}/reports/{report_id}/preview.pdf",
)
def download_preview_pdf(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _HISTORY_USER,
) -> Response:
    """下載或預覽報告 PDF。"""
    return _preview_response(
        db,
        LocalStorage(get_storage_settings().root),
        project_id=project_id,
        report_id=report_id,
        actor_id=user.id,
        extension="pdf",
    )
