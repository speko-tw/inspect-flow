"""驗證 SQLite FK 反射補正與 fail-closed 行為。"""

from __future__ import annotations

import copy

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.autogenerate.api import AutogenContext
from alembic.migration import MigrationContext
from sqlalchemy import Table

from app.db.sqlite_fk_reflection import (
    PLUGIN_NAME,
    _compare_sqlite_foreign_keys,
)


def _metadata(
    *,
    target: str = "parents.id",
    ondelete: str = "RESTRICT",
    onupdate: str | None = None,
    include_fk: bool = True,
) -> sa.MetaData:
    metadata = sa.MetaData()
    sa.Table(
        "parents",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True, nullable=False),
    )
    sa.Table(
        "other_parents",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True, nullable=False),
    )
    columns = [sa.Column("id", sa.Integer, primary_key=True, nullable=False)]
    if include_fk:
        columns.append(
            sa.Column(
                "parent_id",
                sa.Integer,
                sa.ForeignKey(
                    target,
                    name="fk_child_parent",
                    ondelete=ondelete,
                    onupdate=onupdate,
                ),
            )
        )
    sa.Table("children", metadata, *columns)
    return metadata


def _compare(ddl: str, metadata: sa.MetaData) -> list[tuple]:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection = connection.execution_options(
                audit_log_ddl_allowed=True
            )
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE other_parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY)"
            )
            if ddl:
                connection.exec_driver_sql(
                    "ALTER TABLE children ADD COLUMN parent_id INTEGER " + ddl
                )
            context = MigrationContext.configure(
                connection,
                opts={
                    "autogenerate_plugins": [
                        "alembic.autogenerate.*",
                        PLUGIN_NAME,
                    ]
                },
            )
            return compare_metadata(context, metadata)
    finally:
        engine.dispose()


def _fk_operations(diffs: list[tuple]) -> list[str]:
    return sorted(
        diff[0] for diff in diffs if diff[0] in {"add_fk", "remove_fk"}
    )


def test_restrict_inline_fk_matches_metadata() -> None:
    diffs = _compare(
        "REFERENCES parents(id) ON DELETE RESTRICT",
        _metadata(),
    )

    assert _fk_operations(diffs) == []


@pytest.mark.parametrize(
    ("ddl", "expected"),
    [
        ("REFERENCES parents(id) ON DELETE CASCADE", ["add_fk", "remove_fk"]),
        ("REFERENCES parents(id)", ["add_fk", "remove_fk"]),
        (
            "REFERENCES other_parents(id) ON DELETE RESTRICT",
            ["add_fk", "remove_fk"],
        ),
        (
            "REFERENCES parents(id) ON DELETE RESTRICT ON UPDATE CASCADE",
            ["add_fk", "remove_fk"],
        ),
    ],
)
def test_real_fk_drift_keeps_builtin_diff(
    ddl: str, expected: list[str]
) -> None:
    diffs = _compare(ddl, _metadata())

    assert _fk_operations(diffs) == expected


def test_matching_on_update_action_is_accepted() -> None:
    diffs = _compare(
        "REFERENCES parents(id) ON DELETE RESTRICT ON UPDATE CASCADE",
        _metadata(onupdate="CASCADE"),
    )

    assert _fk_operations(diffs) == []


def test_missing_and_extra_foreign_keys_keep_builtin_diff() -> None:
    missing = _compare("", _metadata())
    extra = _compare(
        "REFERENCES parents(id) ON DELETE RESTRICT",
        _metadata(include_fk=False),
    )

    assert _fk_operations(missing) == ["add_fk"]
    assert _fk_operations(extra) == ["remove_fk"]


def test_implicit_primary_key_target_is_resolved() -> None:
    diffs = _compare("REFERENCES parents ON DELETE RESTRICT", _metadata())

    assert _fk_operations(diffs) == []


def test_named_composite_quoted_fk_stays_unchanged() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    metadata = sa.MetaData()
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                'CREATE TABLE "parent odd" ('
                "a INTEGER NOT NULL, b INTEGER NOT NULL, "
                "PRIMARY KEY(a, b))"
            )
            connection.exec_driver_sql(
                'CREATE TABLE "child odd" ('
                'x INTEGER, y INTEGER, CONSTRAINT "FK odd" '
                'FOREIGN KEY(x, y) REFERENCES "parent odd"(a, b) '
                "ON DELETE RESTRICT ON UPDATE CASCADE)"
            )
            metadata.reflect(connection)
            context = MigrationContext.configure(
                connection,
                opts={
                    "autogenerate_plugins": [
                        "alembic.autogenerate.*",
                        PLUGIN_NAME,
                    ]
                },
            )

            assert compare_metadata(context, metadata) == []
    finally:
        engine.dispose()


def test_add_and_drop_table_paths_do_not_crash() -> None:
    added = _metadata()
    added.remove(added.tables["other_parents"])
    sa.Table("new_table", added, sa.Column("id", sa.Integer, primary_key=True))
    created = _compare("REFERENCES parents(id) ON DELETE RESTRICT", added)

    assert any(diff[0] == "add_table" for diff in created)
    assert any(diff[0] == "remove_table" for diff in created)


def _direct_compare(
    connection: sa.Connection,
) -> tuple[AutogenContext, Table, Table]:
    metadata = _metadata()
    context = MigrationContext.configure(
        connection,
        opts={"autogenerate_plugins": ["alembic.autogenerate.*"]},
    )
    autogen = AutogenContext(context, metadata=metadata)
    conn_table = sa.Table("children", sa.MetaData(), autoload_with=connection)
    autogen.inspector.get_foreign_keys("children")
    return autogen, conn_table, metadata.tables["children"]


def test_missing_cache_key_fails_closed() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER REFERENCES parents(id) ON DELETE RESTRICT)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)

            with pytest.raises(RuntimeError, match="cache entry is missing"):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )
    finally:
        engine.dispose()


def test_unknown_cache_shape_fails_closed() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER REFERENCES parents(id) ON DELETE RESTRICT)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)
            autogen.inspector.info_cache["alembic_foreign_keys"] = []

            with pytest.raises(RuntimeError, match="unknown shape"):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )
    finally:
        engine.dispose()


def test_unmatched_fk_reflection_fails_before_mutation() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER REFERENCES parents(id) ON DELETE RESTRICT)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)
            autogen.inspector.info_cache["alembic_foreign_keys"] = {
                (None, "children"): []
            }
            constraint = next(iter(conn_table.foreign_key_constraints))
            before = constraint.ondelete

            with pytest.raises(
                RuntimeError, match="cache and reflected table"
            ):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )

            assert constraint.ondelete == before
    finally:
        engine.dispose()


def test_duplicate_fk_signatures_fail_closed() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER, "
                "FOREIGN KEY(parent_id) REFERENCES parents(id) "
                "ON DELETE RESTRICT, "
                "FOREIGN KEY(parent_id) REFERENCES parents(id) "
                "ON DELETE CASCADE)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)

            with pytest.raises(RuntimeError, match="signatures are ambiguous"):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )
    finally:
        engine.dispose()


def test_cache_action_conflict_fails_before_reflected_table_changes() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER REFERENCES parents(id) ON DELETE CASCADE)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)
            cache = {
                (None, "children"): sa.inspect(connection).get_foreign_keys(
                    "children"
                )
            }
            autogen.inspector.info_cache["alembic_foreign_keys"] = cache
            options = cache[(None, "children")][0].get("options")
            assert isinstance(options, dict)
            options["ondelete"] = "RESTRICT"
            constraint = next(iter(conn_table.foreign_key_constraints))
            before = constraint.ondelete
            cache_before = copy.deepcopy(cache[(None, "children")])

            with pytest.raises(RuntimeError, match="conflicts with PRAGMA"):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )

            assert constraint.ondelete == before
            assert cache[(None, "children")] == cache_before
    finally:
        engine.dispose()


def test_reflected_constraint_conflict_leaves_cache_unchanged() -> None:
    engine = sa.create_engine("sqlite:///:memory:")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY)"
            )
            connection.exec_driver_sql(
                "CREATE TABLE children (id INTEGER NOT NULL PRIMARY KEY, "
                "parent_id INTEGER REFERENCES parents(id) ON DELETE CASCADE)"
            )
            autogen, conn_table, metadata_table = _direct_compare(connection)
            cache = {
                (None, "children"): sa.inspect(connection).get_foreign_keys(
                    "children"
                )
            }
            autogen.inspector.info_cache["alembic_foreign_keys"] = cache
            constraint = next(iter(conn_table.foreign_key_constraints))
            constraint.ondelete = "RESTRICT"
            before_cache = copy.deepcopy(cache[(None, "children")])
            before_constraint = constraint.ondelete

            with pytest.raises(RuntimeError, match="conflicts with PRAGMA"):
                _compare_sqlite_foreign_keys(
                    autogen,
                    object(),
                    None,
                    "children",
                    conn_table,
                    metadata_table,
                )

            assert cache[(None, "children")] == before_cache
            assert constraint.ondelete == before_constraint
    finally:
        engine.dispose()
