"""新增使用者／公司的永久退場欄位及識別保留簿。

Revision ID: d51f2a7b9c04
Revises: a1065c0b1d2e
Create Date: 2026-12-16
"""

from collections.abc import Iterator, Sequence
from contextlib import contextmanager

import sqlalchemy as sa

from alembic import op

revision: str = "d51f2a7b9c04"
down_revision: str | Sequence[str] | None = "a1065c0b1d2e"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAY_CHANGE_ROWS = [
    {
        "table": "company_identifier_reservations",
        "reason": "為現存公司建立識別保留列",
    },
    {
        "table": "users",
        "reason": "保守標記既有帳號曾被引用",
    },
    {
        "table": "companies",
        "reason": "回填引用旗標並保守保留公司識別歷史",
    },
]


@contextmanager
def _sqlite_batch_rebuild() -> Iterator[None]:
    """以 autocommit 切換 SQLite 外鍵，避免重建被參照的主表失敗。"""
    if op.get_bind().dialect.name != "sqlite":
        yield
        return
    with op.get_context().autocommit_block():
        op.execute("PRAGMA foreign_keys=OFF")
        try:
            yield
        finally:
            op.execute("PRAGMA foreign_keys=ON")
        bind = op.get_bind()
        if bind.exec_driver_sql("PRAGMA foreign_keys").scalar() != 1:
            raise RuntimeError("SQLite foreign keys were not restored")
        if bind.exec_driver_sql("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("SQLite foreign key check failed")


def _restore_casefold_unique_indexes() -> None:
    """SQLite 重建表後補回舊 schema 的大小寫不敏感唯一索引。"""
    bind = op.get_bind()
    if bind.dialect.name != "sqlite":
        return
    existing = set(
        bind.execute(
            sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")
        ).scalars()
    )
    indexes = (
        ("ix_users_email_lower", "users", "email", None),
        ("ix_companies_name_lower", "companies", "name", None),
        (
            "ix_companies_vendor_code_lower",
            "companies",
            "vendor_code",
            sa.text("vendor_code IS NOT NULL"),
        ),
    )
    for name, table_name, column, predicate in indexes:
        if name not in existing:
            op.create_index(
                name,
                table_name,
                [sa.text(f"lower({column})")],
                unique=True,
                sqlite_where=predicate,
            )


def _sqlite_users_downgrade_table() -> sa.Table | None:
    """SQLite 降版時保留 appearance CHECK 的欄位層級。"""
    bind = op.get_bind()
    if bind.dialect.name != "sqlite":
        return None
    users = sa.Table(
        "users",
        sa.MetaData(),
        sa.Column(
            "appearance",
            sa.String(6),
            sa.CheckConstraint(
                "appearance IN ('system', 'light', 'dark')",
                name=op.f("ck_users_appearance_values"),
            ),
            nullable=False,
            server_default="system",
        ),
        autoload_with=bind,
        resolve_fks=False,
    )
    for constraint in list(users.constraints):
        if isinstance(
            constraint, sa.CheckConstraint
        ) and constraint.name == op.f("ck_users_appearance_values"):
            users.constraints.remove(constraint)
    return users


def upgrade() -> None:
    """安裝生命週期欄位，並保留實體刪除公司的歷史識別。"""
    op.add_column(
        "users",
        sa.Column(
            "can_manage_people",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "can_manage_all_projects",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "can_manage_templates",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column("users", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    op.add_column(
        "users",
        sa.Column(
            "has_ever_been_referenced",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "companies", sa.Column("deleted_at", sa.DateTime(timezone=True))
    )
    op.add_column(
        "companies",
        sa.Column(
            "has_ever_been_referenced",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "inspection_tasks",
        sa.Column(
            "started_by_snapshot",
            sa.JSON(none_as_null=True),
            nullable=True,
            server_default=sa.text("NULL"),
        ),
    )
    with _sqlite_batch_rebuild():
        with op.batch_alter_table("users") as batch:
            batch.drop_constraint(
                op.f("ck_users_email_and_name_zh_required"), type_="check"
            )
            batch.create_check_constraint(
                op.f("ck_users_email_and_name_zh_required"),
                "is_system OR deleted_at IS NOT NULL OR "
                "(email IS NOT NULL AND name_zh IS NOT NULL)",
            )
            batch.create_check_constraint(
                op.f("ck_users_deleted_account_inactive"),
                "deleted_at IS NULL OR NOT is_active",
            )
        with op.batch_alter_table("companies") as batch:
            batch.create_check_constraint(
                op.f("ck_companies_deleted_company_inactive"),
                "deleted_at IS NULL OR NOT is_active",
            )
    # SQLite batch 重建會略過無法反射的 lower(...) 唯一索引。
    _restore_casefold_unique_indexes()
    op.create_table(
        "company_identifier_reservations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("vendor_code", sa.String(32)),
        sa.Column("retired_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint(
            "company_id", name="uq_company_identifier_reservations_company"
        ),
    )
    op.create_index(
        "ix_company_reservation_name_lower",
        "company_identifier_reservations",
        [sa.text("lower(name)")],
        unique=True,
    )
    op.create_index(
        "ix_company_reservation_vendor_lower",
        "company_identifier_reservations",
        [sa.text("lower(vendor_code)")],
        unique=True,
        postgresql_where=sa.text("vendor_code IS NOT NULL"),
        sqlite_where=sa.text("vendor_code IS NOT NULL"),
    )
    # 同一唯一索引涵蓋所有現存公司與退場公司，DB 才能裁決並行新增。
    bind = op.get_bind()
    bind.execute(
        sa.text(
            "INSERT INTO company_identifier_reservations "
            "(id, created_at, updated_at, company_id, name, vendor_code, "
            "retired_at) SELECT id, created_at, updated_at, id, name, "
            "vendor_code, deleted_at FROM companies"
        )
    )

    # 舊列來源不完整，無法證明未被引用；依 DOM-R93 保守保留。
    # 延後到本 migration 的 DDL 結束後，避免 PG 待處理 FK trigger
    # events 與 ALTER TABLE 衝突。
    legacy_users = sa.table(
        "users", sa.column("has_ever_been_referenced", sa.Boolean())
    )
    legacy_companies = sa.table(
        "companies", sa.column("has_ever_been_referenced", sa.Boolean())
    )
    op.execute(legacy_users.update().values(has_ever_been_referenced=True))
    op.execute(legacy_companies.update().values(has_ever_been_referenced=True))

    inspector = sa.inspect(bind)
    targets = {"users", "companies"}
    # 共用 MetaData 與已反射表快取，避免每個 FK 都重新掃全套表結構。
    metadata = sa.MetaData()
    tables: dict[str, sa.Table] = {}

    def reflected_table(table_name: str) -> sa.Table:
        table = tables.get(table_name)
        if table is None:
            table = sa.Table(
                table_name,
                metadata,
                autoload_with=bind,
                resolve_fks=False,
            )
            tables[table_name] = table
        return table

    for table_name in inspector.get_table_names():
        if table_name in targets:
            continue
        for foreign_key in inspector.get_foreign_keys(table_name):
            target_name = foreign_key.get("referred_table")
            if target_name not in targets or "id" not in foreign_key.get(
                "referred_columns", []
            ):
                continue
            source = reflected_table(table_name)
            target = reflected_table(target_name)
            source_column = foreign_key["constrained_columns"][
                foreign_key["referred_columns"].index("id")
            ]
            referenced_ids = (
                bind.execute(
                    sa.select(source.c[source_column])
                    .where(source.c[source_column].is_not(None))
                    .distinct()
                )
                .scalars()
                .all()
            )
            if referenced_ids:
                op.execute(
                    target.update()
                    .where(target.c.id.in_(referenced_ids))
                    .values(has_ever_been_referenced=True)
                )

    # ALG-R03 的稽核 entity_id 刻意無 FK，仍是不可忽略的歷史對象。
    if "audit_logs" in inspector.get_table_names():
        audit_logs = reflected_table("audit_logs")
        for target_name, entity_type in (
            ("users", "user"),
            ("companies", "company"),
        ):
            target = reflected_table(target_name)
            entity_ids = (
                bind.execute(
                    sa.select(audit_logs.c.entity_id)
                    .where(audit_logs.c.entity_type == entity_type)
                    .distinct()
                )
                .scalars()
                .all()
            )
            if entity_ids:
                op.execute(
                    target.update()
                    .where(target.c.id.in_(entity_ids))
                    .values(has_ever_been_referenced=True)
                )

    # CMV-R22 的穩定檢查人 UUID 刻意無 FK，回填既存歷史關聯。
    if "inspection_tasks" in inspector.get_table_names():
        tasks = reflected_table("inspection_tasks")
        if "actual_inspector_user_id" in tasks.c:
            actual_inspector_ids = (
                bind.execute(
                    sa.select(tasks.c.actual_inspector_user_id)
                    .where(tasks.c.actual_inspector_user_id.is_not(None))
                    .distinct()
                )
                .scalars()
                .all()
            )
            if actual_inspector_ids:
                users = reflected_table("users")
                op.execute(
                    users.update()
                    .where(users.c.id.in_(actual_inspector_ids))
                    .values(has_ever_been_referenced=True)
                )


def downgrade() -> None:
    """移除生命週期欄位與公司識別保留簿。"""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    irreversible = False
    for table_name in ("users", "companies"):
        columns = {
            column["name"] for column in inspector.get_columns(table_name)
        }
        if (
            "deleted_at" not in columns
            or "has_ever_been_referenced" not in columns
        ):
            continue
        table = sa.Table(
            table_name,
            sa.MetaData(),
            autoload_with=bind,
            resolve_fks=False,
        )
        irreversible |= bool(
            bind.execute(
                sa.select(sa.func.count())
                .select_from(table)
                .where(table.c.deleted_at.is_not(None))
            ).scalar_one()
        )
    if "company_identifier_reservations" in inspector.get_table_names():
        reservations = sa.Table(
            "company_identifier_reservations",
            sa.MetaData(),
            autoload_with=bind,
            resolve_fks=False,
        )
        irreversible |= bool(
            bind.execute(
                sa.select(sa.func.count())
                .select_from(reservations)
                .where(reservations.c.retired_at.is_not(None))
            ).scalar_one()
        )
    if "audit_logs" in inspector.get_table_names():
        audit_logs = sa.Table(
            "audit_logs",
            sa.MetaData(),
            autoload_with=bind,
            resolve_fks=False,
        )
        irreversible |= bool(
            bind.execute(
                sa.select(sa.func.count())
                .select_from(audit_logs)
                .where(
                    audit_logs.c.event_type.in_(
                        ("user.deleted", "company.deleted")
                    )
                )
            ).scalar_one()
        )
    if irreversible:
        raise RuntimeError(
            "Cannot downgrade lifecycle migration after a target has "
            "been permanently deleted"
        )

    sqlite_users = _sqlite_users_downgrade_table()
    with _sqlite_batch_rebuild():
        with op.batch_alter_table("companies") as batch:
            batch.drop_constraint(
                op.f("ck_companies_deleted_company_inactive"), type_="check"
            )
        with op.batch_alter_table("users", copy_from=sqlite_users) as batch:
            batch.drop_constraint(
                op.f("ck_users_deleted_account_inactive"), type_="check"
            )
            batch.drop_constraint(
                op.f("ck_users_email_and_name_zh_required"), type_="check"
            )
            batch.create_check_constraint(
                op.f("ck_users_email_and_name_zh_required"),
                "is_system OR (email IS NOT NULL AND name_zh IS NOT NULL)",
            )
    op.drop_index(
        "ix_company_reservation_vendor_lower",
        table_name="company_identifier_reservations",
    )
    op.drop_index(
        "ix_company_reservation_name_lower",
        table_name="company_identifier_reservations",
    )
    op.drop_table("company_identifier_reservations")
    op.drop_column("companies", "has_ever_been_referenced")
    op.drop_column("companies", "deleted_at")
    op.drop_column("inspection_tasks", "started_by_snapshot")
    op.drop_column("users", "can_manage_templates")
    op.drop_column("users", "can_manage_all_projects")
    op.drop_column("users", "can_manage_people")
    op.drop_column("users", "has_ever_been_referenced")
    op.drop_column("users", "deleted_at")
    _restore_casefold_unique_indexes()
