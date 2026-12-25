"""升級前後的逐表核對工具（SHT-R14、R15）。

為什麼需要：SQLite 開啟外鍵時，刪除或重建父表會連鎖刪除下層資料，
而且不報錯；PostgreSQL 的 ``DROP ... CASCADE`` 則會悄悄拿掉子表的
外鍵；SQLite 重建表時若漏抄 CHECK、唯一／部分索引、trigger、預設值或
外鍵的 ``DEFERRABLE``，也完全沒有錯誤。空資料庫的測試抓不到這些，所以
升級測試必須在有資料的資料庫上，逐表比對升級前後的**資料與結構**。

用法：

    before = take_snapshot(connection)
    ...執行 migration...
    after = take_snapshot(connection)
    problems = compare_snapshots(before, after, expectation)
    problems += find_orphans(connection)
    assert not problems, format_problems(problems)

``UpgradeExpectation`` 是「這支 migration 被允許造成的差異」。預設值
代表「什麼都不准變」，所以每支新 migration 都必須明確宣告它會動到
什麼。未宣告的差異（筆數、內容、欄位、CHECK、唯一與部分索引、trigger、
型別、NOT NULL、預設值、外鍵與其 DEFERRABLE、表消失）一律列為問題；
宣告了卻沒發生（陳舊宣告）同樣列為問題。

結構指紋：SQLite 取 ``sqlite_master.sql`` 拆成欄位與約束項目，PostgreSQL
取 ``pg_get_constraintdef`` 等系統函式；兩邊都正規化空白與引號，使
「原樣重建」的表不會因排版不同而誤報，但少一個 CHECK 就會被抓到。
"""

import hashlib
import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, inspect, text
from sqlalchemy import types as sqltypes

# 版本表每次升級都會變，由 ``head`` 另行核對，不逐列比。
_VERSION_TABLE = "alembic_version"
_MAX_LISTED = 3

# 0.8.0「查驗域重置」唯一允許清空或移除的表（SHT-R12）：任務域 16 張與
# 報告域 8 張。其餘表（帳號、公司、專案、位置、檢查表、範本庫、報告
# 樣板、稽核、編號高水位等）任何升級都不得清空，宣告也不得提到它們。
TASK_DOMAIN_TABLES = frozenset(
    {
        "inspection_plans",
        "inspection_tasks",
        "task_inspection_items",
        "task_requirement_snapshots",
        "task_snapshot_points",
        "task_snapshot_text_standards",
        "task_snapshot_numeric_standards",
        "task_snapshot_measurement_fields",
        "task_snapshot_evidence_requirements",
        "inspection_results",
        "result_measurements",
        "result_follow_ups",
        "task_corrections",
        "evidence",
        "evidence_variants",
        "evidence_point_links",
    }
)
REPORT_DOMAIN_TABLES = frozenset(
    {
        "reports",
        "report_series",
        "report_snapshots",
        "report_generation_attempts",
        "report_selections",
        "report_company_role_mappings",
        "report_photo_blobs",
        "report_photo_references",
    }
)
RESETTABLE_TABLES = TASK_DOMAIN_TABLES | REPORT_DOMAIN_TABLES


# 結構項目升級後的定義：文字、``None``（移除）或依資料庫分開的文字。
Definition = str | None | Mapping[str, str | None]


@dataclass(frozen=True)
class ChangedRows:
    """一張保留表中「恰好這幾列、只有這幾欄」會被改動。

    - ``columns``：允許改變的欄位；其他欄位任何一列變了都算問題。
    - ``count``：內容真的有變的列數，必須完全相符（不是上限）。
    - ``check``：選填；對每一列改動前後的值呼叫，回傳 False 即算問題，
      用來驗證「改成了正確的值」（例如撞名改名後的名稱）。
    """

    columns: frozenset[str]
    count: int
    check: Callable[[Mapping[str, Any], Mapping[str, Any]], bool] | None = None


@dataclass(frozen=True)
class UpgradeExpectation:
    """一支 migration 被允許造成的差異；預設為「完全不變」。

    - ``cleared``：升級後必須為空的表；只能是 ``RESETTABLE_TABLES``，
      且升級前必須有資料（否則是陳舊宣告）。
    - ``row_delta``：既有表的筆數差額（升級後減升級前，不得為負）；
      原有的列仍須原封不動存在，只允許多出。
    - ``created_tables``：新增的表與它升級後的精確筆數。
    - ``dropped_tables``：移除的表；只能是任務域 16 張（報告域 8 張的
      結構必須原樣保留，不得 drop）。
    - ``changed_rows``：保留表中被改動的列（精確列數與欄位）。
    - ``structure_changes``：表 -> {結構項目鍵 -> 新定義}。鍵是
      ``column:x``、``constraint:x``、``index:x``、``trigger:x``；新定義是
      升級後該項目的定義文字（空白與引號不計），移除寫 ``None``，兩種資料庫
      文字不同時寫 ``{"sqlite": ..., "postgresql": ...}``。實際有差異的鍵必須
      與宣告完全相同，且升級後的定義必須吻合，多、少、不符都失敗。失敗訊息
      會印出實際的新定義，可直接抄。
    - ``added_column_values``：表 -> {新增欄位 -> 預期值或 ``f(列)``}；
      每個新增欄位都必須宣告，並對升級後每一列核對內容。
    - ``env``：升級當次要設定的環境變數（如保護閘門的旗標）。
    - ``adapt``：依升級前的資料庫快照補上與資料量有關的宣告（例如
      「每個專案補一列」的筆數差額）。同一份宣告要套在四種資料變體，
      而專案數、撞名數在每個變體不同，靜態數字寫不出來。它收到升級前
      快照與這份宣告，回傳補完的宣告。
    - ``reason``：寫給人看的原因（引用規格編號）。
    """

    cleared: frozenset[str] = frozenset()
    row_delta: Mapping[str, int] = field(default_factory=dict)
    created_tables: Mapping[str, int] = field(default_factory=dict)
    dropped_tables: frozenset[str] = frozenset()
    changed_rows: Mapping[str, ChangedRows] = field(default_factory=dict)
    structure_changes: Mapping[str, Mapping[str, Definition]] = field(
        default_factory=dict
    )
    added_column_values: Mapping[str, Mapping[str, Any]] = field(
        default_factory=dict
    )
    env: Mapping[str, str] = field(default_factory=dict)
    adapt: (
        Callable[
            ["DatabaseSnapshot", "UpgradeExpectation"], "UpgradeExpectation"
        ]
        | None
    ) = None
    reason: str = ""

    def __post_init__(self) -> None:
        negative = {n: d for n, d in self.row_delta.items() if d < 0}
        if negative:
            raise ValueError(
                f"row_delta 不得為負（刪列請用 cleared）：{negative}"
            )
        protected = self.cleared - RESETTABLE_TABLES
        if protected:
            raise ValueError(f"保留表不得清空（SHT-R16）：{sorted(protected)}")
        undroppable = self.dropped_tables - TASK_DOMAIN_TABLES
        if undroppable:
            raise ValueError(
                "只有任務域 16 張表可以 drop；其餘表（含報告域 8 張）"
                f"結構必須保留（SHT-R12）：{sorted(undroppable)}"
            )
        overlap = set(self.cleared) & set(self.row_delta)
        if overlap:
            raise ValueError(f"cleared 與 row_delta 重複：{sorted(overlap)}")


@dataclass(frozen=True)
class TableSnapshot:
    """一張表在某個時間點的結構與全部內容。"""

    columns: tuple[str, ...]
    primary_key: tuple[str, ...]
    rows: Mapping[tuple[Any, ...], Mapping[str, Any]]
    row_count: int
    structure: Mapping[str, str]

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
    dialect: str = "sqlite"


# ------------------------------------------------------------ 值的正規化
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


def _canonical_json(value: Any) -> Any:
    """SQLite 以文字保存 JSON、PostgreSQL 回傳解析後的值；統一成標準
    序列化，避免 migration 重寫成另一種排版時誤報，也避免漏報語意改變。"""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return value
    return json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


# ----------------------------------------------------------- 結構指紋
_SPACE_RE = re.compile(r"\s+")
_PUNCT_RE = re.compile(r"\s*([(),])\s*")


def normalize_sql(sql: str) -> str:
    """去引號、收斂空白與標點旁的空白；只為了讓排版不影響比較。"""
    sql = sql.replace('"', "")
    sql = _SPACE_RE.sub(" ", sql).strip()
    return _PUNCT_RE.sub(r"\1", sql)


def split_create_table(sql: str) -> tuple[str, list[str], str]:
    """把 ``CREATE TABLE x (...)`` 拆成（前綴, 頂層項目, 後綴）。

    項目是以頂層逗號切開的欄位定義與約束；括號與單、雙引號內的逗號
    不切。測試也用它來「故意拿掉某個約束」再重建表。
    """
    start = sql.index("(")
    depth = 0
    quote: str | None = None
    items: list[str] = []
    current: list[str] = []
    end = len(sql)
    for index in range(start, len(sql)):
        char = sql[index]
        if quote:
            current.append(char)
            if char == quote:
                quote = None
            continue
        if char in ("'", '"'):
            quote = char
            current.append(char)
        elif char == "(":
            depth += 1
            if depth > 1:
                current.append(char)
        elif char == ")":
            depth -= 1
            if depth == 0:
                end = index
                break
            current.append(char)
        elif char == "," and depth == 1:
            items.append("".join(current).strip())
            current = []
        else:
            current.append(char)
    items.append("".join(current).strip())
    return sql[: start + 1], [i for i in items if i], sql[end:]


_CONSTRAINT_START = re.compile(
    r"^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)\b", re.I
)
_CONSTRAINT_NAME = re.compile(r'^CONSTRAINT\s+"?([^"\s]+)"?', re.I)
_COLUMN_NAME = re.compile(r'^"?([^"\s]+)"?')


def _sqlite_structure(connection: Connection, table: str) -> dict[str, str]:
    structure: dict[str, str] = {}
    sql = connection.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
        (table,),
    ).scalar_one()
    _, items, _ = split_create_table(sql)
    for item in items:
        if _CONSTRAINT_START.match(item):
            named = _CONSTRAINT_NAME.match(item)
            key = named.group(1) if named else normalize_sql(item)
            structure[f"constraint:{key}"] = normalize_sql(item)
        else:
            name = _COLUMN_NAME.match(item)
            assert name is not None, item
            structure[f"column:{name.group(1)}"] = normalize_sql(item)
    for kind in ("index", "trigger"):
        rows = connection.exec_driver_sql(
            "SELECT name, sql FROM sqlite_master WHERE type=? "
            "AND tbl_name=? AND sql IS NOT NULL",
            (kind, table),
        )
        for name, sql in rows:
            structure[f"{kind}:{name}"] = normalize_sql(sql)
    return structure


def _postgresql_structures(
    connection: Connection,
) -> dict[str, dict[str, str]]:
    """一次查完所有表的結構（每張表各查會慢上幾十倍）。

    PostgreSQL 18 會把 NOT NULL 也列成 ``contype = 'n'`` 的約束；它與
    欄位的 ``attnotnull`` 重複，排除以免同一件事報兩次。
    """
    structures: dict[str, dict[str, str]] = {}
    scope = (
        "JOIN pg_namespace n ON n.oid = c.relnamespace "
        "AND n.nspname = current_schema() WHERE c.relkind = 'r'"
    )

    def put(table: str, key: str, value: str) -> None:
        structures.setdefault(table, {})[key] = value

    for row in connection.execute(
        text(
            "SELECT c.relname, a.attname, "
            "format_type(a.atttypid, a.atttypmod), a.attnotnull, "
            "pg_get_expr(d.adbin, d.adrelid), a.attidentity, a.attgenerated "
            "FROM pg_class c "
            "JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 "
            "AND NOT a.attisdropped "
            "LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid "
            "AND d.adnum = a.attnum " + scope
        )
    ):
        table, name, kind, not_null, default, identity, generated = row
        parts = [kind]
        if not_null:
            parts.append("NOT NULL")
        if default is not None:
            parts.append(f"DEFAULT {default}")
        if identity:
            parts.append(f"IDENTITY({identity})")
        if generated:
            parts.append(f"GENERATED({generated})")
        put(table, f"column:{name}", normalize_sql(" ".join(parts)))
    for table, name, definition in connection.execute(
        text(
            "SELECT c.relname, con.conname, pg_get_constraintdef(con.oid) "
            "FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid "
            + scope
            + " AND con.contype <> 'n'"
        )
    ):
        put(table, f"constraint:{name}", normalize_sql(definition))
    # 約束（主鍵、唯一）自帶的索引已由 constraint 項目表達；SQLite 沒有
    # 對應的獨立索引，排除後兩邊的宣告鍵才一致。
    for table, name, definition in connection.execute(
        text(
            "SELECT c.relname, ic.relname, pg_get_indexdef(i.indexrelid) "
            "FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid "
            "JOIN pg_class c ON c.oid = i.indrelid "
            + scope
            + " AND NOT EXISTS (SELECT 1 FROM pg_constraint k "
            "WHERE k.conindid = i.indexrelid)"
        )
    ):
        put(table, f"index:{name}", normalize_sql(definition))
    for table, name, definition in connection.execute(
        text(
            "SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) "
            "FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid "
            + scope
            + " AND NOT t.tgisinternal"
        )
    ):
        put(table, f"trigger:{name}", normalize_sql(definition))
    return structures


def take_snapshot(connection: Connection) -> DatabaseSnapshot:
    """讀出每張表的結構指紋與全部資料列（以主鍵為索引）。"""
    inspector = inspect(connection)
    sqlite = connection.dialect.name == "sqlite"
    pg_structures = {} if sqlite else _postgresql_structures(connection)
    head = None
    tables: dict[str, TableSnapshot] = {}
    for name in sorted(inspector.get_table_names()):
        if name == _VERSION_TABLE:
            row = connection.execute(
                text(f"SELECT version_num FROM {_quote(name)}")
            ).first()
            head = row[0] if row else None
            continue
        reflected = inspector.get_columns(name)
        columns = tuple(c["name"] for c in reflected)
        json_columns = {
            c["name"]
            for c in reflected
            if isinstance(c["type"], sqltypes.JSON)
        }
        primary_key = tuple(
            inspector.get_pk_constraint(name)["constrained_columns"]
        )
        # 沒有主鍵的表以整列內容當身分；重複列會被折疊，所以另外記
        # count(*) 對帳。
        key_columns = primary_key or columns
        row_count = connection.execute(
            text(f"SELECT count(*) FROM {_quote(name)}")
        ).scalar_one()
        result = connection.execute(text(f"SELECT * FROM {_quote(name)}"))
        rows: dict[tuple[Any, ...], dict[str, Any]] = {}
        for raw in result.mappings():
            row = {
                column: _normalize(
                    _canonical_json(raw[column])
                    if column in json_columns and raw[column] is not None
                    else raw[column]
                )
                for column in columns
            }
            rows[tuple(row[column] for column in key_columns)] = row
        tables[name] = TableSnapshot(
            columns=columns,
            primary_key=primary_key,
            rows=rows,
            row_count=row_count,
            structure=(
                _sqlite_structure(connection, name)
                if sqlite
                else pg_structures.get(name, {})
            ),
        )
    return DatabaseSnapshot(
        head=head, tables=tables, dialect=connection.dialect.name
    )


# ----------------------------------------------------------------- 比對
def _listed(items: list[Any]) -> str:
    shown = ", ".join(str(item) for item in items[:_MAX_LISTED])
    more = len(items) - _MAX_LISTED
    return shown + (f" …（共 {len(items)}）" if more > 0 else "")


def _declared_definition(
    declared: Definition, dialect: str
) -> tuple[bool, str | None]:
    """取出宣告在目前資料庫的新定義；回傳（有宣告, 定義或 None）。"""
    if isinstance(declared, Mapping):
        if dialect not in declared:
            return False, None
        declared = declared[dialect]
    return True, None if declared is None else normalize_sql(declared)


def _structure_diff(
    name: str,
    before: TableSnapshot,
    after: TableSnapshot,
    expect: UpgradeExpectation,
    dialect: str,
) -> list[str]:
    keys = set(before.structure) | set(after.structure)
    differing = {
        key
        for key in keys
        if before.structure.get(key) != after.structure.get(key)
    }
    declared = expect.structure_changes.get(name, {})
    problems: list[str] = []
    for key in sorted(differing - set(declared)):
        old = before.structure.get(key, "（不存在）")
        new = after.structure.get(key, "（不存在）")
        problems.append(f"{name}: 結構差異 {key} 未宣告：{old} -> {new}")
    stale = sorted(set(declared) - differing)
    if stale:
        problems.append(f"{name}: 宣告的結構變更沒有發生：{stale}")
    for key in sorted(set(declared) & differing):
        present, want = _declared_definition(declared[key], dialect)
        if not present:
            problems.append(f"{name}: {key} 的新定義沒有宣告 {dialect} 的版本")
            continue
        actual = after.structure.get(key)
        if actual != want:
            problems.append(
                f"{name}: {key} 升級後的定義與宣告不符：實際 "
                f"{actual!r}，宣告 {want!r}"
            )
    return problems


def _compare_table(
    name: str,
    before: TableSnapshot,
    after: TableSnapshot,
    expect: UpgradeExpectation,
    dialect: str,
) -> list[str]:
    problems = _structure_diff(name, before, after, expect, dialect)
    added = set(after.columns) - set(before.columns)

    value_checks = expect.added_column_values.get(name, {})
    for column in sorted(added - set(value_checks)):
        problems.append(f"{name}: 新增欄位 {column} 沒有宣告預期內容")
    for column in sorted(set(value_checks) - added):
        problems.append(f"{name}: 宣告了預期內容的欄位 {column} 不是新增欄位")
    for column in sorted(added & set(value_checks)):
        expected = value_checks[column]
        wrong = []
        for key, row in after.rows.items():
            want = expected(row) if callable(expected) else expected
            if row[column] != _normalize(want):
                wrong.append(key)
        if wrong:
            problems.append(
                f"{name}: 新增欄位 {column} 有 {len(wrong)} 列內容不符"
                f"預期（主鍵 {_listed(wrong)}）"
            )

    if name in expect.cleared:
        if not before.row_count:
            problems.append(f"{name}: 宣告要清空，但升級前本來就是空的")
        if after.row_count:
            problems.append(
                f"{name}: 宣告要清空，但升級後仍有 {after.row_count} 列"
            )
        return problems

    delta = expect.row_delta.get(name, 0)
    expected_count = before.row_count + delta
    if after.row_count != expected_count:
        problems.append(
            f"{name}: 筆數 {before.row_count} -> {after.row_count}，"
            f"預期 {expected_count}（宣告差額 {delta:+d}）"
        )
    if name in expect.row_delta and delta == 0:
        problems.append(f"{name}: row_delta 宣告 0 沒有意義")
    lost_keys = [key for key in before.rows if key not in after.rows]
    if lost_keys:
        problems.append(
            f"{name}: 原有 {len(lost_keys)} 列在升級後不見了"
            f"（主鍵 {_listed(lost_keys)}）"
        )
    # 結構宣告不豁免內容：欄位定義改了，每一列的值仍要逐列比對；
    # 值真的會變時另用 changed_rows 宣告。
    common = [c for c in before.columns if c in after.columns]
    spec = expect.changed_rows.get(name)
    allowed = set(spec.columns) if spec else set()
    changed: list[tuple[Any, ...]] = []
    outside: list[tuple[Any, ...]] = []
    rejected: list[tuple[Any, ...]] = []
    for key, old in before.rows.items():
        new = after.rows.get(key)
        if new is None:
            continue
        differing = {c for c in common if old[c] != new[c]}
        if not differing:
            continue
        if differing - allowed:
            outside.append(key)
            continue
        changed.append(key)
        if spec and spec.check and not spec.check(old, new):
            rejected.append(key)
    if outside:
        problems.append(
            f"{name}: {len(outside)} 列在未宣告的欄位上內容被改動"
            f"（主鍵 {_listed(outside)}）"
        )
    expected_changed = spec.count if spec else 0
    if len(changed) != expected_changed:
        problems.append(
            f"{name}: 宣告內的欄位有 {len(changed)} 列被改動，預期"
            f" {expected_changed} 列"
        )
    if rejected:
        problems.append(
            f"{name}: {len(rejected)} 列改動後的值不符預期"
            f"（主鍵 {_listed(rejected)}）"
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
            name,
            before.tables[name],
            after.tables[name],
            expect,
            after.dialect,
        )
    for name in sorted(created & set(expect.created_tables)):
        count = after.tables[name].row_count
        if count != expect.created_tables[name]:
            problems.append(
                f"{name}: 新表筆數 {count}，預期 {expect.created_tables[name]}"
            )
    # 宣告了不存在的表，多半是改名或打錯字，要讓它失敗。
    known = before_names | after_names
    declared = (
        set(expect.cleared)
        | set(expect.row_delta)
        | set(expect.changed_rows)
        | set(expect.structure_changes)
        | set(expect.added_column_values)
    )
    unknown = declared - known
    if unknown:
        problems.append(f"宣告提到不存在的表：{sorted(unknown)}")
    problems += reset_domain_problems(before, after)
    return problems


def reset_domain_problems(
    before: DatabaseSnapshot, after: DatabaseSnapshot
) -> list[str]:
    """重置不能只做一半（SHT-R12），且不靠作者宣告。

    只要這一步讓任何一張重置表從有資料變成空（或消失），升級後 24 張
    重置表就必須全部為空或不存在；漏清任何一張都失敗。
    """
    reset_happened = any(
        name in before.tables
        and before.tables[name].row_count
        and (name not in after.tables or not after.tables[name].row_count)
        for name in RESETTABLE_TABLES
    )
    if not reset_happened:
        return []
    return [
        f"{name}: 這一步已重置查驗域，但它升級後仍有"
        f" {after.tables[name].row_count} 列"
        for name in sorted(RESETTABLE_TABLES)
        if name in after.tables and after.tables[name].row_count
    ]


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
        name: (table.row_count, table.digest)
        for name, table in snapshot.tables.items()
    }


def format_problems(problems: list[str]) -> str:
    """把問題清單排成一段可讀的失敗訊息。"""
    return "升級核對失敗：\n  - " + "\n  - ".join(problems)
