"""把查驗單組成契約的 `Sheet`、單頁詳情與現場清單列（SHT-R82）。

整頁用固定數量的查詢載入關聯資料，查詢次數不隨張數增加。回應不含
「下一步」文案，只有事實（R82）。
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    Evidence,
    EvidencePointLink,
    InspectionBatch,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectZone,
    ResultDeficiency,
    ResultDraft,
    TaskCorrection,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
    User,
)
from app.services import sheet_legacy as legacy
from app.services.batch_load import load_by_id, load_grouped
from app.services.completion_validation import defect_counts
from app.services.inspection_results import serialize_results
from app.services.inspection_results_drafts import (
    fill_progress_batch,
    last_photo,
)
from app.services.result_deficiency_core import follow_up_counts
from app.services.sheet_scope import (
    ViewerScope,
    deficiency_unimproved,
    overdue_info,
    report_refs_for_tasks,
    today_taipei,
    valid_fail_results,
)
from app.services.task_inspector import resolve_task_inspector


def _person(user: User | None) -> dict | None:
    if user is None:
        return None
    return {"id": user.id, "name_zh": user.name_zh or user.username}


def _snapshot_person(
    snapshot: dict | None, user_id: UUID | None, users: dict
) -> dict | None:
    """歷史操作者優先用寫入當下的姓名快照，不隨帳號改名。"""
    if user_id is None:
        return None
    name = snapshot.get("name_zh") if snapshot else None
    if name is None:
        user = users.get(user_id)
        name = (user.name_zh or user.username) if user else None
    return {"id": user_id, "name_zh": name} if name is not None else None


def records_exist(db: Session, task_ids: Sequence[UUID]) -> set[UUID]:
    """SHT-R41：有任何結果（含失效）、暫存、照片（含軟刪）、缺失或更正。"""
    if not task_ids:
        return set()
    found: set[UUID] = set()
    for model in (
        InspectionResult,
        ResultDraft,
        Evidence,
        ResultDeficiency,
        TaskCorrection,
    ):
        found.update(
            db.scalars(
                select(model.task_id)
                .where(model.task_id.in_(task_ids))
                .distinct()
            )
        )
    return found


def deficiency_summaries(
    db: Session, task_ids: Sequence[UUID]
) -> dict[UUID, tuple[int, int]]:
    """每張單 `(缺失總數, 未改善數)`；只計有效不符合結果上的缺失。"""
    if not task_ids:
        return {}
    unimproved = deficiency_unimproved()
    rows = db.execute(
        select(ResultDeficiency.task_id, ResultDeficiency.id, unimproved)
        .join(
            InspectionResult,
            InspectionResult.id == ResultDeficiency.result_id,
        )
        .where(ResultDeficiency.task_id.in_(task_ids), valid_fail_results())
    ).all()
    totals: dict[UUID, list[int]] = defaultdict(lambda: [0, 0])
    for task_id, _, is_open in rows:
        totals[task_id][0] += 1
        if is_open:
            totals[task_id][1] += 1
    return {task_id: (a, b) for task_id, (a, b) in totals.items()}


def photo_totals(db: Session, task_ids: Sequence[UUID]) -> dict[UUID, int]:
    """去重後的照片總數：含總覽照、不含已刪除與失效，一張只算一次。

    改善後照片屬於缺失，不算在單的檢查照片裡。
    """
    if not task_ids:
        return {}
    return dict(
        db.execute(
            select(Evidence.task_id, func.count(Evidence.id))
            .where(
                Evidence.task_id.in_(task_ids),
                Evidence.deleted_at.is_(None),
                Evidence.voided_at.is_(None),
                Evidence.deficiency_id.is_(None),
            )
            .group_by(Evidence.task_id)
        ).all()
    )


def allowed_actions(
    task: InspectionTask,
    permissions: frozenset[str],
    lifecycle_state: str,
    *,
    has_record: bool,
) -> list[str]:
    """本次請求者在目前狀態可做的動作；只供顯示（SHT-R56）。"""
    if lifecycle_state == "ARCHIVED":
        return []
    status = task.status
    can_report = status == "COMPLETED" and "report.generate" in permissions
    if lifecycle_state == "CLOSED":
        return ["make_report"] if can_report else []

    def has(code: str) -> bool:
        return code in permissions

    actions: list[str] = []
    if status in ("DRAFT", "PENDING", "IN_PROGRESS"):
        if has("inspection_task.manage"):
            actions.append("edit")
        if has("inspection_task.assign"):
            actions.append("assign")
    if status == "DRAFT" and has("inspection_task.dispatch"):
        actions.append("dispatch")
    if status == "PENDING" and has("inspection_task.inspect"):
        actions.append("start")
    if status == "IN_PROGRESS" and has("inspection_task.inspect"):
        actions.extend(("fill", "complete"))
    if status in ("PENDING", "IN_PROGRESS") and has("inspection_task.cancel"):
        actions.append("cancel")
    if status == "COMPLETED":
        if has("inspection_task.manage"):
            actions.append("correct_basics")
        if has("inspection_task.void_completed"):
            actions.append("cancel")
    if status == "CANCELLED":
        restore_code = (
            "inspection_task.void_completed"
            if task.cancelled_from_status == "COMPLETED"
            else "inspection_task.cancel"
        )
        if has(restore_code):
            actions.append("restore")
    # 動作矩陣：草稿與待填由工程師刪；進行中無紀錄、已作廢（作廢前
    # 已開始）無紀錄由經理刪；有紀錄與已完成一律不可刪。
    deletable = False
    if status == "DRAFT" or status == "PENDING":
        deletable = has("inspection_task.delete")
    elif status == "IN_PROGRESS" and not has_record:
        deletable = has("inspection_task.delete_started")
    elif status == "CANCELLED" and not has_record:
        deletable = (
            has("inspection_task.delete")
            if task.cancelled_from_status == "PENDING"
            else has("inspection_task.delete_started")
        )
    if deletable:
        actions.append("delete")
    if can_report:
        actions.append("make_report")
    return actions


def _zone_ref(zone: ProjectZone | None) -> dict | None:
    if zone is None:
        return None
    return {
        "id": zone.id,
        "name": zone.name,
        "kind": zone.kind,
        "floor": zone.floor,
        "is_active": zone.is_active,
    }


NIL_UUID = UUID(int=0)


class SheetContext:
    """整頁共用的關聯資料；各序列化函式只讀不查。"""

    def __init__(
        self, db: Session, tasks: Sequence[InspectionTask], scope: ViewerScope
    ):
        self.db = db
        self.tasks = list(tasks)
        self.scope = scope
        ids = [task.id for task in self.tasks]
        self.today = today_taipei()
        project_ids = {task.project_id for task in self.tasks}
        self.projects = load_by_id(db, Project, project_ids)
        self.zones = load_by_id(
            db, ProjectZone, [t.zone_id for t in self.tasks if t.zone_id]
        )
        self.batches = load_by_id(
            db,
            InspectionBatch,
            [t.batch_id for t in self.tasks if t.batch_id],
        )
        user_ids = {
            user_id
            for task in self.tasks
            for user_id in (
                task.assignee_id,
                task.cancelled_by,
                task.started_by,
                task.completed_by,
            )
            if user_id is not None
        }
        self.users = load_by_id(db, User, user_ids)
        items = load_grouped(
            db,
            TaskInspectionItem.task_id,
            ids,
            TaskInspectionItem.created_at,
            TaskInspectionItem.id,
        )
        self.items = {k: v[0] for k, v in items.items() if v}
        snapshots = load_grouped(
            db,
            TaskRequirementSnapshot.task_inspection_item_id,
            [item.id for item in self.items.values()],
            TaskRequirementSnapshot.revision,
        )
        self.snapshots = {
            item_id: next((s for s in rows if s.is_current), None)
            for item_id, rows in snapshots.items()
        }
        self.progress = fill_progress_batch(db, self.tasks)
        self.deficiency = deficiency_summaries(db, ids)
        self.records = records_exist(db, ids)
        self.photos = photo_totals(db, ids)
        # 舊畫面過渡欄位用的缺失計數（有效不符合與已改善），批次查詢。
        self.defects: dict = defect_counts(db, ids) if ids else {}
        self.improved: dict = follow_up_counts(db, ids) if ids else {}
        # 查閱人員的清單只含已核發的現行版報告（RPT-R24）。
        self.reports: dict[UUID, list[dict]] = {}
        for project_id in project_ids:
            task_ids = [t.id for t in self.tasks if t.project_id == project_id]
            self.reports.update(
                report_refs_for_tasks(
                    db,
                    task_ids,
                    include_unissued=scope.can_inspect(project_id),
                )
            )

    def checklist(self, task: InspectionTask) -> dict:
        item = self.items.get(task.id)
        snapshot = self.snapshots.get(item.id) if item else None
        # 正常開出的單一定有查驗項目；沒有項目的舊資料用全零 id 與空標題，
        # 讓回應仍符合契約而不是整張讀不出來。
        return {
            "id": item.project_inspection_item_id if item else NIL_UUID,
            "title": snapshot.title if snapshot else "",
        }

    def sheet(self, task: InspectionTask) -> dict:
        """契約 `Sheet` 的一張。"""
        scope = self.scope
        project = self.projects.get(task.project_id)
        lifecycle = project.lifecycle_state if project else "ACTIVE"
        has_record = task.id in self.records
        progress = dict(self.progress[task.id])
        if not scope.can_inspect(task.project_id):
            progress["draft_count"] = None
        total, open_count = self.deficiency.get(task.id, (0, 0))
        cancelled = None
        if task.status == "CANCELLED":
            by = _person(self.users.get(task.cancelled_by))
            cancelled = {
                "reason": task.cancellation_reason or "",
                "from_status": task.cancelled_from_status or "PENDING",
                "at": task.cancelled_at or task.updated_at,
                "by": by or {"id": task.cancelled_by, "name_zh": ""},
            }
        return {
            "id": task.id,
            "project_id": task.project_id,
            "name": task.name,
            "inspection_type": task.inspection_type,
            "system": {"code": task.system_code, "name": task.system_name},
            "phase": task.phase,
            "due_date": task.due_date,
            "batch": (
                {
                    "id": task.batch_id,
                    "name": self.batches[task.batch_id].name,
                }
                if task.batch_id in self.batches
                else None
            ),
            "checklist": self.checklist(task),
            "zone": _zone_ref(self.zones.get(task.zone_id)),
            "location_text": task.location_text,
            "intake": (
                {
                    "arrival_date": task.arrival_date,
                    "delivery_no": task.delivery_no,
                    "storage_location": task.storage_location,
                    "received_qty": task.received_qty,
                    "received_qty_unit": task.received_qty_unit,
                }
                if task.inspection_type == "INTAKE"
                else None
            ),
            "test": (
                {
                    "medium": task.medium,
                    "test_pressure": task.test_pressure,
                }
                if task.inspection_type == "TEST"
                else None
            ),
            "status": task.status,
            "assignee": _person(self.users.get(task.assignee_id)),
            "started_by_user": _snapshot_person(
                task.started_by_snapshot, task.started_by, self.users
            ),
            "dispatched_at": task.dispatched_at,
            "started_at": task.started_at,
            "completed_at": task.completed_at,
            "inspection_date": task.inspection_date,
            "cancelled": cancelled,
            "progress": progress,
            "deficiency": {"total": total, "open": open_count},
            "photo_count": self.photos.get(task.id, 0),
            "has_record": has_record,
            "overdue": overdue_info(task, self.today),
            "report_refs": self.reports.get(task.id, []),
            "allowed_actions": allowed_actions(
                task,
                scope.permissions(task.project_id),
                lifecycle,
                has_record=has_record,
            ),
            "creation_group_id": task.creation_group_id,
            "row_version": task.row_version,
            "created_at": task.created_at,
            **legacy.office_fields(self, task),
        }

    def field_row(self, task: InspectionTask) -> dict:
        """我的查驗單的一列：`Sheet` 的現場子集加專案名稱與建議人。"""
        sheet = self.sheet(task)
        project = self.projects.get(task.project_id)
        assignee = self.users.get(task.assignee_id)
        starter = _snapshot_person(
            task.started_by_snapshot, task.started_by, self.users
        )
        return {
            "id": task.id,
            "project_id": task.project_id,
            "project_name": project.name if project else "",
            "project_lifecycle_state": (
                project.lifecycle_state if project else "ACTIVE"
            ),
            "name": task.name,
            "status": task.status,
            "inspection_type": task.inspection_type,
            "system": sheet["system"],
            "zone": sheet["zone"],
            "location_text": task.location_text,
            "assignee": sheet["assignee"],
            "suggested_assignee": (
                {
                    "name_zh": assignee.name_zh or assignee.username,
                    "is_me": assignee.id == self.scope.user_id,
                    "is_active": assignee.is_active,
                }
                if assignee
                else None
            ),
            "started_by": (
                {
                    "name_zh": starter["name_zh"],
                    "is_me": task.started_by == self.scope.user_id,
                }
                if starter
                else None
            ),
            "dispatched_at": task.dispatched_at,
            "completed_at": task.completed_at,
            "due_date": task.due_date,
            "overdue": sheet["overdue"],
            "progress": sheet["progress"],
            "deficiency": sheet["deficiency"],
            "photo_count": sheet["photo_count"],
            **legacy.field_row_fields(self, task),
        }


def sheets_out(
    db: Session, tasks: Sequence[InspectionTask], scope: ViewerScope
) -> list[dict]:
    """批次序列化成契約 `Sheet`。"""
    context = SheetContext(db, tasks, scope)
    return [context.sheet(task) for task in context.tasks]


def field_rows_out(
    db: Session, tasks: Sequence[InspectionTask], scope: ViewerScope
) -> list[dict]:
    """批次序列化成現場清單列。"""
    context = SheetContext(db, tasks, scope)
    return [context.field_row(task) for task in context.tasks]


def sheet_points(
    db: Session, task: InspectionTask, scope: ViewerScope
) -> list[dict]:
    """單頁的逐項資料：快照、結果、暫存與照片一起回（SHT-R82）。"""
    item_ids = list(
        db.scalars(
            select(TaskInspectionItem.id).where(
                TaskInspectionItem.task_id == task.id
            )
        )
    )
    points = db.scalars(
        select(TaskSnapshotPoint)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(
            TaskRequirementSnapshot.task_inspection_item_id.in_(item_ids),
            TaskRequirementSnapshot.is_current.is_(True),
        )
        .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
    ).all()
    point_ids = [point.id for point in points]
    texts = load_grouped(db, TaskSnapshotTextStandard.point_id, point_ids)
    numerics = load_grouped(
        db, TaskSnapshotNumericStandard.point_id, point_ids
    )
    fields = load_grouped(
        db,
        TaskSnapshotMeasurementField.point_id,
        point_ids,
        TaskSnapshotMeasurementField.sort_order,
        TaskSnapshotMeasurementField.id,
    )
    requirements = load_grouped(
        db, TaskSnapshotEvidenceRequirement.point_id, point_ids
    )
    results = db.scalars(
        select(InspectionResult).where(
            InspectionResult.task_id == task.id,
            InspectionResult.voided_at.is_(None),
        )
    ).all()
    rendered = {
        row["point_id"]: row
        for row in serialize_results(db, results, scope.user_id)
    }
    historical = set(
        db.scalars(
            select(InspectionResult.source_point_id).where(
                InspectionResult.task_id == task.id,
                InspectionResult.voided_at.is_not(None),
            )
        )
    )
    drafts = {}
    if scope.can_inspect(task.project_id):
        from app.services.inspection_results_drafts import serialize_draft

        drafts = {
            str(row.source_point_id): serialize_draft(row)
            for row in db.scalars(
                select(ResultDraft).where(
                    ResultDraft.task_id == task.id,
                    ResultDraft.voided_at.is_(None),
                )
            )
        }
    counts = dict(
        db.execute(
            select(EvidencePointLink.source_point_id, func.count(Evidence.id))
            .join(Evidence, Evidence.id == EvidencePointLink.evidence_id)
            .where(
                Evidence.task_id == task.id,
                Evidence.deleted_at.is_(None),
                Evidence.voided_at.is_(None),
                Evidence.deficiency_id.is_(None),
                EvidencePointLink.voided_at.is_(None),
            )
            .group_by(EvidencePointLink.source_point_id)
        ).all()
    )
    output = []
    for point in points:
        point_key = str(point.source_point_id)
        text = next(iter(texts.get(point.id, ())), None)
        numeric = next(iter(numerics.get(point.id, ())), None)
        minimum = next(
            (
                row.min_count
                for row in requirements.get(point.id, ())
                if row.evidence_type == "photo"
            ),
            1,
        )
        result = rendered.get(point_key)
        output.append(
            {
                "point_id": point.source_point_id,
                "sequence": point.sequence,
                "title": point.title,
                "instruction": point.instruction,
                "text_standard": {"text": text.text} if text else None,
                "numeric_standard": (
                    {
                        "value": numeric.value,
                        "condition": numeric.condition,
                        "unit": numeric.unit,
                        "tolerance": numeric.tolerance,
                        "range_form": numeric.range_form,
                        "lower_bound": numeric.lower_bound,
                        "upper_bound": numeric.upper_bound,
                        "measurement_field_id": (
                            numeric.source_measurement_field_id
                        ),
                    }
                    if numeric
                    else None
                ),
                "measurement_fields": [
                    {
                        "field_id": field.source_field_id,
                        "name": field.name,
                        "field_type": (
                            "datetime"
                            if field.value_format == "DATETIME"
                            else field.field_type
                        ),
                        "unit": field.unit,
                        "required": field.required,
                        "time_role": field.time_role,
                    }
                    for field in fields.get(point.id, ())
                ],
                "min_photos": minimum,
                "result": result,
                "draft": drafts.get(point_key),
                "needs_refill": result is None
                and point.source_point_id in historical,
                "photo_count": counts.get(point.source_point_id, 0),
            }
        )
    return output


def detail_extras(
    db: Session, task: InspectionTask, scope: ViewerScope, context
) -> dict:
    """單頁共用的完成者、實際檢查人與沿用照片。"""
    completer = context.users.get(task.completed_by)
    inspector = resolve_task_inspector(
        task,
        legacy_recorder_name=completer.name_zh if completer else None,
        include_last_known_name=True,
    )
    completed = task.status == "COMPLETED"
    return {
        "actual_inspector": inspector.name if completed else None,
        "proxy_entry": bool(completed and task.proxy_entry),
        "started_by_user": _snapshot_person(
            task.started_by_snapshot, task.started_by, context.users
        ),
        "completed_by_user": _snapshot_person(
            task.completed_by_snapshot, task.completed_by, context.users
        ),
        "last_photo": (
            last_photo(db, task.id, scope.user_id)
            if scope.can_inspect(task.project_id)
            else None
        ),
    }


def sheet_detail_out(
    db: Session, task: InspectionTask, scope: ViewerScope
) -> dict:
    """內業單頁：`Sheet` 加逐項資料。"""
    context = SheetContext(db, [task], scope)
    return {
        **context.sheet(task),
        "points": sheet_points(db, task, scope),
        **detail_extras(db, task, scope, context),
        # 單頁給舊任務頁完整快照；清單列只有精簡版。
        "items": legacy.full_items(db, [task]).get(task.id),
    }


def field_detail_out(
    db: Session, task: InspectionTask, scope: ViewerScope
) -> dict:
    """現場單頁：現場列加逐項資料與動作。"""
    context = SheetContext(db, [task], scope)
    sheet = context.sheet(task)
    extras = detail_extras(db, task, scope, context)
    return {
        **context.field_row(task),
        "checklist": sheet["checklist"],
        "points": sheet_points(db, task, scope),
        "started_at": task.started_at,
        "inspection_date": task.inspection_date,
        "cancelled": sheet["cancelled"],
        "actual_inspector": extras["actual_inspector"],
        "proxy_entry": extras["proxy_entry"],
        "allowed_actions": sheet["allowed_actions"],
        "row_version": task.row_version,
        "last_photo": extras["last_photo"],
        **legacy.field_detail_fields(db, task, scope.user_id),
    }


__all__ = [
    "SheetContext",
    "field_detail_out",
    "field_rows_out",
    "sheet_detail_out",
    "sheets_out",
]
