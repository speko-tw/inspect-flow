"""RPT-R33/R36/R46：登記事件、追加作廢與同系列分頁歷程。"""

from datetime import UTC, date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import encode_page_cursor, page_cursor_key
from app.auth.access import require_project_permission
from app.auth.dependencies import get_db
from app.models import Report, User
from app.services import report_events as events
from app.services.report_numbering import revision_label

router = APIRouter(tags=["report-events"])
_DB = Depends(get_db, scope="function")
_WRITER = Depends(require_project_permission("report.issue"), scope="function")
_READER = Depends(
    require_project_permission("report.read_history"), scope="function"
)


class EventBody(BaseModel):
    """外部登記與列印標示共用入口，額外欄位依種類驗證。"""

    model_config = ConfigDict(extra="forbid")
    kind: Literal[
        "SENT",
        "OWNER_ACCEPTED",
        "OWNER_REJECTED",
        "PAPER_RETURNED",
        "PRINT_READY",
    ]
    occurred_on: date | None = None
    note: StrictStr | None = Field(default=None, max_length=2000)
    responder_name: StrictStr | None = Field(default=None, max_length=80)
    reply_channel: Literal["EMAIL", "MESSAGE", "PHONE", "IN_PERSON"] | None = (
        None
    )

    @field_validator("occurred_on", mode="before")
    @classmethod
    def _calendar_day(cls, value):
        """只接受日曆日字串，不能把午夜timestamp默默截成日期。"""
        if value is not None and (
            not isinstance(value, str) or len(value) != 10
        ):
            raise ValueError("日期須為 YYYY-MM-DD")
        return value

    @field_validator("note", "responder_name")
    @classmethod
    def _storable_text(cls, value):
        """PostgreSQL不接受NUL；多行意見仍保留合法換行。"""
        if value is not None and "\x00" in value:
            raise ValueError("文字不可包含NUL")
        return value


class VoidBody(BaseModel):
    """收回或作廢必填原因，原事件不改不刪。"""

    model_config = ConfigDict(extra="forbid")
    note: StrictStr = Field(min_length=1, max_length=2000)

    @field_validator("note")
    @classmethod
    def _valid_note(cls, value):
        """拒絕NUL，避免資料庫差異變成500。"""
        if "\x00" in value:
            raise ValueError("文字不可包含NUL")
        return value


def _invalid(path: str):
    raise APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        422,
        fields=[{"path": path, "code": FieldErrorCode.INVALID.value}],
    )


def _timestamp(value):
    return (
        value.astimezone(UTC)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )


def serialize_event(event, report, all_events, numbers=None):
    """日期使用登記日，姓名使用當時快照，不查使用者的新姓名。"""
    payload = event.payload_json
    letter = payload.get("letter", revision_label(report.letter_index))
    send_no = payload.get("send_no", report.send_no)
    downloadable = report.status in {"ISSUED", "SUPERSEDED"}
    result = {
        "id": str(event.id),
        "report_id": str(event.report_id),
        "kind": event.kind,
        "audience": event.audience,
        "occurred_on": event.occurred_on.isoformat(),
        "note": event.note,
        "actor_name": event.actor_name,
        "created_at": _timestamp(event.created_at),
        "letter": letter,
        "send_no": send_no,
        "voided": any(row.void_of_event_id == event.id for row in all_events),
        "void_of_event_id": str(event.void_of_event_id)
        if event.void_of_event_id
        else None,
        "file": {
            "downloadable": downloadable,
            "name": f"{report.document_number}_{letter}_第{send_no}次送出.pdf"
            if downloadable
            else None,
        },
    }
    if event.audience == "INTERNAL":
        snapshot_id = payload.get("snapshot_id")
        result["preview_no"] = (
            (numbers or {}).get(UUID(str(snapshot_id)))
            if snapshot_id
            else None
        )
    if event.kind in {"OWNER_ACCEPTED", "OWNER_REJECTED"}:
        result.update(
            responder_name=payload.get("responder_name"),
            reply_channel=payload.get("reply_channel"),
        )
    if event.kind == "PRINT_READY":
        from datetime import timedelta

        result["expires_on"] = (
            event.occurred_on + timedelta(days=14)
        ).isoformat()
    return result


def _response(db, event, report, *, replaced=None):
    rows, all_events = events.series_rows(db, report.series_id)
    state = events.print_state(report, rows, all_events)
    return {
        "event": serialize_event(event, report, all_events),
        "report": {
            "id": str(report.id),
            "sent_on": report.sent_on.isoformat() if report.sent_on else None,
            "send_no": report.send_no,
            "letter": revision_label(report.letter_index),
            "print_ready": state["print_ready"],
            "print_ready_on": state["print_ready_on"],
        },
        "replaced_event_id": str(replaced) if replaced else None,
    }


@router.post(
    "/projects/{project_id}/reports/{report_id}/events", status_code=201
)
def register_report_event(
    project_id: UUID,
    report_id: UUID,
    body: EventBody,
    db: Session = _DB,
    actor: User = _WRITER,
):
    """只有經理或Admin可登記；失敗回滾事件、推導值與稽核的整筆交易。"""
    if body.kind == "PRINT_READY":
        for field in body.model_fields_set - {"kind"}:
            _invalid("/" + field)
    if body.kind not in {"OWNER_ACCEPTED", "OWNER_REJECTED"}:
        for field in {
            "responder_name",
            "reply_channel",
        } & body.model_fields_set:
            _invalid("/" + field)
    if body.kind == "OWNER_REJECTED" and not (body.note or "").strip():
        _invalid("/note")
    try:
        event, report, replaced = events.register_event(
            db,
            project_id,
            report_id,
            actor,
            body.kind,
            occurred_on=body.occurred_on,
            note=body.note,
            responder_name=body.responder_name,
            reply_channel=body.reply_channel,
        )
        result = _response(db, event, report, replaced=replaced)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.post(
    "/projects/{project_id}/reports/{report_id}/events/{event_id}:void",
    status_code=201,
)
def void_report_event(
    project_id: UUID,
    report_id: UUID,
    event_id: UUID,
    body: VoidBody,
    db: Session = _DB,
    actor: User = _WRITER,
):
    """收回列印與作廢外部登記共用只追加的作廢端點。"""
    if not body.note.strip():
        _invalid("/note")
    try:
        event, report = events.void_event(
            db, project_id, report_id, event_id, actor, body.note.strip()
        )
        result = _response(db, event, report)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.get("/projects/{project_id}/reports/{report_id}/events")
def report_events(
    project_id: UUID,
    report_id: UUID,
    audience: Literal["EXTERNAL", "INTERNAL"] | None = None,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = _DB,
    actor: User = _READER,
):
    """依完整建立時間與UUID降冪分頁，篩選不會把收回事件分錯段。"""
    report = db.get(Report, report_id)
    if report is None or report.project_id != project_id:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    key = page_cursor_key(cursor)
    rows, all_events = events.series_rows(db, report.series_id)
    by_id = {row.id: row for row in rows}
    filtered = [
        event
        for event in all_events
        if audience is None or event.audience == audience
    ]
    filtered.sort(key=lambda event: (event.created_at, event.id), reverse=True)
    if key:
        filtered = [
            event for event in filtered if (event.created_at, event.id) < key
        ]
    page = filtered[:limit]
    numbers = events.preview_numbers(db, report.series_id)
    return {
        "items": [
            serialize_event(event, by_id[event.report_id], all_events, numbers)
            for event in page
        ],
        "next_cursor": encode_page_cursor(page[-1].created_at, page[-1].id)
        if len(filtered) > limit
        else None,
    }
