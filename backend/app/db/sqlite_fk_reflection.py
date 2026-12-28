"""修補 SQLite inline FK 反射遺漏，讓 Alembic 能正確比對。

SQLAlchemy SQLite 反射會漏掉 inline FK 動作。adapter 只用同連線的
外鍵查詢事實，在 Alembic 內建 FK comparator 執行前補齊。
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from typing import Any

from alembic.autogenerate.api import AutogenContext
from alembic.runtime.plugins import Plugin
from alembic.util import DispatchPriority, PriorityDispatchResult
from sqlalchemy import Connection, Table
from sqlalchemy.schema import ForeignKeyConstraint

PLUGIN_NAME = "inspectflow.sqlite_fk_reflection"
_CACHE_KEY = "alembic_foreign_keys"
_ACTIONS = (("ondelete", "on_delete"), ("onupdate", "on_update"))
ForeignKeySignature = tuple[tuple[str, ...], str, tuple[str, ...] | None]
ForeignKeyActions = tuple[str, str]


def _signature(
    constrained: tuple[str, ...],
    referred_table: str,
    referred: tuple[str, ...] | None,
) -> ForeignKeySignature:
    return constrained, referred_table, referred


def _pragma_foreign_keys(
    connection: Connection, schema: str | None, table_name: str
) -> dict[ForeignKeySignature, ForeignKeyActions]:
    """從 SQLite 外鍵查詢讀取並驗證 FK 完整特徵與動作。"""
    quote = connection.dialect.identifier_preparer.quote_identifier
    prefix = f"{quote(schema)}." if schema else ""
    # db-dependency: sqlite
    sql = f"PRAGMA {prefix}foreign_key_list({quote(table_name)})"
    rows = [dict(row) for row in connection.exec_driver_sql(sql).mappings()]
    grouped: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if not isinstance(row.get("id"), int) or not isinstance(
            row.get("seq"), int
        ):
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned an invalid FK id/seq")
        grouped[row["id"]].append(row)

    result = {}
    for fk_rows in grouped.values():
        fk_rows.sort(key=lambda row: row["seq"])
        if [row["seq"] for row in fk_rows] != list(range(len(fk_rows))):
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned non-contiguous FK seq")
        tables = {row.get("table") for row in fk_rows}
        deletes = {row.get("on_delete") for row in fk_rows}
        updates = {row.get("on_update") for row in fk_rows}
        if len(tables) != 1 or len(deletes) != 1 or len(updates) != 1:
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned inconsistent FK rows")
        referred_table = next(iter(tables))
        delete_action = next(iter(deletes))
        update_action = next(iter(updates))
        if (
            not isinstance(referred_table, str)
            or not isinstance(delete_action, str)
            or not isinstance(update_action, str)
        ):
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned invalid FK actions")
        local_columns = [row.get("from") for row in fk_rows]
        if any(not isinstance(column, str) for column in local_columns):
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned invalid local columns")
        constrained = tuple(
            column for column in local_columns if isinstance(column, str)
        )
        referred_values = tuple(row.get("to") for row in fk_rows)
        if all(column is None for column in referred_values):
            referred = None
        elif all(isinstance(column, str) for column in referred_values):
            referred = tuple(
                column for column in referred_values if isinstance(column, str)
            )
        else:
            # db-dependency: sqlite
            raise RuntimeError("SQLite PRAGMA returned partial target columns")
        signature = _signature(constrained, referred_table, referred)
        if signature in result:
            raise RuntimeError("SQLite FK signatures are ambiguous")
        result[signature] = (delete_action.upper(), update_action.upper())
    return result


def _cache_foreign_keys(
    autogen_context: AutogenContext, schema: str | None, table_name: str
) -> list[dict[str, Any]]:
    """修改前驗證 Alembic 1.20 私有反射 cache 的形狀。"""
    inspector = autogen_context.inspector
    if inspector is None or not isinstance(inspector.info_cache, dict):
        raise RuntimeError("Alembic SQLite FK reflection cache is unavailable")
    if _CACHE_KEY not in inspector.info_cache:
        raise RuntimeError("Alembic SQLite FK cache entry is missing")
    cache = inspector.info_cache.get(_CACHE_KEY)
    if not isinstance(cache, dict):
        raise RuntimeError(
            "Alembic SQLite FK reflection cache has unknown shape"
        )
    key = (schema, table_name)
    if key not in cache:
        raise RuntimeError(
            "Alembic SQLite FK reflection cache entry is missing"
        )
    fks = cache[key]
    if not isinstance(fks, list):
        raise RuntimeError("Alembic SQLite FK cache entry is not a list")
    expected_keys = {
        "name",
        "constrained_columns",
        "referred_schema",
        "referred_table",
        "referred_columns",
        "options",
    }
    for fk in fks:
        if not isinstance(fk, dict) or set(fk) != expected_keys:
            raise RuntimeError(
                "Alembic SQLite FK cache entry has unknown shape"
            )
        if fk["name"] is not None and not isinstance(fk["name"], str):
            raise RuntimeError("Alembic SQLite FK name is invalid")
        if not isinstance(fk["constrained_columns"], list) or not all(
            isinstance(col, str) for col in fk["constrained_columns"]
        ):
            raise RuntimeError("Alembic SQLite FK local columns are invalid")
        if fk["referred_schema"] is not None and not isinstance(
            fk["referred_schema"], str
        ):
            raise RuntimeError("Alembic SQLite FK target schema is invalid")
        if not isinstance(fk["referred_table"], str):
            raise RuntimeError("Alembic SQLite FK target table is invalid")
        target = fk["referred_columns"]
        if target is not None and (
            not isinstance(target, list)
            or not all(isinstance(col, str) for col in target)
        ):
            raise RuntimeError("Alembic SQLite FK target columns are invalid")
        if target is not None and len(target) != len(
            fk["constrained_columns"]
        ):
            raise RuntimeError("Alembic SQLite FK column counts differ")
        if not isinstance(fk["options"], dict):
            raise RuntimeError("Alembic SQLite FK options are invalid")
    return fks


def _table_foreign_keys(
    table: Table,
) -> list[ForeignKeyConstraint]:
    constraints = list(table.foreign_key_constraints)
    for constraint in constraints:
        if not isinstance(constraint, ForeignKeyConstraint):
            raise RuntimeError("SQLite reflected FK has an unknown constraint")
        if not constraint.elements:
            raise RuntimeError("SQLite reflected FK has no elements")
    return constraints


def _match_signature(
    fk: Mapping[str, Any],
) -> ForeignKeySignature:
    target = fk["referred_columns"]
    return _signature(
        tuple(fk["constrained_columns"]),
        fk["referred_table"],
        tuple(target) if target is not None else None,
    )


def _table_signature(
    constraint: ForeignKeyConstraint,
) -> ForeignKeySignature:
    constrained = tuple(element.parent.name for element in constraint.elements)
    referred_table = constraint.elements[0].column.table.name
    referred_columns = tuple(
        element.column.name for element in constraint.elements
    )
    return _signature(constrained, referred_table, referred_columns)


def _normalize_action(value: object) -> str | None:
    if value is None:
        return "NO ACTION"
    if not isinstance(value, str):
        raise RuntimeError("Reflected SQLite FK action is invalid")
    return value.upper().replace("_", " ")


def _desired_action(action: str) -> str | None:
    return None if action == "NO ACTION" else action


def _apply_actions(
    reflected: dict[str, Any], actions: ForeignKeyActions
) -> None:
    options = reflected["options"]
    for (option_name, _), action in zip(_ACTIONS, actions, strict=True):
        if option_name in options:
            existing = _normalize_action(options[option_name])
            desired = _normalize_action(_desired_action(action))
            if existing != desired:
                raise RuntimeError(
                    # db-dependency: sqlite
                    "Reflected SQLite FK action conflicts with PRAGMA"
                )


def _apply_constraint_actions(
    constraint: ForeignKeyConstraint, actions: ForeignKeyActions
) -> None:
    for (attribute, _), action in zip(_ACTIONS, actions, strict=True):
        existing_value = getattr(constraint, attribute)
        if existing_value is not None:
            existing = _normalize_action(existing_value)
            desired = _normalize_action(_desired_action(action))
            if existing != desired:
                raise RuntimeError(
                    # db-dependency: sqlite
                    "Reflected SQLite FK action conflicts with PRAGMA"
                )


def _set_actions(
    reflected: dict[str, Any], actions: ForeignKeyActions
) -> None:
    for (option_name, _), action in zip(_ACTIONS, actions, strict=True):
        desired = _desired_action(action)
        if desired is None:
            reflected["options"].pop(option_name, None)
        else:
            reflected["options"][option_name] = desired


def _set_constraint_actions(
    constraint: ForeignKeyConstraint, actions: ForeignKeyActions
) -> None:
    for (attribute, _), action in zip(_ACTIONS, actions, strict=True):
        setattr(constraint, attribute, _desired_action(action))


def _compare_sqlite_foreign_keys(
    autogen_context: AutogenContext,
    _modify_ops: object,
    schema: str | None,
    table_name: str,
    conn_table: Table | None,
    metadata_table: Table | None,
) -> PriorityDispatchResult:
    """由 SQLite 查詢補齊 FK 動作，保留內建比較器的差異檢查。"""
    if conn_table is None or metadata_table is None:
        return PriorityDispatchResult.CONTINUE
    connection = autogen_context.connection
    if connection is None or connection.dialect.name != "sqlite":
        raise RuntimeError("SQLite FK comparator received a non-SQLite bind")

    pragma = _pragma_foreign_keys(connection, schema, table_name)
    cache_fks = _cache_foreign_keys(autogen_context, schema, table_name)
    constraints = _table_foreign_keys(conn_table)

    cache_by_signature: dict[ForeignKeySignature, dict[str, Any]] = {}
    for fk in cache_fks:
        signature = _match_signature(fk)
        if signature in cache_by_signature:
            raise RuntimeError(
                "Alembic SQLite FK cache signatures are ambiguous"
            )
        cache_by_signature[signature] = fk

    table_by_signature: dict[ForeignKeySignature, ForeignKeyConstraint] = {}
    for constraint in constraints:
        signature = _table_signature(constraint)
        if signature in table_by_signature:
            raise RuntimeError("Reflected SQLite FK signatures are ambiguous")
        table_by_signature[signature] = constraint

    # REFERENCES parent 簡寫時，外鍵查詢會回傳 NULL 目標欄位。
    # 僅在兩份反射唯一指向同一目標時解析。
    # 重複候選一律明確失敗。
    resolved_pragma: dict[ForeignKeySignature, ForeignKeyActions] = {}
    for signature, actions in pragma.items():
        if signature[2] is None:
            candidates = [
                candidate
                for candidate in cache_by_signature
                if candidate[:2] == signature[:2]
                and candidate in table_by_signature
            ]
            if len(candidates) != 1:
                raise RuntimeError(
                    "SQLite implicit-PK FK target cannot be resolved uniquely"
                )
            signature = candidates[0]
        if signature in resolved_pragma:
            raise RuntimeError("SQLite FK signatures are ambiguous")
        resolved_pragma[signature] = actions

    pragma = resolved_pragma

    if set(cache_by_signature) != set(table_by_signature):
        raise RuntimeError("SQLite FK cache and reflected table disagree")
    if set(pragma) != set(cache_by_signature):
        raise RuntimeError(
            # db-dependency: sqlite
            "SQLite PRAGMA and reflected FK signatures disagree"
        )

    # 先驗證欄位與既有動作，再同步修改 Alembic cache
    # 與反射 Table，避免只補正一份表示。
    for signature, actions in pragma.items():
        _apply_actions(cache_by_signature[signature], actions)
        _apply_constraint_actions(table_by_signature[signature], actions)

    for signature, actions in pragma.items():
        _set_actions(cache_by_signature[signature], actions)
        _set_constraint_actions(table_by_signature[signature], actions)
    return PriorityDispatchResult.CONTINUE


_plugin = Plugin(PLUGIN_NAME)
_plugin.add_autogenerate_comparator(
    _compare_sqlite_foreign_keys,
    "table",
    "foreignkeys",
    qualifier="sqlite",
    priority=DispatchPriority.FIRST,
)
