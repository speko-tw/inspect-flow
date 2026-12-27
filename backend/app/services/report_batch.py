"""RPT-R41：整張展開、分組與原子批次建立報告草稿。"""

import hashlib
import json
from collections import defaultdict
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.models import (
    IdempotencyRequest,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    ReportSeries,
    ReportTemplate,
    TaskInspectionItem,
)
from app.services.lock_rows import lock_rows
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)
from app.services.report_form import form_defaults
from app.services.report_selection import SourceTree, load_source_tree
from app.services.report_source_service import (
    _open_defect_counts,
    expand_selections,
)
from app.services.report_state import (
    ReportStateError,
    _check_template,
    _lock_project,
    create_draft,
)
from app.services.report_task_references import report_refs_for_tasks


def selected_sources(
    db: Session, project_id: UUID, task_ids: list[UUID]
) -> tuple[SourceTree, list[InspectionTask]]:
    """驗證查驗單可用性及檢查層級，並取出整張來源樹。"""
    requested = list(dict.fromkeys(task_ids))
    tasks = (
        list(
            db.scalars(
                select(InspectionTask).where(
                    InspectionTask.project_id == project_id,
                    InspectionTask.id.in_(requested),
                )
            )
        )
        if requested
        else []
    )
    by_id = {task.id: task for task in tasks}
    tree = load_source_tree(db, project_id, task_ids=set(requested))
    items_by_task: dict[str, list[dict]] = defaultdict(list)
    for item in tree.items:
        items_by_task[item["task_id"]].append(item)
    unavailable = []
    for task_id in requested:
        task = by_id.get(task_id)
        if task is None:
            unavailable.append(
                {"task_id": str(task_id), "reason": "NOT_COMPLETED"}
            )
            continue
        if task.cancelled_at is not None or task.status == "CANCELLED":
            unavailable.append({"task_id": str(task_id), "reason": "VOIDED"})
        elif task.status != "COMPLETED" or not items_by_task.get(str(task_id)):
            unavailable.append(
                {"task_id": str(task_id), "reason": "NOT_COMPLETED"}
            )
        elif any(not item["eligible"] for item in items_by_task[str(task_id)]):
            unavailable.append(
                {"task_id": str(task_id), "reason": "NOT_COMPLETED"}
            )
    if unavailable:
        raise APIError(
            ErrorCode.REPORT_SHEET_NOT_AVAILABLE,
            422,
            details={"tasks": unavailable},
        )
    selected_levels = {task.inspection_level for task in tasks}
    if len(selected_levels) > 1:
        level_by_id = {task.id: task.inspection_level for task in tasks}
        first_level = level_by_id[requested[0]]
        conflicts = [
            str(task_id)
            for task_id in requested
            if level_by_id.get(task_id) != first_level
        ]
        raise APIError(
            ErrorCode.REPORT_LEVEL_MIXED,
            422,
            details={"task_ids": conflicts},
        )
    if not requested:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    return tree, [by_id[task_id] for task_id in requested]


def expansion_warnings(
    db: Session, tree: SourceTree, tasks: list[InspectionTask]
) -> list[dict]:
    """依 RPT-R41 回傳混合類型、重複收錄及未改善缺失提醒。"""
    warnings = []
    types = sorted({task.inspection_type for task in tasks})
    if len(types) > 1:
        warnings.append({"code": "mixed_types", "types": types})
    refs = report_refs_for_tasks(
        db, [task.id for task in tasks], include_unissued=True
    )
    for task in tasks:
        document_numbers = [
            reference["number"] for reference in refs.get(task.id, [])
        ]
        if document_numbers:
            warnings.append(
                {
                    "code": "already_in_report",
                    "task_id": str(task.id),
                    "document_numbers": document_numbers,
                }
            )
    defects = _open_defect_counts(db, {task.id for task in tasks})
    open_count = sum(defects.values())
    if open_count:
        warnings.append({"code": "open_defects", "count": open_count})
    return warnings


def _groups(
    tasks: list[InspectionTask], group_by: Sequence[str]
) -> list[dict]:
    """建立穩定排序的整批或（系統名稱、類型）群組。"""
    if not group_by:
        return [{"task_ids": [task.id for task in tasks]}]
    grouped: dict[tuple[str, str], list[UUID]] = defaultdict(list)
    for task in tasks:
        grouped[(task.system_name, task.inspection_type)].append(task.id)
    result = []
    for (system_name, inspection_type), task_ids in sorted(grouped.items()):
        task = next(
            row
            for row in tasks
            if row.system_name == system_name
            and row.inspection_type == inspection_type
        )
        result.append(
            {
                "system": {"name": system_name, "code": task.system_code},
                "inspection_type": inspection_type,
                "task_ids": task_ids,
            }
        )
    return result


def batch_preview(
    db: Session,
    project_id: UUID,
    task_ids: list[UUID],
    group_by: Sequence[str],
) -> tuple[SourceTree, list[InspectionTask], list[dict]]:
    """唯讀驗證並計算批次分組。"""
    tree, tasks = selected_sources(db, project_id, task_ids)
    groups = _groups(tasks, group_by)
    if len(groups) > 20:
        raise APIError(ErrorCode.REPORT_BATCH_TOO_LARGE, 422)
    return tree, tasks, groups


def lock_report_sources(
    db: Session,
    project_id: UUID,
    task_ids: list[UUID],
    version_id: UUID,
) -> tuple[SourceTree, list[InspectionTask]]:
    """建立前依共用鎖序保護整張來源，鎖後重驗以避免半張收錄。"""
    try:
        require_project_writable(db, project_id, report=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc
    tree, tasks = selected_sources(db, project_id, task_ids)
    # 全域鎖序：生命週期 → 樣板 → 檢查表 → 查驗單 → 子列 → 專案。
    try:
        _check_template(db, version_id, project_id)
    except ReportStateError as exc:
        raise APIError(ErrorCode.REPORT_TEMPLATE_UNAVAILABLE, 422) from exc
    task_id_set = {task.id for task in tasks}
    task_items = list(
        db.scalars(
            select(TaskInspectionItem).where(
                TaskInspectionItem.task_id.in_(task_id_set)
            )
        )
    )
    checklist_ids = {item.project_inspection_item_id for item in task_items}
    lock_rows(db, ProjectInspectionItem, checklist_ids)
    locked_tasks = lock_rows(db, InspectionTask, task_id_set)
    # 鎖單後若子項或所屬檢查表已改變，回滾重試；不可反向補鎖檢查表。
    expected_items = {
        (item.id, item.project_inspection_item_id) for item in task_items
    }
    current_items = set(
        db.execute(
            select(
                TaskInspectionItem.id,
                TaskInspectionItem.project_inspection_item_id,
            ).where(TaskInspectionItem.task_id.in_(task_id_set))
        ).all()
    )
    if current_items != expected_items:
        raise APIError(ErrorCode.SERVER_BUSY, 503)
    locked_task_items = lock_rows(
        db, TaskInspectionItem, (item.id for item in task_items)
    )
    if {row.id for row in locked_tasks} != task_id_set or {
        row.id for row in locked_task_items
    } != {item.id for item in task_items}:
        raise APIError(ErrorCode.SERVER_BUSY, 503)
    tree, tasks = selected_sources(db, project_id, task_ids)
    lock_rows(
        db,
        ProjectZone,
        {task.zone_id for task in tasks if task.zone_id is not None},
        shared=True,
    )
    _lock_project(db, project_id)
    return tree, tasks


def create_report_batch(
    db: Session,
    *,
    project_id: UUID,
    actor_id: UUID,
    task_ids: list[UUID],
    group_by: Sequence[str],
    template_version_id: UUID | None,
    idempotency_key: UUID,
) -> tuple[dict, bool]:
    """同一交易建立全組草稿並保存共用冪等回應。"""
    fingerprint = hashlib.sha256(
        json.dumps(
            {
                "task_ids": sorted({str(task_id) for task_id in task_ids}),
                "group_by": group_by,
                "template_version_id": (
                    str(template_version_id) if template_version_id else None
                ),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    predicate = (
        IdempotencyRequest.project_id == project_id,
        IdempotencyRequest.created_by == actor_id,
        IdempotencyRequest.purpose == "REPORT_BATCH_CREATE",
        IdempotencyRequest.idempotency_key == idempotency_key,
    )
    previous = db.scalar(select(IdempotencyRequest).where(*predicate))
    if previous is not None:
        if previous.request_fingerprint != fingerprint:
            raise APIError(ErrorCode.REPORT_IDEMPOTENCY_CONFLICT, 409)
        return previous.response, True

    try:
        require_project_writable(db, project_id, report=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc

    tree, tasks, _groups_before_locks = batch_preview(
        db, project_id, task_ids, group_by
    )
    project = db.get(Project, project_id)
    assert project is not None
    version_id = template_version_id
    if version_id is None and project.default_report_template_id is not None:
        template = db.get(ReportTemplate, project.default_report_template_id)
        version_id = (
            template.active_version_id if template is not None else None
        )
        if version_id is None:
            raise APIError(ErrorCode.REPORT_TEMPLATE_UNAVAILABLE, 422)
    if version_id is None:
        from app.services.report_generation import _demo_template
        from app.storage import LocalStorage, get_storage_settings

        storage = LocalStorage(get_storage_settings().root)
        version_id = _demo_template(db, storage, actor_id).id

    tree, tasks = lock_report_sources(db, project_id, task_ids, version_id)
    groups = _groups(tasks, group_by)
    if len(groups) > 20:
        raise APIError(ErrorCode.REPORT_BATCH_TOO_LARGE, 422)
    previous = db.scalar(select(IdempotencyRequest).where(*predicate))
    if previous is not None:
        if previous.request_fingerprint != fingerprint:
            raise APIError(ErrorCode.REPORT_IDEMPOTENCY_CONFLICT, 409)
        return previous.response, True

    replay = IdempotencyRequest(
        project_id=project_id,
        purpose="REPORT_BATCH_CREATE",
        idempotency_key=idempotency_key,
        request_fingerprint=fingerprint,
        response={},
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(replay)
    db.flush()

    selections_by_task = {
        task.id: expand_selections(tree, [task.id]) for task in tasks
    }
    output_groups = []
    for group in groups:
        group_tasks = group["task_ids"]
        selections = [
            entry
            for task_id in group_tasks
            for entry in selections_by_task[task_id]
        ]
        report = create_draft(
            db,
            project_id=project_id,
            template_version_id=version_id,
            actor_id=actor_id,
        )
        from app.services.report_selection import save_report_selections

        save_report_selections(db, report.id, actor_id, selections)
        selected_item_ids = {
            UUID(entry["source_record_id"])
            for entry in selections
            if entry["selection_type"] == "inspection_item"
        }
        defaults = form_defaults(project, tree.items, selected_item_ids)
        report.name_override = defaults.pop("name")
        report.name_default_ack = report.name_override
        report.text_overrides_json = {}
        series = db.get(ReportSeries, report.series_id)
        assert series is not None
        output_groups.append(
            {
                **group,
                "task_ids": [str(task_id) for task_id in group_tasks],
                "report_id": str(report.id),
                "document_number": series.document_number,
            }
        )
    response = {"groups": output_groups}
    replay.response = response
    replay.resource_group_id = UUID(output_groups[0]["report_id"])
    db.flush()
    return response, False
