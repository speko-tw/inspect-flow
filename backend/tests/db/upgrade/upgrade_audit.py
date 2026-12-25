"""升級前後的逐表核對工具（SHT-R14、R15）。

為什麼需要：SQLite 開啟外鍵時，刪除或重建父表會連鎖刪除下層資料，
而且不報錯；PostgreSQL 的 ``DROP ... CASCADE`` 則會悄悄拿掉子表的
外鍵。空資料庫的測試完全抓不到這兩類事故，所以升級測試必須在有資料
的資料庫上，逐表比對升級前後。

用法：

    before = take_snapshot(connection)
    ...執行 migration...
    after = take_snapshot(connection)
    problems = compare_snapshots(before, after, expectation)
    problems += find_orphans(connection)
    assert not problems, format_problems(problems)

``UpgradeExpectation`` 是「這支 migration 被允許造成的差異」。預設值
代表「什麼都不准變」，所以每支新 migration 都必須明確宣告它會動到
什麼；沒宣告的差異（多一列、少一列、內容變了、欄位多了、外鍵少了、
表消失）一律列為問題。宣告了卻沒發生的也算問題，避免宣告過時。
"""

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, inspect, text

# 版本表每次升級都會變，由 ``head`` 另行核對，不逐列比。
_VERSION_TABLE = "alembic_version"
_MAX_LISTED = 3


@dataclass(frozen=True)
class UpgradeExpectation:
    """一支 migration 被允許造成的差異；預設為「完全不變」。

    - ``cleared``：升級後必須為空的表（重置）。
    - ``row_delta``：表的筆數差額（升級後減升級前，不得為負）；原有
      的列仍須原封不動存在，只允許多出。要刪列請用 ``cleared``。
      新建的表則是它升級後應有的筆數。
    - ``mutable_columns``：內容允許改變的欄位（如改名）。這些欄位
      不納入內容比對，但筆數與其他欄位仍要相同。
    - ``added_columns`` / ``dropped_columns``：新增／移除的欄位。
    - ``created_tables`` / ``dropped_tables``：新增／移除的表。
    - ``foreign_key_changes``：外鍵組成允許改變的表。
    - ``env``：升級當次要設定的環境變數（如保護閘門的旗標）。
    - ``reason``：寫給人看的原因（引用規格編號）。
    """

    cleared: frozenset[str] = frozenset()
    row_delta: Mapping[str, int] = field(default_factory=dict)
    mutable_columns: Mapping[str, frozenset[str]] = field(default_factory=dict)
    added_columns: Mapping[str, frozenset[str]] = field(default_factory=dict)
    dropped_columns: Mapping[str, frozenset[str]] = field(default_factory=dict)
    created_tables: frozenset[str] = frozenset()
    dropped_tables: frozenset[str] = frozenset()
    foreign_key_changes: frozenset[str] = frozenset()
    env: Mapping[str, str] = field(default_factory=dict)
    reason: str = ""

    def __post_init__(self) -> None:
        negative = {n: d for n, d in self.row_delta.items() if d < 0}
        if negative:
            raise ValueError(
                f"row_delta 不得為負（刪列請用 cleared）：{negative}"
            )


@dataclass(frozen=True)
class TableSnapshot:
    """一張表在某個時間點的結構與全部內容。"""

    columns: tuple[str, ...]
    primary_key: tuple[str, ...]
    rows: Mapping[tuple[Any, ...], Mapping[str, Any]]
    foreign_keys: frozenset[tuple[Any, ...]]

    @property
    def digest(self) -> str:
        """內容雜湊（與列的讀取順序無關），供人比對與錯誤訊息使用。"""
        payload = json.dumps(
            [
                [list(key), dict(row)]
                for key, row in sorted(
                    self.rows.items(), key=lambda item: repr(item[0])
                )
            ],
            sort_keys=True,
            ensure_ascii=False,
            default=str,
        )
        return hashlib.sha256(payload.encode()).hexdigest()[:12]


@dataclass(frozen=True)
class DatabaseSnapshot:
    """整個資料庫在某個時間點的狀態。"""

    head: str | None
    tables: Mapping[str, TableSnapshot]


def _normalize(value: Any) -> Any:
    """把各資料庫回傳的值轉成可跨型別比較的樣子。"""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, UUID):
        return value.hex
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(UTC).replace(tzinfo=None)
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    return json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _foreign_key_signature(fk: Mapping[str, Any]) -> tuple[Any, ...]:
    options = fk.get("options") or {}
    return (
        tuple(fk["constrained_columns"]),
        fk["referred_table"],
        tuple(fk["referred_columns"]),
        (options.get("ondelete") or "NO ACTION").upper(),
    )


def take_snapshot(connection: Connection) -> DatabaseSnapshot:
    """讀出每張表的結構、外鍵與全部資料列（以主鍵為索引）。"""
    inspector = inspect(connection)
    head = None
    tables: dict[str, TableSnapshot] = {}
    for name in sorted(inspector.get_table_names()):
        if name == _VERSION_TABLE:
            row = connection.execute(
                text(f"SELECT version_num FROM {_quote(name)}")
            ).first()
            head = row[0] if row else None
            continue
        columns = tuple(c["name"] for c in inspector.get_columns(name))
        primary_key = tuple(
            inspector.get_pk_constraint(name)["constrained_columns"]
        )
        # 沒有主鍵的表以整列內容當身分，仍能比對。
        key_columns = primary_key or columns
        result = connection.execute(text(f"SELECT * FROM {_quote(name)}"))
        rows: dict[tuple[Any, ...], dict[str, Any]] = {}
        for raw in result.mappings():
            row = {column: _normalize(raw[column]) for column in columns}
            rows[tuple(row[column] for column in key_columns)] = row
        tables[name] = TableSnapshot(
            columns=columns,
            primary_key=primary_key,
            rows=rows,
            foreign_keys=frozenset(
                _foreign_key_signature(fk)
                for fk in inspector.get_foreign_keys(name)
            ),
        )
    return DatabaseSnapshot(head=head, tables=tables)


def _listed(items: list[Any]) -> str:
    shown = ", ".join(str(item) for item in items[:_MAX_LISTED])
    more = len(items) - _MAX_LISTED
    return shown + (f" …（共 {len(items)}）" if more > 0 else "")


def _compare_table(
    name: str,
    before: TableSnapshot,
    after: TableSnapshot,
    expect: UpgradeExpectation,
) -> list[str]:
    problems: list[str] = []
    added = set(after.columns) - set(before.columns)
    dropped = set(before.columns) - set(after.columns)
    declared_added = set(expect.added_columns.get(name, ()))
    declared_dropped = set(expect.dropped_columns.get(name, ()))
    if added != declared_added:
        problems.append(
            f"{name}: 新增欄位 {sorted(added)} 與宣告 "
            f"{sorted(declared_added)} 不符"
        )
    if dropped != declared_dropped:
        problems.append(
            f"{name}: 移除欄位 {sorted(dropped)} 與宣告 "
            f"{sorted(declared_dropped)} 不符"
        )
    if (
        before.foreign_keys != after.foreign_keys
        and name not in expect.foreign_key_changes
    ):
        lost = before.foreign_keys - after.foreign_keys
        gained = after.foreign_keys - before.foreign_keys
        problems.append(
            f"{name}: 外鍵組成改變（消失 {sorted(map(str, lost))}，"
            f"新增 {sorted(map(str, gained))}）"
        )
    if name in expect.cleared:
        if after.rows:
            problems.append(
                f"{name}: 宣告要清空，但升級後仍有 {len(after.rows)} 列"
            )
        return problems

    delta = expect.row_delta.get(name, 0)
    expected_count = len(before.rows) + delta
    if len(after.rows) != expected_count:
        problems.append(
            f"{name}: 筆數 {len(before.rows)} -> {len(after.rows)}，"
            f"預期 {expected_count}（宣告差額 {delta:+d}）"
        )
    lost_keys = [key for key in before.rows if key not in after.rows]
    if lost_keys:
        problems.append(
            f"{name}: 原有 {len(lost_keys)} 列在升級後不見了"
            f"（主鍵 {_listed(lost_keys)}）"
        )
    ignored = set(expect.mutable_columns.get(name, ())) | added | dropped
    changed: list[tuple[Any, ...]] = []
    for key, old in before.rows.items():
        new = after.rows.get(key)
        if new is None:
            continue
        if any(
            old[column] != new[column]
            for column in before.columns
            if column not in ignored
        ):
            changed.append(key)
    if changed:
        problems.append(
            f"{name}: {len(changed)} 列內容被改動（主鍵 {_listed(changed)}）"
            "；若是預期的，請列入 mutable_columns"
        )
    return problems


def compare_snapshots(
    before: DatabaseSnapshot,
    after: DatabaseSnapshot,
    expect: UpgradeExpectation,
) -> list[str]:
    """逐表比對；回傳所有「未宣告的差異」與「宣告卻沒發生」的說明。"""
    problems: list[str] = []
    before_names, after_names = set(before.tables), set(after.tables)
    created = after_names - before_names
    removed = before_names - after_names
    if created != set(expect.created_tables):
        problems.append(
            f"新增的表 {sorted(created)} 與宣告 "
            f"{sorted(expect.created_tables)} 不符"
        )
    if removed != set(expect.dropped_tables):
        problems.append(
            f"消失的表 {sorted(removed)} 與宣告 "
            f"{sorted(expect.dropped_tables)} 不符"
        )
    for name in sorted(before_names & after_names):
        problems += _compare_table(
            name, before.tables[name], after.tables[name], expect
        )
    for name in sorted(created):
        delta = expect.row_delta.get(name)
        if delta is not None and len(after.tables[name].rows) != delta:
            problems.append(
                f"{name}: 新表筆數 {len(after.tables[name].rows)}，"
                f"預期 {delta}"
            )
    # 宣告了不存在的表，多半是改名或打錯字，要讓它失敗。
    known = before_names | after_names
    declared = (
        set(expect.cleared)
        | set(expect.row_delta)
        | set(expect.mutable_columns)
        | set(expect.foreign_key_changes)
    )
    unknown = declared - known
    if unknown:
        problems.append(f"宣告提到不存在的表：{sorted(unknown)}")
    return problems


def find_orphans(connection: Connection) -> list[str]:
    """找出孤兒列：外鍵指向不存在的父列。

    兩種資料庫都用同一套反射出來的外鍵檢查（符合 ``MATCH SIMPLE``：
    任一外鍵欄為空就不檢查）；SQLite 另跑 ``PRAGMA foreign_key_check``
    作為第二道。
    """
    inspector = inspect(connection)
    problems: list[str] = []
    for table in sorted(inspector.get_table_names()):
        for fk in inspector.get_foreign_keys(table):
            child_cols = fk["constrained_columns"]
            parent_cols = fk["referred_columns"]
            parent = fk["referred_table"]
            present = " AND ".join(
                f"c.{_quote(col)} IS NOT NULL" for col in child_cols
            )
            match = " AND ".join(
                f"p.{_quote(pc)} = c.{_quote(cc)}"
                for cc, pc in zip(child_cols, parent_cols, strict=True)
            )
            count = connection.execute(
                text(
                    f"SELECT count(*) FROM {_quote(table)} c WHERE {present} "
                    f"AND NOT EXISTS (SELECT 1 FROM {_quote(parent)} p "
                    f"WHERE {match})"
                )
            ).scalar_one()
            if count:
                problems.append(
                    f"{table}: {count} 列的外鍵 {child_cols} 指向不存在的 "
                    f"{parent}"
                )
    if connection.dialect.name == "sqlite":
        # db-dependency: sqlite
        violations = connection.execute(
            text("PRAGMA foreign_key_check")
        ).fetchall()
        if violations:
            problems.append(
                f"PRAGMA foreign_key_check 回報 {len(violations)} 筆違規"
                f"（{_listed([tuple(row) for row in violations])}）"
            )
    return problems


def summarize(snapshot: DatabaseSnapshot) -> dict[str, tuple[int, str]]:
    """每張表的（筆數, 內容雜湊），方便人眼比對或寫進失敗訊息。"""
    return {
        name: (len(table.rows), table.digest)
        for name, table in snapshot.tables.items()
    }


def format_problems(problems: list[str]) -> str:
    """把問題清單排成一段可讀的失敗訊息。"""
    return "升級核對失敗：\n  - " + "\n  - ".join(problems)
