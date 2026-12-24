"""T1 唯讀維運：列出儲存有檔、資料庫無記錄的 UUID，不刪除檔案。

在 backend 執行 ``uv run --locked python -m app.cli.check_evidence_storage``。
使用 INSPECTFLOW_DATABASE_URL 與照片儲存設定；盤點期間應暫停寫入，
避免把尚未提交交易的新檔誤認為孤兒；輸出只供維運，不是 API。
"""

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


def main() -> int:
    """只在成功完成盤點後輸出，資料庫或儲存錯誤以非零退出。"""
    storage = LocalStorage(get_storage_settings().root)
    engine = _readonly_engine()
    try:
        with Session(engine) as session:
            keys = sorted(orphan_keys(session, storage), key=str)
    finally:
        engine.dispose()
    for key in keys:
        print(key)
    print(f"orphan files: {len(keys)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
