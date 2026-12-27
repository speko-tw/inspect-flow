"""SUP-R49、PR-02：圖片暫存走既有 Storage，資料庫只存 UUID 與大小。"""

import io
import logging
import os
from pathlib import Path
from uuid import UUID

from sqlalchemy import event, make_url, select
from sqlalchemy.orm import Session

from app.db.settings import get_database_url
from app.models import SupportContent
from app.storage import LocalStorage

logger = logging.getLogger(__name__)
_KEY = "support_storage_changes"


def storage() -> LocalStorage:
    """專用目錄不與 Evidence 混用，預設位在資料庫持久卷。"""
    database = make_url(get_database_url())
    data_root = (
        Path("/data")
        if Path("/data").is_dir()
        else (Path(__file__).resolve().parents[2] / "data")
    )
    sqlite_file = database.database
    if (
        database.get_backend_name() == "sqlite"
        and isinstance(sqlite_file, str)
        and sqlite_file not in {"", ":memory:"}
    ):
        data_root = Path(sqlite_file).resolve().parent
    root = Path(
        os.environ.get("INSPECTFLOW_SUPPORT_STORAGE_ROOT")
        or data_root / "support-reports"
    )
    if not root.is_absolute():
        raise ValueError("support storage root must be absolute")
    return LocalStorage(root)


def save(db: Session, payload: bytes) -> UUID:
    """先保存、追蹤回滾；程序崩潰的孤兒由持 gate 的清理補回。"""
    target = storage()
    key = target.save(io.BytesIO(payload))
    changes = db.info.setdefault(_KEY, {"new": [], "delete": []})
    changes["new"].append((target, key))
    return key


def remove(db: Session, keys: list[UUID]) -> None:
    """只有資料庫提交後才刪實體檔，失敗由下次清理重試。"""
    if not keys:
        return
    try:
        target = storage()
        changes = db.info.setdefault(_KEY, {"new": [], "delete": []})
        changes["delete"].extend((target, key) for key in keys)
    except (OSError, ValueError):
        logger.warning("support storage cleanup_pending")


def prune_orphans(db: Session) -> None:
    """呼叫端已持全域 gate；沒有未提交上傳可被誤當孤兒。"""
    referenced = set(db.scalars(select(SupportContent.image_key)))
    try:
        target = storage()
        # 回報清理可容忍外部掛載的管理項目，不改共用 Storage 的嚴格盤點。
        keys = list(_managed_keys(target))
        remove(db, [key for key in keys if key not in referenced])
    except (OSError, ValueError):
        logger.warning("support storage cleanup_pending")


def _managed_keys(target: LocalStorage):
    try:
        yield from target.iter_keys()
        return
    except ValueError:
        logger.warning("support storage cleanup_pending")
    # 共用介面遇到未知項目會中止，這裡逐項辨識並略過，避免拖累其他郵件。
    for path in target.root.iterdir():
        try:
            key = UUID(path.name)
            if (
                path.name != str(key)
                or path.is_symlink()
                or not path.is_file()
            ):
                raise ValueError("unmanaged entry")
        except (OSError, ValueError):
            logger.warning("support storage cleanup_pending")
            continue
        yield key


def _delete_all(entries) -> None:
    for target, key in entries:
        try:
            target.delete(key)
        except (OSError, ValueError):
            logger.warning("support storage cleanup_pending")


@event.listens_for(Session, "after_commit")
def _committed(db: Session) -> None:
    changes = db.info.pop(_KEY, None)
    if changes:
        _delete_all(changes["delete"])


@event.listens_for(Session, "after_rollback")
def _rolled_back(db: Session) -> None:
    changes = db.info.pop(_KEY, None)
    if changes:
        _delete_all(changes["new"])
