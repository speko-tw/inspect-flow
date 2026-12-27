"""RPT-R31～R36/R46：只追加事件、有效登記與工作版編號推導。

交易由 API 或既有報告服務提交；此模組不修改或刪除既有事件。
"""

from datetime import date, timedelta
from typing import Any, NoReturn
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.db.clock import utc_now
from app.models import Report, ReportEvent, ReportTemplateVersion, User
from app.services.audit import record_audit_event
from app.services.lock_rows import lock_rows
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)
from app.services.report_numbering import revision_label
from app.services.report_state import _lock_project, lock_template_row

_TAIPEI = ZoneInfo("Asia/Taipei")
_OPEN = {"DRAFT", "GENERATING", "PENDING_ISSUE"}
_EXTERNAL = {"SENT", "OWNER_ACCEPTED", "OWNER_REJECTED", "PAPER_RETURNED"}
_SLOTS = {
    "SENT": "SENT",
    "OWNER_ACCEPTED": "RESPONSE",
    "OWNER_REJECTED": "RESPONSE",
    "PAPER_RETURNED": "PAPER_RETURN",
    "PRINT_READY": "PRINT",
}


def taipei_today() -> date:
    """台北日曆日是發生日及14天邊界的唯一基準。"""
    return utc_now().astimezone(_TAIPEI).date()


def fail(
    code: ErrorCode | str,
    status: int = 409,
    *,
    fields=None,
    message="",
    **details,
) -> NoReturn:
    """統一使用已登錄的公開錯誤碼，不帶資料庫例外。"""
    raise APIError(
        ErrorCode(code),
        status,
        message,
        fields=fields,
        details=details or None,
    )


def series_rows(
    db: Session, series_id: UUID
) -> tuple[list[Report], list[ReportEvent]]:
    """一組查詢取完整系列，供歷史與詳情共用有效事件判定。"""
    # READ COMMITTED下先取事件，再取其依賴的報告，避免期間新增更正
    # 使事件指向尚未讀到的報告；既有事件的報告受外鍵RESTRICT保護。
    events = list(
        db.scalars(
            select(ReportEvent)
            .where(
                ReportEvent.series_id == series_id,
            )
            .order_by(ReportEvent.created_at, ReportEvent.id)
        )
    )
    rows = list(
        db.scalars(
            select(Report)
            .where(Report.series_id == series_id)
            .order_by(Report.revision)
        )
    )
    return rows, events


def active_events(events: list[ReportEvent]) -> list[ReportEvent]:
    """原事件保留，僅以追加的作廢事件排除有效性。"""
    voided = {
        event.void_of_event_id
        for event in events
        if event.kind == "EVENT_VOIDED"
    }
    return [
        event
        for event in events
        if event.kind != "EVENT_VOIDED" and event.id not in voided
    ]


def _locked(
    db: Session, project_id: UUID, report_id: UUID, *, lock_project=True
):
    report = db.get(Report, report_id)
    if report is None or report.project_id != project_id:
        fail(ErrorCode.RESOURCE_NOT_FOUND, 404)
    try:
        require_project_writable(db, project_id, report=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc
    identifiers = list(
        db.scalars(
            select(Report.id)
            .where(
                Report.series_id == report.series_id,
            )
            .order_by(Report.id)
        )
    )
    templates = set(
        db.scalars(
            select(ReportTemplateVersion.template_id)
            .join(
                Report,
                Report.template_version_id == ReportTemplateVersion.id,
            )
            .where(Report.id.in_(identifiers))
        )
    )
    for template_id in sorted(templates):
        lock_template_row(db, template_id, shared=True)
    lock_rows(db, Report, identifiers)
    current_ids = set(
        db.scalars(
            select(Report.id).where(
                Report.series_id == report.series_id,
            )
        )
    )
    if current_ids != set(identifiers):
        fail(ErrorCode.SERVER_BUSY, 503)
    if lock_project:
        _lock_project(db, project_id)
    rows, events = series_rows(db, report.series_id)
    return next(row for row in rows if row.id == report_id), rows, events


def derive_numbering(
    report: Report, rows: list[Report], events: list[ReportEvent]
):
    """只有有效紙本退回進位；不接受查驗不進位，取消草稿不占次數。"""
    issued = [
        row
        for row in rows
        if row.status in {"ISSUED", "SUPERSEDED"}
        and row.id != report.id
        and row.revision < report.revision
    ]
    previous = max(issued, key=lambda row: row.revision, default=None)
    letter = previous.letter_index if previous else 1
    same_letter = {
        row.id
        for row in rows
        if row.letter_index == letter
        and row.status in {"ISSUED", "SUPERSEDED"}
    }
    if previous and any(
        event.kind == "PAPER_RETURNED" and event.report_id in same_letter
        for event in active_events(events)
    ):
        letter += 1
    send_no = 1 + sum(
        row.sent_on is not None
        and row.letter_index == letter
        and row.id != report.id
        for row in rows
    )
    return letter, send_no


def refresh_working(
    db: Session, rows: list[Report], events: list[ReportEvent]
):
    """登記變動只重算工作版，已核發版本永遠維持封存的編號。"""
    for row in rows:
        if row.status not in _OPEN:
            continue
        letter, send_no = derive_numbering(row, rows, events)
        if (row.letter_index, row.send_no) != (letter, send_no):
            row.letter_index, row.send_no = letter, send_no
            row.preview_stale = True
    db.flush()


def print_state(
    report: Report, rows: list[Report], events: list[ReportEvent]
) -> dict[str, Any]:
    """可列印由現行版本、同字母最新有效回覆、退回與期限即時計算。"""
    active = active_events(events)
    same_letter = {
        row.id: row for row in rows if row.letter_index == report.letter_index
    }
    responses = [
        event
        for event in active
        if event.report_id in same_letter
        and event.kind in {"OWNER_ACCEPTED", "OWNER_REJECTED"}
    ]
    response = max(
        responses,
        key=lambda event: (
            same_letter[event.report_id].revision,
            event.created_at,
            str(event.id),
        ),
        default=None,
    )
    marks = [
        event
        for event in active
        if event.report_id == report.id and event.kind == "PRINT_READY"
    ]
    mark = max(
        marks,
        key=lambda event: (event.created_at, str(event.id)),
        default=None,
    )
    expires = mark.occurred_on + timedelta(days=14) if mark else None
    paper_returned = any(
        event.kind == "PAPER_RETURNED" and event.report_id in same_letter
        for event in active
    )
    qualification = (
        "NOT_CURRENT"
        if report.status != "ISSUED"
        else "NOT_ACCEPTED"
        if response is None or response.kind != "OWNER_ACCEPTED"
        else "PAPER_RETURNED"
        if paper_returned
        else None
    )
    live_mark = expires is not None and expires >= taipei_today()
    return {
        "print_ready": qualification is None and live_mark,
        "print_ready_on": mark.occurred_on.isoformat()
        if qualification is None and live_mark and mark is not None
        else None,
        "print_action": {
            "can_mark": qualification is None and not live_mark,
            "reason": qualification
            or ("ALREADY_REGISTERED" if live_mark else None),
            "accepted_on": response.occurred_on.isoformat()
            if response and response.kind == "OWNER_ACCEPTED"
            else None,
            "accepted_by_name": response.actor_name
            if response and response.kind == "OWNER_ACCEPTED"
            else None,
            "event_id": str(mark.id) if mark else None,
            "expires_on": expires.isoformat() if expires else None,
        },
        "accepted_event": response
        if response and response.kind == "OWNER_ACCEPTED"
        else None,
        "mark": mark,
    }


def append_event(
    db: Session,
    report: Report,
    actor: User,
    kind: str,
    *,
    occurred_on: date | None = None,
    note: str | None = None,
    payload: dict | None = None,
    void_of: ReportEvent | None = None,
):
    """只新增事件；槽流水號不重用，即使原登記已作廢。"""
    slot = _SLOTS.get(kind)
    previous = (
        list(
            db.scalars(
                select(ReportEvent).where(
                    ReportEvent.report_id == report.id,
                    ReportEvent.slot == slot,
                )
            )
        )
        if slot
        else []
    )
    event = ReportEvent(
        project_id=report.project_id,
        series_id=report.series_id,
        report_id=report.id,
        kind=kind,
        audience=void_of.audience
        if void_of
        else ("EXTERNAL" if kind in _EXTERNAL else "INTERNAL"),
        occurred_on=occurred_on or taipei_today(),
        note=note,
        slot=slot,
        slot_no=1 + max(((row.slot_no or 0) for row in previous), default=0)
        if slot
        else None,
        void_of_event_id=void_of.id if void_of else None,
        actor_id=actor.id,
        actor_name=actor.name_zh or actor.username,
        payload_json={
            "letter": revision_label(report.letter_index),
            "send_no": report.send_no,
            **(payload or {}),
        },
        created_at=utc_now(),
    )
    db.add(event)
    db.flush()
    return event


def _audit(db: Session, event: ReportEvent, event_type: str, **extra):
    record_audit_event(
        db,
        event_type,
        entity_id=event.report_id,
        project_id=event.project_id,
        before=None,
        after={
            "letter": event.payload_json["letter"],
            "send_no": event.payload_json["send_no"],
            **extra,
        },
    )


def _void(
    db: Session, report: Report, event: ReportEvent, actor: User, note: str
):
    result = append_event(
        db, report, actor, "EVENT_VOIDED", note=note, void_of=event
    )
    _audit(db, result, "report.event_voided", voided_kind=event.kind)
    if event.kind == "SENT":
        report.sent_on = report.sent_by = report.sent_by_name = None
    return result


def register_event(
    db: Session,
    project_id: UUID,
    report_id: UUID,
    actor: User,
    kind: str,
    *,
    occurred_on: date | None = None,
    note: str | None = None,
    responder_name: str | None = None,
    reply_channel: str | None = None,
):
    """鎖內確認登記資格、日期及唯一有效槽，再追加事件與稽核。"""
    report, rows, events = _locked(db, project_id, report_id)
    active = active_events(events)
    day = occurred_on or taipei_today()
    replaced = None
    if kind == "PRINT_READY":
        state = print_state(report, rows, events)
        reason = state["print_action"]["reason"]
        if reason == "ALREADY_REGISTERED":
            fail(ErrorCode.REPORT_PRINT_READY_ALREADY_REGISTERED)
        if reason:
            fail(ErrorCode.REPORT_EVENT_NOT_ALLOWED, reason=reason)
        if state["mark"] is not None:
            replaced = state["mark"].id
            events.append(
                _void(db, report, state["mark"], actor, "已過期，重新標示")
            )
        day = taipei_today()
    else:
        if kind == "SENT":
            if report.status != "ISSUED":
                fail(ErrorCode.REPORT_EVENT_NOT_ALLOWED, reason="NOT_CURRENT")
            assert report.issued_at is not None
            earliest = report.issued_at.astimezone(_TAIPEI).date()
        else:
            sent = max(
                (row for row in rows if row.sent_on is not None),
                key=lambda row: row.revision,
                default=None,
            )
            if sent is None:
                fail(ErrorCode.REPORT_EVENT_NOT_ALLOWED, reason="NOT_SENT")
            if sent.id != report.id:
                fail(
                    ErrorCode.REPORT_EVENT_NOT_ALLOWED,
                    reason="NOT_LATEST_SENT",
                )
            assert report.sent_on is not None
            earliest = report.sent_on
        if day > taipei_today() or day < earliest:
            fail(
                ErrorCode.REPORT_EVENT_DATE_INVALID,
                422,
                fields=[
                    {
                        "path": "/occurred_on",
                        "code": FieldErrorCode.INVALID.value,
                    }
                ],
            )
        slot = _SLOTS[kind]
        if any(
            event.report_id == report.id and event.slot == slot
            for event in active
        ):
            code = {
                "SENT": "send",
                "RESPONSE": "response",
                "PAPER_RETURN": "paper_return",
            }[slot]
            fail(f"report.{code}_already_registered")
    payload = (
        {"responder_name": responder_name, "reply_channel": reply_channel}
        if kind in {"OWNER_ACCEPTED", "OWNER_REJECTED"}
        else {}
    )
    event = append_event(
        db, report, actor, kind, occurred_on=day, note=note, payload=payload
    )
    events.append(event)
    if kind == "SENT":
        report.sent_on, report.sent_by, report.sent_by_name = (
            day,
            actor.id,
            actor.name_zh or actor.username,
        )
    audit_type = {
        "SENT": "report.sent",
        "OWNER_ACCEPTED": "report.owner_responded",
        "OWNER_REJECTED": "report.owner_responded",
        "PAPER_RETURNED": "report.paper_returned",
        "PRINT_READY": "report.print_ready_marked",
    }[kind]
    audit_extra = {"reply_channel": reply_channel, "response": kind}
    _audit(db, event, audit_type, **(audit_extra if payload else {}))
    if kind != "PRINT_READY":
        refresh_working(db, rows, events)
    return event, report, replaced


def void_event(
    db: Session,
    project_id: UUID,
    report_id: UUID,
    event_id: UUID,
    actor: User,
    note: str,
):
    """作廢只追加；先依附再送出、先收回標示再作廢有效接受。"""
    report, rows, events = _locked(db, project_id, report_id)
    target = next((event for event in events if event.id == event_id), None)
    if target is None:
        fail(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if target.kind not in _SLOTS:
        fail(ErrorCode.REPORT_EVENT_NOT_VOIDABLE)
    active = active_events(events)
    if target.id not in {event.id for event in active}:
        fail(ErrorCode.REPORT_EVENT_ALREADY_VOIDED)
    actual = next(row for row in rows if row.id == target.report_id)
    dependents = []
    if target.kind == "SENT":
        dependents = [
            event.id
            for event in active
            if event.report_id == actual.id
            and event.kind
            in {"OWNER_ACCEPTED", "OWNER_REJECTED", "PAPER_RETURNED"}
        ]
    elif target.kind == "OWNER_ACCEPTED":
        for row in rows:
            state = print_state(row, rows, events)
            accepted = state["accepted_event"]
            if state["print_ready"] and accepted and accepted.id == target.id:
                dependents.append(state["mark"].id)
    if dependents:
        fail(
            ErrorCode.REPORT_VOID_BLOCKED_BY_DEPENDENTS,
            message="請先按「收回通知」，再作廢這筆登記"
            if target.kind == "OWNER_ACCEPTED"
            else "",
            event_ids=[str(identifier) for identifier in dependents],
        )
    if target.kind != "PRINT_READY":
        later = next(
            (
                row
                for row in rows
                if row.status in {"ISSUED", "SUPERSEDED"}
                and row.issued_at is not None
                and row.issued_at > target.created_at
            ),
            None,
        )
        if later:
            fail(
                ErrorCode.REPORT_VOID_BLOCKED_BY_LATER_ISSUE,
                report_id=str(later.id),
                letter=revision_label(later.letter_index),
            )
    result = _void(db, actual, target, actor, note)
    events.append(result)
    if target.kind != "PRINT_READY":
        refresh_working(db, rows, events)
    return result, actual


def delivery_context(db: Session, series_ids: list[UUID]):
    """清單批次讀系列與事件，避免每列再查一次。"""
    from collections import defaultdict

    reports = defaultdict(list)
    event_groups = defaultdict(list)
    if series_ids:
        for row in db.scalars(
            select(Report).where(Report.series_id.in_(series_ids))
        ):
            reports[row.series_id].append(row)
        for event in db.scalars(
            select(ReportEvent)
            .where(
                ReportEvent.series_id.in_(series_ids),
            )
            .order_by(ReportEvent.created_at, ReportEvent.id)
        ):
            event_groups[event.series_id].append(event)
    return reports, event_groups


def effective_role(access) -> str:
    """Admin例外具管理能力；一般帳號沿固定角色，缺漏只給查閱畫面。"""
    if access.is_admin:
        return "manager"
    role = access.project_role
    return (
        role
        if role in {"manager", "engineer", "inspector", "viewer"}
        else "viewer"
    )


def lifecycle(report: Report) -> str:
    """歷史生命週期保留送出與未送出的被取代版本差異。"""
    if report.status == "ISSUED":
        return "CURRENT"
    if report.status == "SUPERSEDED":
        return "SUPERSEDED_SENT" if report.sent_on else "SUPERSEDED_UNSENT"
    if report.status == "CANCELLED":
        return "CANCELLED"
    return "GENERATING" if report.status == "GENERATING" else "WORKING"


def delivery_fields(
    report: Report,
    rows: list[Report],
    events: list[ReportEvent],
    *,
    viewer_role: str,
    can_read_history: bool,
    can_manage: bool,
) -> dict[str, Any]:
    """公開列印與正式識別可讀；登記人、事件份數與工作版按權限顯示。"""
    active = active_events(events)
    responses = [
        event
        for event in active
        if event.report_id == report.id
        and event.kind in {"OWNER_ACCEPTED", "OWNER_REJECTED"}
    ]
    response = max(
        responses, key=lambda event: (event.created_at, event.id), default=None
    )
    paper = next(
        (
            event
            for event in active
            if event.report_id == report.id and event.kind == "PAPER_RETURNED"
        ),
        None,
    )
    working = max(
        (
            row
            for row in rows
            if row.status in _OPEN and row.revision > report.revision
        ),
        key=lambda row: row.revision,
        default=None,
    )
    state = print_state(report, rows, events)
    letter, send_no = (
        (report.letter_index, report.send_no)
        if report.status not in _OPEN
        else derive_numbering(report, rows, events)
    )
    owner: dict[str, Any] | None = (
        {
            "kind": response.kind,
            "occurred_on": response.occurred_on.isoformat(),
        }
        if response
        else None
    )
    if response and owner is not None and can_read_history:
        owner.update(
            note=response.note,
            actor_name=response.actor_name,
            responder_name=response.payload_json.get("responder_name"),
            reply_channel=response.payload_json.get("reply_channel"),
        )
    return {
        "viewer_project_role": viewer_role,
        "letter": revision_label(letter),
        "send_no": send_no,
        "revision_label": revision_label(letter),
        "current_revision_label": next(
            (row.revision_label for row in rows if row.status == "ISSUED"),
            None,
        )
        if can_read_history
        else None,
        "sent_on": report.sent_on.isoformat() if report.sent_on else None,
        "sent_by_name": report.sent_by_name if can_read_history else None,
        "owner_response": owner if response else None,
        "paper_returned_on": paper.occurred_on.isoformat() if paper else None,
        "print_ready": state["print_ready"],
        "print_ready_on": state["print_ready_on"],
        "print_action": state["print_action"] if can_manage else None,
        "event_count": len(events) if can_read_history else None,
        "can_read_history": can_read_history,
        "lifecycle": lifecycle(report),
        "working": {
            "report_id": str(working.id),
            "status": working.status,
            "letter": revision_label(working.letter_index),
            "send_no": working.send_no,
        }
        if working and can_read_history
        else None,
        "has_working_revision": bool(working and can_read_history),
        "numbering": {
            "letter": revision_label(letter),
            "send_no": send_no,
            "provisional": report.status in _OPEN,
        },
        "optional_pages": report.optional_pages,
    }


def file_names(report: Report) -> dict[str, str] | None:
    """正式檔名使用封存的字母及送出次數。"""
    if report.status not in {"ISSUED", "SUPERSEDED"}:
        return None
    base = (
        f"{report.document_number}_{revision_label(report.letter_index)}"
        f"_第{report.send_no}次送出"
    )
    return {extension: f"{base}.{extension}" for extension in ("docx", "pdf")}


def check_snapshot_numbering(db: Session, report: Report, snapshot) -> None:
    """核發比較凍結值而非工作版欄位；呼叫者負責持系列報告鎖。"""
    rows, events = series_rows(db, report.series_id)
    letter, send_no = derive_numbering(report, rows, events)
    frozen = snapshot.data_snapshot_json.get("report") or {}
    if (frozen.get("letter_index"), frozen.get("send_no")) != (
        letter,
        send_no,
    ):
        report.letter_index, report.send_no = letter, send_no
        report.preview_stale = True
        db.flush()
        fail(
            ErrorCode.REPORT_NUMBERING_CHANGED,
            letter=revision_label(letter),
            send_no=send_no,
        )


def preview_numbers(db: Session, series_id: UUID) -> dict[UUID, int]:
    """同系列同快照字母只計成功且不重複的快照，核發重產不另計。"""
    from collections import defaultdict

    from app.models import ReportGenerationAttempt, ReportSnapshot

    rows = db.execute(
        select(ReportGenerationAttempt, ReportSnapshot)
        .join(
            ReportSnapshot,
            ReportSnapshot.id == ReportGenerationAttempt.snapshot_id,
        )
        .join(Report, Report.id == ReportSnapshot.report_id)
        .where(
            Report.series_id == series_id,
            ReportGenerationAttempt.status == "SUCCEEDED",
        )
        .order_by(
            ReportGenerationAttempt.finished_at, ReportGenerationAttempt.id
        )
    )
    result: dict[UUID, int] = {}
    counts: dict[int, int] = defaultdict(int)
    for _attempt, snapshot in rows:
        if snapshot.id in result:
            continue
        letter = int(
            snapshot.data_snapshot_json.get("report", {}).get(
                "letter_index", 1
            )
        )
        counts[letter] += 1
        result[snapshot.id] = counts[letter]
    return result
