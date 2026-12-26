"""提交結果不確定時，以新的 DB 交易確認引用再清理 UUID 檔案。"""

import logging
from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.services.report_photo_assets import _key_is_referenced
from app.storage import Storage
from app.storage.lock import shared_deletion_lock

logger = logging.getLogger(__name__)


def cleanup_unreferenced_files(
    session: Session,
    storage: Storage,
    keys: Iterable[UUID],
    *,
    lock_rows: Iterable[tuple[type, UUID]] = (),
) -> None:
    """可重試的保守清理：不信任呼叫端交易，查詢失敗則保留供盤點。

    候選鍵必須是本次寫入或已取代的 UUID；不掃描目錄、不改 DB。
    ``lock_rows`` 是提交中的寫入者會鎖住的列（被更新的擁有者列，或新增列
    所參照的父列）：先在新交易取得列鎖並設逾時，逾時即保留檔案。
    每次重試均重新確認所有用途的引用，包含軟刪照片與報告快照。
    共用刪檔鎖涵蓋確認與刪除，保護線上備份的快照／複製視窗。
    """
    rows = tuple(dict.fromkeys(lock_rows))
    for key in dict.fromkeys(keys):
        try:
            with shared_deletion_lock():
                with Session(bind=session.get_bind()) as fresh:
                    if fresh.get_bind().dialect.name == "postgresql":
                        fresh.execute(text("SET LOCAL lock_timeout = '1s'"))
                    # 鎖住仍在提交中的寫入者：其外鍵或更新鎖會讓這裡等到
                    # 提交完成，之後才看得到新引用。列已不存在則沒有東西可等。
                    for model, row_id in rows:
                        fresh.scalar(
                            select(model.id)
                            .where(model.id == row_id)
                            .with_for_update()
                        )
                    if not _key_is_referenced(fresh, key):
                        try:
                            storage.delete(key)
                        except FileNotFoundError:
                            pass
        except Exception:
            # 無法確認未引用時不得猜測；殘檔仍由既有唯讀盤點列出。
            logger.warning("儲存檔案清理未完成 key=%s", key, exc_info=True)
