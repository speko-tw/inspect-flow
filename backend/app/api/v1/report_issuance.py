"""R4：專案範圍核發、出新版、正式下載與版次歷史。"""

import hashlib
from typing import Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import permission_gaps, require_project_permission
from app.auth.dependencies import get_db
from app.models import Report, User
from app.services.permissions import calculate_effective_access
from app.services.report_issuance import (
    issue_report,
    revise_report,
    scoped_report,
)
from app.services.report_revision_labels import revision_letter
from app.storage import LocalStorage, get_storage_settings

router = APIRouter(tags=["report-issuance"])
_DB = Depends(get_db, scope="function")
_ISSUER = Depends(require_project_permission("report.issue"), scope="function")
_READER = Depends(require_project_permission("report.read"), scope="function")
_HISTORY = Depends(
    require_project_permission("report.read_history"), scope="function"
)


class RevisionBody(BaseModel):
    """#909：說明屬於新版次；選填為協調者判斷，可推翻。"""

    model_config = ConfigDict(extra="forbid")
    revision_note: str | None = Field(default=None, max_length=2000)


@router.post("/projects/{project_id}/reports/{report_id}:issue")
def issue_project_report(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _ISSUER,
) -> dict:
    """以凍結預覽快照重產正式雙檔並原子核發。"""
    return issue_report(
        db,
        LocalStorage(get_storage_settings().root),
        project_id=project_id,
        report_id=report_id,
        actor_id=user.id,
    )


@router.post(
    "/projects/{project_id}/reports/{report_id}:revise",
    status_code=201,
)
def revise_project_report(
    project_id: UUID,
    report_id: UUID,
    body: RevisionBody,
    db: Session = _DB,
    user: User = _ISSUER,
) -> dict:
    """現行核發版建立下一版草稿，保留勾選與選填修訂說明。"""
    return revise_report(
        db,
        project_id=project_id,
        report_id=report_id,
        actor_id=user.id,
        revision_note=body.revision_note,
    )


@router.get("/projects/{project_id}/reports/{report_id}/history")
def report_history(
    project_id: UUID,
    report_id: UUID,
    db: Session = _DB,
    user: User = _HISTORY,
) -> dict:
    """只列同專案同系列版次；姓名使用核發時快照。"""
    report = scoped_report(db, project_id, report_id)
    rows = db.scalars(
        select(Report)
        .where(
            Report.series_id == report.series_id,
            Report.project_id == project_id,
        )
        .order_by(Report.revision.desc())
    )
    return {
        "items": [
            {
                "report_id": row.id,
                "revision": row.revision,
                "revision_letter": revision_letter(row.revision),
                "status": row.status,
                "issued_by_name": row.issued_by_name,
                "issued_at": row.issued_at,
                "revision_note": row.revision_note,
                "is_current": row.status == "ISSUED",
            }
            for row in rows
        ]
    }


@router.get("/projects/{project_id}/reports/{report_id}/issued.{extension}")
def download_issued_report(
    project_id: UUID,
    report_id: UUID,
    extension: Literal["docx", "pdf"],
    db: Session = _DB,
    user: User = _READER,
) -> Response:
    """現行版限查閱以上；被取代版另檢查歷史讀取能力。"""
    report = scoped_report(db, project_id, report_id)
    if report.status not in {"ISSUED", "SUPERSEDED"}:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if report.status == "SUPERSEDED":
        access = calculate_effective_access(
            db, user_id=user.id, project_id=project_id
        )
        if permission_gaps(access, project_codes=("report.read_history",)):
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    key = getattr(report, f"issued_{extension}_storage_key")
    digest = getattr(report, f"issued_{extension}_sha256")
    filename = (
        f"{report.document_number}_{revision_letter(report.revision)}"
        f".{extension}"
    )
    db.commit()
    try:
        with LocalStorage(get_storage_settings().root).open(UUID(key)) as src:
            content = src.read()
        if hashlib.sha256(content).hexdigest() != digest:
            raise ValueError("FILE_CORRUPTED")
    except (ValueError, OSError) as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    media_type = (
        "application/pdf"
        if extension == "pdf"
        else "application/vnd.openxmlformats-officedocument.wordprocessingml."
        "document"
    )
    # 編號可包含中文；RFC 5987 編碼也避免引號／換行進入回應標頭。
    return Response(
        content,
        media_type=media_type,
        headers={
            "Content-Disposition": (
                f"attachment; filename*=UTF-8''{quote(filename, safe='')}"
            ),
            "X-Content-Type-Options": "nosniff",
        },
    )
