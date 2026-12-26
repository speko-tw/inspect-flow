"""CMV-R07～R09：預檢與完成共用目前快照的完整驗證。"""

import re
from collections import defaultdict
from datetime import date
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.limits import ACTUAL_INSPECTOR_MAX
from app.db.clock import utc_now
from app.models import (
    Company,
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.account_status import effectively_active_user_clause
from app.services.inspection_results import authorize_results, validate_result
from app.services.operator import get_current_operator


def check_completion(db: Session, task: InspectionTask) -> dict:
    """CMV-R07：只讀任務目前快照，批次收集全部缺項，不預設符合。"""
    from app.services.completion_batch import load_completion_data

    return evaluate_completion(task, load_completion_data(db, [task])[task.id])


def evaluate_completion(task: InspectionTask, data: dict) -> dict:
    """以單張或批次已載入資料套用相同完成規則。"""
    items = data["items"]
    snapshots = data["snapshots"]
    points = data["points"]
    fields = data["fields"]
    results = data["results"]
    measurements = data["measurements"]
    by_item = {
        snapshot.task_inspection_item_id: snapshot for snapshot in snapshots
    }
    answers = {
        (r.task_inspection_item_id, r.source_point_id): r for r in results
    }
    photos = data["photos"]
    drafts = data["drafts"]
    historical = data["historical"]
    problems = []
    summary = dict(
        point_count=len(points),
        answered_count=0,
        pass_count=0,
        fail_count=0,
        na_count=0,
    )
    for item in items:
        if item.id not in by_item:
            # 缺少快照不等於零項次舊任務，不能默默放行。
            problems.append(
                dict(
                    item_id=str(item.id),
                    point_id=None,
                    kind="result_invalid",
                    field="/snapshot",
                    reason="field.required",
                )
            )
    item_for_snapshot = {s.id: s.task_inspection_item_id for s in snapshots}
    for point in points:
        item_id = item_for_snapshot[point.snapshot_id]
        base = dict(item_id=str(item_id), point_id=str(point.source_point_id))
        result = answers.get((item_id, point.source_point_id))
        if result is not None:
            summary["answered_count"] += 1
            summary[result.outcome.lower() + "_count"] += 1
        if point.source_point_id in drafts:
            problems.append(dict(base, kind="draft_pending"))
            continue
        if result is None:
            kind = (
                "needs_refill"
                if point.source_point_id in historical
                else "result_missing"
            )
            problems.append(dict(base, kind=kind))
            continue
        stored_measurements = measurements[result.id]
        raw = dict(
            outcome=result.outcome,
            severity=result.severity,
            comment=result.comment,
            na_reason=result.na_reason,
            na_kind=result.na_kind,
            measurements=stored_measurements,
        )
        try:
            validate_result(raw, fields[point.id])
        except APIError as exc:
            known = {str(field.source_field_id) for field in fields[point.id]}
            seen = set()
            for error in exc.fields or []:
                identifiers = []
                match = re.fullmatch(
                    r"/measurements/(\d+)/(?:value|field_id)", error["path"]
                )
                if match and int(match[1]) < len(stored_measurements):
                    identifier = str(
                        stored_measurements[int(match[1])]["field_id"]
                    )
                    if identifier in known:
                        identifiers = [identifier]
                elif error["path"] == "/measurements":
                    filled = {
                        str(row["field_id"])
                        for row in stored_measurements
                        if row["value"].strip()
                    }
                    required = {
                        str(field.source_field_id)
                        for field in fields[point.id]
                        if field.required
                    }
                    identifiers = sorted(required - filled)
                # 預檢索引來自已存列；另帶穩定 id，不讓前端猜 sort_order。
                for identifier in identifiers or [None]:
                    key = (identifier, error["code"])
                    if identifier is not None and key in seen:
                        continue
                    seen.add(key)
                    problem = dict(
                        base,
                        kind=(
                            "result_incomplete"
                            if error["code"] == FieldErrorCode.REQUIRED.value
                            else "result_invalid"
                        ),
                        field=error["path"],
                        reason=error["code"],
                    )
                    if identifier is not None:
                        problem["measurement_field_id"] = identifier
                    problems.append(problem)
        if result.outcome != "NA":
            photo = photos.get((str(item_id), str(point.source_point_id)))
            required = photo["min_count"] if photo else 1
            covered = photo["photo_count"] if photo else 0
            if covered < required:
                problems.append(
                    dict(
                        base,
                        kind="photos_insufficient",
                        required=required,
                        covered=covered,
                    )
                )
    problems.extend(_loaded_time_order_problems(task, data))
    return dict(ready=not problems, problems=problems, summary=summary)


def _loaded_time_order_problems(
    task: InspectionTask, data: dict
) -> list[dict]:
    """SHT-R69：用批次已載入的 START／END 值產生相同預檢問題。"""
    if task.inspection_type != "TEST":
        return []
    rows = []
    values = {}
    snapshots = {row.task_inspection_item_id: row for row in data["snapshots"]}
    points_by_snapshot = defaultdict(list)
    for point in data["points"]:
        points_by_snapshot[point.snapshot_id].append(point)
    results_by_point = {
        (result.task_inspection_item_id, result.source_point_id): result
        for result in data["results"]
    }
    for item in data["items"]:
        snapshot = snapshots.get(item.id)
        if snapshot is None:
            continue
        for point in points_by_snapshot[snapshot.id]:
            for field in data["fields"][point.id]:
                if field.time_role is None:
                    continue
                rows.append((field, point, item.id))
                result = results_by_point.get((item.id, point.source_point_id))
                if result is None or result.outcome == "NA":
                    continue
                for value in data["measurements"][result.id]:
                    if value["field_id"] == field.source_field_id:
                        values[field.source_field_id] = value["value"]
    return evaluate_time_order(rows, values)


def evaluate_time_order(
    rows: list, values: dict, candidate=None
) -> list[dict]:
    """SHT-R69：共用 TEST 起訖比較與問題輸出形狀。"""
    if candidate:
        point_id, entries = candidate
        for field, point, _ in rows:
            if point.source_point_id == point_id:
                values.pop(field.source_field_id, None)
        values.update(
            {entry["source_field_id"]: entry["value"] for entry in entries}
        )
    roles = {
        field.time_role: values[field.source_field_id]
        for field, _, _ in rows
        if field.source_field_id in values
    }
    if not (
        roles.get("START")
        and roles.get("END")
        and roles["END"] < roles["START"]
    ):
        return []
    return [
        {
            "kind": "end_before_start",
            "item_id": str(item_id),
            "point_id": str(point.source_point_id),
            "measurement_field_id": str(field.source_field_id),
        }
        for field, point, item_id in rows
        if not candidate or point.source_point_id == candidate[0]
    ]


def _proxy_identity(
    db: Session,
    task: InspectionTask,
    *,
    proxy_entry: bool,
    actual_inspector: str | None,
    identity_type: str | None,
    member_id: str | None,
) -> tuple[dict, list[dict]]:
    """CMV-R22、D23：驗證代登身分欄位，回傳要保存的值與欄位錯誤。

    專案成員的姓名由後端依成員帶入（呼叫端可不帶；若帶則須與成員
    姓名一致），避免前端自報姓名與身分鍵不符；外部人員只存姓名，
    不帶成員鍵，日後也不以姓名比對為同一人。
    """
    empty = dict(name=None, type=None, member_id=None, user_id=None)
    errors: list[dict] = []

    def invalid(path: str, code: str = "field.invalid") -> None:
        errors.append(dict(path=path, code=code))

    if not proxy_entry:
        # 未代登時不得帶任何代登身分資料。
        for path, value in (
            ("/actual_inspector", actual_inspector),
            ("/actual_inspector_identity_type", identity_type),
            ("/actual_inspector_project_member_id", member_id),
        ):
            if value is not None:
                invalid(path)
        return empty, errors
    name = actual_inspector.strip() if actual_inspector is not None else None
    if name is not None:
        if len(name) > ACTUAL_INSPECTOR_MAX:
            invalid("/actual_inspector", FieldErrorCode.TOO_LONG.value)
        elif "\x00" in name:
            invalid("/actual_inspector")
    if identity_type is None:
        invalid("/actual_inspector_identity_type", "field.required")
        return empty, errors
    if identity_type == "EXTERNAL":
        if member_id is not None:
            invalid("/actual_inspector_project_member_id")
        if not name:
            invalid("/actual_inspector", "field.required")
        if errors:
            return empty, errors
        return (
            dict(name=name, type="EXTERNAL", member_id=None, user_id=None),
            errors,
        )
    if identity_type != "PROJECT_MEMBER":
        invalid("/actual_inspector_identity_type")
        return empty, errors
    if member_id is None:
        invalid("/actual_inspector_project_member_id", "field.required")
        return empty, errors
    member_name = None
    member_user_id = None
    try:
        key = UUID(member_id)
    except ValueError:
        key = None
    if key is not None:
        # 只認同專案、帳號仍有效的成員；其他專案的 id 一律當作無效。
        row = db.execute(
            select(User.id, User.name_zh, User.username)
            .join(ProjectMember, ProjectMember.user_id == User.id)
            .where(
                ProjectMember.id == key,
                ProjectMember.project_id == task.project_id,
                effectively_active_user_clause(),
            )
        ).first()
        if row is not None:
            member_name = (row.name_zh or row.username).strip()
            member_user_id = row.id
    if member_name is None:
        invalid("/actual_inspector_project_member_id")
    elif name is not None and name != member_name:
        invalid("/actual_inspector")
    if errors:
        return empty, errors
    return (
        dict(
            name=member_name,
            type="PROJECT_MEMBER",
            member_id=key,
            user_id=member_user_id,
        ),
        errors,
    )


def list_inspector_candidates(db: Session, task: InspectionTask) -> list[dict]:
    """CMV-R22：現場代登可選的實際檢查人＝同專案帳號有效的成員。

    不分頁：專案成員人數很少（專案成員清單端點同樣不分頁），
    且畫面要一次顯示完整選單。只回成員鍵與顯示姓名，不含帳號、
    email、權限或其他個資；姓名與 :func:`_proxy_identity` 保存的規則一致。
    """
    rows = db.execute(
        select(ProjectMember.id, User.name_zh, User.username)
        .join(User, User.id == ProjectMember.user_id)
        .where(
            ProjectMember.project_id == task.project_id,
            effectively_active_user_clause(),
        )
    ).all()
    candidates = [
        dict(
            project_member_id=str(row.id),
            name=(row.name_zh or row.username).strip(),
        )
        for row in rows
    ]
    return sorted(
        candidates, key=lambda c: (c["name"], c["project_member_id"])
    )


def complete_task(
    db: Session,
    task: InspectionTask,
    *,
    proxy_entry: bool = False,
    actual_inspector: str | None = None,
    actual_inspector_identity_type: str | None = None,
    actual_inspector_project_member_id: str | None = None,
    inspection_date: str | date | None = None,
) -> InspectionTask:
    """CMV-R09、R22：生命週期與單鎖內驗證寫入，失敗不留完成痕跡。"""
    from app.services.lock_rows import lock_rows
    from app.services.planning_common import PlanningError
    from app.services.project_lifecycle import require_task_writable

    require_task_writable(db, task.id)
    operator = get_current_operator(db)
    authorize_results(db, task.id, operator, write=True)
    tasks = lock_rows(db, InspectionTask, [task.id])
    if not tasks:
        raise PlanningError("inspection_task.not_found")
    task = tasks[0]
    if task.status != "IN_PROGRESS":
        raise PlanningError("inspection_task.invalid_transition")
    identity, errors = _proxy_identity(
        db,
        task,
        proxy_entry=proxy_entry,
        actual_inspector=actual_inspector,
        identity_type=actual_inspector_identity_type,
        member_id=actual_inspector_project_member_id,
    )
    if errors:
        raise APIError(ErrorCode.INSPECTION_RESULT_INVALID, 422, fields=errors)
    today = utc_now().astimezone(ZoneInfo("Asia/Taipei")).date()
    try:
        if inspection_date is None:
            chosen_date = today
        elif isinstance(inspection_date, date):
            chosen_date = inspection_date
        elif re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", inspection_date):
            chosen_date = date.fromisoformat(inspection_date)
        else:
            raise ValueError
        if chosen_date > today:
            raise ValueError
    except (TypeError, ValueError) as exc:
        raise APIError(
            ErrorCode.INSPECTION_RESULT_INVALID,
            422,
            fields=[{"path": "/inspection_date", "code": "field.invalid"}],
        ) from exc
    checked = check_completion(db, task)
    if not checked["ready"]:
        raise APIError(
            ErrorCode.INSPECTION_TASK_ITEMS_INCOMPLETE,
            409,
            details={"problems": checked["problems"]},
        )
    company = (
        db.get(Company, operator.company_id) if operator.company_id else None
    )
    task.completed_by_snapshot = {
        "name_zh": operator.name_zh,
        "name_source": "event_time",
        "company_name": company.name if company else None,
        "department": operator.department,
        "is_external_collaborator": operator.is_external_collaborator,
    }
    task.proxy_entry = proxy_entry
    task.actual_inspector = identity["name"]
    task.actual_inspector_identity_type = identity["type"]
    task.actual_inspector_project_member_id = identity["member_id"]
    task.actual_inspector_user_id = identity["user_id"]
    task.status = "COMPLETED"
    task.row_version += 1
    task.completed_by = operator.id
    task.completed_at = utc_now()
    task.updated_by = operator.id
    db.flush()
    task.inspection_date = chosen_date
    failures = db.scalars(
        select(InspectionResult)
        .where(
            InspectionResult.task_id == task.id,
            InspectionResult.voided_at.is_(None),
            InspectionResult.outcome == "FAIL",
        )
        .order_by(InspectionResult.source_point_id)
    ).all()
    for result in failures:
        db.add(
            ResultDeficiency(
                project_id=task.project_id,
                task_id=task.id,
                result_id=result.id,
                source_point_id=result.source_point_id,
                seq=1,
                description=result.comment,
                severity=result.severity,
                origin="AUTO",
                created_by_snapshot=task.completed_by_snapshot,
                created_by=operator.id,
                updated_by=operator.id,
            )
        )
    db.flush()
    return task


def defect_counts(db: Session, task_ids) -> dict:
    """IP-R15：只計目前項次的有效不符合，固定一次批次查詢。"""
    return dict(
        db.execute(
            select(InspectionResult.task_id, func.count(InspectionResult.id))
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id
                == InspectionResult.task_inspection_item_id,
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
                InspectionResult.task_id.in_(task_ids),
                TaskInspectionItem.task_id == InspectionResult.task_id,
                TaskRequirementSnapshot.is_current.is_(True),
                TaskSnapshotPoint.source_point_id
                == InspectionResult.source_point_id,
                InspectionResult.voided_at.is_(None),
                InspectionResult.outcome == "FAIL",
            )
            .group_by(InspectionResult.task_id)
        ).all()
    )
