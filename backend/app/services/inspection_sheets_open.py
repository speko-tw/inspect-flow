"""開單周邊操作；批次標籤與建立群組分開管理（SHT-R05、R06、R24～26）。"""

from datetime import UTC
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Evidence,
    IdempotencyRequest,
    InspectionBatch,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectZone,
    ResultDeficiency,
    ResultDraft,
    TaskCorrection,
    TaskInspectionItem,
    TemplateSystem,
    User,
)
from app.services.audit import record_audit_event
from app.services.inspection_planning_open import _text
from app.services.inspection_planning_tasks import _validate_assignee
from app.services.lock_rows import lock_rows
from app.services.planning_common import (
    PlanningError,
    _require_permission,
    project_permissions_for,
)
from app.services.project_lifecycle import require_project_writable


class SheetOpenError(PlanningError):
    """保留整批失敗的識別清單，供 HTTP 邊界轉換。"""

    def __init__(self, code: str, *, details: dict | None = None):
        super().__init__(code)
        self.details = details


def _visible_tasks(session: Session, project_id: UUID):
    statement = select(InspectionTask).where(
        InspectionTask.project_id == project_id
    )
    if "inspection_task.create" not in project_permissions_for(
        session, project_id
    ):
        statement = statement.where(InspectionTask.status != "DRAFT")
    return statement


def list_batches(session: Session, project_id: UUID) -> list[dict]:
    """SHT-R58：批次張數依可見單計算，含作廢而不洩漏草稿。"""
    _require_permission(session, project_id, "inspection_task.read")
    visible = _visible_tasks(session, project_id).subquery()
    counts = dict(
        session.execute(
            select(visible.c.batch_id, func.count())
            .where(visible.c.batch_id.is_not(None))
            .group_by(visible.c.batch_id)
        ).all()
    )
    return [
        {
            "id": batch.id,
            "name": batch.name,
            "sheet_count": counts.get(batch.id, 0),
        }
        for batch in session.scalars(
            select(InspectionBatch)
            .where(InspectionBatch.project_id == project_id)
            .order_by(InspectionBatch.name_key, InspectionBatch.id)
        )
    ]


def save_batch(
    session: Session,
    project_id: UUID,
    name: str,
    *,
    batch_id: UUID | None = None,
) -> dict:
    """建立或改名標籤；唯一索引作為同名競爭的最後防線（R06）。"""
    require_project_writable(session, project_id)
    operator = _require_permission(
        session, project_id, "inspection_task.manage"
    )
    normalized = _text(name, 64, required=True, path="/name")
    batch = session.get(InspectionBatch, batch_id) if batch_id else None
    if batch_id and (batch is None or batch.project_id != project_id):
        raise SheetOpenError("inspection_batch.not_found")
    conflict = session.scalar(
        select(InspectionBatch.id).where(
            InspectionBatch.project_id == project_id,
            InspectionBatch.name_key == normalized.casefold(),
            *([InspectionBatch.id != batch_id] if batch_id else []),
        )
    )
    if conflict is not None:
        raise SheetOpenError("inspection_batch.name_conflict")
    before = {"name": batch.name} if batch else None
    if batch is None:
        batch = InspectionBatch(
            project_id=project_id,
            name=normalized,
            created_by=operator,
            updated_by=operator,
        )
        session.add(batch)
    else:
        batch.name = normalized
        batch.updated_by = operator
    session.flush()
    if before != {"name": normalized}:
        record_audit_event(
            session,
            "inspection_batch.created"
            if before is None
            else "inspection_batch.updated",
            entity_id=batch.id,
            project_id=project_id,
            before=before,
            after={"name": normalized},
        )
    return next(
        row
        for row in list_batches(session, project_id)
        if row["id"] == batch.id
    )


def delete_batch(session: Session, project_id: UUID, batch_id: UUID) -> None:
    """無論單的狀態為何，有引用即保留標籤；FK RESTRICT 防競爭。"""
    require_project_writable(session, project_id)
    _require_permission(session, project_id, "inspection_task.manage")
    batch = session.get(InspectionBatch, batch_id)
    if batch is None or batch.project_id != project_id:
        raise SheetOpenError("inspection_batch.not_found")
    if session.scalar(
        select(InspectionTask.id)
        .where(InspectionTask.batch_id == batch_id)
        .limit(1)
    ):
        raise SheetOpenError("inspection_batch.in_use")
    before = {"name": batch.name}
    session.delete(batch)
    session.flush()
    record_audit_event(
        session,
        "inspection_batch.deleted",
        entity_id=batch_id,
        project_id=project_id,
        before=before,
        after=None,
    )


def list_systems(session: Session, project_id: UUID) -> list[dict]:
    """R05：同名合併；範本代碼優先，否則選專案最近使用的值。"""
    _require_permission(session, project_id, "project_inspection_item.read")
    choices: dict[str, dict] = {}
    # 檢查表的預設也算已使用；以更新時間及ID穩定決定最近一筆。
    used = [
        (
            row.updated_at,
            row.id,
            row.default_system_name,
            row.default_system_code,
        )
        for row in session.scalars(
            select(ProjectInspectionItem).where(
                ProjectInspectionItem.project_id == project_id,
                ProjectInspectionItem.default_system_name.is_not(None),
            )
        )
    ] + [
        (row.created_at, row.id, row.system_name, row.system_code)
        for row in session.scalars(_visible_tasks(session, project_id))
    ]
    for _, _, name, code in sorted(used, key=lambda row: (row[0], row[1])):
        if name is not None:
            choices[name.strip().casefold()] = {
                "name": name.strip(),
                "code": code,
                "source": "PROJECT",
            }
    libraries: dict[str, TemplateSystem] = {}
    for library in session.scalars(
        select(TemplateSystem).order_by(TemplateSystem.id)
    ):
        key = library.name.strip().casefold()
        current = libraries.get(key)
        # 跨分類可同名；有代碼的範本優先，不能把第二個範本當專案使用。
        if current is None or (current.code is None and library.code):
            libraries[key] = library
    for key, library in libraries.items():
        previous = choices.get(key)
        choices[key] = {
            "name": library.name.strip(),
            "code": library.code
            if library.code is not None
            else previous["code"]
            if previous
            else None,
            "source": "BOTH" if previous else "LIBRARY",
        }
    return sorted(choices.values(), key=lambda row: row["name"].casefold())


def check_duplicates(
    session: Session, project_id: UUID, items: list[dict]
) -> list[dict]:
    """R26：相同名稱與位置的未完成單僅提醒，不參與開單守門。"""
    _require_permission(session, project_id, "inspection_task.create")
    zones = set(
        session.scalars(
            select(ProjectZone.id).where(
                ProjectZone.project_id == project_id,
                ProjectZone.id.in_(
                    [
                        row["zone_id"]
                        for row in items
                        if row["zone_id"] is not None
                    ]
                ),
            )
        )
    )
    invalid = [
        {
            "path": f"/items/{index}/zone_id",
            "code": "inspection_task.invalid_zone",
        }
        for index, row in enumerate(items)
        if row["zone_id"] is not None and row["zone_id"] not in zones
    ]
    if invalid:
        raise PlanningError("inspection_task.invalid_zone", fields=invalid)
    tasks = list(
        session.scalars(
            select(InspectionTask)
            .where(
                InspectionTask.project_id == project_id,
                InspectionTask.status.in_(["DRAFT", "PENDING", "IN_PROGRESS"]),
                InspectionTask.name_key.in_(
                    [row["name"].strip().casefold() for row in items]
                ),
            )
            .order_by(InspectionTask.created_at, InspectionTask.id)
        )
    )
    people = {
        row.id: row.name_zh
        for row in session.scalars(
            select(User).where(
                User.id.in_(
                    [task.assignee_id for task in tasks if task.assignee_id]
                )
            )
        )
    }
    return [
        {
            "index": index,
            "matches": [
                {
                    "id": task.id,
                    "status": task.status,
                    "assignee_name": people.get(task.assignee_id),
                    "created_at": task.created_at.astimezone(UTC).strftime(
                        "%Y-%m-%dT%H:%M:%SZ"
                    ),
                }
                for task in tasks
                if task.name_key == item["name"].strip().casefold()
                and task.zone_id == item["zone_id"]
            ],
        }
        for index, item in enumerate(items)
    ]


def dispatch_tasks(
    session: Session,
    project_id: UUID,
    task_ids: list[UUID],
    assignee_id: UUID,
) -> list[dict]:
    """R24：依ID鎖完整集合，所有前置條件通過後才派出及記錄事件。"""
    require_project_writable(session, project_id)
    operator = _require_permission(
        session, project_id, "inspection_task.dispatch"
    )
    _require_permission(session, project_id, "inspection_task.assign")
    # 不鎖他專案的單；非法ID仍列入整批錯誤。
    identities = list(
        session.scalars(
            select(InspectionTask.id).where(
                InspectionTask.project_id == project_id,
                InspectionTask.id.in_(task_ids),
            )
        )
    )
    tasks = {
        row.id: row for row in lock_rows(session, InspectionTask, identities)
    }
    invalid = [
        str(identity)
        for identity in dict.fromkeys(task_ids)
        if identity not in tasks or tasks[identity].status != "DRAFT"
    ]
    if invalid:
        raise SheetOpenError(
            "inspection_task.invalid_transition", details={"task_ids": invalid}
        )
    try:
        _validate_assignee(
            session, project_id=project_id, assignee_id=assignee_id
        )
    except PlanningError as error:
        raise PlanningError(
            error.code, fields=[{"path": "/assignee_id", "code": error.code}]
        ) from error
    now = utc_now()
    for task in tasks.values():
        previous = task.assignee_id
        task.status, task.assignee_id = "PENDING", assignee_id
        task.dispatched_at, task.dispatched_by = now, operator
        task.updated_by = operator
        task.row_version += 1
        group = {"creation_group_id": str(task.creation_group_id)}
        record_audit_event(
            session,
            "inspection_task.dispatched",
            entity_id=task.id,
            task_id=task.id,
            project_id=project_id,
            before={"status": "DRAFT", **group},
            after={
                "status": "PENDING",
                "assignee_id": str(assignee_id),
                "dispatched_by": str(operator),
                **group,
            },
        )
        if previous != assignee_id:
            record_audit_event(
                session,
                "inspection_task.assigned",
                entity_id=task.id,
                task_id=task.id,
                project_id=project_id,
                before={
                    "assignee_id": str(previous) if previous else None,
                    **group,
                },
                after={"assignee_id": str(assignee_id), **group},
            )
    session.flush()
    from app.services.inspection_sheets_summary import dispatched_sheet

    return [
        dispatched_sheet(session, tasks[identity])
        for identity in dict.fromkeys(task_ids)
    ]


def undo_creation_group(
    session: Session, project_id: UUID, group_id: UUID
) -> None:
    """R25/R41：依原回應核對全組，鎖內拒絕任何紀錄並原子刪除。"""
    require_project_writable(session, project_id)
    _require_permission(session, project_id, "inspection_task.delete")
    request = session.scalar(
        select(IdempotencyRequest).where(
            IdempotencyRequest.project_id == project_id,
            IdempotencyRequest.purpose == "SHEET_OPEN",
            IdempotencyRequest.resource_group_id == group_id,
        )
    )
    if request is not None:
        locked = lock_rows(session, IdempotencyRequest, [request.id])
        request = locked[0] if locked else None
        if request is not None and request.undone_at is not None:
            raise SheetOpenError("inspection_task.open_request_undone")
    # 冪等列逾30天得清除，復原不設期限；永久created事件保留原始成員，
    # 不可只查仍存在的單，否則會漏掉先單獨刪除的成員（R25）。
    created = list(
        session.scalars(
            select(AuditLog).where(
                AuditLog.project_id == project_id,
                AuditLog.event_type == "inspection_task.created",
                AuditLog.after["creation_group_id"].as_string()
                == str(group_id),
            )
        )
    )
    expected = {row.entity_id for row in created}
    if request is not None:
        expected.update(
            UUID(row["sheet"]["id"]) for row in request.response["items"]
        )
    if not expected:
        raise SheetOpenError("inspection_task.not_found")
    tasks = {
        row.id: row
        for row in lock_rows(session, InspectionTask, expected)
        if row.project_id == project_id and row.creation_group_id == group_id
    }
    # 同批並行復原可能已刪光單；在單鎖等待後重讀永久deleted事件。
    if (
        session.scalar(
            select(AuditLog.id)
            .where(
                AuditLog.project_id == project_id,
                AuditLog.event_type == "inspection_task.deleted",
                AuditLog.before["creation_group_id"].as_string()
                == str(group_id),
                AuditLog.before["via"].as_string() == "undo_batch",
            )
            .limit(1)
        )
        is not None
    ):
        raise SheetOpenError("inspection_task.open_request_undone")
    recorded: set[UUID] = set()
    # 不限有效紀錄；已失效或軟刪除也算有紀錄，改善必有缺失父列。
    for model in (
        InspectionResult,
        ResultDraft,
        Evidence,
        ResultDeficiency,
        TaskCorrection,
    ):
        recorded.update(
            session.scalars(
                select(model.task_id).where(model.task_id.in_(expected))
            )
        )
    blocked = []
    for identity in sorted(expected):
        task = tasks.get(identity)
        reason = (
            "MISSING"
            if task is None
            else "HAS_RECORD"
            if identity in recorded
            else {
                "IN_PROGRESS": "STARTED",
                "COMPLETED": "COMPLETED",
                "CANCELLED": "CANCELLED",
            }.get(task.status)
        )
        if reason:
            blocked.append({"task_id": str(identity), "reason": reason})
    if blocked:
        raise SheetOpenError(
            "inspection_task.undo_blocked", details={"blocked": blocked}
        )
    for task in tasks.values():
        count = session.scalar(
            select(func.count())
            .select_from(TaskInspectionItem)
            .where(TaskInspectionItem.task_id == task.id)
        )
        record_audit_event(
            session,
            "inspection_task.deleted",
            entity_id=task.id,
            task_id=task.id,
            project_id=project_id,
            before={
                "project_id": str(project_id),
                "status": task.status,
                "item_count": count,
                "task_name": task.name,
                "inspection_type": task.inspection_type,
                "system": {"name": task.system_name, "code": task.system_code},
                "zone_id": str(task.zone_id) if task.zone_id else None,
                "assignee_id": str(task.assignee_id)
                if task.assignee_id
                else None,
                "started_by": str(task.started_by)
                if task.started_by
                else None,
                "batch_id": str(task.batch_id) if task.batch_id else None,
                "creation_group_id": str(group_id),
                "via": "undo_batch",
            },
            after=None,
        )
        session.delete(task)
    if request is not None:
        request.undone_at = utc_now()
    session.flush()
