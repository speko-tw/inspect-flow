"""CMV-R11：完成後更正，以固定單鎖序維護歷史與兩版照片。"""

import hashlib
import json
import logging
from copy import deepcopy
from io import BytesIO
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api import limits
from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.api.pagination import page
from app.api.time_format import format_utc
from app.db.clock import utc_now
from app.models import (
    Company,
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectMember,
    ProjectZone,
    Report,
    ReportSelection,
    ReportSnapshot,
    ResultDeficiency,
    ResultMeasurement,
    TaskCorrection,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
    User,
)
from app.services import evidence_office
from app.services.audit import record_audit_event
from app.services.evidence import MAX_FIELD_EDGE, _response
from app.services.evidence_images import (
    InvalidEvidenceImageError,
    inspect_jpeg,
    render_office,
    validate_field_metadata,
)
from app.services.evidence_labels import (
    build_label_source,
    label_points,
    uploader_label_name,
)
from app.services.inspection_results import (
    RevisionConflictError,
    authorize_results,
    serialize_results,
    validate_result,
)
from app.services.permissions import calculate_effective_access
from app.services.project_lifecycle import require_task_writable
from app.services.storage_cleanup import (
    cleanup_new_files,
    cleanup_unreferenced_files,
)
from app.services.storage_guard import guarded
from app.storage import LocalStorage, get_storage_settings

logger = logging.getLogger(__name__)


def authorize_correction(db: Session, task_id: UUID, user: User):
    """CMV-R16：固定角色（查核人員以上）及專案成員。"""
    task = db.get(InspectionTask, task_id)
    if task is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        db, user_id=user.id, project_id=task.project_id
    )
    if not access.is_admin and not (
        access.is_active
        and task.project_id in access.project_memberships
        and "inspection_task.correct" in access.project_permissions
    ):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return task


def _lock_task(db: Session, task_id: UUID, user: User) -> InspectionTask:
    """先守門與授權，再鎖單重讀狀態，沒有隱藏計畫鎖。"""
    from app.services.lock_rows import lock_rows

    require_task_writable(db, task_id)
    authorize_correction(db, task_id, user)
    tasks = lock_rows(db, InspectionTask, [task_id])
    if not tasks:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return tasks[0]


def _check_editable(task: InspectionTask):
    # 成功重放不重驗可變狀態；新更正才需要這道守門。
    if task.status != "COMPLETED":
        raise APIError(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)


def _invalid(path: str, code=FieldErrorCode.INVALID):
    return APIError(
        ErrorCode.INSPECTION_RESULT_INVALID,
        422,
        fields=[{"path": path, "code": code.value}],
    )


def _reason(raw: str | None, *, required: bool = True) -> str | None:
    reason = raw.strip() or None if raw is not None else None
    if required and reason is None:
        raise _invalid("/reason", FieldErrorCode.REQUIRED)
    if reason is not None:
        if "\x00" in reason:
            raise _invalid("/reason")
        if len(reason) > limits.CORRECTION_REASON_MAX:
            raise _invalid("/reason", FieldErrorCode.TOO_LONG)
    return reason


def _identity(db: Session, user: User) -> dict:
    company = db.get(Company, user.company_id) if user.company_id else None
    return {
        "name_zh": user.name_zh,
        "company_name": company.name if company else None,
        "department": user.department,
        "is_external_collaborator": user.is_external_collaborator,
    }


def _is_original_inspector(db: Session, task: InspectionTask, user: User):
    """CMV-R11、D24：依完成時保存的身分鍵判定，並隨更正保存。

    非代登以完成者為準；代登的專案成員以完成時保存的使用者鍵比對，
    且該使用者更正當下必須仍是專案成員：移出期間不是原檢查人，同一
    人重新加入（會換新的 ProjectMember id）則判回本人。外部人員（或
    只有姓名的舊資料）沒有可比對的帳號身分，一律不是本人，同名也不行。
    """
    if not task.proxy_entry:
        return task.completed_by == user.id
    if (
        task.actual_inspector_identity_type != "PROJECT_MEMBER"
        or task.actual_inspector_user_id != user.id
    ):
        return False
    return (
        db.scalar(
            select(ProjectMember.id).where(
                ProjectMember.project_id == task.project_id,
                ProjectMember.user_id == user.id,
            )
        )
        is not None
    )


def _record(db, task, user, kind, target_id, before, after, reason):
    # CMV-R11／ALG-R09：只記差異；先拒絕空更正，不能靠稽核入口忽略。
    keys = {key for key in before | after if before.get(key) != after.get(key)}
    if not keys:
        raise APIError(ErrorCode.INSPECTION_RESULT_CORRECTION_UNCHANGED, 422)
    before = {key: before.get(key) for key in sorted(keys)}
    after = {key: after.get(key) for key in sorted(keys)}
    row = TaskCorrection(
        project_id=task.project_id,
        task_id=task.id,
        target_type=kind,
        target_id=target_id,
        before=before,
        after=after,
        reason=reason,
        corrected_by_snapshot=_identity(db, user),
        is_original_inspector=_is_original_inspector(db, task, user),
        created_by=user.id,
        updated_by=user.id,
    )
    db.add(row)
    context = {
        "project_id": str(task.project_id),
        "target_type": kind,
        "target_id": str(target_id),
        "reason": reason,
    }
    record_audit_event(
        db,
        "inspection_task.corrected",
        entity_id=task.id,
        project_id=task.project_id,
        task_id=task.id,
        before={**context, "values": before},
        after={**context, "values": after},
    )
    return row


def _sync_auto_description(db, task, result, point, before, after, user):
    """只同步未被編輯、未收進報告的自動缺失，並納入同筆更正稽核。"""
    if result.outcome != "FAIL" or before["comment"] == after["comment"]:
        return
    ids = {result.id, result.task_inspection_item_id, point.id}
    if (
        db.scalar(
            select(ReportSelection.id)
            .join(Report)
            .where(
                Report.project_id == task.project_id,
                ReportSelection.selected.is_(True),
                ReportSelection.source_record_id.in_(ids),
            )
            .limit(1)
        )
        is not None
    ):
        return
    # 已產製的歷史快照也代表已收錄，即使目前選取範圍已改仍保留原說明。
    snapshots = db.scalars(
        select(ReportSnapshot.data_snapshot_json)
        .join(Report, Report.id == ReportSnapshot.report_id)
        .where(Report.project_id == task.project_id)
    )
    for payload in snapshots:
        for item in payload.get("inspection_items", []):
            for saved_point in item.get("points", []):
                saved_result = saved_point.get("result")
                if saved_result and saved_result.get("id") == str(result.id):
                    return
    for deficiency in db.scalars(
        select(ResultDeficiency).where(
            ResultDeficiency.result_id == result.id,
            ResultDeficiency.origin == "AUTO",
            ResultDeficiency.description == before["comment"],
        )
    ):
        key = f"deficiency:{deficiency.id}:description"
        before[key] = deficiency.description
        after[key] = after["comment"]
        deficiency.description = after["comment"]
        deficiency.updated_by = user.id


def correct_result(db, task_id, point_id, user, raw):
    """CMV-AC13：只套用請求欄位，再以作答驗證函式檢查完整內容。"""
    task = _lock_task(db, task_id, user)
    _check_editable(task)
    if {"outcome", "severity"} & raw.keys():
        raise APIError(ErrorCode.INSPECTION_RESULT_CORRECTION_NOT_ALLOWED, 422)
    result = db.scalar(
        select(InspectionResult)
        .where(
            InspectionResult.task_id == task.id,
            InspectionResult.source_point_id == point_id,
            InspectionResult.voided_at.is_(None),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if result is None:
        # CMV 找不到與尚未作答分開；不能把其他任務的項次視為可更正。
        point_exists = db.scalar(
            select(TaskSnapshotPoint.id)
            .join(TaskRequirementSnapshot)
            .join(TaskInspectionItem)
            .where(
                TaskInspectionItem.task_id == task.id,
                TaskSnapshotPoint.source_point_id == point_id,
            )
            .limit(1)
        )
        if point_exists is None:
            raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
        raise APIError(ErrorCode.INSPECTION_RESULT_CORRECTION_NOT_ALLOWED, 422)
    if raw["expected_revision"] != result.revision:
        raise RevisionConflictError(
            serialize_results(db, [result], user.id)[0]
        )
    point = db.scalar(
        select(TaskSnapshotPoint)
        .join(TaskRequirementSnapshot)
        .where(
            TaskRequirementSnapshot.task_inspection_item_id
            == result.task_inspection_item_id,
            TaskRequirementSnapshot.revision == result.snapshot_revision,
            TaskSnapshotPoint.source_point_id == point_id,
        )
    )
    if point is None:
        raise APIError(ErrorCode.INSPECTION_RESULT_CORRECTION_NOT_ALLOWED, 422)
    definitions = db.scalars(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == point.id
        )
    ).all()
    old = db.scalars(
        select(ResultMeasurement).where(
            ResultMeasurement.result_id == result.id
        )
    ).all()
    entries = raw.get("measurements", [])
    known = {field.source_field_id: field for field in definitions}
    seen = set()
    for i, entry in enumerate(entries):
        key = entry["field_id"]
        if key not in known:
            raise _invalid(f"/measurements/{i}/field_id")
        if key in seen:
            raise _invalid(
                f"/measurements/{i}/field_id", FieldErrorCode.DUPLICATE
            )
        seen.add(key)
    reason = _reason(raw.get("reason"), required=True)
    merged = {entry["field_id"]: entry["value"] for entry in entries}
    for row in old:
        merged.setdefault(row.source_field_id, row.value)
    full = {
        "outcome": result.outcome,
        "severity": result.severity,
        "comment": result.comment,
        "na_reason": result.na_reason,
        "na_kind": result.na_kind,
        "measurements": [
            {"field_id": key, "value": value} for key, value in merged.items()
        ],
    }
    full.update({k: raw[k] for k in ("comment", "na_reason") if k in raw})
    values, measurements = validate_result(full, definitions)
    from app.services.inspection_results_drafts import time_order_problems

    problems = (
        time_order_problems(db, task, candidate=(point_id, measurements))
        if entries
        else []
    )
    if problems:
        bad = {problem["measurement_field_id"] for problem in problems}
        raise APIError(
            ErrorCode.INSPECTION_RESULT_END_BEFORE_START,
            422,
            # 舊起訖欄位可能不在這次送出的 entries，不能回空 fields，
            # 也不能把舊欄位索引誤指成這次無關的實測值。
            fields=[
                {"path": f"/measurements/{i}/value", "code": "field.invalid"}
                for i, entry in enumerate(entries)
                if str(entry["field_id"]) in bad
            ]
            or [{"path": "/measurements", "code": "field.invalid"}],
        )
    before = {k: getattr(result, k) for k in ("comment", "na_reason")}
    after = {k: values[k] for k in before}
    # 各實測欄位分別比對；不把未變動的其他實測值混進歷史。
    old_values = {str(row.source_field_id): row.value for row in old}
    new_values = {
        str(row["source_field_id"]): row["value"] for row in measurements
    }
    for key in old_values | new_values:
        before[f"measurement:{key}"] = old_values.get(key)
        after[f"measurement:{key}"] = new_values.get(key)
    _sync_auto_description(db, task, result, point, before, after, user)
    _record(db, task, user, "RESULT", point_id, before, after, reason)
    for key in ("comment", "na_reason"):
        setattr(result, key, values[key])
    existing = {row.source_field_id: row for row in old}
    for value in measurements:
        key = value["source_field_id"]
        if key in existing:
            # CMV-R11：省略或未變動欄位連同其原寫入者一併保留。
            if existing[key].value != value["value"]:
                existing[key].value = value["value"]
                existing[key].updated_by = user.id
        else:
            db.add(
                ResultMeasurement(
                    result_id=result.id,
                    **value,
                    created_by=user.id,
                    updated_by=user.id,
                )
            )
    for key, row in existing.items():
        if str(key) not in new_values:
            db.delete(row)
    result.revision += 1
    # 舊快照尚無身分鍵時，在第一次更正前保存原作答人的鍵；不改姓名。
    if "user_id" not in result.filled_by_snapshot:
        result.filled_by_snapshot = {
            **result.filled_by_snapshot,
            "user_id": str(result.updated_by),
        }
    result.updated_by = user.id
    result.updated_at = utc_now()
    db.flush()
    return serialize_results(db, [result], user.id)[0]


def _photo(db, task, photo_id):
    photo = db.scalar(
        select(Evidence)
        .where(Evidence.id == photo_id, Evidence.task_id == task.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if photo is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if photo.deleted_at or photo.voided_at:
        raise APIError(
            ErrorCode.EVIDENCE_PHOTO_LOCKED,
            409,
            details={"reason": "voided" if photo.voided_at else "deleted"},
        )
    return photo


def correct_caption(db, task_id, photo_id, user, raw):
    """CMV-AC14：註記不改照片位元組，報告引用也不阻擋文字更正。"""
    task = _lock_task(db, task_id, user)
    _check_editable(task)
    photo = _photo(db, task, photo_id)
    if raw["expected_caption"] != photo.caption:
        raise RevisionConflictError({"caption": photo.caption})
    caption = raw["caption"]
    if caption is not None:
        if "\x00" in caption:
            raise _invalid("/caption")
        if len(caption) > limits.PHOTO_CAPTION_MAX:
            raise _invalid("/caption", FieldErrorCode.TOO_LONG)
    _record(
        db,
        task,
        user,
        "PHOTO_CAPTION",
        photo.id,
        {"caption": photo.caption},
        {"caption": caption},
        _reason(raw.get("reason")),
    )
    photo.caption = caption
    photo.updated_by = user.id
    db.flush()
    return {"id": str(photo.id), "caption": photo.caption}


def read_corrections(db, task_id, user, *, cursor, limit):
    """CMV-R16：更正歷史限專案查核人員以上，快照不再查詢使用者關聯。"""
    task = authorize_results(db, task_id, user, history=True)
    return page(
        db,
        TaskCorrection,
        cursor=cursor,
        limit=limit,
        filters=(TaskCorrection.task_id == task.id,),
        serialize=lambda row: {
            "id": str(row.id),
            "target_type": row.target_type,
            "target_id": str(row.target_id),
            "before": row.before,
            "after": row.after,
            "reason": row.reason,
            "corrected_by": row.corrected_by_snapshot,
            "is_original_inspector": row.is_original_inspector,
            "corrected_at": format_utc(row.created_at),
        },
    )


@guarded
def replace_field(db, task_id, photo_id, user, key, raw, content):
    """CMV-AC14：先保存兩檔並提交新鍵，失敗時保留 DB 所引用的版本。"""
    task = _lock_task(db, task_id, user)
    # FEV-R07、D18：先授權並鎖住任務，成功重放不再比較照片現值。
    fingerprint = hashlib.sha256(
        json.dumps(
            {**raw, "photo_id": str(photo_id)},
            sort_keys=True,
            separators=(",", ":"),
            default=str,
        ).encode()
    ).hexdigest()
    prior = db.scalar(
        select(TaskCorrection).where(
            TaskCorrection.task_id == task.id, TaskCorrection.upload_key == key
        )
    )
    if prior is not None:
        if prior.created_by != user.id or (
            prior.request_fingerprint != fingerprint
        ):
            raise APIError(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)
        return prior.response
    _check_editable(task)
    photo = _photo(db, task, photo_id)
    # 更正換圖不得偷改對應、註記或顯示設定；這些欄位省略時保留。
    expected_target = {
        "item_id": str(photo.task_inspection_item_id),
        "is_overview": "true" if photo.is_overview else "false",
        "caption": photo.caption,
    }
    for name, expected in expected_target.items():
        if name in raw and raw[name] != expected:
            raise _invalid("/" + name)
    if "point_ids" in raw:
        points = list(
            db.scalars(
                select(EvidencePointLink.source_point_id).where(
                    EvidencePointLink.evidence_id == photo.id,
                    EvidencePointLink.voided_at.is_(None),
                )
            )
        )
        if sorted(raw["point_ids"]) != sorted(str(p) for p in points):
            raise _invalid("/point_ids")
    if "layer" in raw:
        try:
            layer_input = json.loads(raw["layer"])
        except (ValueError, TypeError, RecursionError) as exc:
            raise _invalid("/layer") from exc
        if layer_input != photo.label_layer:
            raise _invalid("/layer")
    settings = get_storage_settings()
    reason = _reason(raw.get("reason"), required=True)
    if len(content) > settings.max_file_bytes:
        raise APIError(ErrorCode.EVIDENCE_FILE_TOO_LARGE, 413)
    try:
        info = inspect_jpeg(
            content, settings.max_decode_pixels, max_edge=MAX_FIELD_EDGE
        )
    except InvalidEvidenceImageError as exc:
        raise APIError(
            ErrorCode.EVIDENCE_INVALID_IMAGE,
            422,
            details={"reason": str(exc)},
        ) from exc
    if info.sha256 != raw["sha256"].lower():
        raise APIError(ErrorCode.EVIDENCE_SHA256_MISMATCH, 422)
    # FEV-R06、AC07：與一般上傳相同，先核對 SHA 才檢查 metadata／尾端資料。
    try:
        validate_field_metadata(content)
    except InvalidEvidenceImageError as exc:
        raise APIError(
            ErrorCode.EVIDENCE_INVALID_IMAGE,
            422,
            details={"reason": str(exc)},
        ) from exc
    # 登記入口只阻擋照片取代；保留報告模組未上線時的無引用行為。
    checker = evidence_office._report_checker
    if checker is not None and checker(db, photo):
        raise APIError(
            ErrorCode.EVIDENCE_PHOTO_LOCKED,
            409,
            details={"reason": "referenced_by_report"},
        )
    variants = {
        row.variant_type: row
        for row in db.scalars(
            select(EvidenceVariant)
            .where(EvidenceVariant.evidence_id == photo.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    field, office = variants["FIELD"], variants["OFFICE"]
    if field.sha256 != raw["expected_sha256"]:
        raise RevisionConflictError({"sha256": field.sha256})
    before = {"sha256": field.sha256, "byte_size": field.byte_size}
    after = {"sha256": info.sha256, "byte_size": len(content)}
    if before == after:
        raise APIError(ErrorCode.INSPECTION_RESULT_CORRECTION_UNCHANGED, 422)
    project = db.get(Project, task.project_id)
    zone = db.get(ProjectZone, task.zone_id) if task.zone_id else None
    assert project is not None
    # 檢查項目依目前的對應重新固定；改善照片沒有對應，取缺失所屬結果。
    point_ids = list(
        db.scalars(
            select(EvidencePointLink.source_point_id).where(
                EvidencePointLink.evidence_id == photo.id,
                EvidencePointLink.voided_at.is_(None),
            )
        )
    )
    revision = photo.snapshot_revision
    if not point_ids and photo.result_id is not None:
        result = db.get(InspectionResult, photo.result_id)
        assert result is not None
        point_ids = [result.source_point_id]
        revision = result.snapshot_revision
    replacement_uploaded_at = utc_now()
    source = build_label_source(
        source_kind="correction",
        project_name=project.name,
        item_title=task.name,
        zone_name=zone.name if zone else None,
        location_text=task.location_text,
        uploader_name=uploader_label_name(user),
        uploaded_at=replacement_uploaded_at,
        captured_at=raw["captured_at"],
        points=label_points(
            db, photo.task_inspection_item_id, revision, point_ids
        ),
    )
    # FEV-AC34：保留三欄覆寫，新 FIELD 從保存的 size 重算基準。
    layer = deepcopy(photo.label_layer)
    office_bytes, rule = render_office(content, source, layer, str(photo.id))
    store = LocalStorage(settings.root)
    old_keys = [variant.storage_key for variant in (field, office)]
    saved = []
    commit_attempted = False
    try:
        row = _record(
            db,
            task,
            user,
            "PHOTO_FIELD_VERSION",
            photo.id,
            before,
            after,
            reason,
        )
        row.upload_key = key
        row.request_fingerprint = fingerprint
        photo.label_source = source
        photo.captured_at = raw["captured_at"]
        photo.capture_source = raw["capture_source"]
        photo.updated_by = user.id
        for variant, data in ((field, content), (office, office_bytes)):
            new_key = store.save(BytesIO(data))
            saved.append(new_key)
            variant.storage_key = new_key
            variant.byte_size = len(data)
            variant.sha256 = hashlib.sha256(data).hexdigest()
            variant.width, variant.height = info.width, info.height
            variant.edit_params = raw["field_edit"] if variant == field else {}
            variant.label_rule = None if variant == field else rule
            variant.updated_by = user.id
            if variant == office:
                variant.edited_at = None
                variant.edited_by = None
        db.flush()
        row.response = _response(db, photo)
        response = row.response
        # CMV-AC14：先提交新鍵，程序中斷時 DB 仍有完整可讀的兩版。
        commit_attempted = True
        db.commit()
    except BaseException:
        try:
            db.rollback()
        except Exception:
            logger.warning("照片更正回滾未確認，保留新檔", exc_info=True)
        else:
            # COMMIT 回覆遺失不代表未提交；以新交易確認才准刪除。
            cleanup_new_files(
                db,
                store,
                saved,
                commit_attempted=commit_attempted,
                lock_rows=[(Evidence, photo_id)],
            )
        raise
    cleanup_unreferenced_files(
        db, store, old_keys, lock_rows=[(Evidence, photo_id)]
    )
    return response
