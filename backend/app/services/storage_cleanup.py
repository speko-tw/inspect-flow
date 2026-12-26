"""新檔與舊檔的清理規則（#1296）。

清理分三種，每個呼叫點只能屬於其中一種：

- **新檔、尚未嘗試提交**（``cleanup_new_files(commit_attempted=False)``）：
  寫入在發出 COMMIT 之前就失敗（取鎖逾時、驗證失敗、狀態衝突），新檔
  不可能被任何已提交的列引用，直接刪除；不取儲存刪除鎖，也不重查。
  線上備份只複製目錄裡實際存在的檔案，並容許未被引用的檔案中途消失，
  所以備份進行中直接刪除這種檔案是安全的。
- **新檔、已嘗試提交**（``commit_attempted=True``）：提交結果可能未知，
  走 ``cleanup_unreferenced_files`` 的保守清理。
- **舊檔、已確認提交之後**：直接呼叫 ``cleanup_unreferenced_files``；
  同樣重新確認引用，失敗就保留。

寫入流程自己記錄「是否已嘗試提交」：在呼叫 ``commit()`` 之前設為
``True``。由呼叫端的 ``commit()`` 觸發的佇列式清理（報告產製、樣板）
用 ``commit_attempted(session)``，它在每次 ``before_commit`` 時記錄。
"""

import logging
from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import event, select, text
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


_ATTEMPTED_KEY = "storage_cleanup_commit_attempted"


@event.listens_for(Session, "before_commit")
def _note_commit_attempt(session: Session) -> None:
    session.info[_ATTEMPTED_KEY] = True


def commit_attempted(session: Session) -> bool:
    """自上次 ``reset_commit_attempt`` 起，是否曾呼叫過 ``commit()``。"""
    return bool(session.info.get(_ATTEMPTED_KEY, False))


def reset_commit_attempt(session: Session) -> None:
    """新檔落盤後、提交前呼叫，讓之後的判斷只看這次寫入的提交。"""
    session.info.pop(_ATTEMPTED_KEY, None)


def cleanup_new_files(
    session: Session,
    storage: Storage,
    keys: Iterable[UUID],
    *,
    commit_attempted: bool,
    lock_rows: Iterable[tuple[type, UUID]] = (),
) -> None:
    """清掉這次寫入剛存的新檔；依是否嘗試過提交決定怎麼清。

    沒嘗試提交：新檔不可能被引用，直接刪除，不取儲存刪除鎖（備份持有
    該鎖時也能清乾淨）。嘗試過提交：結果可能未知，走保守清理。
    """
    if commit_attempted:
        cleanup_unreferenced_files(session, storage, keys, lock_rows=lock_rows)
        return
    for key in dict.fromkeys(keys):
        try:
            storage.delete(key)
        except FileNotFoundError:
            pass
        except Exception:
            logger.warning("新檔清理未完成 key=%s", key, exc_info=True)
