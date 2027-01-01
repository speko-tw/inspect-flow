"""FEV-R13、R22：固定一般、更正與改善照片的標示來源契約。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.time_format import normalize_utc_text
from app.models.task_corrections import TaskCorrection
from app.models.task_requirement_snapshot import (
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.models.user import User

# FEV-R13、R22（#946）：內建系統帳號依 DOM-R50 沒有姓名，標示與 API 一律
# 以這個固定文字顯示，「未記錄」只留給真的缺資料的情況。
SYSTEM_UPLOADER_NAME = "系統管理員"


def uploader_label_name(user: User) -> str | None:
    """上傳者寫進標示來源的姓名：系統帳號固定為「系統管理員」。"""
    return SYSTEM_UPLOADER_NAME if user.is_system else user.name_zh


def system_labelled_photo_ids(session: Session, photos: list) -> set[UUID]:
    """目前標示上的上傳者是系統帳號的照片。

    標示上的人是「最近一次更正取代的操作者」，沒有更正才是建立者；
    更正取代只改 label_source，不動 created_by（權限語意不變），所以要
    從更正紀錄判斷（FEV-AC34）。系統帳號旗標不會變動（DOM-R50），讀取時
    判斷即可涵蓋舊照片。
    """
    if not photos:
        return set()
    responsible = {photo.id: photo.created_by for photo in photos}
    for target_id, corrected_by in session.execute(
        select(TaskCorrection.target_id, TaskCorrection.created_by)
        .where(
            TaskCorrection.target_type == "PHOTO_FIELD_VERSION",
            TaskCorrection.target_id.in_(responsible),
        )
        .order_by(TaskCorrection.created_at, TaskCorrection.id)
    ):
        responsible[target_id] = corrected_by
    system_users = set(
        session.scalars(
            select(User.id).where(
                User.id.in_(set(responsible.values())),
                User.is_system.is_(True),
            )
        )
    )
    return {
        photo_id
        for photo_id, user_id in responsible.items()
        if user_id in system_users
    }


def uploader_display_name(photo, system_ids: set[UUID]) -> str | None:
    """照片 API 的上傳者顯示名稱，與標示的檢驗人員同一個來源。

    系統帳號固定「系統管理員」；其餘取標示來源的姓名（更正取代後是更正
    者），缺值時退回建立當下的身分快照，日後改名不影響（FEV-R13）。
    """
    if photo.id in system_ids:
        return SYSTEM_UPLOADER_NAME
    return photo.label_source.get("uploader_name") or (
        photo.uploader_snapshot.get("name_zh")
    )


def with_system_uploader(labels: dict, photo, system_ids: set[UUID]) -> dict:
    """舊系統帳號照片的來源缺姓名時，編修器與重新合成也補「系統管理員」。

    只補回傳值與合成輸入，不改寫保存的 label_source，也不重畫既有檔案。
    """
    if photo.id in system_ids and not labels.get("uploader_name"):
        return {**labels, "uploader_name": SYSTEM_UPLOADER_NAME}
    return labels


@dataclass(frozen=True)
class ImprovementLabelContext:
    """由有效改善結果追溯的任務、項目快照與專案來源。"""

    result_id: UUID
    is_effective: bool
    is_nonconforming: bool
    task_id: UUID
    task_inspection_item_id: UUID
    snapshot_revision: int
    project_name: str | None
    item_title: str | None
    zone_name: str | None
    location_text: str | None


def _location(zone_name: str | None, location_text: str | None) -> str:
    return "／".join(value for value in (zone_name, location_text) if value)


def build_label_source(
    *,
    source_kind: Literal["normal", "correction", "improvement"],
    project_name: str | None,
    item_title: str | None,
    zone_name: str | None,
    location_text: str | None,
    uploader_name: str | None,
    uploaded_at: datetime,
    captured_at: datetime | None = None,
    result_id: UUID | None = None,
    resolve_result: Callable[[UUID], ImprovementLabelContext | None]
    | None = None,
    points: list[dict] | None = None,
) -> dict:
    """FEV-AC32、AC34：來源只取本次任務或有效改善結果快照。"""
    if source_kind not in {"normal", "correction", "improvement"}:
        raise ValueError("unknown evidence label source kind")
    if source_kind == "improvement":
        if result_id is None or resolve_result is None:
            raise ValueError("improvement upload requires a result")
        context = resolve_result(result_id)
        if (
            context is None
            or context.result_id != result_id
            or not context.is_effective
            or not context.is_nonconforming
            or context.snapshot_revision < 1
        ):
            raise ValueError("improvement result is not an effective finding")
        project_name = context.project_name
        item_title = context.item_title
        zone_name = context.zone_name
        location_text = context.location_text
    elif result_id is not None or resolve_result is not None:
        raise ValueError("result is only valid for improvement uploads")
    source = {
        "project_name": project_name,
        "item_title": item_title,
        "location": _location(zone_name, location_text),
        "uploader_name": uploader_name,
        "uploaded_at": uploaded_at.isoformat().replace("+00:00", "Z"),
        "captured_at": (
            captured_at.isoformat().replace("+00:00", "Z")
            if captured_at
            else None
        ),
    }
    # 整體照片沒有檢查項目；舊資料也沒有這個鍵，一律當成不印。
    if points:
        source["points"] = points
    return source


def label_points(
    session: Session,
    item_id: UUID,
    revision: int,
    source_point_ids: list[UUID],
) -> list[dict]:
    """FEV-R22：標示要印的檢查項目（序號與名稱），依序號排序。

    名稱取照片或結果保存的需求快照修訂；該修訂沒有的項目（上傳後才
    加選的）退回目前快照。結果寫進標示來源後就不再回查。
    """
    if not source_point_ids:
        return []
    rows = session.execute(
        select(
            TaskSnapshotPoint.source_point_id,
            TaskSnapshotPoint.sequence,
            TaskSnapshotPoint.title,
            TaskRequirementSnapshot.revision,
        )
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(
            TaskRequirementSnapshot.task_inspection_item_id == item_id,
            (TaskRequirementSnapshot.revision == revision)
            | TaskRequirementSnapshot.is_current.is_(True),
            TaskSnapshotPoint.source_point_id.in_(source_point_ids),
        )
    )
    found: dict[UUID, dict] = {}
    for point_id, sequence, title, row_revision in rows:
        if row_revision == revision or point_id not in found:
            found[point_id] = {"sequence": sequence, "title": title}
    return sorted(found.values(), key=lambda point: point["sequence"])


def wire_labels(labels: dict) -> dict:
    """輸出用的標示文字：兩個時間一律到秒、Z 結尾（KD-14）。

    保存的來源時間帶微秒（拍攝延遲的判斷要用），只在輸出時截斷。
    """
    return {
        **labels,
        "points": labels.get("points") or [],
        "uploaded_at": normalize_utc_text(labels.get("uploaded_at")),
        "captured_at": normalize_utc_text(labels.get("captured_at")),
    }


def field_upload_time(source: dict, created_at: datetime) -> datetime:
    """FEV-AC34：換圖以本次來源時間判斷拍攝延遲，舊資料退回建立時間。"""
    value = source.get("uploaded_at")
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is not None:
                return parsed.astimezone(UTC)
        except (ValueError, OverflowError):
            pass
    return created_at
