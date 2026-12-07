"""FEV-R13、R22：固定一般、更正與改善照片的標示來源契約。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.user import User

# FEV-R13、R22（#946）：內建系統帳號依 DOM-R50 沒有姓名，標示與 API 一律
# 以這個固定文字顯示，「未記錄」只留給真的缺資料的情況。
SYSTEM_UPLOADER_NAME = "系統管理員"


def uploader_label_name(user: User) -> str | None:
    """上傳者寫進標示來源的姓名：系統帳號固定為「系統管理員」。"""
    return SYSTEM_UPLOADER_NAME if user.is_system else user.name_zh


def uploader_display_names(
    session: Session, photos: list
) -> dict[UUID, str | None]:
    """照片 API 的上傳者顯示名稱，以 created_by 對照目前帳號是否為系統帳號。

    系統帳號旗標不會變動（DOM-R50），所以讀取時判斷即可涵蓋舊照片；
    其餘帳號沿用寫入當下的身分快照姓名，日後改名不影響（FEV-R13）。
    """
    owners = {photo.created_by for photo in photos}
    system_ids = (
        set(
            session.scalars(
                select(User.id).where(
                    User.id.in_(owners), User.is_system.is_(True)
                )
            )
        )
        if owners
        else set()
    )
    return {
        photo.id: (
            SYSTEM_UPLOADER_NAME
            if photo.created_by in system_ids
            else photo.uploader_snapshot.get("name_zh")
        )
        for photo in photos
    }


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
    result_id: UUID | None = None,
    resolve_result: Callable[[UUID], ImprovementLabelContext | None]
    | None = None,
) -> dict[str, str | None]:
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
    return {
        "project_name": project_name,
        "item_title": item_title,
        "location": _location(zone_name, location_text),
        "uploader_name": uploader_name,
        "uploaded_at": uploaded_at.isoformat().replace("+00:00", "Z"),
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
