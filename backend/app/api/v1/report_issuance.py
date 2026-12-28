"""R4：專案範圍核發、出新版、正式下載與版次歷史。"""

import hashlib
from datetime import date
from typing import Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import encode_page_cursor, page_cursor_key
from app.api.time_format import format_utc
from app.auth.access import (
    permission_gaps,
    require_named_project_permission,
    require_project_permission,
)
from app.auth.dependencies import get_db
from app.models import Report, User
from app.services.permissions import calculate_effective_access
from app.services.report_events import file_names, lifecycle
from app.services.report_issuance import (
    issue_report,
    revise_report,
    scoped_report,
)
from app.storage import LocalStorage, get_storage_settings

router = APIRouter(tags=["report-issuance"])
_DB = Depends(get_db, scope="function")
_ISSUER = Depends(
    require_named_project_permission("report.issue"), scope="function"
)
# RPT-R24：具名限制只涵蓋核發／作廢，出新版保留 Admin 例外。
_REVISION_AUTHOR = Depends(
    require_project_permission("report.issue"), scope="function"
)
_READER = Depends(require_project_permission("report.read"), scope="function")
_HISTORY = Depends(
    require_project_permission("report.read_history"), scope="function"
)
_LIMIT = Query(default=50, ge=1, le=200)
_CURSOR = Query(default=None, max_length=2000)


class IssueBody(BaseModel):
    """RPT-R14：必須核發使用者實際核對過的那份預覽。"""

    model_config = ConfigDict(extra="forbid")
    expected_snapshot_id: UUID


class RevisionBody(BaseModel):
    """#909：說明屬於新版次；選填為協調者判斷，可推翻。"""

    model_config = ConfigDict(extra="forbid")
    revision_note: str | None = Field(default=None, max_length=2000)
    previous_sent: bool | None = Field(default=None, strict=True)
    previous_sent_on: date | None = None

    @field_validator("previous_sent_on", mode="before")
    @classmethod
    def _calendar_day(cls, value):
        """更正補登同樣只收日曆日。"""
        if value is not None and (
            not isinstance(value, str) or len(value) != 10
        ):
            raise ValueError("日期須為 YYYY-MM-DD")
        return value


@router.post("/projects/{project_id}/reports/{report_id}:issue")
def issue_project_report(
    project_id: UUID,
    report_id: UUID,
    body: IssueBody,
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
        expected_snapshot_id=body.expected_snapshot_id,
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
    user: User = _REVISION_AUTHOR,
) -> dict:
    """現行核發版建立下一版草稿，保留勾選與選填修訂說明。"""
    return revise_report(
        db,
        project_id=project_id,
        report_id=report_id,
        actor_id=user.id,
        revision_note=body.revision_note,
        previous_sent=body.previous_sent,
        previous_sent_provided="previous_sent" in body.model_fields_set,
        previous_sent_on=body.previous_sent_on,
    )


@router.get("/projects/{project_id}/reports/{report_id}/history")
def report_history(
    project_id: UUID,
    report_id: UUID,
    limit: int = _LIMIT,
    cursor: str | None = _CURSOR,
    db: Session = _DB,
    user: User = _HISTORY,
) -> dict:
    """只列同專案同系列版次；姓名使用核發時快照。"""
    report = scoped_report(db, project_id, report_id)
    statement = select(Report).where(
        Report.series_id == report.series_id,
        Report.project_id == project_id,
    )
    key = page_cursor_key(cursor)
    if key is not None:
        anchor = db.scalar(
            select(Report).where(
                Report.id == key[1],
                Report.project_id == project_id,
                Report.series_id == report.series_id,
            )
        )
        if anchor is None or anchor.created_at != key[0]:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        # Report 版次與 UUID 不變、取消也留 tombstone；游標以同系列
        # 不可變列續接，新插入的新版不會讓舊頁重複或漏列。
        statement = statement.where(
            or_(
                Report.revision < anchor.revision,
                and_(
                    Report.revision == anchor.revision, Report.id < anchor.id
                ),
            )
        )
    rows = list(
        db.scalars(
            statement.order_by(
                Report.revision.desc(),
                Report.id.desc(),
            ).limit(limit + 1)
        )
    )
    items = rows[:limit]
    next_cursor = (
        encode_page_cursor(items[-1].created_at, items[-1].id)
        if len(rows) > limit
        else None
    )
    return {
        "items": [
            {
                "report_id": row.id,
                "revision": row.revision,
                "revision_letter": row.revision_label,
                "letter": row.revision_label,
                "send_no": row.send_no,
                "sent_on": row.sent_on.isoformat() if row.sent_on else None,
                "lifecycle": lifecycle(row),
                "file_names": file_names(row),
                "status": row.status,
                "issued_by_name": row.issued_by_name,
                "issued_at": format_utc(row.issued_at)
                if row.issued_at
                else None,
                "revision_note": row.revision_note,
                "is_current": row.status == "ISSUED",
            }
            for row in items
        ],
        "next_cursor": next_cursor,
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
        f"{report.document_number}_{report.revision_label}_第{report.send_no}次送出"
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
