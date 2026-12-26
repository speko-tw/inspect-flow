"""查驗域跨資料庫列鎖：相同列、相同升冪順序（SHT 鎖序第 5 點）。"""

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.db.base import TimestampedBase


def lock_rows[Row: TimestampedBase](
    session: Session,
    model: type[Row],
    ids: Iterable[UUID],
    *,
    shared: bool = False,
) -> list[Row]:
    """鎖指定列直到交易結束，並重新讀取鎖後狀態。

    SQLite 沒有列鎖；no-op UPDATE 在讀取判斷前取得寫鎖。呼叫者負責
    先取得專案生命週期鎖，再依全域層級呼叫，不在此偷偷提交交易。
    """
    ordered = sorted(set(ids))
    if not ordered:
        return []
    statement = select(model).where(model.id.in_(ordered)).order_by(model.id)
    if session.get_bind().dialect.name == "sqlite":
        for identity in ordered:
            session.execute(
                update(model)
                .where(model.id == identity)
                .values(updated_at=model.updated_at)
                .execution_options(synchronize_session=False)
            )
    else:
        statement = statement.with_for_update(read=shared)
    return list(
        session.scalars(statement.execution_options(populate_existing=True))
    )
