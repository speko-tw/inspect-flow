"""查驗單建立核心；單張與多張共用冪等與全有全無交易（SHT-R20～R31）。"""

import hashlib
import json
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Literal, overload
from zoneinfo import ZoneInfo

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.company_roles import company_role_inspection_level
from app.db.clock import utc_now
from app.models import (
    IdempotencyRequest,
    InspectionBatch,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    TemplateSystem,
    User,
)
from app.schemas.inspection_sheet import QtyIn, WireDate
from app.services.audit import record_audit_event
from app.services.inspection_planning_snapshots import create_task_items
from app.services.inspection_planning_tasks import _validate_assignee
from app.services.inspection_sheet_systems import system_options
from app.services.lock_rows import lock_rows
from app.services.planning_common import (
    PlanningError,
    _require_permission,
    project_permissions_for,
)
from app.services.project_lifecycle import require_project_writable


def _field_error(code: str, path: str | None = None) -> PlanningError:
    return PlanningError(
        code, fields=[{"path": path, "code": code}] if path else None
    )


@overload
def _text(
    value: object,
    limit: int,
    *,
    required: Literal[True],
    path: str | None = None,
) -> str: ...


@overload
def _text(
    value: object,
    limit: int,
    *,
    required: Literal[False] = False,
    path: str | None = None,
) -> str | None: ...


def _text(
    value: object,
    limit: int,
    *,
    required: bool = False,
    path: str | None = None,
) -> str | None:
    if value is None and not required:
        return None
    if not isinstance(value, str):
        raise _field_error(
            "field.required" if required else "field.invalid", path
        )
    value = value.strip()
    if not value:
        if required:
            raise _field_error("field.required", path)
        return None
    if len(value) > limit:
        raise _field_error("field.too_long", path)
    return value


def _date(value: object, path: str) -> date | None:
    if value is None:
        return None
    try:
        return TypeAdapter(WireDate).validate_python(value)
    except ValidationError as error:
        raise _field_error("field.invalid", path) from error


def _uuid(value: object, path: str | None = None) -> uuid.UUID | None:
    if value is None:
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError as error:
        raise _field_error("field.invalid", path) from error


def _system(
    options: list[dict],
    library: list[TemplateSystem],
    name: str,
    code: str | None,
    *,
    path: str,
):
    """SHT-R05：同名沿用清單寫法，範本庫代碼優先。"""
    if code is not None and any(
        row.code is not None
        and row.code.strip().casefold() == code.casefold()
        and row.name.strip().casefold() != name.casefold()
        for row in library
    ):
        raise PlanningError(
            "inspection_task.system_code_conflict",
            fields=[{"path": path, "code": "field.invalid"}],
        )
    for option in options:
        if option["name"].casefold() == name.casefold():
            return option["name"], option["code"] or code
    return name, code


def create_sheets(
    session: Session,
    *,
    project_id: uuid.UUID,
    request: dict,
    idempotency_key: uuid.UUID,
) -> tuple[dict, bool]:
    """建立一批單；呼叫端負責交易提交、死結重試與 HTTP 錯誤轉換。

    先鎖生命週期與授權，再以唯一冪等列序列化重送，所有快照與單同交易。
    回傳第二值為重放旗標，不在重送時重新讀取已被修改的查驗單。
    """
    if set(request) - {"mode", "rows"}:
        raise _field_error("field.invalid", "/rows")
    require_project_writable(session, project_id)
    operator_id = _require_permission(
        session, project_id, "inspection_task.create"
    )
    mode = request.get("mode")
    if mode not in {"DRAFT", "DISPATCH"}:
        raise _field_error("field.invalid", "/rows")
    if mode == "DISPATCH":
        for permission in (
            "inspection_task.dispatch",
            "inspection_task.assign",
        ):
            _require_permission(session, project_id, permission)
    fingerprint = hashlib.sha256(
        json.dumps(
            request,
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
            default=str,
        ).encode()
    ).hexdigest()
    predicate = (
        IdempotencyRequest.project_id == project_id,
        IdempotencyRequest.created_by == operator_id,
        IdempotencyRequest.purpose == "SHEET_OPEN",
        IdempotencyRequest.idempotency_key == idempotency_key,
    )
    existing = session.scalar(select(IdempotencyRequest).where(*predicate))
    if existing is not None:
        if existing.request_fingerprint != fingerprint:
            raise PlanningError("inspection_task.idempotency_conflict")
        if existing.undone_at is not None:
            raise PlanningError("inspection_task.open_request_undone")
        return existing.response, True
    rows = request.get("rows")
    if not isinstance(rows, list) or not rows:
        raise _field_error("field.required", "/rows")
    if any(not isinstance(row, dict) for row in rows):
        raise _field_error("field.invalid", "/rows")
    locations = [row.get("locations") for row in rows]
    if any(
        not isinstance(value, list) or not 1 <= len(value) <= 50
        for value in locations
    ):
        raise _field_error("field.invalid", "/rows")
    if sum(len(value) for value in locations) > 50:
        raise _field_error(
            ErrorCode.INSPECTION_TASK_BATCH_TOO_LARGE.value, "/rows"
        )
    allowed = {
        "name",
        "inspection_type",
        "system",
        "checklist_id",
        "phase",
        "due_date",
        "batch_id",
        "location_text",
        "assignee_id",
        "locations",
        "arrival_date",
        "delivery_no",
        "storage_location",
        "received_qty_unit",
        "medium",
        "test_pressure",
        "from_task_id",
    }
    for row in rows:
        if set(row) - allowed:
            raise _field_error("field.invalid", "/rows")
        for location in row["locations"]:
            if not isinstance(location, dict) or set(location) - {
                "zone_id",
                "received_qty",
            }:
                raise _field_error("field.invalid", "/rows")
        system = row.get("system")
        if isinstance(system, dict) and set(system) - {"name", "code"}:
            raise _field_error("field.invalid", "/rows")
    group_id = uuid.uuid4()
    replay = IdempotencyRequest(
        project_id=project_id,
        created_by=operator_id,
        updated_by=operator_id,
        purpose="SHEET_OPEN",
        idempotency_key=idempotency_key,
        request_fingerprint=fingerprint,
        response={},
        resource_group_id=group_id,
    )
    session.add(replay)
    # 唯一鍵在建立任何單之前取得，衝突者由呼叫端整筆回滾後重讀原回應。
    session.flush()
    checklist_ids = []
    for index, row in enumerate(rows):
        identity = _uuid(
            row.get("checklist_id"), f"/rows/{index}/checklist_id"
        )
        if identity is None:
            raise _field_error("field.required", f"/rows/{index}/checklist_id")
        checklist_ids.append(identity)
    checklists = {
        item.id: item
        for item in lock_rows(session, ProjectInspectionItem, checklist_ids)
    }
    all_zone_ids = [
        _uuid(location.get("zone_id"), f"/rows/{i}/locations/{j}/zone_id")
        for i, row in enumerate(rows)
        for j, location in enumerate(row["locations"])
    ]
    zone_map = {
        zone.id: zone
        for zone in lock_rows(
            session,
            ProjectZone,
            [identity for identity in all_zone_ids if identity is not None],
            shared=True,
        )
    }
    project = lock_rows(session, Project, [project_id], shared=True)[0]
    # SHT-AC21：同一批的可定位欄位錯誤一次回報，尚未建立任何單。
    errors = []
    for row_index, row in enumerate(rows):
        prefix = f"/rows/{row_index}"
        for field, value, limit in (
            ("name", row.get("name"), 128),
            (
                "system/name",
                row["system"].get("name")
                if isinstance(row.get("system"), dict)
                else None,
                64,
            ),
        ):
            try:
                _text(value, limit, required=True)
            except PlanningError as error:
                errors.append(
                    {"path": f"{prefix}/{field}", "code": error.code}
                )
        if row.get("inspection_type") not in {"INTAKE", "BUILD", "TEST"}:
            errors.append(
                {
                    "path": f"{prefix}/inspection_type",
                    "code": "field.required"
                    if row.get("inspection_type") is None
                    else "field.invalid",
                }
            )
        for index, location in enumerate(row["locations"]):
            zone_id = _uuid(location.get("zone_id"))
            if zone_id is not None:
                zone = zone_map.get(zone_id)
                if (
                    zone is None
                    or zone.project_id != project_id
                    or not zone.is_active
                ):
                    errors.append(
                        {
                            "path": f"{prefix}/locations/{index}/zone_id",
                            "code": "field.invalid",
                        }
                    )
    if errors:
        raise PlanningError("field.invalid", fields=errors)
    level = company_role_inspection_level(project.company_role)
    items = []
    options = system_options(session, project_id, include_drafts=True)
    library = list(session.scalars(select(TemplateSystem)))
    for row_index, row in enumerate(rows):
        prefix = f"/rows/{row_index}"
        checklist = checklists.get(checklist_ids[row_index])
        if (
            checklist is not None
            and checklist.project_id == project_id
            and not checklist.is_active
        ):
            raise PlanningError("project_inspection_item.inactive")
        kind = row.get("inspection_type")
        if kind not in {"INTAKE", "BUILD", "TEST"}:
            raise _field_error("field.invalid", f"{prefix}/inspection_type")
        if (
            checklist is None
            or checklist.project_id != project_id
            or not checklist.is_active
        ):
            raise _field_error(
                "inspection_task.invalid_project_item",
                f"{prefix}/checklist_id",
            )
        if (
            session.scalar(
                select(ProjectInspectionPoint.id)
                .where(
                    ProjectInspectionPoint.project_inspection_item_id
                    == checklist.id
                )
                .limit(1)
            )
            is None
        ):
            raise _field_error(
                "inspection_task.item_without_points",
                f"{prefix}/checklist_id",
            )
        assignee = _uuid(row.get("assignee_id"), f"{prefix}/assignee_id")
        if mode == "DISPATCH" and assignee is None:
            raise _field_error("field.required", f"{prefix}/assignee_id")
        try:
            _validate_assignee(
                session, project_id=project_id, assignee_id=assignee
            )
        except PlanningError as error:
            raise _field_error(error.code, f"{prefix}/assignee_id") from error
        batch_id = _uuid(row.get("batch_id"), f"{prefix}/batch_id")
        if batch_id is not None:
            batch = session.get(InspectionBatch, batch_id)
            if batch is None or batch.project_id != project_id:
                raise _field_error(
                    ErrorCode.INSPECTION_TASK_INVALID_BATCH.value,
                    f"{prefix}/batch_id",
                )
        system = row.get("system")
        if not isinstance(system, dict):
            raise _field_error("field.required", f"{prefix}/system")
        name = _text(
            row.get("name"), 128, required=True, path=f"{prefix}/name"
        )
        system_name = _text(
            system.get("name"), 64, required=True, path=f"{prefix}/system/name"
        )
        system_code = _text(
            system.get("code"), 16, path=f"{prefix}/system/code"
        )
        if system_code is not None:
            import re

            if re.fullmatch(r"[A-Za-z0-9_-]{1,16}", system_code) is None:
                raise _field_error("field.invalid", f"{prefix}/system/code")
        system_name, system_code = _system(
            options,
            library,
            system_name,
            system_code,
            path=f"{prefix}/system/code",
        )
        # 同請求後續列也沿用先前列的名稱與代碼，不必重掃專案。
        selected = next(
            (
                option
                for option in options
                if option["name"].casefold() == system_name.casefold()
            ),
            None,
        )
        if selected is None:
            options.append({"name": system_name, "code": system_code})
        elif selected["code"] is None:
            selected["code"] = system_code
        from_task_id = _uuid(row.get("from_task_id"), f"{prefix}/from_task_id")
        if from_task_id is not None:
            original = session.get(InspectionTask, from_task_id)
            if original is None or original.project_id != project_id:
                raise _field_error("field.invalid", f"{prefix}/from_task_id")
        phase = row.get("phase", "DURING" if kind == "BUILD" else None)
        if phase not in {None, "BEFORE", "DURING", "AFTER"}:
            raise _field_error("field.invalid", f"{prefix}/phase")
        if kind == "INTAKE" and phase is not None:
            raise _field_error(
                ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED.value,
                f"{prefix}/phase",
            )
        row_locations = row["locations"]
        zone_ids = [_uuid(value.get("zone_id")) for value in row_locations]
        if len(set(zone_ids)) != len(zone_ids) or (
            None in zone_ids and len(zone_ids) != 1
        ):
            invalid_index = next(
                i
                for i, zone in enumerate(zone_ids)
                if zone_ids.index(zone) != i
                or (len(set(zone_ids)) == len(zone_ids) and zone is None)
            )
            raise _field_error(
                "inspection_task.invalid_zone",
                f"{prefix}/locations/{invalid_index}/zone_id",
            )
        if kind == "BUILD" and None in zone_ids:
            raise _field_error(
                "inspection_task.zone_required",
                f"{prefix}/locations/{zone_ids.index(None)}/zone_id",
            )
        for location_index, (location, zone_id) in enumerate(
            zip(row_locations, zone_ids, strict=True)
        ):
            if zone_id is not None:
                zone = zone_map.get(zone_id)
                if (
                    zone is None
                    or zone.project_id != project_id
                    or not zone.is_active
                ):
                    raise _field_error(
                        "inspection_task.invalid_zone",
                        f"{prefix}/locations/{location_index}/zone_id",
                    )
            values = {}
            for key, limit in (
                ("delivery_no", 64),
                ("storage_location", 128),
                ("received_qty_unit", 16),
                ("medium", 64),
                ("test_pressure", 64),
            ):
                values[key] = _text(
                    row.get(key), limit, path=f"{prefix}/{key}"
                )
            values["arrival_date"] = _date(
                row.get("arrival_date"), f"{prefix}/arrival_date"
            )
            qty = location.get("received_qty")
            if qty is not None:
                try:
                    # SHT-R07：沿用傳輸契約，避免數字與指數字串被轉型放行。
                    qty = TypeAdapter(QtyIn).validate_python(qty)
                    if (
                        not qty.is_finite()
                        or qty <= 0
                        or qty > Decimal("999999999.999")
                        or qty != qty.quantize(Decimal("0.001"))
                    ):
                        raise ValueError("quantity")
                except (InvalidOperation, ValueError) as error:
                    raise _field_error(
                        "inspection_task.qty_invalid",
                        f"{prefix}/locations/{location_index}/received_qty",
                    ) from error
            if (qty is None) != (values["received_qty_unit"] is None):
                raise _field_error(
                    "inspection_task.qty_invalid",
                    f"{prefix}/locations/{location_index}/received_qty",
                )
            intake = (
                "arrival_date",
                "delivery_no",
                "storage_location",
                "received_qty_unit",
            )
            if (
                kind != "INTAKE"
                and (
                    qty is not None
                    or any(values[key] is not None for key in intake)
                )
            ) or (
                kind != "TEST"
                and any(
                    values[key] is not None
                    for key in ("medium", "test_pressure")
                )
            ):
                forbidden = next(
                    (
                        key
                        for key in intake
                        if kind != "INTAKE" and values[key] is not None
                    ),
                    None,
                )
                if forbidden is None and kind != "TEST":
                    forbidden = next(
                        (
                            key
                            for key in ("medium", "test_pressure")
                            if values[key] is not None
                        ),
                        None,
                    )
                path = (
                    f"{prefix}/{forbidden}"
                    if forbidden
                    else f"{prefix}/locations/{location_index}/received_qty"
                )
                raise _field_error(
                    ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED.value, path
                )
            task = InspectionTask(
                project_id=project_id,
                name=name,
                inspection_type=kind,
                system_name=system_name,
                system_code=system_code,
                phase=phase,
                zone_id=zone_id,
                received_qty=qty,
                batch_id=batch_id,
                due_date=_date(row.get("due_date"), f"{prefix}/due_date"),
                location_text=_text(
                    row.get("location_text"),
                    256,
                    path=f"{prefix}/location_text",
                ),
                assignee_id=assignee,
                creation_group_id=group_id,
                inspection_level=level,
                created_by=operator_id,
                updated_by=operator_id,
                **values,
                status="PENDING" if mode == "DISPATCH" else "DRAFT",
                dispatched_at=utc_now() if mode == "DISPATCH" else None,
                dispatched_by=operator_id if mode == "DISPATCH" else None,
            )
            session.add(task)
            session.flush()
            create_task_items(
                session,
                task=task,
                project_inspection_item_ids=[checklist.id],
                operator_id=operator_id,
            )
            audit_after = {
                "creation_group_id": str(group_id),
                "batch_id": str(batch_id) if batch_id else None,
                "inspection_type": kind,
                "system": {"name": system_name, "code": system_code},
                "zone_id": str(zone_id) if zone_id else None,
                "status": task.status,
            }
            if row.get("from_task_id") is not None:
                audit_after["from_task_id"] = str(_uuid(row["from_task_id"]))
            record_audit_event(
                session,
                "inspection_task.created",
                entity_id=task.id,
                project_id=project_id,
                task_id=task.id,
                before=None,
                after=audit_after,
            )
            if mode == "DISPATCH":
                group = {"creation_group_id": str(group_id)}
                record_audit_event(
                    session,
                    "inspection_task.dispatched",
                    entity_id=task.id,
                    project_id=project_id,
                    task_id=task.id,
                    before={"status": "DRAFT", **group},
                    after={
                        "status": "PENDING",
                        **group,
                        "dispatched_by": str(operator_id),
                        "assignee_id": str(assignee),
                    },
                )
                record_audit_event(
                    session,
                    "inspection_task.assigned",
                    entity_id=task.id,
                    project_id=project_id,
                    task_id=task.id,
                    before={"assignee_id": None, **group},
                    after={"assignee_id": str(assignee), **group},
                )
            items.append(
                {
                    "row_index": row_index,
                    "location_index": location_index,
                    "sheet": {"id": str(task.id)},
                }
            )
    task_ids = [uuid.UUID(item["sheet"]["id"]) for item in items]
    tasks = {
        task.id: task
        for task in session.scalars(
            select(InspectionTask)
            .where(InspectionTask.id.in_(task_ids))
            .execution_options(populate_existing=True)
        )
    }
    point_counts = dict(
        session.execute(
            select(
                TaskInspectionItem.task_id, func.count(TaskSnapshotPoint.id)
            )
            .join(
                TaskRequirementSnapshot,
                TaskRequirementSnapshot.task_inspection_item_id
                == TaskInspectionItem.id,
            )
            .join(
                TaskSnapshotPoint,
                TaskSnapshotPoint.snapshot_id == TaskRequirementSnapshot.id,
            )
            .where(
                TaskInspectionItem.task_id.in_(task_ids),
                TaskRequirementSnapshot.is_current.is_(True),
            )
            .group_by(TaskInspectionItem.task_id)
        ).all()
    )
    assignee_ids = {
        task.assignee_id
        for task in tasks.values()
        if task.assignee_id is not None
    }
    people = {
        person.id: person
        for person in session.scalars(
            select(User).where(User.id.in_(assignee_ids))
        )
    }
    batch_ids = {
        task.batch_id for task in tasks.values() if task.batch_id is not None
    }
    batches = {
        batch.id: batch
        for batch in session.scalars(
            select(InspectionBatch).where(InspectionBatch.id.in_(batch_ids))
        )
    }
    permissions = project_permissions_for(session, project_id)
    for item in items:
        task = tasks[uuid.UUID(item["sheet"]["id"])]
        checklist = checklists[checklist_ids[item["row_index"]]]
        zone = zone_map.get(task.zone_id) if task.zone_id is not None else None
        batch = (
            batches.get(task.batch_id) if task.batch_id is not None else None
        )
        person = (
            people.get(task.assignee_id)
            if task.assignee_id is not None
            else None
        )
        actions = ["edit", "delete"]
        if "inspection_task.assign" in permissions:
            actions.append("assign")
        if task.status == "DRAFT":
            if "inspection_task.dispatch" in permissions:
                actions.append("dispatch")
        elif "inspection_task.cancel" in permissions:
            actions.append("cancel")
        if (
            task.status == "PENDING"
            and task.assignee_id == operator_id
            and "inspection_task.inspect" in permissions
        ):
            actions.append("start")
        today = utc_now().astimezone(ZoneInfo("Asia/Taipei")).date()
        days = (
            max(0, (today - task.due_date).days)
            if task.status == "PENDING" and task.due_date
            else 0
        )
        item["sheet"] = {
            "id": str(task.id),
            "project_id": str(project_id),
            "name": task.name,
            "inspection_type": task.inspection_type,
            "system": {"name": task.system_name, "code": task.system_code},
            "phase": task.phase,
            "due_date": task.due_date.isoformat() if task.due_date else None,
            "batch": {"id": str(batch.id), "name": batch.name}
            if batch
            else None,
            "checklist": {"id": str(checklist.id), "title": checklist.title},
            "zone": {
                "id": str(zone.id),
                "name": zone.name,
                "kind": zone.kind,
                "floor": zone.floor,
                "is_active": zone.is_active,
            }
            if zone
            else None,
            "location_text": task.location_text,
            "intake": {
                "arrival_date": (
                    task.arrival_date.isoformat()
                    if task.arrival_date
                    else None
                ),
                "delivery_no": task.delivery_no,
                "storage_location": task.storage_location,
                "received_qty": (
                    str(task.received_qty)
                    if task.received_qty is not None
                    else None
                ),
                "received_qty_unit": task.received_qty_unit,
            }
            if task.inspection_type == "INTAKE"
            else None,
            "test": {
                "medium": task.medium,
                "test_pressure": task.test_pressure,
            }
            if task.inspection_type == "TEST"
            else None,
            "status": task.status,
            "assignee": {"id": str(person.id), "name_zh": person.name_zh}
            if person
            else None,
            "dispatched_at": (
                task.dispatched_at.isoformat() if task.dispatched_at else None
            ),
            "started_at": None,
            "completed_at": None,
            "inspection_date": None,
            "cancelled": None,
            "progress": {
                "point_count": point_counts.get(task.id, 0),
                "judged_count": 0,
                "complete_count": 0,
                "draft_count": 0,
                "fail_count": 0,
                "na_count": 0,
            },
            "deficiency": {"total": 0, "open": 0},
            "has_record": False,
            "overdue": {"is_overdue": days > 0, "days": days},
            "report_refs": [],
            "allowed_actions": actions,
            "creation_group_id": str(group_id),
            "row_version": task.row_version,
            "created_at": task.created_at.isoformat(),
        }
    response = {
        "creation_group_id": str(group_id),
        "mode": mode,
        "count": len(items),
        "items": items,
    }
    replay.response = response
    session.flush()
    return response, False
