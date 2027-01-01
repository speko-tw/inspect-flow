"""FEV-R01、R03、R06、R07：驗證並原子保存照片的兩個版本。"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime
from io import BytesIO
from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.time_format import format_utc
from app.db.base import uuid7
from app.db.clock import utc_now
from app.models import (
    Company,
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectZone,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.evidence_images import (
    InvalidEvidenceImageError,
    field_image_version,
    inspect_jpeg,
    label_timezone,
    render_office,
    validate_field_metadata,
)
from app.services.evidence_labels import (
    build_label_source,
    field_upload_time,
    label_points,
    uploader_label_name,
    wire_labels,
)
from app.services.project_lifecycle import require_task_writable
from app.services.storage_cleanup import cleanup_new_files
from app.storage import LocalStorage, get_storage_settings
from app.storage.settings import MAX_FIELD_EDGE

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
logger = logging.getLogger(__name__)


def _api_error(
    code: ErrorCode, status: int, reason: str | None = None
) -> APIError:
    return APIError(
        code,
        status,
        details={"reason": reason} if reason else None,
    )


def _request_fingerprint(
    *,
    sha256: str,
    item_id: UUID,
    is_overview: bool,
    point_ids: list[UUID],
    caption: str | None,
    captured_at: datetime | None,
    field_edit: dict | None,
    layer: dict,
    capture_source: str,
    follow_up_result_id: UUID | None = None,
    deficiency_id: UUID | None = None,
) -> str:
    # FEV-R07：預設值不進請求指紋，避免新增 border=true 後，
    # 升級前已保存但回應遺失的同一請求無法重送。
    fingerprint_layer = dict(layer)
    if fingerprint_layer.get("border") is True:
        del fingerprint_layer["border"]
    payload = {
        "sha256": sha256,
        "item_id": str(item_id),
        "is_overview": is_overview,
        "point_ids": sorted(str(value) for value in point_ids),
        "caption": caption,
        "captured_at": captured_at.isoformat() if captured_at else None,
        "field_edit": field_edit,
        "layer": fingerprint_layer,
        "capture_source": capture_source,
    }
    if follow_up_result_id is not None:
        payload["follow_up_result_id"] = str(follow_up_result_id)
    if deficiency_id is not None:
        payload["deficiency_id"] = str(deficiency_id)
    encoded = json.dumps(
        payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _response(session: Session, evidence: Evidence) -> dict:
    variants = list(
        session.scalars(
            select(EvidenceVariant).where(
                EvidenceVariant.evidence_id == evidence.id
            )
        )
    )
    links = list(
        session.scalars(
            select(EvidencePointLink).where(
                EvidencePointLink.evidence_id == evidence.id,
                EvidencePointLink.voided_at.is_(None),
            )
        )
    )
    field_variant = next(
        variant for variant in variants if variant.variant_type == "FIELD"
    )
    office_variant = next(
        variant for variant in variants if variant.variant_type == "OFFICE"
    )
    rule = office_variant.label_rule or {}
    return {
        "id": str(evidence.id),
        "image_version": field_image_version(field_variant.sha256),
        "task_id": str(evidence.task_id),
        "item_id": str(evidence.task_inspection_item_id),
        "is_overview": evidence.is_overview,
        "point_ids": [str(link.source_point_id) for link in links],
        "caption": evidence.caption,
        "captured_at": (
            format_utc(evidence.captured_at) if evidence.captured_at else None
        ),
        "uploaded_at": format_utc(
            field_upload_time(evidence.label_source, evidence.created_at)
        ),
        "capture_source": evidence.capture_source,
        "layer": evidence.label_layer,
        "labels": wire_labels(evidence.label_source),
        "label_timezone": label_timezone(),
        "layer_render": {
            key: rule.get(key) for key in ("render_state", "effective_size")
        },
        "variants": {
            "field": {
                "sha256": field_variant.sha256,
                "byte_size": field_variant.byte_size,
                "width": field_variant.width,
                "height": field_variant.height,
            },
            "office": {
                "sha256": office_variant.sha256,
                "byte_size": office_variant.byte_size,
                "width": office_variant.width,
                "height": office_variant.height,
            },
        },
    }


def check_invalid_replay(
    session: Session, task_id: UUID, upload_key: UUID, uploader_id: UUID
) -> dict | None:
    """FEV-R07：無法產生 canonical 指紋時，仍拒絕重用既有鍵。"""
    existing = session.scalar(
        select(Evidence).where(
            Evidence.task_id == task_id,
            Evidence.upload_key == upload_key,
        )
    )
    if existing is None:
        return None
    if existing.created_by != uploader_id:
        raise _api_error(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)
    if existing.deleted_at is not None:
        raise _api_error(ErrorCode.EVIDENCE_PHOTO_DELETED, 409)
    raise _api_error(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)


def validate_upload_state(
    session: Session,
    task_id: UUID,
    item_id: UUID | None,
    point_ids: list[UUID] | None,
    *,
    allow_completed: bool = False,
) -> None:
    """FEV-R03/R21：渲染前確認單與快照，SQLite 寫鎖留到落檔階段。"""
    from app.services.lock_rows import lock_rows

    if session.get_bind().dialect.name == "sqlite":
        # 渲染可能交錯完成、改標準或封存；寫入前仍會持鎖重驗純量值。
        task = session.get(InspectionTask, task_id, populate_existing=True)
    else:
        rows = lock_rows(session, InspectionTask, [task_id])
        task = rows[0] if rows else None
    if task is None:
        raise _api_error(ErrorCode.INSPECTION_TASK_NOT_FOUND, 404)
    allowed_status = "COMPLETED" if allow_completed else "IN_PROGRESS"
    if task.status != allowed_status:
        raise _api_error(ErrorCode.EVIDENCE_TASK_LOCKED, 409)
    if item_id is None:
        return
    item = session.scalar(
        select(TaskInspectionItem)
        .where(
            TaskInspectionItem.id == item_id,
            TaskInspectionItem.task_id == task_id,
            TaskInspectionItem.project_id == task.project_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if item is None:
        raise _api_error(ErrorCode.EVIDENCE_INVALID_TARGET, 422)
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    if snapshot is None:
        raise _api_error(ErrorCode.EVIDENCE_REQUIREMENT_CHANGED, 409)
    if not point_ids:
        return
    found = set(
        session.scalars(
            select(TaskSnapshotPoint.source_point_id).where(
                TaskSnapshotPoint.snapshot_id == snapshot.id,
                TaskSnapshotPoint.source_point_id.in_(point_ids),
            )
        )
    )
    if found == set(point_ids):
        return
    stale_ids = set(point_ids) - found
    was_in_prior_snapshot = session.scalar(
        select(TaskSnapshotPoint.source_point_id)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id,
            TaskRequirementSnapshot.is_current.is_(False),
            TaskSnapshotPoint.source_point_id.in_(stale_ids),
        )
        .limit(1)
    )
    if was_in_prior_snapshot is not None:
        raise _api_error(ErrorCode.EVIDENCE_REQUIREMENT_CHANGED, 409)
    raise _api_error(ErrorCode.EVIDENCE_INVALID_TARGET, 422)


def replay_upload(
    session: Session,
    task_id: UUID,
    upload_key: UUID,
    fingerprint: str,
    uploader_id: UUID,
) -> dict | None:
    """FEV-R07：權限已確認後，依完整指紋處理冪等重放。"""
    existing = session.scalar(
        select(Evidence).where(
            Evidence.task_id == task_id,
            Evidence.upload_key == upload_key,
        )
    )
    if existing is None:
        return None
    if existing.created_by != uploader_id:
        raise _api_error(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)
    if existing.deleted_at is not None:
        raise _api_error(ErrorCode.EVIDENCE_PHOTO_DELETED, 409)
    if existing.request_fingerprint != fingerprint:
        raise _api_error(ErrorCode.EVIDENCE_IDEMPOTENCY_CONFLICT, 409)
    return _response(session, existing)


def upload_evidence(
    session: Session,
    *,
    task_id: UUID,
    upload_key: UUID,
    sha256: str,
    item_id: UUID,
    is_overview: bool,
    point_ids: list[UUID],
    caption: str | None,
    captured_at: datetime | None,
    field_edit: dict | None,
    layer: dict,
    capture_source: str,
    content: bytes,
    uploader: User,
    follow_up_result_id: UUID | None = None,
    deficiency_id: UUID | None = None,
) -> tuple[dict, bool]:
    """FEV-R03：驗證快照後寫兩版影像，任一失敗就清理所有檔案。"""
    fingerprint = _request_fingerprint(
        sha256=sha256,
        item_id=item_id,
        is_overview=is_overview,
        point_ids=point_ids,
        caption=caption,
        captured_at=captured_at,
        field_edit=field_edit,
        layer=layer,
        capture_source=capture_source,
        follow_up_result_id=follow_up_result_id,
        deficiency_id=deficiency_id,
    )
    replay = replay_upload(
        session, task_id, upload_key, fingerprint, uploader.id
    )
    if replay is not None:
        return replay, True

    validate_upload_state(
        session,
        task_id,
        item_id,
        point_ids,
        allow_completed=follow_up_result_id is not None,
    )
    result = None
    if follow_up_result_id is not None:
        result = session.scalar(
            select(InspectionResult)
            .where(
                InspectionResult.id == follow_up_result_id,
                InspectionResult.task_id == task_id,
                InspectionResult.outcome == "FAIL",
                InspectionResult.voided_at.is_(None),
            )
            .with_for_update()
        )
        if (
            result is None
            or result.task_inspection_item_id != item_id
            or is_overview
            or point_ids
        ):
            raise _api_error(
                ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
            )
    if deficiency_id is not None:
        deficiency = session.get(ResultDeficiency, deficiency_id)
        if (
            result is None
            or deficiency is None
            or deficiency.task_id != task_id
            or deficiency.result_id != result.id
        ):
            raise _api_error(
                ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
            )
    elif follow_up_result_id is not None:
        raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if (is_overview and point_ids) or (
        not is_overview and not point_ids and follow_up_result_id is None
    ):
        raise _api_error(ErrorCode.EVIDENCE_INVALID_TARGET, 422)
    if not _SHA256_RE.fullmatch(sha256):
        raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if capture_source not in {"camera", "library"}:
        raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if caption is not None and len(caption) > 500:
        raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)

    settings = get_storage_settings()
    if len(content) > settings.max_file_bytes:
        raise _api_error(ErrorCode.EVIDENCE_FILE_TOO_LARGE, 413)
    try:
        image_info = inspect_jpeg(
            content, settings.max_decode_pixels, max_edge=MAX_FIELD_EDGE
        )
    except InvalidEvidenceImageError as exc:
        raise _api_error(
            ErrorCode.EVIDENCE_INVALID_IMAGE, 422, str(exc)
        ) from exc
    if image_info.sha256 != sha256:
        raise _api_error(ErrorCode.EVIDENCE_SHA256_MISMATCH, 422)
    try:
        validate_field_metadata(content)
    except InvalidEvidenceImageError as exc:
        # metadata 檢查只拋固定原因碼，details 不含照片內容或個資。
        logger.warning(
            "Evidence upload rejected: code=%s details=%s",
            ErrorCode.EVIDENCE_INVALID_IMAGE.value,
            {"reason": str(exc)},
        )
        raise _api_error(
            ErrorCode.EVIDENCE_INVALID_IMAGE, 422, str(exc)
        ) from exc

    task = session.get(InspectionTask, task_id)
    item = session.get(TaskInspectionItem, item_id)
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert task is not None and item is not None and snapshot is not None

    project = session.get(Project, task.project_id)
    if project is None:
        raise _api_error(ErrorCode.INSPECTION_TASK_NOT_FOUND, 404)
    uploaded_at = utc_now()
    zone = session.get(ProjectZone, task.zone_id) if task.zone_id else None
    uploader_company = (
        session.get(Company, uploader.company_id)
        if uploader.company_id
        else None
    )
    # 改善照片沒有項次對應，印缺失所屬結果的那一個檢查項目。
    points = (
        label_points(
            session,
            item.id,
            result.snapshot_revision,
            [result.source_point_id],
        )
        if result is not None
        else label_points(session, item.id, snapshot.revision, point_ids)
    )
    source = build_label_source(
        source_kind="normal",
        project_name=project.name,
        item_title=task.name,
        zone_name=zone.name if zone else None,
        location_text=task.location_text,
        uploader_name=uploader_label_name(uploader),
        uploaded_at=uploaded_at,
        captured_at=captured_at,
        points=points,
    )
    uploader_snapshot = {
        "name_zh": uploader.name_zh,
        "company_name": uploader_company.name if uploader_company else None,
        "department": uploader.department,
        "is_external_collaborator": uploader.is_external_collaborator,
    }
    evidence_id = uuid7()
    office_bytes, label_rule = render_office(
        content, source, layer, str(evidence_id)
    )
    storage = LocalStorage(settings.root)
    saved_keys: list[UUID] = []
    committed = False
    commit_attempted = False
    try:
        # SQLite 渲染期間不持寫鎖；落檔前重驗並持鎖到提交，保留 KD-55
        # 可於渲染期間更新快照的既有行為，也阻擋期間完成的結案／封存。
        require_task_writable(session, task_id)
        field_key = storage.save(BytesIO(content))
        saved_keys.append(field_key)
        office_key = storage.save(BytesIO(office_bytes))
        saved_keys.append(office_key)

        evidence = Evidence(
            id=evidence_id,
            created_at=uploaded_at,
            project_id=task.project_id,
            task_id=task.id,
            task_inspection_item_id=item.id,
            result_id=result.id if result is not None else None,
            deficiency_id=deficiency_id,
            snapshot_revision=snapshot.revision,
            upload_key=upload_key,
            request_fingerprint=fingerprint,
            is_overview=is_overview,
            caption=caption,
            captured_at=captured_at,
            capture_source=capture_source,
            created_by=uploader.id,
            updated_by=uploader.id,
            uploader_snapshot=uploader_snapshot,
            label_source=source,
            label_layer=layer,
        )
        session.add(evidence)
        for variant_type, key, image_bytes, width, height, rule in (
            (
                "FIELD",
                field_key,
                content,
                image_info.width,
                image_info.height,
                None,
            ),
            (
                "OFFICE",
                office_key,
                office_bytes,
                image_info.width,
                image_info.height,
                label_rule,
            ),
        ):
            session.add(
                EvidenceVariant(
                    evidence_id=evidence.id,
                    variant_type=variant_type,
                    storage_key=key,
                    content_type="image/jpeg",
                    byte_size=len(image_bytes),
                    sha256=hashlib.sha256(image_bytes).hexdigest(),
                    width=width,
                    height=height,
                    edit_params=field_edit if variant_type == "FIELD" else {},
                    label_rule=rule,
                    created_by=uploader.id,
                    updated_by=uploader.id,
                )
            )
        session.add_all(
            [
                EvidencePointLink(
                    evidence_id=evidence.id,
                    source_point_id=point_id,
                    created_by=uploader.id,
                    updated_by=uploader.id,
                )
                for point_id in point_ids
            ]
        )
        session.flush()
        # SQLite 的 SELECT FOR UPDATE 不加鎖；先取得寫鎖，再讀純量值，
        # 避免 identity map 留著渲染前的 is_current，提交舊快照照片。
        status, current_id, current_revision = session.execute(
            select(
                InspectionTask.status,
                TaskRequirementSnapshot.id,
                TaskRequirementSnapshot.revision,
            )
            .select_from(InspectionTask)
            .outerjoin(
                TaskRequirementSnapshot,
                and_(
                    TaskRequirementSnapshot.task_inspection_item_id == item_id,
                    TaskRequirementSnapshot.is_current.is_(True),
                ),
            )
            .where(InspectionTask.id == task_id)
        ).one()
        # 與入口相同的優先序：封存、任務狀態，最後才是需求修訂。
        expected_status = (
            "COMPLETED" if follow_up_result_id is not None else "IN_PROGRESS"
        )
        if status != expected_status:
            raise _api_error(ErrorCode.EVIDENCE_TASK_LOCKED, 409)
        if follow_up_result_id is not None:
            # 改善照片的目標列（有效的不符合結果與缺失）在取得寫鎖後重驗：
            # 渲染期間若被標準變更失效或被刪除，不得掛上照片。
            still_valid = session.execute(
                select(InspectionResult.id, ResultDeficiency.id)
                .select_from(InspectionResult)
                .outerjoin(
                    ResultDeficiency,
                    and_(
                        ResultDeficiency.id == deficiency_id,
                        ResultDeficiency.result_id == InspectionResult.id,
                        ResultDeficiency.task_id == task_id,
                    ),
                )
                .where(
                    InspectionResult.id == follow_up_result_id,
                    InspectionResult.task_id == task_id,
                    InspectionResult.outcome == "FAIL",
                    InspectionResult.voided_at.is_(None),
                )
                .execution_options(populate_existing=True)
            ).first()
            if still_valid is None or still_valid[1] is None:
                raise _api_error(
                    ErrorCode.INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID, 422
                )
        if (current_id, current_revision) != (snapshot.id, snapshot.revision):
            raise _api_error(ErrorCode.EVIDENCE_REQUIREMENT_CHANGED, 409)
        commit_attempted = True
        session.commit()
        committed = True
        session.refresh(evidence)
        return _response(session, evidence), False
    except IntegrityError:
        session.rollback()
        if not committed:
            cleanup_new_files(
                session,
                storage,
                saved_keys,
                commit_attempted=commit_attempted,
                lock_rows=[(InspectionTask, task_id)],
            )
        replay = replay_upload(
            session, task_id, upload_key, fingerprint, uploader.id
        )
        if replay is not None:
            return replay, True
        raise
    except Exception:
        try:
            session.rollback()
        except Exception:
            # 連線失效時無法確認結果；保留新檔交給盤點，不遮蔽原錯誤。
            logger.warning("上傳回滾未確認，保留新檔", exc_info=True)
        else:
            if not committed:
                cleanup_new_files(
                    session,
                    storage,
                    saved_keys,
                    commit_attempted=commit_attempted,
                    lock_rows=[(InspectionTask, task_id)],
                )
        raise


def authorize_photo_mutation(
    session: Session, task_id: UUID, photo_id: UUID, user: User
) -> tuple[Evidence, bool]:
    """FEV-R12：先覆核固定角色及拍照者，再檢查專案狀態與照片寫入狀態。

    權限在前：無權者不論專案是否結案／封存都得 403，不因 409 得知狀態。
    """
    from app.auth.access import permission_gaps
    from app.services.evidence_office import lock_photo
    from app.services.permissions import calculate_effective_access

    task = session.get(InspectionTask, task_id)
    if task is None:
        raise _api_error(ErrorCode.RESOURCE_NOT_FOUND, 404)
    access = calculate_effective_access(
        session, user_id=user.id, project_id=task.project_id
    )
    no_manage = permission_gaps(access, project_codes=("evidence.manage",))
    no_inspect = permission_gaps(
        access, project_codes=("inspection_task.inspect",)
    )
    if no_manage and no_inspect:
        raise _api_error(
            ErrorCode.RESOURCE_NOT_FOUND
            if task.status == "DRAFT"
            else ErrorCode.PERMISSION_DENIED,
            404 if task.status == "DRAFT" else 403,
        )
    if no_manage and task.status == "DRAFT":
        raise _api_error(ErrorCode.RESOURCE_NOT_FOUND, 404)
    photo = session.scalar(
        select(Evidence).where(
            Evidence.id == photo_id, Evidence.task_id == task_id
        )
    )
    if photo is None:
        raise _api_error(ErrorCode.RESOURCE_NOT_FOUND, 404)
    if no_manage and photo.created_by != user.id:
        raise _api_error(ErrorCode.PERMISSION_DENIED, 403)
    if no_manage:
        from app.services.project_lifecycle import lock_lifecycle

        # T7FIX：本人現場編修只在進行中專案有效；先持生命週期鎖再判，
        # 避免結案競爭時把欠內業寫入權的403改成409。
        project = lock_lifecycle(session, task.project_id, exclusive=False)
        if project.lifecycle_state != "ACTIVE":
            raise _api_error(ErrorCode.PERMISSION_DENIED, 403)
    # 通過權限後才取生命週期鎖並檢查結案／封存，持鎖到提交。
    require_task_writable(session, task_id)
    # 共用生命週期→單→照片鎖與引用註冊點，避免兩套優先順序漂移。
    photo, _, _ = lock_photo(
        session,
        task_id,
        photo_id,
        task_statuses=frozenset({"IN_PROGRESS"}),
    )
    no_read = permission_gaps(access, project_codes=("evidence.read",))
    return photo, not no_read


def photo_mutation_error(exc: APIError, raw: object) -> APIError:
    """SHT-R98：只為照片對應操作轉換鎖定錯誤，保留其他照片功能契約。"""
    if isinstance(raw, dict) and "point_ids" in raw:
        if exc.code == ErrorCode.EVIDENCE_TASK_LOCKED:
            return _api_error(ErrorCode.INSPECTION_RESULT_TASK_LOCKED, 409)
        if exc.code == ErrorCode.EVIDENCE_PHOTO_LOCKED and (
            isinstance(exc.details, dict)
            and exc.details.get("reason") in {"deleted", "voided"}
        ):
            return _api_error(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return exc


def mutate_photo(
    session: Session,
    task_id: UUID,
    photo_id: UUID,
    user: User,
    *,
    raw: object = None,
    delete_photo: bool = False,
) -> dict | None:
    """FEV-R10／R14：修改及軟刪除與稽核同交易，失敗不影響檔案。"""
    from sqlalchemy import delete

    from app.services.audit import record_audit_event
    from app.services.evidence_office import photo_response

    try:
        # SQLite 無列鎖；PATCH 等本文已釋放交易，先取寫鎖再重驗狀態。
        # DELETE 的登入 touch 已取得寫鎖，不重複啟動交易（FEV-D18）。
        if (
            session.get_bind().dialect.name == "sqlite"
            and not session.in_transaction()
        ):
            session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        try:
            photo, can_read = authorize_photo_mutation(
                session, task_id, photo_id, user
            )
        except APIError as exc:
            mapped = photo_mutation_error(exc, raw)
            if mapped is exc:
                raise
            raise mapped from exc
        points = sorted(
            str(value)
            for value in session.scalars(
                select(EvidencePointLink.source_point_id).where(
                    EvidencePointLink.evidence_id == photo.id,
                    EvidencePointLink.voided_at.is_(None),
                )
            )
        )
        before, after = {}, {}
        if delete_photo:
            photo.deleted_at = utc_now()
            photo.deleted_by = user.id
            record_audit_event(
                session,
                "evidence.photo_deleted",
                entity_id=photo.id,
                project_id=photo.project_id,
                task_id=photo.task_id,
                before={
                    "task_id": str(task_id),
                    "item_id": str(photo.task_inspection_item_id),
                    "caption": photo.caption,
                    "point_ids": points,
                },
                after=None,
            )
        else:
            if not isinstance(raw, dict) or set(raw) - {
                "caption",
                "point_ids",
            }:
                raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
            if "caption" in raw:
                caption = raw["caption"]
                if caption is not None and (
                    not isinstance(caption, str) or len(caption) > 500
                ):
                    raise _api_error(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
                if caption != photo.caption:
                    before["caption"], after["caption"] = (
                        photo.caption,
                        caption,
                    )
                    photo.caption = caption
            if "point_ids" in raw:
                values = raw["point_ids"]
                try:
                    if not isinstance(values, list):
                        raise ValueError("point_ids must be an array")
                    target = [UUID(value) for value in values]
                except (ValueError, TypeError, AttributeError) as exc:
                    raise _api_error(
                        ErrorCode.REQUEST_VALIDATION_FAILED, 422
                    ) from exc
                if len(set(target)) != len(target) or (
                    bool(target) == photo.is_overview
                ):
                    raise _api_error(ErrorCode.EVIDENCE_INVALID_TARGET, 422)
                current_points = set(
                    session.scalars(
                        select(TaskSnapshotPoint.source_point_id)
                        .join(TaskRequirementSnapshot)
                        .where(
                            TaskRequirementSnapshot.task_inspection_item_id
                            == photo.task_inspection_item_id,
                            TaskRequirementSnapshot.is_current.is_(True),
                        )
                    )
                )
                if not set(target) <= current_points:
                    raise _api_error(ErrorCode.EVIDENCE_INVALID_TARGET, 422)
                updated = sorted(str(value) for value in target)
                if points != updated:
                    before["point_ids"], after["point_ids"] = points, updated
                    existing_links = {
                        link.source_point_id: link
                        for link in session.scalars(
                            select(EvidencePointLink).where(
                                EvidencePointLink.evidence_id == photo.id
                            )
                        )
                    }
                    target_ids = set(target)
                    removed_ids = {
                        point_id
                        for point_id, link in existing_links.items()
                        if point_id not in target_ids
                        and link.voided_at is None
                    }
                    if removed_ids:
                        session.execute(
                            delete(EvidencePointLink).where(
                                EvidencePointLink.evidence_id == photo.id,
                                EvidencePointLink.source_point_id.in_(
                                    removed_ids
                                ),
                                EvidencePointLink.voided_at.is_(None),
                            )
                        )
                    for point_id in target:
                        link = existing_links.get(point_id)
                        if link is None:
                            session.add(
                                EvidencePointLink(
                                    evidence_id=photo.id,
                                    source_point_id=point_id,
                                    created_by=user.id,
                                    updated_by=user.id,
                                )
                            )
                        elif link.voided_at is not None:
                            link.voided_at = None
                            link.void_reason = None
                            link.updated_by = user.id
            if after:
                record_audit_event(
                    session,
                    "evidence.photo_updated",
                    entity_id=photo.id,
                    project_id=photo.project_id,
                    task_id=photo.task_id,
                    before=before,
                    after=after,
                )
        if after or delete_photo:
            photo.updated_by = user.id
        session.commit()
    except BaseException:
        session.rollback()
        raise
    if delete_photo:
        return None
    from app.services.evidence_office import can_edit_photos

    body = photo_response(
        session,
        photo,
        can_read=can_read,
        can_edit=can_edit_photos(session, user.id, photo.project_id),
    )
    body["uploaded_by"]["is_me"] = photo.created_by == user.id
    return body
