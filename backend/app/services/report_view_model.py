"""RPT-R05：以唯一 Report View Model 作為 renderer 的輸入。"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.models import (
    Evidence,
    InspectionTask,
    Project,
    Report,
    ReportCompanyRoleMapping,
    ReportSeries,
    ReportTemplate,
    ReportTemplateVersion,
    User,
)
from app.services.report_selection import load_source_tree
from app.services.report_selection_issues import BACK_TO_SELECT
from app.services.report_snapshot_format import (
    SNAPSHOT_FORMAT_KEY,
    SNAPSHOT_FORMAT_VERSION,
)
from app.services.task_inspector import resolve_task_inspector


def build_report_view_model(
    db: Session,
    report_id: UUID,
    *,
    generated_by: UUID,
    generated_at: datetime,
) -> dict:
    """RPT-R05：載入固定來源與勾選，回傳可序列化的唯一輸入。"""
    report = db.get(Report, report_id)
    if report is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    project = db.get(Project, report.project_id)
    series = db.get(ReportSeries, report.series_id)
    template_version = db.get(
        ReportTemplateVersion, report.template_version_id
    )
    template = (
        db.get(ReportTemplate, template_version.template_id)
        if template_version is not None
        else None
    )
    actor = db.get(User, generated_by)
    if (
        project is None
        or series is None
        or template_version is None
        or template is None
        or actor is None
    ):
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    tree = load_source_tree(db, report.project_id, report_id=report.id)
    # RPT-R12：最後一道防線。已收錄的內容對不回目前來源時，寧可擋下，
    # 也不能產出缺判定、實測值或照片的報告。
    blocking = [issue for issue in tree.issues if issue.blocking]
    if blocking:
        raise APIError(
            ErrorCode.REPORT_SELECTION_OUTDATED,
            409,
            details=[issue.message for issue in blocking] + [BACK_TO_SELECT],
        )
    selected_items = []
    for item in tree.items:
        if not item["selected"]:
            continue
        selected_points = []
        for point in item["points"]:
            if not point["selected"]:
                continue
            result = point["result"]
            if result is not None and result["selected"]:
                result = dict(result)
                result["measurements"] = [
                    measurement
                    for measurement in result["measurements"]
                    if measurement["selected"]
                ]
                result.pop("selected", None)
            else:
                result = None
            selected_points.append(
                {
                    "id": point["id"],
                    "source_point_id": point["source_point_id"],
                    "sequence": point["sequence"],
                    "title": point["title"],
                    "instruction": point["instruction"],
                    "text_standard": point["text_standard"],
                    "numeric_standard": point["numeric_standard"],
                    "measurement_fields": point["measurement_fields"],
                    "result": result,
                }
            )
        selected_photos = []
        for photo in item["photos"]:
            if not photo["selected"]:
                continue
            selected_point_ids = {
                point["id"] for point in item["points"] if point["selected"]
            }
            photo_point_ids = [
                point_id
                for point_id in photo["point_ids"]
                if point_id in selected_point_ids
            ]
            if not photo["is_overview"] and not photo_point_ids:
                raise APIError(
                    ErrorCode.REQUEST_VALIDATION_FAILED,
                    409,
                    details=["照片所屬項次未勾選，請重新選擇。"],
                )
            selected_photos.append(
                {
                    "id": photo["id"],
                    "is_overview": photo["is_overview"],
                    "caption": (
                        photo["caption"] if photo["caption_selected"] else None
                    ),
                    "point_ids": photo_point_ids,
                    "office_sha256": photo["office_sha256"],
                    "office_storage_key": photo["office_storage_key"],
                }
            )
        selected_photos.sort(key=lambda photo: not photo["is_overview"])
        selected_items.append(
            {
                "id": item["id"],
                "task_id": item["task_id"],
                "task_name": item["task_name"],
                "plan_id": item["plan_id"],
                "plan_name": item["plan_name"],
                "zone_id": item["zone_id"],
                "zone_name": item["zone_name"],
                "location_text": item["location_text"],
                "project_item_id": item["project_item_id"],
                "title": item["title"],
                "inspection_level": item["inspection_level"],
                "completed_at": item["completed_at"],
                "points": selected_points,
                "photos": selected_photos,
            }
        )
    task_ids = {UUID(item["task_id"]) for item in selected_items}
    # #1264：檢查人員只取任務完成當時保存的資料（共用 KD-51 判斷），
    # 日後帳號改名、停用或刪除都不影響；舊任務沒有快照就如實留空。
    inspector_by_task = (
        {
            task.id: resolve_task_inspector(task)
            for task in db.scalars(
                select(InspectionTask).where(InspectionTask.id.in_(task_ids))
            )
        }
        if task_ids
        else {}
    )
    evidence_ids = {
        UUID(photo["id"])
        for item in selected_items
        for photo in item["photos"]
    }
    evidence_times = (
        db.execute(
            select(
                Evidence.id, Evidence.captured_at, Evidence.created_at
            ).where(Evidence.id.in_(evidence_ids))
        ).all()
        if evidence_ids
        else []
    )
    evidence_time_by_id = {
        evidence_id: (captured_at, uploaded_at)
        for evidence_id, captured_at, uploaded_at in evidence_times
    }
    for item in selected_items:
        inspector = inspector_by_task.get(UUID(item["task_id"]))
        item["inspector"] = {
            "name": inspector.name if inspector else None,
            "proxy": inspector.proxy if inspector else False,
            "recorder_name": inspector.recorder_name if inspector else None,
        }
        for photo in item["photos"]:
            captured_at, uploaded_at = evidence_time_by_id.get(
                UUID(photo["id"]), (None, None)
            )
            photo["captured_at"] = (
                captured_at.isoformat() if captured_at else None
            )
            photo["uploaded_at"] = (
                uploaded_at.isoformat() if uploaded_at else None
            )
    mappings = db.scalars(
        select(ReportCompanyRoleMapping)
        .where(ReportCompanyRoleMapping.report_id == report.id)
        .order_by(ReportCompanyRoleMapping.role_key)
    ).all()
    company_roles = [
        {
            "role_key": mapping.role_key,
            "company_id": (
                str(mapping.company_id) if mapping.company_id else None
            ),
            "field_overrides": mapping.field_overrides_json,
            "source_revision": mapping.source_revision,
        }
        for mapping in mappings
    ]
    snapshot_id = str(report.snapshot_id) if report.snapshot_id else None
    return {
        SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION,
        "project": {
            "id": str(project.id),
            "project_code": project.project_code,
            "name": project.name,
            "client_name": project.client_name,
            "site_location": project.site_location,
        },
        "company_roles": company_roles,
        "inspection_items": selected_items,
        "template_version": {
            "id": str(template_version.id),
            "version": template_version.version,
            "template_id": str(template.id),
            "template_name": template.name,
            "template_description": template.description,
            "is_builtin": template.is_builtin,
            "mapping": template_version.mapping_json,
        },
        "report": {
            "id": str(report.id),
            "document_number": series.document_number,
            "revision": report.revision,
            "revision_label": report.revision_label,
            "letter": report.revision_label,
            "letter_index": report.letter_index,
            "send_no": report.send_no,
            # #907：未人工覆寫時採本次產製當天；日期進入快照後固定。
            "date": generated_at.astimezone(ZoneInfo("Asia/Taipei"))
            .date()
            .isoformat(),
            "form_revision": report.form_revision,
            "name": report.name_override,
            "text_fields": dict(report.text_overrides_json or {}),
            "snapshot_id": snapshot_id,
        },
        "generated_by": {
            "id": str(actor.id),
            "name_zh": actor.name_zh,
        },
        "generated_at": generated_at.isoformat(),
        "source_revision_hash": tree.revision_hash,
    }
