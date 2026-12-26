"""盤點孤兒檔；可在停寫且交易結束後重新確認引用並清理。

預設只列出孤兒 UUID。``--delete-orphans`` 會重新確認引用並刪檔；
執行前必須停止 app 與所有 worker，並等待既有交易結束。未停止寫入時，
尚未提交的新檔看起來像孤兒，會被誤刪，所以必須再帶
``--services-stopped`` 明示已停止；沒帶就拒絕並不刪任何檔。
"""

import argparse
import sys
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import create_engine, select
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session

from app.db.settings import get_database_url
from app.models import (
    Company,
    EvidenceVariant,
    Report,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportTemplateVersion,
)
from app.services.storage_cleanup import cleanup_unreferenced_files
from app.storage import LocalStorage, Storage, get_storage_settings


def orphan_keys(session: Session, storage: Storage) -> Iterator[UUID]:
    """比對所有版本鍵（含軟刪與作廢），不寫入資料庫或儲存。"""
    referenced = set(session.scalars(select(EvidenceVariant.storage_key)))
    # DOM-R81：Logo 與照片共用儲存區，不得將有效 Logo 誤列孤兒。
    referenced.update(
        key
        for key in session.scalars(select(Company.logo_key))
        if key is not None
    )
    # 與 integrity_report 相同範圍：正式雙檔、預覽、樣板、照片副本。
    for column in (
        Report.preview_docx_storage_key,
        Report.preview_pdf_storage_key,
        Report.issued_docx_storage_key,
        Report.issued_pdf_storage_key,
        ReportTemplateVersion.docx_storage_key,
        ReportPhotoBlob.storage_key,
        ReportPhotoReference.report_storage_key,
    ):
        query = select(column).where(column.is_not(None))
        if column is ReportTemplateVersion.docx_storage_key:
            query = query.where(ReportTemplateVersion.removed_at.is_(None))
        for value in session.scalars(query):
            try:
                referenced.add(UUID(str(value)))
            except ValueError:
                continue
    yield from (key for key in storage.iter_keys() if key not in referenced)


def _readonly_engine() -> Engine:
    url = make_url(get_database_url())
    if url.get_backend_name() == "sqlite":
        if not url.database or url.database == ":memory:":
            raise ValueError("inventory requires an existing database")
        # 不能沿用一般 engine：它會建目錄並設定 WAL；盤點只開既有檔案。
        database = quote(str(Path(url.database).resolve()), safe="/")
        url = url.set(database=f"file:{database}").update_query_dict(
            {"mode": "ro", "uri": "true"}
        )
        return create_engine(url)
    return create_engine(url).execution_options(postgresql_readonly=True)


def main(argv: list[str] | None = None) -> int:
    """唯讀盤點孤兒檔；指定參數時可重試安全清理。"""
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--delete-orphans",
        action="store_true",
        help="停寫並等交易結束後，重新確認引用再刪除孤兒檔",
    )
    parser.add_argument(
        "--services-stopped",
        action="store_true",
        help="確認 app 與所有 worker 已停止；刪除孤兒檔時必填",
    )
    args = parser.parse_args([] if argv is None else argv)
    if args.delete_orphans and not args.services_stopped:
        print(
            "refused: --delete-orphans needs --services-stopped. "
            "Stop the app and every worker first and wait for open "
            "transactions to finish; files of uncommitted writes look "
            "like orphans. No file was deleted.",
            file=sys.stderr,
        )
        return 2
    storage = LocalStorage(get_storage_settings().root)
    engine = (
        create_engine(get_database_url())
        if args.delete_orphans
        else _readonly_engine()
    )
    try:
        with Session(engine) as session:
            keys = sorted(orphan_keys(session, storage), key=str)
            if args.delete_orphans:
                for key in keys:
                    print(f"will remove: {key}")
                for key in keys:
                    cleanup_unreferenced_files(session, storage, [key])
                    # 清理失敗只記警告，結果以檔案是否還在為準。
                    gone = key not in set(storage.iter_keys())
                    print(f"{'removed' if gone else 'kept'}: {key}")
                remaining = set(orphan_keys(session, storage))
                removed = len(set(keys) - remaining)
    finally:
        engine.dispose()
    if args.delete_orphans:
        print(f"removed files: {removed}")
        print(f"remaining orphan files: {len(remaining)}")
        return 1 if remaining else 0
    for key in keys:
        print(key)
    print(f"orphan files: {len(keys)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
