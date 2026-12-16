"""備份與資料完整性報告共用的維運工具（DPL-R13、DPL-R14）。

這兩支指令都在部署端的終端、以服務使用者執行；本模組只放兩者共用、
且不碰應用程式資料模型的小工具，例如以唯讀 URI 開啟 SQLite、計算
sha256、取得 Alembic head。
"""

import hashlib
import os
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import NullPool

from app.db.settings import get_database_url
from app.storage import get_storage_settings

BACKEND_DIR = Path(__file__).resolve().parents[2]
# 與 manifest 一起寫入備份，供部署端判斷格式；欄位不相容時才遞增。
MANIFEST_SCHEMA = 1
MANIFEST_KIND = "inspectflow-backup"
MANIFEST_NAME = "manifest.json"
BACKUP_DATABASE = "database/inspectflow.db"
BACKUP_UPLOADS = "uploads"
_CHUNK = 1024 * 1024


class OpsError(Exception):
    """維運指令無法開始或無法完成；訊息直接給部署人員看。"""


def utc_now() -> datetime:
    """回傳帶時區的 UTC 現在時間；集中在此方便測試替換。"""
    return datetime.now(UTC)


def iso_utc(moment: datetime) -> str:
    """以 ``2026-12-13T01:02:03Z`` 格式輸出，manifest 與報告共用。"""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path, check: Callable[[], None] | None = None) -> str:
    """串流計算檔案 sha256，避免大型照片一次讀進記憶體。

    ``check`` 在每讀一塊之前呼叫（例如整體時限檢查），讓大檔或慢磁碟
    也能在中途中止；沒有傳入時行為不變。
    """
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        while True:
            if check is not None:
                check()
            chunk = source.read(_CHUNK)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def resolve_database_path(explicit: str | None) -> Path:
    """決定要操作的 SQLite 檔；只接受既有的檔案資料庫。

    未指定時沿用應用程式的 ``INSPECTFLOW_DATABASE_URL``，確保容器內
    不必重複設定。PostgreSQL 與記憶體資料庫不在這兩支指令的範圍。
    """
    if explicit:
        path = Path(explicit)
    else:
        url = make_url(get_database_url())
        if url.get_backend_name() != "sqlite":
            raise OpsError("only SQLite databases are supported")
        if not url.database or url.database == ":memory:":
            raise OpsError("an existing SQLite database file is required")
        path = Path(url.database)
    path = path.resolve()
    if not path.is_file():
        raise OpsError(f"database file not found: {path}")
    return path


def resolve_uploads_root(explicit: str | None) -> Path:
    """決定照片儲存根目錄；未指定時沿用照片儲存設定。"""
    try:
        root = Path(explicit) if explicit else get_storage_settings().root
    except ValueError as error:
        raise OpsError(str(error)) from error
    return root.resolve()


def _driver_connection(url: Any) -> Any:
    """DBF-R01：只經 SQLAlchemy 取得 SQLite 的 DBAPI 連線（代理物件）。

    不用連線池，所以 ``close()`` 就是真的關閉。
    """
    engine = create_engine(
        url, poolclass=NullPool, connect_args={"timeout": 30}
    )
    # 回傳連線代理而非 driver_connection：代理被回收時連線會跟著關閉。
    return engine.raw_connection()


# DBAPI 例外型別：由 SQLAlchemy 的 SQLite 方言取得，不直接匯入驅動程式。
_DBAPI = cast(Any, create_engine("sqlite://").dialect.dbapi)
DB_ERRORS: tuple[type[BaseException], ...] = (
    _DBAPI.Error,
    SQLAlchemyError,
)
DATABASE_ERROR: type[BaseException] = _DBAPI.DatabaseError


def open_readonly(path: Path) -> Any:
    """以 ``mode=ro`` URI 開啟資料庫，並再以 ``query_only`` 加一層保護。

    回傳 DBAPI 連線代理（``.driver_connection`` 是原生連線，備份 API
    需要）；唯讀連線仍可能替 WAL 模式的資料庫建立空的 ``-wal``／
    ``-shm`` 輔助檔，但不會改動資料庫主檔本身。
    """
    url = make_url("sqlite://").set(database=f"file:{path.resolve()}")
    url = url.update_query_dict({"mode": "ro", "uri": "true"})
    connection = _driver_connection(url)
    # db-dependency: sqlite
    connection.execute("PRAGMA query_only=ON")
    return connection


def open_writable(path: Path) -> Any:
    """開啟（必要時建立）可寫的 SQLite 檔，供備份快照的目的端使用。"""
    url = make_url("sqlite://").set(database=str(path))
    return _driver_connection(url)


def alembic_heads() -> tuple[str, ...]:
    """讀取程式碼內 migration 鏈的 head；映像內與 backend 目錄結構相同。"""
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    return tuple(sorted(ScriptDirectory.from_config(config).get_heads()))


def is_within(path: Path, parent: Path) -> bool:
    """判斷 ``path`` 是否在 ``parent`` 之內（兩者皆先解析符號連結）。"""
    resolved, base = path.resolve(), parent.resolve()
    return resolved == base or base in resolved.parents


def human_bytes(count: int) -> str:
    """把位元組數轉成人看得懂的單位。"""
    if count < 1024:
        return f"{count} B"
    size = float(count)
    for unit in ("KiB", "MiB", "GiB"):
        size /= 1024
        if size < 1024 or unit == "GiB":
            return f"{size:.1f} {unit}"
    return f"{count} B"  # unreachable，讓型別檢查滿意


def env_path(name: str) -> str | None:
    """讀取路徑型環境變數；未設定或空白視為沒有。"""
    value = os.environ.get(name, "").strip()
    return value or None
