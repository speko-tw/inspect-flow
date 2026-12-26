"""CMV-R01～R06：依任務快照驗證逐項結果並保留實際填寫者。"""

import re
from collections import Counter, defaultdict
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
    if not allowed:
        raise APIError(
            ErrorCode.RESOURCE_NOT_FOUND
            if field
            else (ErrorCode.PERMISSION_DENIED),
            404 if field else 403,
        )
    # IP-R09：內業結果包含快照結構，不能繞過 Task 的 DRAFT 讀取限制。
    # 與任務清單同一套規則：草稿只對內業（專案工程師以上）可見。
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
    rendered = []
    for result in results:
        data = {
            "point_id": str(result.source_point_id),
            "outcome": result.outcome,
            "severity": result.severity,
            "comment": result.comment,
            "na_reason": result.na_reason,
            "na_kind": result.na_kind,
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
            "recorded_by": {
                "name_zh": result.filled_by_snapshot["name_zh"],
                "is_me": result.filled_by_snapshot.get(
                    "user_id", str(result.updated_by)
                )
                == str(user_id),
            },
            "updated_at": format_utc(result.updated_at),
        }
        if office:
            # T6 才建立改善歷史；目前不符合結果尚無改善登記。
            data.update(
                follow_up={"status": "OPEN", "count": 0, "latest": None}
                if result.outcome == "FAIL"
                else None,
                voided_at=format_utc(result.voided_at)
                if result.voided_at
                else None,
                void_reason=result.void_reason,
            )
        rendered.append(data)
    if office:
        from app.services.result_deficiency_core import (
            latest_follow_up_summaries,
        )

        summaries = latest_follow_up_summaries(
            db, [result.id for result in results if result.outcome == "FAIL"]
        )
        for result, data in zip(results, rendered, strict=True):
            data["follow_up"] = (
                summaries.get(
                    result.id,
                    {"status": "OPEN", "count": 0, "latest": None},
                )
                if result.outcome == "FAIL"
                else None
            )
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
                "id": str(field.source_field_id),
                "name": field.name,
                "field_type": field.field_type,
                "unit": field.unit,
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
                "item_status": item.item_status,
                "needs_reinspection": item.needs_reinspection,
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


def validate_result(raw: dict, fields) -> tuple[dict, list[dict]]:
    """CMV-R02、R03：整筆替換，缺值與不允許欄位依矩陣判斷。"""
    errors = []

    def error(path: str, code: FieldErrorCode):
        errors.append({"path": path, "code": code.value})

    outcome = raw["outcome"]
    values = {"outcome": outcome}
    for name, maximum, required, allowed in (
        ("severity", 8, outcome == "FAIL", outcome == "FAIL"),
        ("comment", limits.RESULT_COMMENT_MAX, outcome == "FAIL", True),
        (
            "na_reason",
            limits.RESULT_NA_REASON_MAX,
            outcome == "NA",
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
            if outcome != "NA":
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
        measurements.append(
            {
                "source_field_id": field.source_field_id,
                "value": value,
                "unit": field.unit,
            }
        )
    if outcome != "NA" and set(definitions) - filled:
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
    """CMV-R04：生命週期守門後鎖單，驗證及完成度維護在同一交易。"""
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
    item, snapshot, point = found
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
    company = db.get(Company, user.company_id) if user.company_id else None
    identity = {
        # 更正會更新 updated_by；填寫者身分需隨作答快照獨立固定。
        "user_id": str(user.id),
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }
    # 結果重建後不再以 recorded_by 欄承載兩種責任身分。
    values["na_kind"] = (
        raw.get("na_kind", "CANNOT_MEASURE")
        if values["outcome"] == "NA"
        else None
    )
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
    db.flush()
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
