"""以實際歷史 schema 凍結測試映射，不讓現行模型欄位滲入升降版。"""

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import ColumnDefault, DateTime, MetaData, Uuid
from sqlalchemy.orm import registry

from app.db.base import UTCDateTime, uuid7
from app.db.clock import utc_now

# M1 仍保留舊任務域；歷史 migration 往返不得跨越不可降版的 M2。
ROUND_TRIP_HEAD = "b0801c4a7e11"


@contextmanager
def restore_model_names(namespace: dict) -> Iterator[None]:
    """每測還原匯入名稱，避免歷史映射污染同檔的 head metadata 檢查。"""
    before = dict(namespace)
    try:
        yield
    finally:
        for name, value in before.items():
            namespace[name] = value


def bind_historical_models(namespace: dict, engine) -> None:
    """只反射當下存在的表欄；未知欄位照常拒絕，不補未來預設。"""
    metadata = MetaData()
    metadata.reflect(bind=engine)
    mapping = registry(metadata=metadata)
    for name, value in list(namespace.items()):
        table_name = (
            "inspection_plans"
            if name == "InspectionPlan"
            else getattr(value, "__tablename__", None)
        )
        if table_name is None:
            table_name = getattr(
                getattr(value, "__table__", None), "name", None
            )
        if (
            not isinstance(table_name, str)
            or table_name not in metadata.tables
        ):
            continue
        table = metadata.tables[table_name]
        for column in table.c:
            if (
                column.name in {"id", "upload_key"}
                or column.name.endswith("_id")
                or (
                    column.name
                    in {
                        "created_by",
                        "updated_by",
                        "started_by",
                        "completed_by",
                    }
                )
            ):
                column.type = Uuid()
            elif isinstance(column.type, DateTime):
                column.type = UTCDateTime()
            if not column.nullable and column.server_default is None:
                if column.name == "id":
                    column.default = ColumnDefault(uuid7)
                elif column.name in {"created_at", "updated_at"}:
                    column.default = ColumnDefault(utc_now)
        historical = type(f"Historical{name}", (), {})
        mapping.map_imperatively(historical, table)
        namespace[name] = historical
