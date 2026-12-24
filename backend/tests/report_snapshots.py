"""報告快照的共用測試工廠（#1270）。

手寫快照一律由這裡補格式版本；格式再改變時只改這裡，不必逐一修測試。
"""

from typing import Any

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Report, ReportSnapshot
from app.services.report_generation import _snapshot_hash
from app.services.report_snapshot_format import (
    SNAPSHOT_FORMAT_KEY,
    SNAPSHOT_FORMAT_VERSION,
)


def snapshot_payload(**content: Any) -> dict[str, Any]:
    """回傳帶目前格式版本的快照內容。"""
    return {SNAPSHOT_FORMAT_KEY: SNAPSHOT_FORMAT_VERSION, **content}


def make_snapshot_outdated(
    session: Session, report: Report, *, version: int | None = None
) -> None:
    """把報告目前的預覽改成舊格式，並維持「沒有過期」。

    ``version`` 為 ``None`` 時拿掉版本，等同 v0.7.6 的快照。雜湊一起重算，
    才能證明擋下核發的是格式版本，不是雜湊不符。
    """
    session.refresh(report)
    snapshot = session.get(ReportSnapshot, report.snapshot_id)
    assert snapshot is not None
    payload = dict(snapshot.data_snapshot_json)
    payload.pop(SNAPSHOT_FORMAT_KEY, None)
    if version is not None:
        payload[SNAPSHOT_FORMAT_KEY] = version
    # 快照在應用程式內不可變；只有測試用 SQL 直接改寫。
    session.execute(
        update(ReportSnapshot)
        .where(ReportSnapshot.id == snapshot.id)
        .values(
            data_snapshot_json=payload,
            snapshot_sha256=_snapshot_hash(payload),
        )
    )
    assert report.preview_stale is False
    session.commit()
    session.expire_all()
