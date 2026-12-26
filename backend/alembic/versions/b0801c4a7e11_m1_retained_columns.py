"""0.8.0 M1：保留表只加欄與補列，先過保護閘門（SHT-R12～R15）。

第一支 0.8.0 migration。內容見 ``docs/specs/inspection-sheet/spec.md`` 的
〈升級與保護〉：

- 閘門（SHT-R13）：24 張將於 M2 被清空的表任一張有資料、又沒有明確設定
  ``INSPECTFLOW_ALLOW_DOMAIN_RESET=1`` 就在任何變更之前中止。SQLite 的
  DDL 逐句提交，閘門若晚於第一個變更，中止時舊版就再也無法啟動，所以
  閘門在最前面，只讀不寫。
- 只用 ADD COLUMN 與建索引，不重建任何保留表（SHT-R14、AC10）：SQLite
  的表重建會連鎖刪除下層資料。CHECK 因此在 SQLite 以 ADD COLUMN 的欄位
  約束內嵌，PostgreSQL 則加欄後再 ADD CONSTRAINT；兩邊約束名稱相同。
- 先做完所有 DDL 再做 DML：PostgreSQL 對同一張表先 DML 再 ALTER 可能
  撞上 pending trigger events。
- 重跑安全：SQLite 的 DDL 不在交易內，補列失敗時加欄已生效、版本仍是
  升級前。所以加欄、建索引與補列都先判斷是否已存在，修好原因後重跑即
  可完成；PostgreSQL 的 DDL 在交易內，失敗會整支回滾。

``task_snapshot_measurement_fields`` 屬於任務域 16 張，M2 會丟棄重建並
在新結構帶上同樣三個欄位，所以 M1 不碰它（不改任務域的表）。
"""

import os
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa

from alembic import op

revision: str = "b0801c4a7e11"
down_revision: str | Sequence[str] | None = "d8f914a7c201"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAY_CHANGE_ROWS = [
    {
        "table": "project_zones",
        "reason": (
            "每個既有專案補一筆內建 WHOLE「跨區／整棟」；專案已有同名位置時"
            "先把它改名為「跨區／整棟（原有）」（SHT-R101）"
        ),
    },
    {
        "table": "project_inspection_items",
        "reason": (
            "default_system_name 由 source_system_name 回填，超過 64 字截斷"
            "（SHT-R08）"
        ),
    },
    {
        "table": "audit_logs",
        "reason": (
            "同名位置改名時各追加一筆 project_zone.updated；只新增，不改"
            "既有事件（SHT-AC09）"
        ),
    },
]

# 升級實跑依宣告驗證精確新增量，不從 reason 文字推測例外。
MAY_ADD_ROWS = {"project_zones": "projects", "audit_logs": "collisions"}

RESET_FLAG = "INSPECTFLOW_ALLOW_DOMAIN_RESET"

# 將於 M2 被清空的 24 張表：任務域 16 張與報告域 8 張（SHT-R12、R13）。
_RESET_TABLES = (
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
    "reports",
    "report_series",
    "report_snapshots",
    "report_generation_attempts",
    "report_selections",
    "report_company_role_mappings",
    "report_photo_blobs",
    "report_photo_references",
)

# 與模型一致：可空新欄位明寫 DEFAULT NULL（理由見模型的 eager_defaults 註解）。
_NULL = sa.text("NULL")

WHOLE_ZONE_NAME = "跨區／整棟"
_RENAMED_ZONE_NAME = "跨區／整棟（原有）"

# 兩張保留的實測欄表與各自的約束名稱（與模型一致，慣例前綴已展開）。
_FIELD_TABLES = {
    "template_measurement_fields": (
        "ck_template_measurement_fields_measurement_value_format_valid",
        "ck_template_measurement_fields_measurement_time_role_valid",
        "ck_template_measurement_fields_measurement_datetime_shape",
    ),
    "project_measurement_fields": (
        "ck_project_measurement_fields_project_value_format_valid",
        "ck_project_measurement_fields_project_time_role_valid",
        "ck_project_measurement_fields_project_datetime_shape",
    ),
}
# 類型與位置種類的列舉 CHECK（SHT-R04、R100）。SQLite 事後補 CHECK 要重建
# 保留表，所以和欄位一起加。
_TYPE_CHECK = (
    "inspection_type IS NULL OR inspection_type IN ('INTAKE', 'BUILD', 'TEST')"
)
_KIND_CHECK = "kind IN ('ZONE', 'WHOLE')"
_ZONE_KIND_NAME = "ck_project_zones_kind_valid"
_TYPE_NAMES = {
    "template_items": "ck_template_items_inspection_type_valid",
    "project_inspection_items": (
        "ck_project_inspection_items_inspection_type_valid"
    ),
}
_FORMAT_CHECK = "value_format IN ('PLAIN', 'DATETIME')"
_ROLE_CHECK = (
    "time_role IS NULL OR "
    "(value_format = 'DATETIME' AND time_role IN ('START', 'END'))"
)
# 日期時間以 value_format 表示，所以 field_type 必須維持 text 且沒有單位。
_SHAPE_CHECK = (
    "value_format <> 'DATETIME' OR (field_type = 'text' AND unit IS NULL)"
)

_PROJECTS = sa.table(
    "projects",
    sa.column("id", sa.Uuid()),
    sa.column("created_by", sa.Uuid()),
)
_USERS = sa.table(
    "users",
    sa.column("id", sa.Uuid()),
    sa.column("is_system", sa.Boolean()),
    sa.column("username", sa.String()),
    sa.column("name_zh", sa.String()),
    sa.column("company_id", sa.Uuid()),
    sa.column("is_external_collaborator", sa.Boolean()),
)
_COMPANIES = sa.table(
    "companies", sa.column("id", sa.Uuid()), sa.column("name", sa.String())
)
_ZONES = sa.table(
    "project_zones",
    sa.column("id", sa.Uuid()),
    sa.column("created_at", sa.DateTime(timezone=True)),
    sa.column("updated_at", sa.DateTime(timezone=True)),
    sa.column("created_by", sa.Uuid()),
    sa.column("updated_by", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("name", sa.String()),
    sa.column("name_key", sa.String()),
    sa.column("floor", sa.String()),
    sa.column("kind", sa.String()),
    sa.column("is_active", sa.Boolean()),
)
_ITEMS = sa.table(
    "project_inspection_items",
    sa.column("source_system_name", sa.String()),
    sa.column("default_system_name", sa.String()),
)
_AUDIT_LOGS = sa.table(
    "audit_logs",
    sa.column("id", sa.Uuid()),
    sa.column("created_at", sa.DateTime(timezone=True)),
    sa.column("created_by", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("event_type", sa.String()),
    sa.column("entity_type", sa.String()),
    sa.column("entity_id", sa.Uuid()),
    sa.column("before", sa.JSON()),
    sa.column("after", sa.JSON()),
    sa.column("actor_snapshot", sa.Text()),
)


# ---------------------------------------------------------------- 閘門
def _guard_domain_reset(bind: sa.Connection) -> None:
    """24 張表有資料且沒有明確同意時，在任何變更之前中止（SHT-R13）。"""
    filled: dict[str, int] = {}
    for table in _RESET_TABLES:
        count = bind.execute(
            sa.text(f'SELECT count(*) FROM "{table}"')
        ).scalar_one()
        if count:
            filled[table] = count
    if not filled or os.environ.get(RESET_FLAG) == "1":
        return
    listing = "、".join(
        f"{name}（{count} 筆）" for name, count in filled.items()
    )
    raise RuntimeError(
        "升級中止：資料庫仍有查驗單、報告等資料，0.8.0 的升級會重置查驗域，"
        "將刪除所有查驗單與報告（照片檔會成為孤兒檔）。"
        f"目前有資料的表：{listing}。"
        "0.8.0 的升級沒有做任何變更：資料庫停在 v0.7.7 的版本，可用 "
        "v0.7.7 程式啟動。若是從更早的版本直接升級，更早版本的升級已經先"
        "生效，原本的舊版可能已無法啟動；要回到舊版請還原升級前的備份。"
        "請先備份資料庫與照片目錄；確定要繼續時，只在這一次升級指令明確"
        f"設定 {RESET_FLAG}=1。容器部署：docker compose run --rm --no-deps "
        f"-e {RESET_FLAG}=1 migrate；直接執行 alembic：{RESET_FLAG}=1 "
        "alembic upgrade head。升級完成後不要把它寫進 compose 或 .env "
        "預設值。"
    )


def _snapshot(bind: sa.Connection, user_id: uuid.UUID) -> str:
    """操作者的稽核身分快照，格式同 ``a64b82e1f309``（ALG-R27）。"""
    actor = (
        bind.execute(
            sa.select(
                _USERS.c.username,
                _USERS.c.name_zh,
                _USERS.c.company_id,
                _USERS.c.is_external_collaborator,
            ).where(_USERS.c.id == user_id)
        )
        .mappings()
        .one()
    )
    name_zh = actor["name_zh"] or ""
    name = name_zh if name_zh.strip() else actor["username"]
    company_name = None
    if actor["company_id"] is not None:
        company_name = bind.execute(
            sa.select(_COMPANIES.c.name).where(
                _COMPANIES.c.id == actor["company_id"]
            )
        ).scalar_one_or_none()
    if actor["is_external_collaborator"]:
        if company_name is None and name_zh.strip():
            return "外部協作人員（未填單位）"
        if company_name is None:
            return name
        return f"{name}．外部協作人員．{company_name}"
    if company_name is None:
        return name
    return f"{name}．{company_name}"


def _system_user_id(bind: sa.Connection) -> uuid.UUID | None:
    """內建系統帳號；沒有或不唯一時回傳 None，改以專案建立者代替。"""
    ids = (
        bind.execute(
            sa.select(_USERS.c.id).where(_USERS.c.is_system.is_(True)).limit(2)
        )
        .scalars()
        .all()
    )
    return ids[0] if len(ids) == 1 else None


# ------------------------------------------------------------ 重跑安全
def _has_column(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    return column in {c["name"] for c in inspector.get_columns(table)}


def _add_column(
    table: str,
    column: sa.Column,
    checks: Sequence[tuple[str, str]] = (),
) -> None:
    """加欄（已存在就略過）；``checks`` 是（完整約束名稱, 條件）。

    SQLite 不能事後 ADD CONSTRAINT，也不准以重建表代替，所以約束內嵌在
    ADD COLUMN 的欄位定義裡；既有列會以預設值檢驗一次。
    """
    if _has_column(table, column.name):
        return
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and checks:
        spec = str(
            sa.schema.CreateColumn(column).compile(dialect=bind.dialect)
        )
        inline = " ".join(
            f"CONSTRAINT {name} CHECK ({expression})"
            for name, expression in checks
        )
        op.execute(sa.text(f"ALTER TABLE {table} ADD COLUMN {spec} {inline}"))
        return
    op.add_column(table, column)
    for name, expression in checks:
        op.create_check_constraint(op.f(name), table, sa.text(expression))


def upgrade() -> None:
    bind = op.get_bind()
    _guard_domain_reset(bind)

    _add_columns()
    _create_indexes()
    _backfill_default_system_names(bind)
    _backfill_whole_zones(bind)


def _add_columns() -> None:
    # 位置（SHT-R100）。
    _add_column(
        "project_zones",
        sa.Column("floor", sa.String(32), server_default=_NULL),
    )
    _add_column(
        "project_zones",
        sa.Column("kind", sa.String(8), nullable=False, server_default="ZONE"),
        [(_ZONE_KIND_NAME, _KIND_CHECK)],
    )
    _add_column(
        "project_zones",
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    # 範本庫系統代碼（SHT-R05）。
    _add_column(
        "template_systems",
        sa.Column("code", sa.String(16), server_default=_NULL),
    )
    # 檢查表與範本庫項目的預設類型、預設系統（SHT-R08）。
    _add_column(
        "template_items",
        sa.Column("inspection_type", sa.String(8), server_default=_NULL),
        [(_TYPE_NAMES["template_items"], _TYPE_CHECK)],
    )
    _add_column(
        "project_inspection_items",
        sa.Column("inspection_type", sa.String(8), server_default=_NULL),
        [(_TYPE_NAMES["project_inspection_items"], _TYPE_CHECK)],
    )
    _add_column(
        "project_inspection_items",
        sa.Column("default_system_name", sa.String(64), server_default=_NULL),
    )
    _add_column(
        "project_inspection_items",
        sa.Column("default_system_code", sa.String(16), server_default=_NULL),
    )
    # 實測欄的選填、日期時間格式與起訖角色（SHT-R09）。
    for table, (format_name, role_name, shape_name) in _FIELD_TABLES.items():
        _add_column(
            table,
            sa.Column(
                "required",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        )
        _add_column(
            table,
            sa.Column(
                "value_format",
                sa.String(8),
                nullable=False,
                server_default="PLAIN",
            ),
            [(format_name, _FORMAT_CHECK), (shape_name, _SHAPE_CHECK)],
        )
        # 角色的約束參照 value_format，所以必須排在它後面。
        _add_column(
            table,
            sa.Column("time_role", sa.String(8), server_default=_NULL),
            [(role_name, _ROLE_CHECK)],
        )
    # 操作紀錄所屬的查驗單；不設外鍵，單刪除後紀錄仍保留（SHT 資料表）。
    _add_column(
        "audit_logs", sa.Column("task_id", sa.Uuid(), server_default=_NULL)
    )


def _create_indexes() -> None:
    whole = sa.text("kind = 'WHOLE'")
    op.create_index(
        "uq_project_zones_whole",
        "project_zones",
        ["project_id"],
        unique=True,
        sqlite_where=whole,
        postgresql_where=whole,
        if_not_exists=True,
    )
    op.create_index(
        "ix_project_zones_project_id_is_active",
        "project_zones",
        ["project_id", "is_active"],
        if_not_exists=True,
    )
    dialect = op.get_bind().dialect.name
    # PostgreSQL 目錄保存的 trim 寫法與 SQLite 不同，沿用既有索引的做法。
    code_expression = (
        sa.text("lower(trim(BOTH FROM code))")
        if dialect == "postgresql"
        else sa.func.lower(sa.func.trim(sa.column("code")))
    )
    has_code = sa.text("code IS NOT NULL")
    op.create_index(
        "ix_template_systems_code_lower",
        "template_systems",
        [code_expression],
        unique=True,
        sqlite_where=has_code,
        postgresql_where=has_code,
        if_not_exists=True,
    )
    op.create_index(
        "ix_audit_logs_task_id_created_at",
        "audit_logs",
        ["task_id", "created_at"],
        if_not_exists=True,
    )


# ---------------------------------------------------------------- 補值
def _backfill_default_system_names(bind: sa.Connection) -> None:
    """預設系統名稱取自套用當下的來源系統名稱，超過 64 字截斷。"""
    bind.execute(
        sa.update(_ITEMS)
        .where(
            _ITEMS.c.source_system_name.is_not(None),
            _ITEMS.c.default_system_name.is_(None),
        )
        .values(
            default_system_name=sa.func.substr(
                _ITEMS.c.source_system_name, 1, 64
            )
        )
    )


def _free_zone_name(taken: set[str]) -> str:
    """改名後的位置名稱：「（原有）」被占用時依序加編號。"""
    name = _RENAMED_ZONE_NAME
    number = 2
    while name.casefold() in taken:
        name = f"跨區／整棟（原有 {number}）"
        number += 1
    return name


def _backfill_whole_zones(bind: sa.Connection) -> None:
    """每個專案補一筆內建 WHOLE（SHT-R101、AC09、AC100）。

    操作者是內建系統帳號；找不到唯一的系統帳號（只會出現在不完整的
    測試資料庫）時改以該專案的建立者代替，仍不中止升級。專案已有同名
    位置時，先把它改名並各寫一筆 ``project_zone.updated``；已經有
    WHOLE 的專案（重跑）不再補。
    """
    system_id = _system_user_id(bind)
    snapshots: dict[uuid.UUID, str] = {}

    def actor_of(project_creator: uuid.UUID) -> tuple[uuid.UUID, str]:
        actor_id = system_id or project_creator
        if actor_id not in snapshots:
            snapshots[actor_id] = _snapshot(bind, actor_id)
        return actor_id, snapshots[actor_id]

    now = datetime.now(UTC)
    key = WHOLE_ZONE_NAME.casefold()
    projects = bind.execute(
        sa.select(_PROJECTS.c.id, _PROJECTS.c.created_by)
    ).all()
    have_whole = set(
        bind.execute(
            sa.select(_ZONES.c.project_id).where(_ZONES.c.kind == "WHOLE")
        ).scalars()
    )
    zone_keys: dict[uuid.UUID, set[str]] = {}
    for project_id, name_key in bind.execute(
        sa.select(_ZONES.c.project_id, _ZONES.c.name_key)
    ):
        zone_keys.setdefault(project_id, set()).add(name_key)
    clashes = {
        row.project_id: row
        for row in bind.execute(
            sa.select(_ZONES.c.id, _ZONES.c.project_id, _ZONES.c.name).where(
                _ZONES.c.name_key == key, _ZONES.c.kind != "WHOLE"
            )
        )
    }
    for project_id, creator in projects:
        if project_id in have_whole:
            continue
        actor_id, actor_snapshot = actor_of(creator)
        clash = clashes.get(project_id)
        if clash is not None:
            new_name = _free_zone_name(zone_keys.get(project_id, set()))
            bind.execute(
                sa.update(_ZONES)
                .where(_ZONES.c.id == clash.id)
                .values(
                    name=new_name,
                    name_key=new_name.casefold(),
                    updated_by=actor_id,
                    updated_at=now,
                )
            )
            bind.execute(
                _AUDIT_LOGS.insert().values(
                    id=uuid.uuid4(),
                    created_at=now,
                    created_by=actor_id,
                    project_id=project_id,
                    event_type="project_zone.updated",
                    entity_type="project_zone",
                    entity_id=clash.id,
                    before={"name": clash.name},
                    after={"name": new_name},
                    actor_snapshot=actor_snapshot,
                )
            )
        bind.execute(
            _ZONES.insert().values(
                id=uuid.uuid4(),
                created_at=now,
                updated_at=now,
                created_by=actor_id,
                updated_by=actor_id,
                project_id=project_id,
                name=WHOLE_ZONE_NAME,
                name_key=key,
                kind="WHOLE",
                is_active=True,
            )
        )


# ------------------------------------------------------------ downgrade
def _drop_column(table: str, column: str) -> None:
    if _has_column(table, column):
        op.drop_column(table, column)


def _guard_whole_zone_references(bind: sa.Connection) -> None:
    """已有資料引用內建 WHOLE 位置時，在任何變更之前中止 downgrade。

    移除 WHOLE 會被外鍵擋下；SQLite 的 DDL 逐句提交，若等到刪列才失敗，
    索引早已被刪掉而版本仍是 M1，留下半套結構。
    """
    inspector = sa.inspect(bind)
    if "kind" not in {
        c["name"] for c in inspector.get_columns("project_zones")
    }:
        return
    for table in inspector.get_table_names():
        for fk in inspector.get_foreign_keys(table):
            if fk["referred_table"] != "project_zones":
                continue
            pairs = dict(
                zip(
                    fk["referred_columns"],
                    fk["constrained_columns"],
                    strict=True,
                )
            )
            column = pairs.get("id")
            if column is None:
                continue
            count = bind.execute(
                sa.text(
                    f'SELECT count(*) FROM "{table}" WHERE "{column}" IN '
                    "(SELECT id FROM project_zones WHERE kind = 'WHOLE')"
                )
            ).scalar_one()
            if count:
                raise RuntimeError(
                    "降版中止：已有資料使用內建的「跨區／整棟」位置"
                    f"（{table} 有 {count} 筆），移除它會破壞這些資料。"
                    "資料庫沒有任何變動。要回到舊版請還原升級前的備份，"
                    "不要降版。"
                )


def downgrade() -> None:
    """還原結構；內建位置一併移除，已改名的位置不改回。

    改名已有稽核紀錄，且無法得知使用者之後是否又改過，所以保留新名稱。
    """
    bind = op.get_bind()
    _guard_whole_zone_references(bind)
    op.drop_index(
        "ix_audit_logs_task_id_created_at",
        table_name="audit_logs",
        if_exists=True,
    )
    op.drop_index(
        "ix_template_systems_code_lower",
        table_name="template_systems",
        if_exists=True,
    )
    op.drop_index(
        "ix_project_zones_project_id_is_active",
        table_name="project_zones",
        if_exists=True,
    )
    op.drop_index(
        "uq_project_zones_whole", table_name="project_zones", if_exists=True
    )
    if _has_column("project_zones", "kind"):
        bind.execute(sa.delete(_ZONES).where(_ZONES.c.kind == "WHOLE"))
    _drop_column("audit_logs", "task_id")
    # 與加欄相反的順序：time_role 的約束參照 value_format。
    for table in _FIELD_TABLES:
        for column in ("time_role", "value_format", "required"):
            _drop_column(table, column)
    _drop_column("project_inspection_items", "default_system_code")
    _drop_column("project_inspection_items", "default_system_name")
    _drop_column("project_inspection_items", "inspection_type")
    _drop_column("template_items", "inspection_type")
    _drop_column("template_systems", "code")
    _drop_column("project_zones", "is_active")
    _drop_column("project_zones", "kind")
    _drop_column("project_zones", "floor")
