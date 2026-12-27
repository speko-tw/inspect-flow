"""FEV-R04、R13：共用覆蓋計算與分批照片查詢，不含呼叫者權限。"""

from __future__ import annotations

import base64
import binascii
import json
from collections import defaultdict
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import encode_page_cursor, page_cursor_key
from app.api.time_format import format_utc
from app.models import (
    AuditLog,
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionTask,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotPoint,
)
from app.services.evidence_images import (
    field_image_version,
    label_timezone,
    office_label_timezone,
)
from app.services.evidence_labels import (
    field_upload_time,
    system_labelled_photo_ids,
    uploader_display_name,
    wire_labels,
    with_system_uploader,
)

# FEV-R27／D22：10 分鐘是試用後可調的設計門檻。
NON_REALTIME_CAPTURE_SECONDS = 600


def calculate_photo_coverage(db: Session, task_id: UUID) -> dict:
    """FEV-R04：依目前快照及穩定項次識別計數，供完成驗證沿用。"""
    rows = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(
            TaskInspectionItem.task_id == task_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
    ).all()
    snapshot_ids = [snapshot.id for _, snapshot in rows]
    points = db.execute(
        select(TaskSnapshotPoint, TaskSnapshotEvidenceRequirement.min_count)
        .outerjoin(
            TaskSnapshotEvidenceRequirement,
            and_(
                TaskSnapshotEvidenceRequirement.point_id
                == TaskSnapshotPoint.id,
                TaskSnapshotEvidenceRequirement.evidence_type == "photo",
            ),
        )
        .where(TaskSnapshotPoint.snapshot_id.in_(snapshot_ids))
        .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
    ).all()
    active = (
        Evidence.task_id == task_id,
        Evidence.deleted_at.is_(None),
        Evidence.voided_at.is_(None),
    )
    # 文字更正仍可沿用舊修訂照片，不能以 snapshot_revision 限縮（R04）。
    counts = {
        (item_id, point_id): count
        for item_id, point_id, count in db.execute(
            select(
                Evidence.task_inspection_item_id,
                EvidencePointLink.source_point_id,
                func.count(),
            )
            .join(
                EvidencePointLink, EvidencePointLink.evidence_id == Evidence.id
            )
            .where(
                *active,
                Evidence.is_overview.is_(False),
                EvidencePointLink.voided_at.is_(None),
            )
            .group_by(
                Evidence.task_inspection_item_id,
                EvidencePointLink.source_point_id,
            )
        )
    }
    overviews = dict(
        db.execute(
            select(Evidence.task_inspection_item_id, func.count())
            .where(*active, Evidence.is_overview.is_(True))
            .group_by(Evidence.task_inspection_item_id)
        ).all()
    )
    by_snapshot = defaultdict(list)
    for point, minimum in points:
        by_snapshot[point.snapshot_id].append((point, minimum or 1))
    items = []
    all_satisfied = True
    for item, snapshot in rows:
        rendered_points = []
        for point, minimum in by_snapshot[snapshot.id]:
            count = counts.get((item.id, point.source_point_id), 0)
            satisfied = count >= minimum
            all_satisfied = all_satisfied and satisfied
            rendered_points.append(
                {
                    "id": str(point.source_point_id),
                    "sequence": point.sequence,
                    "title": point.title,
                    "min_count": minimum,
                    "photo_count": count,
                    "missing_count": max(0, minimum - count),
                    "satisfied": satisfied,
                }
            )
        items.append(
            {
                "item_id": str(item.id),
                "title": snapshot.title,
                "overview_count": overviews.get(item.id, 0),
                "points": rendered_points,
            }
        )
    return {"items": items, "all_points_satisfied": all_satisfied}


def calculate_photo_coverage_batch(db: Session, task_ids: list[UUID]) -> dict:
    """FEV-R04：以固定查詢數計算多張 Task 的有效照片覆蓋。"""
    if not task_ids:
        return {}
    rows = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(
            TaskInspectionItem.task_id.in_(task_ids),
            TaskRequirementSnapshot.is_current.is_(True),
        )
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
    ).all()
    snapshot_ids = [snapshot.id for _, snapshot in rows]
    points = db.execute(
        select(
            TaskSnapshotPoint,
            TaskSnapshotEvidenceRequirement.min_count,
        )
        .outerjoin(
            TaskSnapshotEvidenceRequirement,
            and_(
                TaskSnapshotEvidenceRequirement.point_id
                == TaskSnapshotPoint.id,
                TaskSnapshotEvidenceRequirement.evidence_type == "photo",
            ),
        )
        .where(TaskSnapshotPoint.snapshot_id.in_(snapshot_ids))
        .order_by(TaskSnapshotPoint.sequence, TaskSnapshotPoint.id)
    ).all()
    active = (
        Evidence.task_id.in_(task_ids),
        Evidence.deleted_at.is_(None),
        Evidence.voided_at.is_(None),
    )
    counts = {
        (task_id, item_id, point_id): count
        for task_id, item_id, point_id, count in db.execute(
            select(
                Evidence.task_id,
                Evidence.task_inspection_item_id,
                EvidencePointLink.source_point_id,
                func.count(),
            )
            .join(
                EvidencePointLink,
                EvidencePointLink.evidence_id == Evidence.id,
            )
            .where(
                *active,
                Evidence.is_overview.is_(False),
                EvidencePointLink.voided_at.is_(None),
            )
            .group_by(
                Evidence.task_id,
                Evidence.task_inspection_item_id,
                EvidencePointLink.source_point_id,
            )
        )
    }
    overviews = {
        (task_id, item_id): count
        for task_id, item_id, count in db.execute(
            select(
                Evidence.task_id,
                Evidence.task_inspection_item_id,
                func.count(),
            )
            .where(*active, Evidence.is_overview.is_(True))
            .group_by(Evidence.task_id, Evidence.task_inspection_item_id)
        ).all()
    }
    item_task = {item.id: item.task_id for item, _ in rows}
    by_snapshot = defaultdict(list)
    for point, minimum in points:
        by_snapshot[point.snapshot_id].append((point, minimum or 1))
    rendered: dict[UUID, list[dict]] = {task_id: [] for task_id in task_ids}
    satisfied_by_task = {task_id: True for task_id in task_ids}
    for item, snapshot in rows:
        task_id = item_task[item.id]
        rendered_points = []
        for point, minimum in by_snapshot[snapshot.id]:
            count = counts.get((task_id, item.id, point.source_point_id), 0)
            satisfied = count >= minimum
            satisfied_by_task[task_id] &= satisfied
            rendered_points.append(
                {
                    "id": str(point.source_point_id),
                    "sequence": point.sequence,
                    "title": point.title,
                    "min_count": minimum,
                    "photo_count": count,
                    "missing_count": max(0, minimum - count),
                    "satisfied": satisfied,
                }
            )
        rendered[task_id].append(
            {
                "item_id": str(item.id),
                "title": snapshot.title,
                "overview_count": overviews.get((task_id, item.id), 0),
                "points": rendered_points,
            }
        )
    return {
        task_id: {
            "items": rendered[task_id],
            "all_points_satisfied": satisfied_by_task[task_id],
        }
        for task_id in task_ids
    }


def _encode_cursor(scope: dict, keys: list) -> str:
    payload = {"scope": scope, "keys": keys}
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_cursor(cursor: str | None, scope: dict) -> list | None:
    if cursor is None:
        return None
    try:
        if len(cursor) > 4096:
            raise ValueError("cursor too long")
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        payload = json.loads(raw)
        if (
            not isinstance(payload, dict)
            or set(payload) != {"scope", "keys"}
            or payload["scope"] != scope
            or not isinstance(payload["keys"], list)
            or _encode_cursor(scope, payload["keys"]) != cursor
        ):
            raise ValueError("invalid cursor scope")
        return payload["keys"]
    except (ValueError, TypeError, binascii.Error, RecursionError) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc


def _invalid_cursor() -> APIError:
    return APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)


def _resolved_labels(evidence: Evidence, system_ids: set[UUID]) -> dict:
    labels = with_system_uploader(
        dict(evidence.label_source), evidence, system_ids
    )
    overrides = evidence.label_layer.get("overrides", {})
    for source, target in (
        ("project_name", "project_name"),
        ("item_name", "item_title"),
        ("inspection_location", "location"),
    ):
        if source in overrides:
            labels[target] = overrides[source]
    return wire_labels(labels)


def serialize_photos(
    db: Session,
    photos: list[Evidence],
    *,
    user_id: UUID,
    office: bool,
    task: InspectionTask,
) -> list[dict]:
    """FEV-R13、R24：分批取兩版與對應，明列現場可見欄位。"""
    if not photos:
        return []
    from app.services.permissions import calculate_effective_access
    from app.services.report_references import photo_report_references

    identifiers = [photo.id for photo in photos]

    access = calculate_effective_access(
        db, user_id=user_id, project_id=task.project_id
    )
    can_edit = access.is_admin or "evidence.manage" in (
        access.project_permissions
    )
    references = photo_report_references(
        db,
        identifiers,
        include_history=(
            access.is_admin
            or "report.read_history" in access.project_permissions
        ),
    )
    variants: dict[UUID, dict[str, EvidenceVariant]] = defaultdict(dict)
    for variant in db.scalars(
        select(EvidenceVariant).where(
            EvidenceVariant.evidence_id.in_(identifiers)
        )
    ):
        variants[variant.evidence_id][variant.variant_type] = variant
    links: dict[UUID, list[str]] = defaultdict(list)
    for photo_id, point_id in db.execute(
        select(
            EvidencePointLink.evidence_id, EvidencePointLink.source_point_id
        )
        .where(
            EvidencePointLink.evidence_id.in_(identifiers),
            EvidencePointLink.voided_at.is_(None),
        )
        .order_by(EvidencePointLink.source_point_id)
    ):
        links[photo_id].append(str(point_id))
    sequences: dict[UUID, list[int]] = defaultdict(list)
    if office:
        # FEV-R16：以照片保存的修訂查序號，不以目前快照推測歷史項次。
        rows = db.execute(
            select(Evidence.id, TaskSnapshotPoint.sequence)
            .join(
                TaskRequirementSnapshot,
                and_(
                    TaskRequirementSnapshot.task_inspection_item_id
                    == Evidence.task_inspection_item_id,
                    TaskRequirementSnapshot.revision
                    == Evidence.snapshot_revision,
                ),
            )
            .join(
                EvidencePointLink,
                EvidencePointLink.evidence_id == Evidence.id,
            )
            .join(
                TaskSnapshotPoint,
                and_(
                    TaskSnapshotPoint.snapshot_id
                    == TaskRequirementSnapshot.id,
                    TaskSnapshotPoint.source_point_id
                    == EvidencePointLink.source_point_id,
                ),
            )
            .where(Evidence.id.in_(identifiers))
            .where(EvidencePointLink.voided_at.is_(None))
            .order_by(Evidence.id, TaskSnapshotPoint.sequence)
        )
        for photo_id, sequence in rows:
            sequences[photo_id].append(sequence)
    system_ids = system_labelled_photo_ids(db, photos)
    result = []
    for photo in photos:
        versions = variants[photo.id]
        field = versions["FIELD"]
        rule = versions["OFFICE"].label_rule or {}
        data = {
            "id": str(photo.id),
            "report_references": references.get(photo.id, []),
            "image_version": field_image_version(field.sha256),
            "item_id": str(photo.task_inspection_item_id),
            "is_overview": photo.is_overview,
            "point_ids": links[photo.id],
            "caption": photo.caption,
            "captured_at": (
                format_utc(photo.captured_at) if photo.captured_at else None
            ),
            "uploaded_at": format_utc(
                field_upload_time(photo.label_source, photo.created_at)
            ),
            "uploaded_by": {
                "name_zh": uploader_display_name(photo, system_ids),
                "is_me": photo.created_by == user_id,
            },
            "capture_source": photo.capture_source,
            "layer": photo.label_layer,
            "labels": _resolved_labels(photo, system_ids),
            "label_timezone": (
                office_label_timezone(rule) if office else label_timezone()
            ),
            "layer_render": {
                key: rule.get(key)
                for key in ("render_state", "effective_size")
            },
            "width": field.width,
            "height": field.height,
            "byte_size": field.byte_size,
        }
        if office:
            data.update(
                {
                    "task_id": str(task.id),
                    "project_id": str(task.project_id),
                    "snapshot_revision": photo.snapshot_revision,
                    "point_sequences": sequences[photo.id],
                    "uploader_snapshot": photo.uploader_snapshot,
                    "deleted_at": (
                        format_utc(photo.deleted_at)
                        if photo.deleted_at
                        else None
                    ),
                    "voided_at": (
                        format_utc(photo.voided_at)
                        if photo.voided_at
                        else None
                    ),
                    "void_reason": photo.void_reason,
                    "has_layer_overrides": bool(
                        photo.label_layer.get("overrides")
                    ),
                    "is_non_realtime_capture": (
                        photo.capture_source == "library"
                        or photo.captured_at is None
                        or abs(
                            (
                                field_upload_time(
                                    photo.label_source, photo.created_at
                                )
                                - photo.captured_at
                            ).total_seconds()
                        )
                        > NON_REALTIME_CAPTURE_SECONDS
                    ),
                    "variants": {
                        name.lower(): {
                            "width": variant.width,
                            "height": variant.height,
                            "byte_size": variant.byte_size,
                            "sha256": variant.sha256,
                            # 編修參數只給能編修的人（工程師以上）；查核與
                            # 查閱人員看圖與說明就夠，不需要知道怎麼修的。
                            **(
                                {"edit_params": variant.edit_params}
                                if can_edit
                                else {}
                            ),
                        }
                        for name, variant in versions.items()
                    },
                }
            )
        result.append(data)
    return result


def list_photos(
    db: Session,
    task: InspectionTask,
    *,
    user_id: UUID,
    office: bool,
    cursor: str | None,
    limit: int,
    item_id: UUID | None,
    voided: bool | None = None,
    deleted: bool | None = None,
    include_history: bool = True,
) -> dict:
    """FEV-AC20：按項目、總覽優先、上傳時間與 UUID 穩定分頁。

    ``include_history`` 為假時（專案查閱人員，FEV-R12）固定排除已作廢與
    已刪除照片；游標範圍仍只依呼叫端傳入的篩選值，不因此改變。
    """
    scope = {
        "kind": "office" if office else "field",
        "task": str(task.id),
        "item": str(item_id) if item_id else None,
        "voided": voided,
        "deleted": deleted,
    }
    overview_order = case((Evidence.is_overview.is_(True), 0), else_=1)
    columns = (
        TaskInspectionItem.created_at,
        TaskInspectionItem.id,
        overview_order,
        Evidence.created_at,
        Evidence.id,
    )
    statement = (
        select(Evidence, TaskInspectionItem.created_at)
        .join(
            TaskInspectionItem,
            TaskInspectionItem.id == Evidence.task_inspection_item_id,
        )
        .where(
            Evidence.task_id == task.id,
            Evidence.project_id == task.project_id,
            Evidence.result_id.is_(None),
            TaskInspectionItem.task_id == task.id,
            TaskInspectionItem.project_id == task.project_id,
        )
    )
    if item_id is not None:
        statement = statement.where(
            Evidence.task_inspection_item_id == item_id
        )
    for column, value in (
        (Evidence.voided_at, voided if office and include_history else False),
        (
            Evidence.deleted_at,
            deleted if office and include_history else False,
        ),
    ):
        if value is not None:
            statement = statement.where(
                column.is_not(None) if value else column.is_(None)
            )
    keys = _decode_cursor(cursor, scope)
    if keys is not None:
        if (
            len(keys) != 3
            or not isinstance(keys[0], str)
            or type(keys[1]) is not int
            or keys[1] not in (0, 1)
            or not isinstance(keys[2], str)
        ):
            raise _invalid_cursor()
        item_key = page_cursor_key(keys[0])
        photo_key = page_cursor_key(keys[2])
        assert item_key is not None and photo_key is not None
        values = (*item_key, keys[1], *photo_key)
        statement = statement.where(
            or_(
                *(
                    and_(
                        *(columns[j] == values[j] for j in range(i)),
                        columns[i] > values[i],
                    )
                    for i in range(len(columns))
                )
            )
        )
    rows = db.execute(statement.order_by(*columns).limit(limit + 1)).all()
    next_cursor = None
    if len(rows) > limit:
        last, item_created_at = rows[limit - 1]
        next_cursor = _encode_cursor(
            scope,
            [
                encode_page_cursor(
                    item_created_at, last.task_inspection_item_id
                ),
                0 if last.is_overview else 1,
                encode_page_cursor(last.created_at, last.id),
            ],
        )
    return {
        "items": serialize_photos(
            db,
            [row[0] for row in rows[:limit]],
            user_id=user_id,
            office=office,
            task=task,
        ),
        "next_cursor": next_cursor,
    }


def layer_history(
    db: Session,
    task: InspectionTask,
    photo: Evidence,
    *,
    cursor: str | None,
    limit: int,
) -> dict:
    """FEV-R24：只讀本照片的圖層事件，不擴張全域稽核入口。"""
    scope = {
        "kind": "layer_history",
        "task": str(task.id),
        "photo": str(photo.id),
        "project": str(task.project_id),
    }
    statement = select(AuditLog).where(
        AuditLog.project_id == task.project_id,
        AuditLog.entity_type == "evidence",
        AuditLog.entity_id == photo.id,
        AuditLog.event_type == "evidence.layer_updated",
    )
    keys = _decode_cursor(cursor, scope)
    if keys is not None:
        if len(keys) != 1 or not isinstance(keys[0], str):
            raise _invalid_cursor()
        key = page_cursor_key(keys[0])
        assert key is not None
        statement = statement.where(
            or_(
                AuditLog.created_at < key[0],
                and_(AuditLog.created_at == key[0], AuditLog.id < key[1]),
            )
        )
    rows = list(
        db.scalars(
            statement.order_by(
                AuditLog.created_at.desc(), AuditLog.id.desc()
            ).limit(limit + 1)
        )
    )
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        next_cursor = _encode_cursor(
            scope, [encode_page_cursor(last.created_at, last.id)]
        )
    return {
        "items": [
            {
                "id": str(row.id),
                "actor": {
                    "id": str(row.created_by) if row.created_by else None,
                    "snapshot": row.actor_snapshot,
                },
                "occurred_at": format_utc(row.created_at),
                "before": row.before,
                "after": row.after,
            }
            for row in rows[:limit]
        ],
        "next_cursor": next_cursor,
    }
