"""CMV-R01～R06：依任務快照驗證逐項結果並保留實際填寫者。"""

import re
from collections import Counter, defaultdict
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.api import limits
from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import page
from app.api.time_format import format_utc
from app.db.clock import utc_now
from app.models import (
    Company,
    InspectionResult,
    InspectionTask,
    ResultDraft,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
    User,
)
from app.services.access_summary import has_project_office_access
from app.services.permissions import calculate_effective_access

_NUMBER = re.compile(r"-?[0-9]+(?:\.[0-9]+)?\Z")


class RevisionConflictError(Exception):
    """CMV-R04：帶回安全的目前結果，不變更共用 details 契約。"""

    def __init__(self, current: dict | None):
        self.current = current
        super().__init__(ErrorCode.INSPECTION_RESULT_REVISION_CONFLICT.value)


def authorize_results(
    db: Session,
    task_id: UUID,
    user: User,
    *,
    field: bool = False,
    write: bool = False,
    history: bool = False,
    hide_forbidden: bool = False,
) -> InspectionTask:
    """CMV-R16、FUI-R06：固定角色授權；現場隱藏跨專案及草稿。

    有效結果專案查閱人員以上可讀；作廢結果與更正歷史（``history``）
    限專案查核人員以上。
    """
    task = db.get(InspectionTask, task_id)
    if task is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    # SHT-R58：草稿對現場與非內業角色隱藏，即使呼叫者不是專案成員。
    if task.status == "DRAFT" and (
        field
        or (
            not access.is_admin
            and not has_project_office_access(
                db, user_id=user.id, project_id=task.project_id
            )
        )
    ):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    code = (
        "inspection_task.inspect"
        if field or write
        else (
            "inspection_result.read_history"
            if history
            else "inspection_result.read"
        )
    )
    allowed = access.is_admin or (
        access.is_active
        and task.project_id in access.project_memberships
        and code in access.project_permissions
    )
    if (
        not access.is_admin
        and task.project_id not in access.project_memberships
    ):
        if history and not field:
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if not allowed:
        raise APIError(
            ErrorCode.RESOURCE_NOT_FOUND
            if field or hide_forbidden
            else (ErrorCode.PERMISSION_DENIED),
            404 if field or hide_forbidden else 403,
        )
    return task


def serialize_results(
    db: Session,
    results,
    user_id: UUID,
    *,
    office: bool = False,
) -> list[dict]:
    """CMV-R06：批次取實測值，明列可見欄位，避免關聯查詢隨項次增加。"""
    measurements = defaultdict(list)
    ids = [result.id for result in results]
    if ids:
        for value in db.scalars(
            select(ResultMeasurement)
            .where(ResultMeasurement.result_id.in_(ids))
            .order_by(ResultMeasurement.source_field_id)
        ):
            measurements[value.result_id].append(
                {
                    "field_id": str(value.source_field_id),
                    "value": value.value,
                    "unit": value.unit,
                }
            )
    follow_ups = {}
    if office and ids:
        from app.services.result_deficiency_core import (
            latest_follow_up_summaries,
        )

        follow_ups = latest_follow_up_summaries(db, ids)
    rendered = []
    for result in results:
        data = {
            "point_id": str(result.source_point_id),
            "outcome": result.outcome,
            "severity": result.severity,
            "comment": result.comment,
            "na_reason": result.na_reason,
            "na_kind": result.na_kind,
            # CMV-R06：保留舊現場頁使用的填寫者欄位；新頁同時讀取
            # filled_by、judged_by 與 filled_by_me（SHT-R10）。
            "recorded_by": {
                "name_zh": result.filled_by_snapshot.get("name_zh"),
                "is_me": result.filled_by_snapshot.get("user_id")
                == str(user_id),
            },
            "filled_by": {
                key: result.filled_by_snapshot.get(key)
                for key in (
                    "name_zh",
                    "company_name",
                    "department",
                    "is_external_collaborator",
                )
            },
            "judged_by": {
                key: result.judged_by_snapshot.get(key)
                for key in (
                    "name_zh",
                    "company_name",
                    "department",
                    "is_external_collaborator",
                )
            },
            "measurements": measurements[result.id],
            "revision": result.revision,
            "filled_by_me": result.filled_by_snapshot.get("user_id")
            == str(user_id),
            "voided_at": format_utc(result.voided_at)
            if result.voided_at
            else None,
            "void_reason": result.void_reason,
            "updated_at": format_utc(result.updated_at),
        }
        if office:
            data["follow_up"] = follow_ups.get(
                result.id,
                {"status": "OPEN", "count": 0, "latest": None},
            )
        rendered.append(data)
    return rendered


def read_results(
    db: Session,
    task: InspectionTask,
    user_id: UUID,
    *,
    office: bool = False,
) -> dict:
    """CMV-R06：從目前快照組作答表，未作答維持 null。"""
    rows = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(
            TaskInspectionItem.task_id == task.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
    ).all()
    snapshots = [snapshot.id for _, snapshot in rows]
    points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id.in_(snapshots))
        .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
    ).all()
    fields = defaultdict(list)
    for field in db.scalars(
        select(TaskSnapshotMeasurementField)
        .where(
            TaskSnapshotMeasurementField.point_id.in_([p.id for p in points])
        )
        .order_by(
            TaskSnapshotMeasurementField.sort_order,
            TaskSnapshotMeasurementField.id,
        )
    ):
        fields[field.point_id].append(
            {
                "field_id": str(field.source_field_id),
                "name": field.name,
                "field_type": "datetime"
                if field.value_format == "DATETIME"
                else field.field_type,
                "unit": field.unit,
                "required": field.required,
                "time_role": field.time_role,
            }
        )
    results = db.scalars(
        select(InspectionResult).where(
            InspectionResult.task_id == task.id,
            InspectionResult.voided_at.is_(None),
        )
    ).all()
    rendered = serialize_results(db, results, user_id, office=office)
    by_point = {result["point_id"]: result for result in rendered}
    by_snapshot = defaultdict(list)
    for point in points:
        by_snapshot[point.snapshot_id].append(
            {
                "point_id": str(point.source_point_id),
                "sequence": point.sequence,
                "title": point.title,
                "measurement_fields": fields[point.id],
                "result": by_point.get(str(point.source_point_id)),
            }
        )
    return {
        "items": [
            {
                "item_id": str(item.id),
                "title": snapshot.title,
                "points": by_snapshot[snapshot.id],
            }
            for item, snapshot in rows
        ],
        "has_defects": any(result.outcome == "FAIL" for result in results),
    }


def voided_results(
    db: Session,
    task: InspectionTask,
    user_id: UUID,
    *,
    cursor: str | None,
    limit: int,
) -> dict:
    """CMV-R06：以建立時間及 UUID 穩定分頁，保留作廢原因。"""
    return page(
        db,
        InspectionResult,
        cursor=cursor,
        limit=limit,
        filters=(
            InspectionResult.task_id == task.id,
            InspectionResult.voided_at.is_not(None),
        ),
        serialize_batch=lambda rows: serialize_results(
            db, rows, user_id, office=True
        ),
    )


def validate_result(
    raw: dict, fields, *, draft: bool = False
) -> tuple[dict, list[dict]]:
    """CMV-R02、R03：整筆替換，缺值與不允許欄位依矩陣判斷。"""
    errors = []

    def error(path: str, code: FieldErrorCode):
        errors.append({"path": path, "code": code.value})

    outcome = raw.get("outcome")
    kind = raw.get("na_kind")
    values = {"outcome": outcome, "na_kind": kind}
    if outcome not in (
        {None, "PASS", "FAIL", "NA"} if draft else {"PASS", "FAIL", "NA"}
    ):
        error("/outcome", FieldErrorCode.INVALID)
    if kind is not None and (
        outcome != "NA" or kind not in {"NONE", "CANNOT_MEASURE"}
    ):
        error("/na_kind", FieldErrorCode.INVALID)
    if not draft and outcome == "NA" and kind is None:
        error("/na_kind", FieldErrorCode.REQUIRED)
    for name, maximum, required, allowed in (
        ("severity", 8, not draft and outcome == "FAIL", outcome == "FAIL"),
        (
            "comment",
            limits.RESULT_COMMENT_MAX,
            not draft and outcome == "FAIL",
            True,
        ),
        (
            "na_reason",
            limits.RESULT_NA_REASON_MAX,
            not draft and outcome == "NA" and kind == "CANNOT_MEASURE",
            outcome == "NA",
        ),
    ):
        value = raw.get(name)
        normalized = (value.strip() or None) if value is not None else None
        if value is not None and not allowed:
            error(f"/{name}", FieldErrorCode.INVALID)
        elif required and not normalized:
            error(f"/{name}", FieldErrorCode.REQUIRED)
        elif normalized is not None:
            if "\x00" in normalized:
                error(f"/{name}", FieldErrorCode.INVALID)
            if len(normalized) > maximum:
                error(f"/{name}", FieldErrorCode.TOO_LONG)
            if name == "severity" and normalized not in {
                "MINOR",
                "MODERATE",
                "SEVERE",
            }:
                error("/severity", FieldErrorCode.INVALID)
        values[name] = normalized if allowed else None
    definitions = {str(field.source_field_id): field for field in fields}
    entries = raw.get("measurements", [])
    if not draft and outcome == "NA" and entries:
        error("/measurements", FieldErrorCode.INVALID)
    counts = Counter(str(entry["field_id"]) for entry in entries)
    filled = set()
    measurements = []
    for index, entry in enumerate(entries):
        identifier = str(entry["field_id"])
        path = f"/measurements/{index}"
        field = definitions.get(identifier)
        if field is None:
            error(path + "/field_id", FieldErrorCode.INVALID)
        if counts[identifier] > 1:
            error(path + "/field_id", FieldErrorCode.DUPLICATE)
        original = entry["value"]
        value = original.strip()
        if not value:
            if (
                not draft
                and outcome != "NA"
                and field is not None
                and field.required
            ):
                error(path + "/value", FieldErrorCode.REQUIRED)
            continue
        if field is None:
            continue
        filled.add(identifier)
        maximum = (
            limits.RESULT_NUMBER_MAX
            if field.field_type == "number"
            else (limits.RESULT_TEXT_MAX)
        )
        if len(value) > maximum:
            error(path + "/value", FieldErrorCode.TOO_LONG)
        if "\x00" in original or (
            field.field_type == "number" and not _NUMBER.fullmatch(value)
        ):
            error(path + "/value", FieldErrorCode.INVALID)
        if field.value_format == "DATETIME":
            try:
                if not re.fullmatch(
                    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}", value
                ):
                    raise ValueError
                datetime.strptime(value, "%Y-%m-%dT%H:%M")
            except ValueError:
                error(path + "/value", FieldErrorCode.INVALID)
        measurements.append(
            {
                "source_field_id": field.source_field_id,
                "value": value,
                "unit": field.unit,
            }
        )
    required_ids = {
        key for key, field in definitions.items() if field.required
    }
    if not draft and outcome != "NA" and required_ids - filled:
        # API-R11：缺席欄位沒有請求索引，不以 UUID 動態鍵拼路徑。
        error("/measurements", FieldErrorCode.REQUIRED)
    if errors:
        raise APIError(ErrorCode.INSPECTION_RESULT_INVALID, 422, fields=errors)
    return values, measurements


def write_result(
    db: Session,
    task_id: UUID,
    point_id: UUID,
    user: User,
    raw: dict,
) -> tuple[dict, bool]:
    """SHT-R61、R71：單→子列鎖內寫結果、清草稿並留存覆寫前版本。"""
    task = authorize_results(db, task_id, user, write=True)
    from app.services.lock_rows import lock_rows
    from app.services.project_lifecycle import require_task_writable

    require_task_writable(db, task_id)
    tasks = lock_rows(db, InspectionTask, [task_id])
    if not tasks:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    task = tasks[0]
    if task.status != "IN_PROGRESS":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
    item, snapshot, point = current_point(db, task, point_id)
    current = db.scalar(
        select(InspectionResult)
        .where(
            InspectionResult.task_id == task.id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.voided_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    if current is not None and current.task_inspection_item_id != item.id:
        raise APIError(ErrorCode.INSPECTION_RESULT_STANDARD_CHANGED, 409)
    expected = raw.get("expected_revision")
    if (current and current.revision != expected) or (
        current is None and expected is not None
    ):
        raise RevisionConflictError(
            serialize_results(db, [current], user.id)[0] if current else None
        )
    definitions = db.scalars(
        select(TaskSnapshotMeasurementField)
        .where(TaskSnapshotMeasurementField.point_id == point.id)
        .order_by(
            TaskSnapshotMeasurementField.sort_order,
            TaskSnapshotMeasurementField.id,
        )
    ).all()
    values, measurements = validate_result(raw, definitions)
    from app.services.inspection_results_drafts import time_order_problems

    time_problems = time_order_problems(
        db, task, candidate=(point_id, measurements)
    )
    if time_problems:
        bad_fields = {p["measurement_field_id"] for p in time_problems}
        paths = [
            {"path": f"/measurements/{i}/value", "code": "field.invalid"}
            for i, row in enumerate(raw.get("measurements", []))
            if str(row["field_id"]) in bad_fields
        ]
        raise APIError(
            ErrorCode.INSPECTION_RESULT_END_BEFORE_START, 422, fields=paths
        )
    before = serialize_results(db, [current], user.id)[0] if current else None
    company = db.get(Company, user.company_id) if user.company_id else None
    identity = {
        # 更正會更新 updated_by；填寫者身分需隨作答快照獨立固定。
        "user_id": str(user.id),
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }
    created = current is None
    if current is None:
        current = InspectionResult(
            project_id=task.project_id,
            task_id=task.id,
            task_inspection_item_id=item.id,
            source_point_id=point_id,
            snapshot_revision=snapshot.revision,
            filled_by_snapshot=identity,
            judged_by_snapshot=identity,
            created_by=user.id,
            updated_by=user.id,
            **values,
        )
        db.add(current)
        db.flush()
    else:
        for name, value in values.items():
            setattr(current, name, value)
        current.snapshot_revision = snapshot.revision
        current.filled_by_snapshot = identity
        current.judged_by_snapshot = identity
        current.updated_by = user.id
        current.updated_at = utc_now()
        current.revision += 1
        db.execute(
            delete(ResultMeasurement).where(
                ResultMeasurement.result_id == current.id
            )
        )
    for measurement in measurements:
        db.add(
            ResultMeasurement(
                result_id=current.id,
                created_by=user.id,
                updated_by=user.id,
                **measurement,
            )
        )
    draft_version = db.scalar(
        select(ResultDraft.version).where(
            ResultDraft.task_id == task.id,
            ResultDraft.source_point_id == point_id,
            ResultDraft.voided_at.is_(None),
        )
    )
    if draft_version is not None:
        task.row_version = max(task.row_version, draft_version) + 1
    db.execute(
        delete(ResultDraft).where(
            ResultDraft.task_id == task.id,
            ResultDraft.source_point_id == point_id,
            ResultDraft.voided_at.is_(None),
        )
    )
    db.flush()
    after = serialize_results(db, [current], user.id)[0]
    if (
        before is not None
        and any(
            before[key] != after[key]
            for key in (
                "outcome",
                "severity",
                "measurements",
                "na_kind",
                "na_reason",
            )
        )
    ) or (
        before is not None
        and (before["outcome"] == "FAIL" or after["outcome"] == "FAIL")
        and before["comment"] != after["comment"]
    ):
        from app.services.audit import record_audit_event

        record_audit_event(
            db,
            "inspection_result.overwritten",
            entity_id=current.id,
            project_id=task.project_id,
            task_id=task.id,
            before={"point_id": str(point_id), "result": before},
            after={"point_id": str(point_id), "result": after},
        )
    missing = db.scalar(
        select(TaskSnapshotPoint.id)
        .where(
            TaskSnapshotPoint.snapshot_id == snapshot.id,
            ~select(InspectionResult.id)
            .where(
                InspectionResult.task_id == task.id,
                InspectionResult.task_inspection_item_id == item.id,
                InspectionResult.source_point_id
                == TaskSnapshotPoint.source_point_id,
                InspectionResult.voided_at.is_(None),
            )
            .exists(),
        )
        .limit(1)
    )
    item.item_status = "COMPLETED" if missing is None else "PENDING"
    if missing is None:
        item.needs_reinspection = False
    item.updated_by = user.id
    db.flush()
    return serialize_results(db, [current], user.id)[0], created


def void_item_results(db: Session, item_ids: list[UUID]) -> set[UUID]:
    """CMV-R15：鎖內批次作廢結果，保留實測與後續改善歷史的關聯。

    呼叫端持有 Plan→Task 鎖且負責交易；不提交、不刪除任何歷史列。
    回傳原有有效結果的項目，供同交易標待重查，避免逐項 SELECT。
    """
    if not item_ids:
        return set()
    return set(
        db.scalars(
            update(InspectionResult)
            .where(
                InspectionResult.task_inspection_item_id.in_(item_ids),
                InspectionResult.voided_at.is_(None),
            )
            .values(
                voided_at=utc_now(),
                void_reason="STANDARD_CHANGED",
                # CMV-R22：作廢不冒充填寫；操作者由來源修改／恢復稽核追溯。
                # T2 的 recorded_by.is_me 依 updated_by，故保留填寫者與時間。
                updated_at=InspectionResult.updated_at,
            )
            .returning(InspectionResult.task_inspection_item_id)
        )
    )


def current_point(db: Session, task: InspectionTask, point_id: UUID):
    """只接受本單目前快照的項目，舊標準與外來項目分開拒絕。"""
    # T1 兩組 FK 不足以證明 item 屬於 task，必須明確以 task_id 篩選。
    found = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot, TaskSnapshotPoint)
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
            TaskInspectionItem.task_id == task.id,
            TaskInspectionItem.project_id == task.project_id,
            TaskSnapshotPoint.source_point_id == point_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).one_or_none()
    if found is None:
        prior = db.scalar(
            select(TaskSnapshotPoint.id)
            .join(
                TaskRequirementSnapshot,
                TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
            )
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id
                == TaskRequirementSnapshot.task_inspection_item_id,
            )
            .where(
                TaskInspectionItem.task_id == task.id,
                TaskSnapshotPoint.source_point_id == point_id,
            )
            .limit(1)
        )
        raise APIError(
            ErrorCode.INSPECTION_RESULT_STANDARD_CHANGED
            if prior
            else (ErrorCode.RESOURCE_NOT_FOUND),
            409 if prior else 404,
        )
    return found
