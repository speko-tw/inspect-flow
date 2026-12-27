"""查驗單的狀態與動作：刪除、修改、改派、派出、作廢、恢復、更正基本資料。

規則依 SHT 規格 R41～R58：

- 取鎖順序固定（生命週期 → 報告 → 單 → 子列 → 位置共享鎖），每個動作都先
  鎖單再判斷，判斷與寫入在同一個鎖內（R50、R51）。
- 判斷順序固定：權限（403）→ 狀態（409）→ 版本（409）→ 欄位（422），
  403 先於 409。
- 「該做什麼權限」與「畫面給什麼按鈕」共用 `sheet_action_rules`。
- 稽核事件與資料變更同交易（R52）。
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.db.clock import utc_now
from app.models import (
    Evidence,
    InspectionBatch,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectZone,
    ResultDeficiency,
    ResultDraft,
    TaskCorrection,
    TaskInspectionItem,
)
from app.schemas.inspection_sheet import CorrectBasicsBody, SheetPatch
from app.services import sheet_report_hooks as report_hooks
from app.services.audit import record_audit_event
from app.services.inspection_planning_tasks import _validate_assignee
from app.services.lock_rows import lock_rows
from app.services.operator import get_current_operator
from app.services.planning_common import PlanningError, project_permissions_for
from app.services.project_lifecycle import require_task_writable
from app.services.result_corrections import _identity, _is_original_inspector
from app.services.sheet_action_rules import (
    OPEN_STATUSES,
    cancel_requirement,
    delete_requirement,
    restore_requirement,
)
from app.services.sheet_scope import today_taipei
from app.services.system_names import same_system


@dataclass
class SheetActionError(Exception):
    """動作被拒：`status` 是 HTTP 狀態；`current` 供版本衝突帶回目前內容。"""

    code: ErrorCode
    status: int
    fields: list[dict[str, str]] | None = None
    details: dict[str, Any] | None = None
    current_task_id: uuid.UUID | None = None
    extra: dict[str, Any] = field(default_factory=dict)


def _field(path: str, code: str = "field.invalid") -> list[dict[str, str]]:
    return [{"path": path, "code": code}]


# --------------------------------------------------------------------
# 共用：先守生命週期、再鎖單、再判斷
# --------------------------------------------------------------------


def _lock(db: Session, task_id: uuid.UUID) -> InspectionTask:
    require_task_writable(db, task_id)
    rows = lock_rows(db, InspectionTask, [task_id])
    if not rows:
        raise SheetActionError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return rows[0]


def _require(perms: frozenset[str], code: str | None) -> None:
    if code is None or code not in perms:
        raise SheetActionError(ErrorCode.PERMISSION_DENIED, 403)


def _invalid_transition() -> SheetActionError:
    return SheetActionError(ErrorCode.INSPECTION_TASK_INVALID_TRANSITION, 409)


def _check_version(task: InspectionTask, expected: int) -> None:
    """版本不符回目前內容；畫面可一鍵帶入最新版重送（SHT-R54）。"""
    if task.row_version != expected:
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_VERSION_CONFLICT,
            409,
            details={
                "expected_row_version": expected,
                "current_row_version": task.row_version,
            },
            current_task_id=task.id,
        )


def record_counts(db: Session, task_id: uuid.UUID) -> dict[str, int]:
    """SHT-R41：結果（含已失效）、暫存、照片（含軟刪）、缺失、更正各幾筆。"""
    counts = {}
    for name, model in (
        ("results", InspectionResult),
        ("drafts", ResultDraft),
        ("photos", Evidence),
        ("deficiencies", ResultDeficiency),
        ("corrections", TaskCorrection),
    ):
        counts[name] = int(
            db.scalar(
                select(func.count())
                .select_from(model)
                .where(model.task_id == task_id)
            )
            or 0
        )
    return counts


# --------------------------------------------------------------------
# 刪除
# --------------------------------------------------------------------


def delete_sheet(db: Session, task_id: uuid.UUID) -> None:
    """動作矩陣的刪除；有沒有紀錄在鎖內重判（R41、R51）。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    counts = record_counts(db, task.id)
    has_record = any(counts.values())
    needed = delete_requirement(
        task.status, task.cancelled_from_status, has_record
    )
    if needed is None:
        if has_record:
            raise SheetActionError(
                ErrorCode.INSPECTION_TASK_HAS_RECORD, 409, details=counts
            )
        raise _invalid_transition()
    _require(perms, needed)
    item_count = (
        db.scalar(
            select(func.count())
            .select_from(TaskInspectionItem)
            .where(TaskInspectionItem.task_id == task.id)
        )
        or 0
    )
    task_id = task.id
    before = {
        "project_id": str(task.project_id),
        "status": task.status,
        "item_count": item_count,
        "task_name": task.name,
        "inspection_type": task.inspection_type,
        "system": {"name": task.system_name, "code": task.system_code},
        "zone_id": str(task.zone_id) if task.zone_id else None,
        "assignee_id": str(task.assignee_id) if task.assignee_id else None,
        "started_by": str(task.started_by) if task.started_by else None,
        "batch_id": str(task.batch_id) if task.batch_id else None,
        "creation_group_id": str(task.creation_group_id),
        "via": "delete",
    }
    project_id = task.project_id
    db.delete(task)
    db.flush()
    record_audit_event(
        db,
        "inspection_task.deleted",
        entity_id=task_id,
        project_id=project_id,
        task_id=task_id,
        before=before,
        after=None,
    )


# --------------------------------------------------------------------
# 修改（PATCH）
# --------------------------------------------------------------------

_INTAKE_FIELDS = (
    "arrival_date",
    "delivery_no",
    "storage_location",
    "received_qty",
    "received_qty_unit",
)
_TEST_FIELDS = ("medium", "test_pressure")
_PLAIN_FIELDS = ("phase", "due_date", "location_text")


def _jsonable(value: Any) -> Any:
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    return value


def _check_type_fields(
    task: InspectionTask, names: set[str], prefix: str
) -> None:
    """進料與測試專用欄位只給該類型；進料單沒有時機（SHT 可修改欄位表）。"""
    allowed = set(_PLAIN_FIELDS) | {"name", "system", "batch_id", "zone_id"}
    if task.inspection_type == "INTAKE":
        allowed |= set(_INTAKE_FIELDS)
        allowed.discard("phase")
    if task.inspection_type == "TEST":
        allowed |= set(_TEST_FIELDS)
    for name in sorted(names - allowed):
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED,
            422,
            fields=_field(f"{prefix}/{name}"),
        )


def _check_zone(
    db: Session, task: InspectionTask, zone_id: uuid.UUID | None, path: str
) -> None:
    if zone_id is None:
        if task.inspection_type == "BUILD":
            raise SheetActionError(
                ErrorCode.INSPECTION_TASK_ZONE_REQUIRED,
                422,
                fields=_field(path),
            )
        return
    zone = lock_rows(db, ProjectZone, [zone_id], shared=True)
    if (
        not zone
        or zone[0].project_id != task.project_id
        or not zone[0].is_active
    ):
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_INVALID_ZONE, 422, fields=_field(path)
        )


def _canonical_system(
    db: Session, task: InspectionTask, name: str, code: str | None
) -> tuple[str, str | None]:
    """建立時沿用同名系統的寫法；這裡用同一個正規化（SHT-R05）。"""
    rows = db.execute(
        select(InspectionTask.system_name, InspectionTask.system_code)
        .where(InspectionTask.project_id == task.project_id)
        .distinct()
    ).all()
    for stored_name, stored_code in rows:
        if same_system(stored_name, name):
            return stored_name, stored_code or code
    return name, code


def _apply_changes(
    db: Session,
    task: InspectionTask,
    values: dict[str, Any],
    prefix: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """把值寫到單上，回傳有變動欄位的（前、後）；欄位驗證都在這裡。"""
    before: dict[str, Any] = {}
    after: dict[str, Any] = {}

    def set_value(column: str, value: Any, key: str | None = None) -> None:
        old = getattr(task, column)
        if old != value:
            before[key or column] = _jsonable(old)
            after[key or column] = _jsonable(value)
            setattr(task, column, value)

    for key in ("name", "system"):
        if key in values and values[key] is None:
            raise SheetActionError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=_field(f"{prefix}/{key}"),
            )
    if "name" in values:
        name = values["name"].strip()
        if not name or len(name) > 128:
            raise SheetActionError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=_field(f"{prefix}/name"),
            )
        set_value("name", name)
        task.name_key = name.casefold()
    if "system" in values:
        system = values["system"]
        name, code = _canonical_system(
            db, task, system.name.strip(), system.code
        )
        # 名稱或代碼任一變動都算修改（只改代碼也要升版並留稽核）。
        if (task.system_name, task.system_code) != (name, code):
            before["system"] = {
                "name": task.system_name,
                "code": task.system_code,
            }
            after["system"] = {"name": name, "code": code}
            task.system_name, task.system_code = name, code
    if "batch_id" in values:
        batch_id = values["batch_id"]
        if batch_id is not None:
            batch = db.get(InspectionBatch, batch_id)
            if batch is None or batch.project_id != task.project_id:
                raise SheetActionError(
                    ErrorCode.INSPECTION_TASK_INVALID_BATCH,
                    422,
                    fields=_field(f"{prefix}/batch_id"),
                )
        set_value("batch_id", batch_id)
    if "zone_id" in values:
        _check_zone(db, task, values["zone_id"], f"{prefix}/zone_id")
        set_value("zone_id", values["zone_id"])
    elif task.inspection_type == "BUILD" and task.zone_id is None:
        pass
    if "location_text" in values:
        text = values["location_text"]
        text = text.strip() or None if text is not None else None
        set_value("location_text", text)
    for column in ("phase", "due_date", "arrival_date", "delivery_no"):
        if column in values:
            value = values[column]
            if column == "phase" and value is not None:
                value = getattr(value, "value", value)
            set_value(column, value)
    for column in ("storage_location", "medium", "test_pressure"):
        if column in values:
            value = values[column]
            set_value(column, value.strip() or None if value else None)
    if "received_qty" in values or "received_qty_unit" in values:
        quantity = (
            values["received_qty"]
            if "received_qty" in values
            else task.received_qty
        )
        unit = (
            values["received_qty_unit"]
            if "received_qty_unit" in values
            else task.received_qty_unit
        )
        if (quantity is None) != (unit is None):
            raise SheetActionError(
                ErrorCode.INSPECTION_TASK_QTY_INVALID,
                422,
                fields=_field(f"{prefix}/received_qty"),
            )
        set_value("received_qty", quantity)
        set_value("received_qty_unit", unit)
    return before, after


def _plain_values(body: SheetPatch, names: set[str]) -> dict[str, Any]:
    return {name: getattr(body, name) for name in names}


def patch_sheet(db: Session, task_id: uuid.UUID, body: SheetPatch):
    """可改欄位依狀態而定（SHT-R54）；成功時 `row_version` 加一。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    _require(perms, "inspection_task.manage")
    if task.status not in OPEN_STATUSES:
        raise _invalid_transition()
    # 主線舊畫面不帶版本（過渡）：沒帶就用鎖內目前的版本；T40 移除。
    if body.expected_row_version is not None:
        _check_version(task, body.expected_row_version)
    names = set(body.model_fields_set) - {"expected_row_version"}
    _check_type_fields(task, names, "")
    values = _plain_values(body, names)
    before, after = _apply_changes(db, task, values, "")
    if not after:
        return task
    operator = get_current_operator(db)
    task.updated_by = operator.id
    task.row_version += 1
    db.flush()
    record_audit_event(
        db,
        "inspection_task.updated",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before=before,
        after=after,
    )
    return task


# --------------------------------------------------------------------
# 派出與改派
# --------------------------------------------------------------------


def _set_assignee(
    db: Session,
    task: InspectionTask,
    assignee_id: uuid.UUID | None,
    *,
    path: str = "/assignee_id",
) -> bool:
    """改指派人並寫 `assigned` 事件；沒有變動回 False。"""
    if assignee_id == task.assignee_id:
        return False
    try:
        _validate_assignee(
            db, project_id=task.project_id, assignee_id=assignee_id
        )
    except PlanningError as error:
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_INVALID_ASSIGNEE,
            422,
            fields=_field(path),
        ) from error
    previous = task.assignee_id
    task.assignee_id = assignee_id
    group = {"creation_group_id": str(task.creation_group_id)}
    record_audit_event(
        db,
        "inspection_task.assigned",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"assignee_id": str(previous) if previous else None, **group},
        after={
            "assignee_id": str(assignee_id) if assignee_id else None,
            **group,
        },
    )
    return True


def assign_sheet(
    db: Session, task_id: uuid.UUID, assignee_id: uuid.UUID | None
) -> InspectionTask:
    """改派得用於草稿、待填、進行中；清空只限草稿（SHT-R53）。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    _require(perms, "inspection_task.assign")
    if task.status not in OPEN_STATUSES:
        raise _invalid_transition()
    if assignee_id is None and task.status != "DRAFT":
        raise _invalid_transition()
    if _set_assignee(db, task, assignee_id):
        task.updated_by = get_current_operator(db).id
        task.row_version += 1
        db.flush()
    return task


def dispatch_sheet(
    db: Session, task_id: uuid.UUID, assignee_id: uuid.UUID | None
) -> InspectionTask:
    """派出草稿：必須有指派人（單上已有，或這次一起帶）。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    _require(perms, "inspection_task.dispatch")
    if task.status != "DRAFT":
        raise _invalid_transition()
    if assignee_id is not None:
        _require(perms, "inspection_task.assign")
        _set_assignee(db, task, assignee_id)
    if task.assignee_id is None:
        raise SheetActionError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=_field("/assignee_id", "field.required"),
        )
    operator = get_current_operator(db).id
    task.status = "PENDING"
    task.dispatched_at = task.dispatched_at or utc_now()
    task.dispatched_by = operator
    task.updated_by = operator
    task.row_version += 1
    db.flush()
    group = {"creation_group_id": str(task.creation_group_id)}
    record_audit_event(
        db,
        "inspection_task.dispatched",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"status": "DRAFT", **group},
        after={
            "status": "PENDING",
            "assignee_id": str(task.assignee_id),
            "dispatched_by": str(operator),
            **group,
        },
    )
    return task


# --------------------------------------------------------------------
# 作廢與恢復
# --------------------------------------------------------------------


def cancel_sheet(db: Session, task_id: uuid.UUID, reason: str):
    """作廢：待填、進行中由工程師；已完成由經理（動作矩陣、SHT-R43）。

    與報告的互動依 RPT-R42：先鎖報告、再鎖單、再移出（鎖序第 2 點）。
    """
    require_task_writable(db, task_id)
    open_reports = report_hooks.lock_open_reports_for_task(db, task_id)
    task = _lock(db, task_id)
    # 鎖單後共享鎖專案列（鎖序最後一項）：從挑選範圍直接建立報告的請求
    # 在專案列上寫入，與這裡互斥，才不會在重查收錄之後又把這張單收進新報告。
    lock_rows(db, Project, [task.project_id], shared=True)
    perms = project_permissions_for(db, task.project_id)
    needed = cancel_requirement(task.status)
    if needed is None:
        raise _invalid_transition()
    _require(perms, needed)
    normalized = reason.strip()
    if not normalized or len(normalized) > 200:
        raise SheetActionError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=_field("/reason"),
        )
    refs = report_hooks.report_refs_for_tasks(
        db, [task.id], include_unissued=True
    ).get(task.id, [])
    issued = [ref for ref in refs if ref["state"] == "ISSUED"]
    if issued:
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_IN_ISSUED_REPORT,
            409,
            details={
                "report_id": str(issued[0]["id"]),
                "report_number": issued[0]["number"],
            },
        )
    operator = get_current_operator(db).id
    # 鎖前查到的與鎖後重查到的取聯集：鎖後才出現的收錄（例如剛建立的新報告）
    # 也要處理或擋下，不能只看鎖前的集合。
    report_ids = sorted({*open_reports, *(ref["id"] for ref in refs)}, key=str)
    if report_ids:
        try:
            report_hooks.detach_task_from_open_reports(
                db, task.id, report_ids, operator
            )
        except report_hooks.ReportDetachUnavailableError as error:
            # B3 合併前不能移出：一律擋下，不得靜默作廢。
            details: dict = {}
            if refs:
                details = {
                    "report_id": str(refs[0]["id"]),
                    "report_number": refs[0]["number"],
                    "state": refs[0]["state"],
                }
            elif open_reports:
                details = {"report_id": str(open_reports[0])}
            raise SheetActionError(
                ErrorCode.INSPECTION_TASK_IN_ISSUED_REPORT,
                409,
                details=details,
            ) from error
    before_status = task.status
    task.cancelled_from_status = before_status
    task.cancellation_reason = normalized
    task.status = "CANCELLED"
    task.cancelled_at = utc_now()
    task.cancelled_by = operator
    task.updated_by = operator
    task.row_version += 1
    db.flush()
    record_audit_event(
        db,
        "inspection_task.cancelled",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"status": before_status},
        after={
            "status": "CANCELLED",
            "cancellation_reason": normalized,
            "task_name": task.name,
        },
    )
    return task


def restore_sheet(db: Session, task_id: uuid.UUID) -> InspectionTask:
    """恢復回作廢前的狀態；結果、照片與快照都不動（SHT-R43）。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    needed = restore_requirement(task.status, task.cancelled_from_status)
    if needed is None:
        raise _invalid_transition()
    _require(perms, needed)
    restored = task.cancelled_from_status
    if restored not in ("PENDING", "IN_PROGRESS", "COMPLETED"):
        raise _invalid_transition()
    operator = get_current_operator(db).id
    task.status = restored
    task.cancelled_from_status = None
    task.cancellation_reason = None
    task.cancelled_at = None
    task.cancelled_by = None
    task.updated_by = operator
    task.row_version += 1
    db.flush()
    record_audit_event(
        db,
        "inspection_task.restored",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={"status": "CANCELLED"},
        after={"status": restored, "task_name": task.name},
    )
    return task


# --------------------------------------------------------------------
# 完成後更正基本資料
# --------------------------------------------------------------------


def correct_basics(
    db: Session, task_id: uuid.UUID, body: CorrectBasicsBody
) -> InspectionTask:
    """已完成單更正基本資料：原因必填、舊值保留、已核發報告不變（R46）。"""
    task = _lock(db, task_id)
    perms = project_permissions_for(db, task.project_id)
    _require(perms, "inspection_task.manage")
    if task.status != "COMPLETED":
        raise _invalid_transition()
    _check_version(task, body.expected_row_version)
    reason = body.reason.strip()
    if not reason or len(reason) > 200:
        raise SheetActionError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=_field("/reason"),
        )
    names = set(body.changes.model_fields_set)
    if not names:
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_CORRECTION_UNCHANGED, 422
        )
    intake = set(_INTAKE_FIELDS) & names
    if intake and task.inspection_type != "INTAKE":
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED,
            422,
            fields=_field(f"/changes/{sorted(intake)[0]}"),
        )
    values = {name: getattr(body.changes, name) for name in names}
    if "inspection_date" in values:
        day = values.pop("inspection_date")
        if day is None or day > today_taipei():
            raise SheetActionError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                fields=_field("/changes/inspection_date"),
            )
    else:
        day = None
    before, after = _apply_changes(db, task, values, "/changes")
    if day is not None and task.inspection_date != day:
        before["inspection_date"] = _jsonable(task.inspection_date)
        after["inspection_date"] = _jsonable(day)
        task.inspection_date = day
    if not after:
        raise SheetActionError(
            ErrorCode.INSPECTION_TASK_CORRECTION_UNCHANGED, 422
        )
    user = get_current_operator(db)
    db.add(
        TaskCorrection(
            project_id=task.project_id,
            task_id=task.id,
            target_type="TASK_META",
            target_id=task.id,
            before=before,
            after=after,
            reason=reason,
            corrected_by_snapshot=_identity(db, user),
            is_original_inspector=_is_original_inspector(db, task, user),
            created_by=user.id,
            updated_by=user.id,
        )
    )
    task.updated_by = user.id
    task.row_version += 1
    db.flush()
    record_audit_event(
        db,
        "inspection_task.basics_corrected",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={**before, "reason": None},
        after={**after, "reason": reason},
    )
    return task
