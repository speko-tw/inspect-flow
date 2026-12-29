"""RPT-R01～R03、R11～R12：查核來源、勾選與預覽過期判定。"""

from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.db.clock import utc_now
from app.models import (
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionBatch,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectZone,
    Report,
    ReportSelection,
    ReportSnapshot,
    ReportTemplateVersion,
    ResultMeasurement,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
)
from app.services.report_docx_values import TEXT_PATHS
from app.services.report_numbering import has_control_text
from app.services.report_print_sources import (
    company_hash_values,
    company_hash_values_many,
    defect_values,
    sheet_values,
)
from app.services.report_selection_issues import (
    BACK_TO_SELECT,
    SelectionIssue,
    find_selection_issues,
)
from app.services.report_selection_resolve import (
    Resolution,
    SourceLookup,
    persist_remap,
    resolve_selections,
    seen_content,
)
from app.services.report_selection_review import (
    ContentKey,
    SelectionReview,
    review_selection,
)
from app.services.report_snapshot_format import is_current_format
from app.services.report_state import edit_form

ITEM = "inspection_item"
POINT = "inspection_point"
RESULT = "result"
MEASUREMENT = "measurement"
EVIDENCE = "evidence"
EVIDENCE_CAPTION = "evidence_caption"
_TYPES = {ITEM, POINT, RESULT, MEASUREMENT, EVIDENCE, EVIDENCE_CAPTION}


_READ_ONLY_TEXT_TOKENS = {
    "result",
    "results",
    "measurement",
    "measurements",
    "evidence",
    "photo",
    "photos",
}
_TEXT_OVERRIDE_PREFIXES = ("header.", "form.", "cover.", "application.")
# 可編輯鍵＝區段前綴＋樣板欄位目錄中的文字路徑（與 DOCX 取值同源）。
EDITABLE_TEXT_KEYS = frozenset(
    f"{prefix}{path}"
    for prefix in _TEXT_OVERRIDE_PREFIXES
    for path in TEXT_PATHS
)
# 每次儲存都會全文寫入稽核與快照，必須有上限。鍵數另設上限，
# 避免目錄日後擴充時悄悄放寬。
MAX_TEXT_OVERRIDE_KEYS = 100
MAX_TEXT_OVERRIDE_VALUE_LENGTH = 2000


def is_read_only_text_path(path: str) -> bool:
    """辨識文字覆寫鍵中的查核來源值路徑。"""
    separated = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", path)
    tokens = re.findall(r"[A-Za-z]+", separated.casefold())
    chinese_tokens = (
        "查核結果",
        "查驗結果",
        "結果",
        "實測值",
        "實際情形",
        "照片",
    )
    return any(token in _READ_ONLY_TEXT_TOKENS for token in tokens) or any(
        token in path.casefold() for token in chinese_tokens
    )


def _valid_date(text: str) -> bool:
    try:
        return date.fromisoformat(text).isoformat() == text
    except ValueError:
        return False


def validate_report_text_overrides(value: object) -> dict[str, str]:
    """RPT-AC05：確認鍵在可編輯欄位目錄內，值是有長度上限的字串。"""
    if isinstance(value, dict) and len(value) > MAX_TEXT_OVERRIDE_KEYS:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=[f"文字覆寫欄位最多 {MAX_TEXT_OVERRIDE_KEYS} 個。"],
        )
    if not isinstance(value, dict) or any(
        not isinstance(key, str) or not isinstance(text, str)
        for key, text in value.items()
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["報告文字覆寫只接受字串值。"],
        )
    if any(is_read_only_text_path(key) for key in value):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["查核結果、實測值與照片不可透過報告文字欄位修改。"],
        )
    if any(key not in EDITABLE_TEXT_KEYS for key in value):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=[
                "文字覆寫欄位須是報告可編輯的欄位"
                "（header、form、cover 或 application 區段）。"
            ],
        )
    if any(
        has_control_text(text, allow_whitespace=True)
        for text in value.values()
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["文字欄位不能含控制字元。"],
        )
    for key, text in value.items():
        if key.endswith(".report.date") and text and not _valid_date(text):
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                422,
                details=["報告日期須是有效的日期（YYYY-MM-DD）。"],
            )
    if any(
        len(text) > MAX_TEXT_OVERRIDE_VALUE_LENGTH for text in value.values()
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=[
                f"文字覆寫的每個值最多 {MAX_TEXT_OVERRIDE_VALUE_LENGTH} 字。"
            ],
        )
    return dict(value)


def keep_valid_text_overrides(
    existing: dict[str, str] | None,
) -> dict[str, str]:
    """合併前丟棄既有資料中不合現行規則的鍵或值。

    為什麼：規則收緊前存下的舊資料可能含目錄外的鍵或過長的值；合併後
    整包再驗證時，這些舊內容會讓報告永遠 422、無法儲存也無法清除。
    """
    return {
        key: text
        for key, text in (existing or {}).items()
        if key in EDITABLE_TEXT_KEYS
        and not is_read_only_text_path(key)
        and isinstance(text, str)
        and len(text) <= MAX_TEXT_OVERRIDE_VALUE_LENGTH
    }


@dataclass(frozen=True)
class SourceTree:
    """單次查詢整理的來源樹，供列出、驗證及 View Model 共用。"""

    items: list[dict]
    nodes: dict[tuple[str, UUID], tuple[str, UUID | None]]
    revision_hash: str
    project_source: dict | None = None
    revision_sources: list[dict] | None = None
    lookup: SourceLookup | None = None
    resolution: Resolution | None = None
    issues: tuple[SelectionIssue, ...] = ()
    review: SelectionReview = SelectionReview()


def _stable_hash(value: object) -> str:
    encoded = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _report(db: Session, report_id: UUID) -> Report:
    report = db.get(Report, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return report


def load_source_tree(
    db: Session,
    project_id: UUID,
    *,
    report_id: UUID | None = None,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    zone_id: UUID | None = None,
    work_item_id: UUID | None = None,
    inspection_type: str | None = None,
    system_name: str | None = None,
    checklist_id: UUID | None = None,
    batch_id: UUID | None = None,
    inspection_date_from: date | None = None,
    inspection_date_to: date | None = None,
    task_ids: set[UUID] | None = None,
) -> SourceTree:
    """RPT-R01：回傳同專案查驗單及不可選原因，查詢數固定。"""
    filters = [
        TaskInspectionItem.project_id == project_id,
        InspectionTask.status != "DRAFT",
    ]
    if completed_from is not None:
        filters.append(InspectionTask.completed_at >= completed_from)
    if completed_to is not None:
        filters.append(InspectionTask.completed_at <= completed_to)
    if zone_id is not None:
        filters.append(InspectionTask.zone_id == zone_id)
    if work_item_id is not None or checklist_id is not None:
        filters.append(
            TaskInspectionItem.project_inspection_item_id
            == (checklist_id or work_item_id)
        )
    if inspection_type is not None:
        filters.append(InspectionTask.inspection_type == inspection_type)
    if system_name is not None:
        filters.append(InspectionTask.system_name == system_name)
    if batch_id is not None:
        filters.append(InspectionTask.batch_id == batch_id)
    if inspection_date_from is not None:
        filters.append(InspectionTask.inspection_date >= inspection_date_from)
    if inspection_date_to is not None:
        filters.append(InspectionTask.inspection_date <= inspection_date_to)
    if task_ids is not None:
        filters.append(InspectionTask.id.in_(task_ids))
    rows = db.execute(
        select(
            TaskInspectionItem,
            InspectionTask,
            ProjectInspectionItem,
            TaskRequirementSnapshot,
            ProjectZone.name,
            ProjectZone.floor,
            InspectionBatch.name,
        )
        .join(InspectionTask, InspectionTask.id == TaskInspectionItem.task_id)
        .join(
            ProjectInspectionItem,
            ProjectInspectionItem.id
            == TaskInspectionItem.project_inspection_item_id,
        )
        .join(
            TaskRequirementSnapshot,
            (
                TaskRequirementSnapshot.task_inspection_item_id
                == TaskInspectionItem.id
            )
            & TaskRequirementSnapshot.is_current.is_(True),
        )
        .outerjoin(ProjectZone, ProjectZone.id == InspectionTask.zone_id)
        .outerjoin(
            InspectionBatch, InspectionBatch.id == InspectionTask.batch_id
        )
        .where(*filters)
        .order_by(
            InspectionTask.completed_at,
            TaskInspectionItem.created_at,
            TaskInspectionItem.id,
        )
    ).all()
    item_ids = [item.id for item, *_ in rows]
    snapshots = [row[3] for row in rows]
    snapshot_by_item = {
        snapshot.task_inspection_item_id: snapshot for snapshot in snapshots
    }
    snapshot_ids = [snapshot.id for snapshot in snapshots]
    points = (
        db.scalars(
            select(TaskSnapshotPoint)
            .where(TaskSnapshotPoint.snapshot_id.in_(snapshot_ids))
            .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
        ).all()
        if snapshot_ids
        else []
    )
    point_ids = [point.source_point_id for point in points]
    results = (
        db.scalars(
            select(InspectionResult)
            .where(
                InspectionResult.project_id == project_id,
                InspectionResult.source_point_id.in_(point_ids),
                InspectionResult.voided_at.is_(None),
            )
            .order_by(InspectionResult.source_point_id, InspectionResult.id)
        ).all()
        if point_ids
        else []
    )
    result_ids = [result.id for result in results]
    defects = defect_values(db, result_ids)
    measurements = (
        db.scalars(
            select(ResultMeasurement)
            .where(ResultMeasurement.result_id.in_(result_ids))
            .order_by(ResultMeasurement.result_id, ResultMeasurement.id)
        ).all()
        if result_ids
        else []
    )
    fields = (
        db.scalars(
            select(TaskSnapshotMeasurementField)
            .where(
                TaskSnapshotMeasurementField.point_id.in_(
                    [point.id for point in points]
                )
            )
            .order_by(
                TaskSnapshotMeasurementField.point_id,
                TaskSnapshotMeasurementField.sort_order,
                TaskSnapshotMeasurementField.id,
            )
        ).all()
        if points
        else []
    )
    text_standards = (
        db.scalars(
            select(TaskSnapshotTextStandard).where(
                TaskSnapshotTextStandard.point_id.in_(
                    [point.id for point in points]
                )
            )
        ).all()
        if points
        else []
    )
    numeric_standards = (
        db.scalars(
            select(TaskSnapshotNumericStandard).where(
                TaskSnapshotNumericStandard.point_id.in_(
                    [point.id for point in points]
                )
            )
        ).all()
        if points
        else []
    )
    evidence = (
        db.scalars(
            select(Evidence)
            .where(
                Evidence.project_id == project_id,
                Evidence.result_id.is_(None),
                Evidence.task_inspection_item_id.in_(item_ids),
                Evidence.deleted_at.is_(None),
                Evidence.voided_at.is_(None),
            )
            .order_by(Evidence.created_at, Evidence.id)
        ).all()
        if item_ids
        else []
    )
    evidence_ids = [photo.id for photo in evidence]
    variants = (
        db.scalars(
            select(EvidenceVariant).where(
                EvidenceVariant.evidence_id.in_(evidence_ids),
                EvidenceVariant.variant_type == "OFFICE",
            )
        ).all()
        if evidence_ids
        else []
    )
    links = (
        db.scalars(
            select(EvidencePointLink)
            .where(
                EvidencePointLink.evidence_id.in_(evidence_ids),
                EvidencePointLink.voided_at.is_(None),
            )
            .order_by(EvidencePointLink.evidence_id, EvidencePointLink.id)
        ).all()
        if evidence_ids
        else []
    )
    result_by_item_point = {
        (result.task_inspection_item_id, result.source_point_id): result
        for result in results
    }
    measurements_by_result: dict[UUID, list[dict]] = defaultdict(list)
    for measurement in measurements:
        measurements_by_result[measurement.result_id].append(
            {
                "id": str(measurement.id),
                "field_id": str(measurement.source_field_id),
                "value": measurement.value,
                "unit": measurement.unit,
            }
        )
    fields_by_point: dict[UUID, list[dict]] = defaultdict(list)
    for field in fields:
        fields_by_point[field.point_id].append(
            {
                "id": str(field.source_field_id),
                "name": field.name,
                "field_type": field.field_type,
                "unit": field.unit,
                "value_format": field.value_format,
                "time_role": field.time_role,
            }
        )
    text_standard_by_point = {
        standard.point_id: standard.text for standard in text_standards
    }
    numeric_standard_by_point = {
        standard.point_id: {
            "value": standard.value,
            "condition": standard.condition,
            "unit": standard.unit,
            "tolerance": standard.tolerance,
            "range_form": standard.range_form,
            "lower_bound": standard.lower_bound,
            "upper_bound": standard.upper_bound,
            "measurement_field_id": str(standard.source_measurement_field_id),
            "measurement_field_type": standard.measurement_field_type,
            "measurement_field_unit": standard.measurement_field_unit,
        }
        for standard in numeric_standards
    }
    variants_by_evidence = {
        variant.evidence_id: variant for variant in variants
    }
    links_by_evidence: dict[UUID, list[UUID]] = defaultdict(list)
    for link in links:
        links_by_evidence[link.evidence_id].append(link.source_point_id)
    points_by_snapshot: dict[UUID, list[TaskSnapshotPoint]] = defaultdict(list)
    for point in points:
        points_by_snapshot[point.snapshot_id].append(point)
    current_point_keys = {
        (snapshot.task_inspection_item_id, point.source_point_id)
        for snapshot in snapshots
        for point in points_by_snapshot[snapshot.id]
    }
    # RPT-R41：孤立或失效的項次照片不進可選來源，也不影響來源雜湊。
    evidence = [
        photo
        for photo in evidence
        if photo.is_overview
        or any(
            (photo.task_inspection_item_id, source_point_id)
            in current_point_keys
            for source_point_id in links_by_evidence[photo.id]
        )
    ]
    evidence_ids = [photo.id for photo in evidence]
    evidence_by_item: dict[UUID, list[Evidence]] = defaultdict(list)
    for photo in evidence:
        evidence_by_item[photo.task_inspection_item_id].append(photo)

    selection_rows: list[ReportSelection] = []
    if report_id is not None:
        selection_rows = list(
            db.scalars(
                select(ReportSelection).where(
                    ReportSelection.report_id == report_id
                )
            ).all()
        )
    item_by_snapshot = {
        snapshot.id: item_id for item_id, snapshot in snapshot_by_item.items()
    }
    point_by_key = {
        (item_by_snapshot[point.snapshot_id], point.source_point_id): point.id
        for point in points
    }
    result_by_key = {
        key: result.id
        for key, result in result_by_item_point.items()
        if key in point_by_key
    }
    current_result_ids = frozenset(result_by_key.values())
    lookup = SourceLookup(
        item_ids=frozenset(item_ids),
        point_ids=frozenset(point_by_key.values()),
        result_ids=current_result_ids,
        measurement_ids=frozenset(
            measurement.id
            for measurement in measurements
            if measurement.result_id in current_result_ids
        ),
        evidence_ids=frozenset(evidence_ids),
        point_by_key=point_by_key,
        result_by_key=result_by_key,
        measurement_by_key={
            (measurement.result_id, measurement.source_field_id): (
                measurement.id
            )
            for measurement in measurements
        },
    )
    resolution = (
        resolve_selections(
            db, {report_id: selection_rows}, lookup, use_snapshot=True
        )[report_id]
        if report_id is not None
        else Resolution()
    )
    selected = resolution.selected
    nodes: dict[tuple[str, UUID], tuple[str, UUID | None]] = {}
    serialized_items = []
    revision_sources = []
    for (
        item,
        task,
        project_item,
        _snapshot,
        zone_name,
        zone_floor,
        batch_name,
    ) in rows:
        snapshot = snapshot_by_item[item.id]
        eligible = (
            task.status == "COMPLETED"
            and item.item_status == "COMPLETED"
            and task.cancelled_at is None
        )
        reason = (
            None
            if eligible
            else (
                "VOIDED" if task.cancelled_at is not None else "NOT_COMPLETED"
            )
        )
        nodes[(ITEM, item.id)] = ("", None)
        item_points = []
        for point in points_by_snapshot[snapshot.id]:
            nodes[(POINT, point.id)] = (ITEM, item.id)
            result = result_by_item_point.get(
                (snapshot.task_inspection_item_id, point.source_point_id)
            )
            point_data = {
                "id": str(point.id),
                "source_point_id": str(point.source_point_id),
                "sequence": point.sequence,
                "title": point.title,
                "instruction": point.instruction,
                "selected": selected.get((POINT, point.id), False),
                "text_standard": text_standard_by_point.get(point.id),
                "numeric_standard": numeric_standard_by_point.get(point.id),
                "measurement_fields": fields_by_point[point.id],
                "result": None,
                "defects": [],
                "photos": [],
            }
            if result is not None:
                nodes[(RESULT, result.id)] = (POINT, point.id)
                result_data = {
                    "id": str(result.id),
                    "outcome": result.outcome,
                    "severity": result.severity,
                    "comment": result.comment,
                    "na_reason": result.na_reason,
                    "na_kind": result.na_kind,
                    "measurements": measurements_by_result[result.id],
                    "selected": selected.get((RESULT, result.id), False),
                }
                for measurement in measurements_by_result[result.id]:
                    measurement_id = UUID(measurement["id"])
                    nodes[(MEASUREMENT, measurement_id)] = (RESULT, result.id)
                    measurement["selected"] = selected.get(
                        (MEASUREMENT, measurement_id), False
                    )
                point_data["result"] = result_data
                if result.outcome == "FAIL":
                    point_data["defects"] = defects.get(result.id, [])
            item_points.append(point_data)
        item_photos = []
        for photo in evidence_by_item[item.id]:
            nodes[(EVIDENCE, photo.id)] = (ITEM, item.id)
            nodes[(EVIDENCE_CAPTION, photo.id)] = (EVIDENCE, photo.id)
            variant = variants_by_evidence.get(photo.id)
            linked_point_ids = [
                str(point.id)
                for point in points_by_snapshot[snapshot.id]
                if point.source_point_id in links_by_evidence[photo.id]
            ]
            photo_data = {
                "id": str(photo.id),
                "is_overview": photo.is_overview,
                "caption": photo.caption,
                "point_ids": linked_point_ids,
                "office_sha256": variant.sha256 if variant else None,
                "office_storage_key": (
                    str(variant.storage_key) if variant else None
                ),
                "selected": selected.get((EVIDENCE, photo.id), False),
                "caption_selected": selected.get(
                    (EVIDENCE_CAPTION, photo.id), False
                ),
            }
            item_photos.append(photo_data)
        item_data = {
            "id": str(item.id),
            "task_id": str(task.id),
            "task_name": task.name,
            "sheet": sheet_values(task, snapshot.title, zone_name, zone_floor),
            "plan_id": None,
            "plan_name": None,
            "zone_id": str(task.zone_id) if task.zone_id else None,
            "zone_name": zone_name,
            "zone_floor": zone_floor,
            "inspection_type": task.inspection_type,
            "system_name": task.system_name,
            "system_code": task.system_code,
            "batch_id": str(task.batch_id) if task.batch_id else None,
            "batch_name": batch_name,
            "inspection_date": (
                task.inspection_date.isoformat()
                if task.inspection_date
                else None
            ),
            "location_text": task.location_text,
            "project_item_id": str(project_item.id),
            "title": snapshot.title,
            "inspection_level": task.inspection_level,
            "completed_at": (
                task.completed_at.isoformat() if task.completed_at else None
            ),
            "eligible": eligible,
            "ineligible_reason": reason,
            "selected": selected.get((ITEM, item.id), False),
            "points": item_points,
            "photos": item_photos,
        }
        serialized_items.append(item_data)
        revision_sources.append(
            {
                "item": str(item.id),
                "task_status": task.status,
                "task_name": task.name,
                "sheet": item_data["sheet"],
                "task_location_text": task.location_text,
                "zone_name": zone_name,
                "zone_floor": zone_floor,
                "inspection_type": task.inspection_type,
                "inspection_date": (
                    task.inspection_date.isoformat()
                    if task.inspection_date
                    else None
                ),
                "completed_at": (
                    task.completed_at.isoformat()
                    if task.completed_at
                    else None
                ),
                "item_status": item.item_status,
                "snapshot_revision": snapshot.revision,
                "points": [
                    {
                        "id": point["id"],
                        "title": point["title"],
                        "instruction": point["instruction"],
                        "text_standard": point["text_standard"],
                        "numeric_standard": point["numeric_standard"],
                        "measurement_fields": point["measurement_fields"],
                        "result": point["result"],
                        "defects": point["defects"],
                    }
                    for point in item_points
                ],
                "photos": [
                    {
                        "id": photo["id"],
                        "overview": photo["is_overview"],
                        "caption": photo["caption"],
                        "point_ids": photo["point_ids"],
                        "office_sha256": photo["office_sha256"],
                    }
                    for photo in item_photos
                ],
            }
        )
    project = db.get(Project, project_id)
    project_source = (
        {
            "project_code": project.project_code,
            "name": project.name,
            "client_name": project.client_name,
            "site_location": project.site_location,
        }
        if project is not None
        else None
    )
    baseline = max((row.created_at for row in selection_rows), default=None)
    content_keys: dict[UUID, ContentKey] = {}
    if report_id is not None:
        for (item_id, source_id), point_id in point_by_key.items():
            content_keys[point_id] = (POINT, item_id, source_id, None)
        for (item_id, source_id), result_id in result_by_key.items():
            content_keys[result_id] = (RESULT, item_id, source_id, None)
        result_key = {value: key for key, value in result_by_key.items()}
        for measurement in measurements:
            owner = result_key.get(measurement.result_id)
            if owner is not None:
                content_keys[measurement.id] = (
                    MEASUREMENT,
                    owner[0],
                    owner[1],
                    measurement.source_field_id,
                )
    review = SelectionReview()
    issues: tuple[SelectionIssue, ...] = ()
    if report_id is not None:
        review = review_selection(
            items=serialized_items,
            resolution=resolution,
            baseline=baseline,
            created={
                **{point.id: point.created_at for point in points},
                **{result.id: result.created_at for result in results},
                **{m.id: m.created_at for m in measurements},
                **{photo.id: photo.created_at for photo in evidence},
            },
            keys=content_keys,
            seen=seen_content(db, item_ids, baseline),
        )
        issues = tuple(
            find_selection_issues(
                items=serialized_items, resolution=resolution, review=review
            )
        )
    return SourceTree(
        serialized_items,
        nodes,
        scoped_revision_hash(
            project_source,
            revision_sources,
            resolution,
            numbering_payload(db, report_id),
            company_hash_values(db, project_id, report_id)
            if report_id
            else None,
        ),
        project_source,
        revision_sources,
        lookup,
        resolution,
        issues,
        review,
    )


def numbering_payload(db: Session, report_id: UUID | None) -> dict | None:
    """只把本份已推導編號加入來源雜湊，無關系列不影響預覽。"""
    report = db.get(Report, report_id) if report_id else None
    return (
        {"letter_index": report.letter_index, "send_no": report.send_no}
        if report
        else None
    )


def scoped_revision_hash(
    project_source: dict | None,
    revision_sources: Sequence[dict],
    resolution: Resolution,
    numbering: dict | None = None,
    company_roles: list[dict] | None = None,
) -> str:
    """RPT-R12：來源修訂雜湊只涵蓋本報告勾選的內容與專案表頭。

    為什麼：以前雜湊涵蓋整個專案，無關任務上傳一張照片就讓所有報告
    過期（#1145）。現在只算已勾選的項目、項次、結果、量測，以及這些
    項目底下的全部照片（新增照片要提示使用者決定是否收錄）。單份與
    批次共用同一個函式，兩邊的值才會一致。
    """
    selected = resolution.selected
    sources = []
    for source in revision_sources:
        if not selected.get((ITEM, UUID(source["item"])), False):
            continue
        points = []
        for point in source["points"]:
            if not selected.get((POINT, UUID(point["id"])), False):
                continue
            result = point["result"]
            points.append(
                {
                    **point,
                    "defects": point.get("defects", [])
                    if result
                    and selected.get((RESULT, UUID(result["id"])), False)
                    else [],
                    "result": (
                        {
                            **result,
                            "selected": selected.get(
                                (RESULT, UUID(result["id"])), False
                            ),
                            "measurements": [
                                {
                                    **measurement,
                                    "selected": selected.get(
                                        (MEASUREMENT, UUID(measurement["id"])),
                                        False,
                                    ),
                                }
                                for measurement in result["measurements"]
                            ],
                        }
                        if result is not None
                        else None
                    ),
                }
            )
        sources.append({**source, "points": points})
    return _stable_hash(
        {
            "project": project_source,
            "sources": sources,
            "selection": resolution.hash_rows,
            "numbering": numbering,
            "company_roles": company_roles,
        }
    )


def current_source_revision_hashes(
    db: Session,
    project_id: UUID,
    report_ids: list[UUID],
    *,
    numbering_overrides: dict[UUID, dict] | None = None,
) -> dict[UUID, str]:
    """RPT-R12：批次載入來源並保留各報告獨立選取語意。"""
    if not report_ids:
        return {}
    reports = list(db.scalars(select(Report).where(Report.id.in_(report_ids))))
    tree = load_source_tree(db, project_id)
    rows = db.scalars(
        select(ReportSelection)
        .where(ReportSelection.report_id.in_(report_ids))
        .order_by(
            ReportSelection.report_id,
            ReportSelection.selection_type,
            ReportSelection.id,
        )
    ).all()
    rows_by_report: dict[UUID, list[ReportSelection]] = defaultdict(list)
    for row in rows:
        rows_by_report[row.report_id].append(row)
    revision_sources = tree.revision_sources or []
    assert tree.lookup is not None
    # 與單份載入共用對回規則，雜湊才會一致；列表不讀快照，查詢數固定。
    resolutions = resolve_selections(
        db,
        {report_id: rows_by_report[report_id] for report_id in report_ids},
        tree.lookup,
        use_snapshot=False,
    )
    numbering = {
        row.id: {"letter_index": row.letter_index, "send_no": row.send_no}
        for row in reports
    }
    company_roles = company_hash_values_many(db, project_id, report_ids)
    return {
        report_id: scoped_revision_hash(
            tree.project_source,
            revision_sources,
            resolutions[report_id],
            (numbering_overrides or {}).get(report_id, numbering[report_id]),
            company_roles[report_id],
        )
        for report_id in report_ids
    }


def list_report_sources(
    db: Session,
    report_id: UUID,
    *,
    completed_from: datetime | None = None,
    completed_to: datetime | None = None,
    zone_id: UUID | None = None,
    work_item_id: UUID | None = None,
) -> dict:
    """RPT-AC01：列出同專案來源與每層目前勾選狀態。"""
    report = _report(db, report_id)
    tree = load_source_tree(
        db,
        report.project_id,
        report_id=report.id,
        completed_from=completed_from,
        completed_to=completed_to,
        zone_id=zone_id,
        work_item_id=work_item_id,
    )
    return {"items": tree.items, "source_revision_hash": tree.revision_hash}


def lock_selection_sources(
    db: Session, project_id: UUID, selections: list[dict]
) -> None:
    """RPT-R42：修改收錄前鎖來源，避免作廢單與新增收錄交錯提交。"""
    from app.services.lock_rows import lock_rows

    item_ids = set()
    for entry in selections:
        if entry.get("selection_type") != ITEM or not entry.get("selected"):
            continue
        try:
            item_ids.add(UUID(str(entry.get("source_record_id"))))
        except (ValueError, TypeError):
            # 完整欄位驗證仍由保存入口回覆，不讓 malformed UUID 變成 500。
            continue
    rows = list(
        db.scalars(
            select(TaskInspectionItem).where(
                TaskInspectionItem.project_id == project_id,
                TaskInspectionItem.id.in_(item_ids),
            )
        )
    )
    lock_rows(
        db,
        ProjectInspectionItem,
        {row.project_inspection_item_id for row in rows},
        shared=True,
    )
    tasks = lock_rows(
        db, InspectionTask, {row.task_id for row in rows}, shared=True
    )
    lock_rows(
        db,
        ProjectZone,
        {task.zone_id for task in tasks if task.zone_id is not None},
        shared=True,
    )


def save_report_selections(
    db: Session,
    report_id: UUID,
    actor_id: UUID,
    selections: list[dict],
) -> dict:
    """RPT-AC02～R05：驗證三層來源後整批保存，不寫回查核資料。"""
    report = _report(db, report_id)
    if report.status == "GENERATING":
        raise APIError(
            ErrorCode.REPORT_GENERATING,
            409,
            details=["報告正在產生中，請等產生完成後再修改挑選範圍。"],
        )
    if report.status not in {"DRAFT", "PENDING_ISSUE"}:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            409,
            details=["這份報告目前的狀態不能修改挑選範圍。"],
        )
    lock_selection_sources(db, report.project_id, selections)
    tree = load_source_tree(db, report.project_id)
    normalized = []
    seen: set[tuple[str, UUID]] = set()
    for order, raw in enumerate(selections):
        try:
            kind = str(raw["selection_type"])
            identifier = UUID(str(raw["source_record_id"]))
            selected = bool(raw["selected"])
        except (KeyError, TypeError, ValueError) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        key = (kind, identifier)
        if kind not in _TYPES or key not in tree.nodes or key in seen:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        seen.add(key)
        normalized.append((order, kind, identifier, selected, key))
    selected_by_key = {key: selected for _, _, _, selected, key in normalized}
    if not any(
        selected and kind == ITEM for _, kind, _, selected, _ in normalized
    ):
        # RPT-R03：沒有任何查核項目的報告沒有意義，也不能清空後再產生。
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["至少要選取一張檢查表。"],
        )
    selected_levels = set()
    for _, kind, identifier, selected, key in normalized:
        parent_kind, parent_id = tree.nodes[key]
        if (
            parent_id is not None
            and selected
            and not selected_by_key.get((parent_kind, parent_id), False)
        ):
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        root_key = key
        while tree.nodes[root_key][0] != "":
            ancestor_kind, ancestor_id = tree.nodes[root_key]
            if ancestor_id is None:
                raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
            root_key = (ancestor_kind, ancestor_id)
        if selected:
            item_node = next(
                value
                for value in tree.items
                if value["id"] == str(root_key[1])
            )
            selected_levels.add(item_node["inspection_level"])
        if selected and kind == ITEM:
            item = next(
                value for value in tree.items if value["id"] == str(identifier)
            )
            if not item["eligible"]:
                raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        if selected and kind == EVIDENCE:
            item_data = next(
                value
                for value in tree.items
                if value["id"] == str(root_key[1])
            )
            photo = next(
                value
                for value in item_data["photos"]
                if value["id"] == str(identifier)
            )
            if not photo["is_overview"] and not any(
                selected_by_key.get((POINT, UUID(point_id)), False)
                for point_id in photo["point_ids"]
            ):
                raise APIError(
                    ErrorCode.REQUEST_VALIDATION_FAILED,
                    422,
                    details=["請先勾選照片所屬的檢查項目。"],
                )
    if len(selected_levels) > 1:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["不同檢查層級不可混合，請另建報告。"],
        )
    rows = [
        ReportSelection(
            report_id=report.id,
            source_record_id=identifier,
            selection_type=kind,
            selected=selected,
            display_order=order,
            created_by=actor_id,
            updated_by=actor_id,
        )
        for order, kind, identifier, selected, _key in normalized
    ]
    db.query(ReportSelection).filter(
        ReportSelection.report_id == report.id
    ).delete(synchronize_session=False)
    db.add_all(rows)
    edit_form(report)
    report.updated_by = actor_id
    report.updated_at = utc_now()
    db.flush()
    return {"form_revision": report.form_revision}


def save_report_text_overrides(
    db: Session,
    report_id: UUID,
    actor_id: UUID,
    *,
    name_override: str | None,
    text_overrides: dict[str, str],
) -> dict:
    """RPT-AC05：只更新本報告的文字欄，不寫回查核來源。"""
    report = _report(db, report_id)
    if report.status == "GENERATING":
        raise APIError(
            ErrorCode.REPORT_GENERATING,
            409,
            details=["報告正在產生中，請等產生完成後再修改表單。"],
        )
    if report.status not in {"DRAFT", "PENDING_ISSUE"}:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            409,
            details=["目前狀態不可修改報告表單。"],
        )
    if name_override is not None and (
        not isinstance(name_override, str) or len(name_override) > 200
    ):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            details=["報告名稱只能是 200 字以內的文字。"],
        )
    validated_text = validate_report_text_overrides(text_overrides)
    report.name_override = name_override
    report.text_overrides_json = validated_text
    edit_form(report)
    report.updated_by = actor_id
    report.updated_at = utc_now()
    db.flush()
    return {"form_revision": report.form_revision}


@dataclass(frozen=True)
class ReportSelectionState:
    """報告勾選對回目前有效來源後的結果，重產與日後出新版共用。"""

    # 已對回目前 id 的勾選，格式與 save_report_selections 的輸入相同。
    selections: list[dict]
    # 對不回來或需要使用者決定的項目；blocking 的不得產製。
    issues: tuple[SelectionIssue, ...]
    resolution: Resolution

    @property
    def blocking(self) -> list[SelectionIssue]:
        """會擋下產製的落差。"""
        return [issue for issue in self.issues if issue.blocking]


def resolve_report_selection(
    db: Session, report: Report
) -> ReportSelectionState:
    """RPT-R12：把報告已存的勾選對回目前有效的查核來源（單一共用入口）。

    只讀取，不改寫任何列；作廢或刪除的照片、被更正取代的結果與量測，
    能用自然鍵對回的就對回，對不回的列入 ``issues``。
    """
    tree = load_source_tree(db, report.project_id, report_id=report.id)
    assert tree.resolution is not None
    return ReportSelectionState(
        selections=[
            {
                "selection_type": kind,
                "source_record_id": identifier,
                "selected": selected,
            }
            for (
                kind,
                identifier,
            ), selected in tree.resolution.selected.items()
        ],
        issues=tree.issues,
        resolution=tree.resolution,
    )


def blocking_error(state: ReportSelectionState) -> APIError | None:
    """有擋下產製的落差時回傳 409 錯誤（含項目名稱），否則 None。"""
    if not state.blocking:
        return None
    return APIError(
        ErrorCode.REPORT_SELECTION_OUTDATED,
        409,
        details=[issue.message for issue in state.blocking] + [BACK_TO_SELECT],
    )


def ensure_selection_ready(db: Session, report: Report) -> None:
    """產製前的最後一道防線：擋下對不回來源的勾選，對得回的原地改寫。

    不 commit；呼叫端持有報告列鎖。擋下時不做任何改寫。
    """
    state = resolve_report_selection(db, report)
    error = blocking_error(state)
    if error is not None:
        raise error
    persist_remap(db, state.resolution)


@dataclass(frozen=True)
class TemplateReplacement:
    """報告原本用的樣板版本已移除，改接同一份樣板的使用中版本。"""

    old_version: int
    new_version: int
    has_preview: bool


@dataclass(frozen=True)
class StaleInfo:
    """預覽過期的來源：表單或查核資料改過、樣板版本被移除，或系統更新了
    快照格式。"""

    form_changed: bool
    data_changed: bool
    template_replaced: TemplateReplacement | None = None
    # #1270：格式不同時雜湊無法比較，不能推論資料有沒有改過。
    system_updated: bool = False
    numbering_changed: bool = False


def _template_replacements(
    db: Session, reports: Sequence[Report]
) -> dict[UUID, TemplateReplacement]:
    """移除版本時記在報告上的舊版次；沒有換版的一般情況不多查資料庫。"""
    replaced = [
        (report, old_version)
        for report in reports
        if (old_version := report.replaced_template_version) is not None
        and report.status in {"DRAFT", "PENDING_ISSUE"}
    ]
    if not replaced:
        return {}
    versions = {
        row.id: row.version
        for row in db.execute(
            select(
                ReportTemplateVersion.id, ReportTemplateVersion.version
            ).where(
                ReportTemplateVersion.id.in_(
                    {report.template_version_id for report, _ in replaced}
                )
            )
        )
    }
    return {
        report.id: TemplateReplacement(
            old_version=old_version,
            new_version=versions[report.template_version_id],
            has_preview=report.snapshot_id is not None,
        )
        for report, old_version in replaced
    }


def detect_stale_previews(
    db: Session, reports: Sequence[Report]
) -> dict[UUID, StaleInfo]:
    """RPT-AC12：批次判定多份報告的來源與選取是否已過期。

    回傳每份有快照的草稿或待核發報告的過期原因，供列表說明
    「表單改過」、「查核資料改過」或「系統已更新」；查詢數與報告數無關。
    還沒產生過預覽的草稿只在樣板版本被移除時才有說明。
    """
    replacements = _template_replacements(db, reports)
    info = {
        report_id: StaleInfo(False, False, change)
        for report_id, change in replacements.items()
    }
    candidates = [
        report
        for report in reports
        if report.status in {"DRAFT", "PENDING_ISSUE"}
        and report.snapshot_id is not None
    ]
    if not candidates:
        return info
    snapshot_ids = [report.snapshot_id for report in candidates]
    snapshots = db.scalars(
        select(ReportSnapshot).where(ReportSnapshot.id.in_(snapshot_ids))
    ).all()
    snapshots_by_id = {snapshot.id: snapshot for snapshot in snapshots}
    # RPT-R31：用快照的編號比較查核資料，才不會把編號變動說成資料改動。
    frozen_numbering = {}
    numbering_changed = set()
    for report in candidates:
        assert report.snapshot_id is not None
        snapshot = snapshots_by_id.get(report.snapshot_id)
        if snapshot is None or not is_current_format(
            snapshot.data_snapshot_json
        ):
            continue
        saved = snapshot.data_snapshot_json.get("report", {})
        if "letter_index" not in saved or "send_no" not in saved:
            continue
        frozen = {key: saved[key] for key in ("letter_index", "send_no")}
        frozen_numbering[report.id] = frozen
        if frozen != numbering_payload(db, report.id):
            numbering_changed.add(report.id)
    hashes = current_source_revision_hashes(
        db,
        candidates[0].project_id,
        [report.id for report in candidates],
        numbering_overrides=frozen_numbering,
    )
    now = utc_now()
    changed = False
    # 封存專案的報告全部凍結（RPT-R25）：只回報判定結果，不寫入標記。
    frozen_projects = set(
        db.scalars(
            select(Project.id).where(
                Project.id.in_({report.project_id for report in candidates}),
                Project.lifecycle_state == "ARCHIVED",
            )
        )
    )
    for report in candidates:
        assert report.snapshot_id is not None
        snapshot = snapshots_by_id.get(report.snapshot_id)
        system_updated = snapshot is not None and not is_current_format(
            snapshot.data_snapshot_json
        )
        data_changed = not system_updated and (
            snapshot is None
            or snapshot.source_revision_hash != hashes[report.id]
        )
        info[report.id] = StaleInfo(
            form_changed=snapshot is not None
            and snapshot.form_revision != report.form_revision,
            data_changed=data_changed,
            template_replaced=replacements.get(report.id),
            system_updated=system_updated,
            numbering_changed=report.id in numbering_changed,
        )
        if (
            data_changed or system_updated or report.id in numbering_changed
        ) and not (
            report.preview_stale or report.project_id in frozen_projects
        ):
            report.preview_stale = True
            report.updated_at = now
            changed = True
    if changed:
        db.flush()
    return info


def detect_stale_preview(db: Session, report_id: UUID) -> bool:
    """RPT-AC12：來源或選取改變時禁止沿用舊預覽核發。"""
    report = _report(db, report_id)
    detect_stale_previews(db, [report])
    return report.preview_stale
