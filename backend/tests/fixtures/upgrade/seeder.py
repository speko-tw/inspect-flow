"""以反射寫入歷史版本資料庫的小工具。

升級夾具必須在「當時的」資料表結構上寫資料；ORM 模型會隨版本演進，
用模型寫入會在模型改版後壞掉。因此這裡一律反射目前資料庫的資料表，
以 SQLAlchemy Core 寫入，且只要求呼叫端指定有意義的欄位，其餘
NOT NULL 且沒有預設值的欄位由型別補上固定的示範值。
"""

import uuid
import warnings
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Connection,
    Date,
    DateTime,
    Integer,
    MetaData,
    Table,
    exc,
    types,
)

# 固定命名空間：同一個名稱永遠產生同一個 UUID，失敗時才好對照。
_NAMESPACE = uuid.UUID("0f1303a1-0000-4000-8000-000000000077")
BASE_TIME = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)


def moment(days: int = 0, minutes: int = 0) -> datetime:
    """回傳相對於 ``BASE_TIME`` 的固定時間，讓資料有先後但可重現。"""
    return BASE_TIME + timedelta(days=days, minutes=minutes)


class Seeder:
    """對一條連線反射資料表，並以 Core 寫入示範列。"""

    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.metadata = MetaData()
        # 運算式索引（lower(name) 等）反射不到，只是警告；不影響寫入。
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", exc.SAWarning)
            self.metadata.reflect(bind=connection)
        self.admin = self.ref("users", "admin")
        self._counter = 0

    @staticmethod
    def ref(table: str, key: str) -> uuid.UUID:
        """由資料表與代稱導出固定 UUID（寫入前就能互相引用）。"""
        return uuid.uuid5(_NAMESPACE, f"{table}:{key}")

    def table(self, name: str) -> Table:
        """取得已反射的資料表。"""
        return self.metadata.tables[name]

    def add(
        self, table_name: str, key: str | None = None, **values: Any
    ) -> uuid.UUID:
        """寫入一列並回傳它的 ``id``（沒有 ``id`` 欄的表回傳空 UUID）。

        ``key`` 是這一列的代稱；沒給就用流水號，因此同一份夾具每次
        建出來的主鍵都一樣。
        """
        table = self.table(table_name)
        self._counter += 1
        row_key = key if key is not None else f"auto-{self._counter}"
        row_id = self.ref(table_name, row_key)
        if "id" in table.c and "id" not in values:
            values["id"] = row_id
        row: dict[str, Any] = {}
        for column in table.c:
            if column.name in values:
                row[column.name] = self._coerce(column, values[column.name])
            elif self._needs_filler(column):
                row[column.name] = self._coerce(
                    column, self._filler(table_name, column)
                )
        self.connection.execute(table.insert().values(**row))
        return values.get("id", row_id)

    def update(self, table_name: str, where: dict[str, Any], **values: Any):
        """更新符合 ``where`` 的列；只用在必須先插入再補欄位的循環參照。"""
        table = self.table(table_name)
        statement = table.update().values(
            **{
                name: self._coerce(table.c[name], value)
                for name, value in values.items()
            }
        )
        for name, value in where.items():
            statement = statement.where(
                table.c[name] == self._coerce(table.c[name], value)
            )
        result = self.connection.execute(statement)
        assert result.rowcount == 1, (table_name, where, result.rowcount)

    @staticmethod
    def _needs_filler(column: Column) -> bool:
        return (
            not column.nullable
            and column.server_default is None
            and not column.primary_key
        )

    def _filler(self, table_name: str, column: Column) -> Any:
        name = column.name
        if name in ("created_at", "updated_at"):
            return BASE_TIME
        if name in ("created_by", "updated_by"):
            return self.admin
        kind = column.type
        if isinstance(kind, Boolean):
            return False
        if isinstance(kind, (Integer, BigInteger)):
            return 1
        if isinstance(kind, DateTime):
            return BASE_TIME
        if isinstance(kind, Date):
            return BASE_TIME.date()
        if isinstance(kind, types.JSON):
            return {}
        text = f"DEMO-{table_name}-{name}"
        length = getattr(kind, "length", None)
        return text[:length] if length else text

    @staticmethod
    def _coerce(column: Column, value: Any) -> Any:
        """把 Python 值轉成該欄反射型別接受的形式。"""
        if isinstance(value, uuid.UUID):
            return value if isinstance(column.type, types.Uuid) else value.hex
        return value
