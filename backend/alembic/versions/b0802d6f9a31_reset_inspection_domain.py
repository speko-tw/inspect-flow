"""M2：依序保護、併入編號、清報告資料列、重建查驗域（SHT-R12）。"""

import json
import os
import re
import unicodedata
import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b0802d6f9a31"
down_revision: str | Sequence[str] | None = "b0801c4a7e11"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
MAY_CHANGE_ROWS = [
    {
        "table": "inspection_plans",
        "reason": ("M2 重置同意後移除舊查驗計畫資料（SHT-R12、R13）"),
    },
    {
        "table": "inspection_tasks",
        "reason": ("M2 重置同意後移除舊查驗任務資料（SHT-R12、R13）"),
    },
    {
        "table": "task_inspection_items",
        "reason": "0.8.0 M2 隨查驗任務重建清空任務檢查項目（SHT-R12、R13）",
    },
    {
        "table": "task_requirement_snapshots",
        "reason": "0.8.0 M2 隨查驗任務重建清空需求快照（SHT-R12、R13）",
    },
    {
        "table": "task_snapshot_points",
        "reason": "0.8.0 M2 隨查驗任務重建清空點位快照（SHT-R12、R13）",
    },
    {
        "table": "task_snapshot_text_standards",
        "reason": "0.8.0 M2 隨查驗任務重建清空文字標準快照（SHT-R12、R13）",
    },
    {
        "table": "task_snapshot_numeric_standards",
        "reason": "0.8.0 M2 隨查驗任務重建清空數值標準快照（SHT-R12、R13）",
    },
    {
        "table": "task_snapshot_measurement_fields",
        "reason": "0.8.0 M2 隨查驗任務重建清空實測欄快照（SHT-R12、R13）",
    },
    {
        "table": "task_snapshot_evidence_requirements",
        "reason": "0.8.0 M2 隨查驗任務重建清空證據需求快照（SHT-R12、R13）",
    },
    {
        "table": "inspection_results",
        "reason": "0.8.0 M2 隨查驗域重置移除舊結果（SHT-R12、R13）",
    },
    {
        "table": "result_measurements",
        "reason": "0.8.0 M2 隨查驗域重置移除舊量測值（SHT-R12、R13）",
    },
    {
        "table": "result_follow_ups",
        "reason": "0.8.0 M2 隨查驗域重置移除舊改善紀錄（SHT-R12、R13）",
    },
    {
        "table": "task_corrections",
        "reason": "0.8.0 M2 隨查驗域重置移除舊任務更正資料（SHT-R12、R13）",
    },
    {
        "table": "evidence",
        "reason": "0.8.0 M2 隨查驗域重置移除舊證據中繼資料（SHT-R12、R13）",
    },
    {
        "table": "evidence_variants",
        "reason": ("M2 隨查驗域重置移除舊證據版本中繼資料（SHT-R12、R13）"),
    },
    {
        "table": "evidence_point_links",
        "reason": "0.8.0 M2 隨查驗域重置移除舊證據點位關聯（SHT-R12、R13）",
    },
    {
        "table": "reports",
        "reason": "0.8.0 M2 明確重置同意後清除舊報告（SHT-R12、R13）",
    },
    {
        "table": "report_series",
        "reason": "0.8.0 M2 明確重置同意後清除舊報告序列（SHT-R12、R13）",
    },
    {
        "table": "report_snapshots",
        "reason": "0.8.0 M2 隨報告重置清除舊報告快照（SHT-R12、R13）",
    },
    {
        "table": "report_generation_attempts",
        "reason": "0.8.0 M2 隨報告重置清除舊產製紀錄（SHT-R12、R13）",
    },
    {
        "table": "report_selections",
        "reason": "0.8.0 M2 隨報告重置清除舊報告選取列（SHT-R12、R13）",
    },
    {
        "table": "report_company_role_mappings",
        "reason": "0.8.0 M2 隨報告重置清除舊公司角色對應（SHT-R12、R13）",
    },
    {
        "table": "report_photo_blobs",
        "reason": ("M2 隨報告重置清除資料庫內舊報告照片 blob（SHT-R12、R13）"),
    },
    {
        "table": "report_photo_references",
        "reason": "0.8.0 M2 隨報告重置清除舊報告照片參照（SHT-R12、R13）",
    },
    {
        "table": "report_sequences",
        "reason": (
            "M2 依舊報告編號提升或補建高水位，避免新配號重複（RPT-R43）"
        ),
    },
]

RESET_FLAG = "INSPECTFLOW_ALLOW_DOMAIN_RESET"

# 升級判定器以 literal 宣告核對實際重置，不把 MAY_CHANGE_ROWS 當作清空許可。
RESET_TABLES = (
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

# RPT-R43 可能新增範圍列；各範圍仍由升級判定器逐一檢查不可倒退。
MAY_ADD_ROWS = {"report_sequences": "nondecreasing"}


def _guard_domain_reset(bind: sa.Connection) -> None:
    """24 張表有資料且沒有明確同意時，在任何變更之前中止（SHT-R13）。"""
    filled: dict[str, int] = {}
    for table in RESET_TABLES:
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
        "M2 尚未變更資料；若前面的升級已生效，要回舊版請還原升級前備份。"
        "請先備份資料庫與照片目錄；確定要繼續時，只在這一次升級指令明確"
        f"設定 {RESET_FLAG}=1。容器部署：docker compose run --rm --no-deps "
        f"-e {RESET_FLAG}=1 migrate；直接執行 alembic：{RESET_FLAG}=1 "
        "alembic upgrade head。升級完成後不要把它寫進 compose 或 .env "
        "預設值。"
    )


def _merge_sequences(bind: sa.Connection) -> None:
    """RPT-R43：含已釋放、手改編號的所有可能範圍只增不減。"""
    metadata = sa.MetaData()
    series = sa.Table("report_series", metadata, autoload_with=bind)
    sequences = sa.Table("report_sequences", metadata, autoload_with=bind)
    for row in bind.execute(sa.select(series)).mappings():
        number = unicodedata.normalize("NFKC", row["document_number"])
        number = number.strip().casefold()
        parts = number.split("-")
        if not re.fullmatch(r"[0-9]+", parts[-1]):
            continue
        value = int(parts[-1])
        if value > 2147483647:
            continue
        scopes = {("", "")}
        if len(parts) >= 2:
            scopes.update({("", parts[-2]), (parts[-2], "")})
        if len(parts) >= 3:
            scopes.add((parts[-3], parts[-2]))
        keys = {
            json.dumps(
                [
                    unicodedata.normalize("NFKC", x).strip().casefold()
                    for x in pair
                ],
                ensure_ascii=False,
                separators=(",", ":"),
            )
            for pair in scopes
        }
        if re.fullmatch(r"rpt-[0-9]{6}", number):
            keys.add("")
        for key in sorted(keys):
            predicate = sa.and_(
                sequences.c.project_id == row["project_id"],
                sequences.c.scope_key == key,
            )
            existing = (
                bind.execute(sa.select(sequences).where(predicate))
                .mappings()
                .first()
            )
            if existing is not None:
                if existing["last_sequence"] < value:
                    bind.execute(
                        sequences.update()
                        .where(predicate)
                        .values(
                            last_sequence=value,
                        )
                    )
            else:
                identity = uuid.uuid4()
                bind.execute(
                    sequences.insert().values(
                        id=(
                            identity.hex
                            if bind.dialect.name == "sqlite"
                            else identity
                        ),
                        project_id=row["project_id"],
                        scope_key=key,
                        last_sequence=value,
                        created_by=row["created_by"],
                        updated_by=row["updated_by"],
                        created_at=row["created_at"],
                        updated_at=row["updated_at"],
                    )
                )


def upgrade() -> None:
    """SQLite 重建與版本標記同交易，由 env 提交後恢復外鍵。"""
    bind = op.get_bind()
    if bind.dialect.name != "sqlite":
        _upgrade_domain(bind)
        return
    bind.info["m2_restore_foreign_keys"] = True
    with op.get_context().autocommit_block():
        bind.exec_driver_sql("PRAGMA foreign_keys=OFF")
        if bind.exec_driver_sql("PRAGMA foreign_keys").scalar_one() != 0:
            raise RuntimeError("M2 無法關閉 SQLite 外鍵；升級中止")
    # SQLite 舊交易模式不會為 DDL 自動 BEGIN；不能只依賴邏輯交易。
    bind.exec_driver_sql("BEGIN")
    _upgrade_domain(bind)
    violations = bind.exec_driver_sql("PRAGMA foreign_key_check").all()
    if violations:
        sample = [tuple(row) for row in violations[:5]]
        raise RuntimeError(
            f"M2 外鍵核對失敗；回滾查驗域重建。"
            f"共 {len(violations)} 筆，前 5 筆"
            f"（資料表、rowid、父表、外鍵序號）：{sample!r}"
        )


def _upgrade_domain(bind: sa.Connection) -> None:
    """M2 的保護與清除順序固定，不觸及照片 Storage。"""
    _guard_domain_reset(bind)
    _merge_sequences(bind)
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.drop_constraint(
            "fk_reports_owned_snapshot", "reports", type_="foreignkey"
        )
        op.drop_constraint(
            "fk_reports_predecessor_series", "reports", type_="foreignkey"
        )
    for table in (
        "report_photo_references",
        "report_photo_blobs",
        "report_selections",
        "report_company_role_mappings",
        "report_generation_attempts",
        "report_snapshots",
        "reports",
        "report_series",
    ):
        bind.execute(sa.text(f'DELETE FROM "{table}"'))
    if postgres:
        op.create_foreign_key(
            "fk_reports_owned_snapshot",
            "reports",
            "report_snapshots",
            ["snapshot_id", "id"],
            ["id", "report_id"],
        )
        op.create_foreign_key(
            "fk_reports_predecessor_series",
            "reports",
            "reports",
            ["supersedes_report_id", "series_id"],
            ["id", "series_id"],
            ondelete="RESTRICT",
        )
        op.drop_constraint(
            "fk_report_photo_references_evidence_id_evidence",
            "report_photo_references",
            type_="foreignkey",
        )
    for table in (
        "evidence_point_links",
        "evidence_variants",
        "evidence",
        "result_follow_ups",
        "result_measurements",
        "inspection_results",
        "task_corrections",
        "task_snapshot_evidence_requirements",
        "task_snapshot_numeric_standards",
        "task_snapshot_measurement_fields",
        "task_snapshot_text_standards",
        "task_snapshot_points",
        "task_requirement_snapshots",
        "task_inspection_items",
        "inspection_tasks",
        "inspection_plans",
    ):
        op.drop_table(table)
    _create_domain()
    _protect_follow_ups(bind)
    if postgres:
        op.create_foreign_key(
            "fk_report_photo_references_evidence_id_evidence",
            "report_photo_references",
            "evidence",
            ["evidence_id"],
            ["id"],
            ondelete="RESTRICT",
        )


def _protect_follow_ups(bind: sa.Connection) -> None:
    """改善紀錄只增不改，原始 SQL 也不能覆寫歷史（SHT 資料章）。"""
    if bind.dialect.name == "sqlite":
        for operation in ("UPDATE", "DELETE"):
            bind.exec_driver_sql(
                f"CREATE TRIGGER deficiency_follow_ups_no_{operation.lower()} "
                f"BEFORE {operation} ON deficiency_follow_ups "
                "BEGIN SELECT RAISE(ABORT, 'follow-ups are append-only'); END"
            )
    else:
        bind.exec_driver_sql(
            "CREATE FUNCTION protect_deficiency_follow_ups() "
            "RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
            "RAISE EXCEPTION 'follow-ups are append-only'; END; $$"
        )
        bind.exec_driver_sql(
            "CREATE TRIGGER deficiency_follow_ups_append_only "
            "BEFORE UPDATE OR DELETE ON deficiency_follow_ups "
            "FOR EACH ROW EXECUTE FUNCTION protect_deficiency_follow_ups()"
        )


def downgrade() -> None:
    """重置後的資料不能無損退回計畫結構，必須還原升級前備份。"""
    raise RuntimeError("M2 不支援降版，請還原升級前的資料庫與照片備份")


def _create_domain() -> None:
    """凍結本版查驗域結構，避免日後模型更動改變歷史升級。"""
    op.create_table(
        "idempotency_requests",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("purpose", sa.String(length=32), nullable=False),
        sa.Column("idempotency_key", sa.Uuid(), nullable=False),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=False),
        sa.Column("response", sa.JSON(), nullable=False),
        sa.Column("resource_group_id", sa.Uuid(), nullable=True),
        sa.Column("undone_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_idempotency_requests_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_idempotency_requests_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_idempotency_requests_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_idempotency_requests")),
        sa.UniqueConstraint(
            "project_id",
            "created_by",
            "purpose",
            "idempotency_key",
            name=op.f("uq_idempotency_requests_project_id"),
        ),
    )
    op.create_table(
        "inspection_batches",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column("name_key", sa.String(length=256), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(name)) BETWEEN 1 AND 64",
            name=op.f("ck_inspection_batches_batch_name_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_inspection_batches_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_inspection_batches_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_inspection_batches_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inspection_batches")),
        sa.UniqueConstraint(
            "project_id", "id", name=op.f("uq_batch_project_id")
        ),
        sa.UniqueConstraint(
            "project_id",
            "name_key",
            name=op.f("uq_batch_project_name_key"),
        ),
    )
    op.create_table(
        "inspection_tasks",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("zone_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("location_text", sa.String(length=256), nullable=True),
        sa.Column(
            "status",
            sa.String(length=16),
            server_default="DRAFT",
            nullable=False,
        ),
        sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "cancelled_from_status", sa.String(length=16), nullable=True
        ),
        sa.Column("cancellation_reason", sa.String(), nullable=True),
        sa.Column("assignee_id", sa.Uuid(), nullable=True),
        sa.Column("started_by", sa.Uuid(), nullable=True),
        sa.Column(
            "started_by_snapshot",
            sa.JSON(none_as_null=True),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_by", sa.Uuid(), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "completed_by_snapshot",
            sa.JSON(none_as_null=True),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column(
            "proxy_entry", sa.Boolean(), server_default="0", nullable=False
        ),
        sa.Column(
            "actual_inspector",
            sa.String(length=100),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column(
            "actual_inspector_identity_type",
            sa.String(length=16),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column(
            "actual_inspector_project_member_id",
            sa.Uuid(),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column(
            "actual_inspector_user_id",
            sa.Uuid(),
            server_default=sa.text("NULL"),
            nullable=True,
        ),
        sa.Column(
            "inspection_level",
            sa.String(length=32),
            server_default="self_inspection",
            nullable=False,
        ),
        sa.Column("name_key", sa.String(length=512), nullable=False),
        sa.Column("inspection_type", sa.String(length=8), nullable=False),
        sa.Column("system_name", sa.String(length=64), nullable=False),
        sa.Column("system_code", sa.String(length=16), nullable=True),
        sa.Column("phase", sa.String(length=8), nullable=True),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("batch_id", sa.Uuid(), nullable=True),
        sa.Column("arrival_date", sa.Date(), nullable=True),
        sa.Column("delivery_no", sa.String(length=64), nullable=True),
        sa.Column("storage_location", sa.String(length=128), nullable=True),
        sa.Column(
            "received_qty", sa.Numeric(precision=12, scale=3), nullable=True
        ),
        sa.Column("received_qty_unit", sa.String(length=16), nullable=True),
        sa.Column("medium", sa.String(length=64), nullable=True),
        sa.Column("test_pressure", sa.String(length=64), nullable=True),
        sa.Column("inspection_date", sa.Date(), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_by", sa.Uuid(), nullable=True),
        sa.Column("dispatched_by", sa.Uuid(), nullable=True),
        sa.Column("creation_group_id", sa.Uuid(), nullable=False),
        sa.Column(
            "row_version", sa.Integer(), server_default="1", nullable=False
        ),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(phase IS NULL OR phase IN ('BEFORE','DURING','AFTER')) "
            "AND (inspection_type <> 'INTAKE' OR phase IS NULL)",
            name=op.f("ck_inspection_tasks_inspection_task_phase_valid"),
        ),
        sa.CheckConstraint(
            "(status = 'CANCELLED' AND cancelled_from_status IS NOT "
            "NULL AND cancellation_reason IS NOT NULL AND "
            "length(trim(cancellation_reason)) > 0 AND cancelled_at IS "
            "NOT NULL AND cancelled_by IS NOT NULL) OR (status <> "
            "'CANCELLED' AND cancelled_from_status IS NULL AND "
            "cancellation_reason IS NULL AND cancelled_at IS NULL AND "
            "cancelled_by IS NULL)",
            name=op.f(
                "ck_inspection_tasks_inspection_task_cancellation_consistent"
            ),
        ),
        sa.CheckConstraint(
            "cancelled_from_status IS NULL OR cancelled_from_status IN "
            "('PENDING','IN_PROGRESS','COMPLETED')",
            name=op.f(
                "ck_inspection_tasks_inspection_task_cancelled_from_valid"
            ),
        ),
        sa.CheckConstraint(
            "inspection_type <> 'BUILD' OR zone_id IS NOT NULL",
            name=op.f("ck_inspection_tasks_inspection_task_build_zone"),
        ),
        sa.CheckConstraint(
            "inspection_type = 'INTAKE' OR (arrival_date IS NULL AND "
            "delivery_no IS NULL AND storage_location IS NULL AND "
            "received_qty IS NULL AND received_qty_unit IS NULL)",
            name=op.f("ck_inspection_tasks_inspection_task_intake_fields"),
        ),
        sa.CheckConstraint(
            "inspection_type = 'TEST' OR (medium IS NULL AND "
            "test_pressure IS NULL)",
            name=op.f("ck_inspection_tasks_inspection_task_test_fields"),
        ),
        sa.CheckConstraint(
            "inspection_type IN ('INTAKE','BUILD','TEST')",
            name=op.f("ck_inspection_tasks_inspection_task_type_valid"),
        ),
        sa.CheckConstraint(
            "status IN "
            "('DRAFT','PENDING','IN_PROGRESS','COMPLETED','CANCELLED')",
            name=op.f("ck_inspection_tasks_inspection_task_status_valid"),
        ),
        sa.CheckConstraint(
            "(received_qty IS NULL AND received_qty_unit IS NULL) OR "
            "(received_qty IS NOT NULL AND received_qty_unit IS NOT "
            "NULL AND length(trim(received_qty_unit)) BETWEEN 1 AND 16)",
            name=op.f("ck_inspection_tasks_inspection_task_quantity_unit"),
        ),
        sa.CheckConstraint(
            "length(trim(name)) BETWEEN 1 AND 128",
            name=op.f("ck_inspection_tasks_inspection_task_name_valid"),
        ),
        sa.CheckConstraint(
            "length(trim(system_name)) BETWEEN 1 AND 64",
            name=op.f("ck_inspection_tasks_inspection_task_system_name_valid"),
        ),
        sa.CheckConstraint(
            "received_qty IS NULL OR (received_qty > 0 AND received_qty"
            " <= 999999999.999)",
            name=op.f("ck_inspection_tasks_inspection_task_quantity_valid"),
        ),
        sa.CheckConstraint(
            "row_version >= 1",
            name=op.f("ck_inspection_tasks_inspection_task_row_version"),
        ),
        sa.ForeignKeyConstraint(
            ["assignee_id"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_assignee_id_users"),
        ),
        sa.ForeignKeyConstraint(
            ["cancelled_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_cancelled_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["completed_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_completed_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["dispatched_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_dispatched_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "batch_id"],
            ["inspection_batches.project_id", "inspection_batches.id"],
            name=op.f("fk_inspection_tasks_project_id_inspection_batches"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "zone_id"],
            ["project_zones.project_id", "project_zones.id"],
            name=op.f("fk_inspection_tasks_project_id_project_zones"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_inspection_tasks_project_id_projects"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["started_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_started_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_inspection_tasks_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inspection_tasks")),
        sa.UniqueConstraint(
            "id", "project_id", name=op.f("uq_inspection_tasks_id")
        ),
    )
    op.create_index(
        "ix_inspection_tasks_assignee_id",
        "inspection_tasks",
        ["assignee_id"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_batch_id",
        "inspection_tasks",
        ["batch_id"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_completed_by",
        "inspection_tasks",
        ["completed_by"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_creation_group_id",
        "inspection_tasks",
        ["creation_group_id"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_dispatched_by",
        "inspection_tasks",
        ["dispatched_by"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_due_date",
        "inspection_tasks",
        ["project_id", "due_date"],
        unique=False,
        sqlite_where=sa.text("status IN ('PENDING', 'IN_PROGRESS')"),
        postgresql_where=sa.text("status IN ('PENDING', 'IN_PROGRESS')"),
    )
    op.create_index(
        "ix_inspection_tasks_intake_name",
        "inspection_tasks",
        ["project_id", "inspection_type", "name_key", "received_qty_unit"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_project_status_created_id",
        "inspection_tasks",
        ["project_id", "status", "created_at", "id"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_project_type_system",
        "inspection_tasks",
        ["project_id", "inspection_type", "system_name"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_tasks_started_by",
        "inspection_tasks",
        ["started_by"],
        unique=False,
    )
    op.create_table(
        "result_drafts",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("comment", sa.String(length=1000), nullable=True),
        sa.Column("outcome", sa.String(length=4), nullable=True),
        sa.Column("severity", sa.String(length=8), nullable=True),
        sa.Column("na_kind", sa.String(length=16), nullable=True),
        sa.Column("na_reason", sa.String(length=500), nullable=True),
        sa.Column(
            "measurements", sa.JSON(), server_default="[]", nullable=False
        ),
        sa.Column("saved_by", sa.Uuid(), nullable=False),
        sa.Column("saved_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR (voided_at "
            "IS NOT NULL AND void_reason IS NOT NULL AND void_reason = "
            "'STANDARD_CHANGED')",
            name=op.f("ck_result_drafts_voiding_consistent"),
        ),
        sa.CheckConstraint(
            "na_kind IS NULL OR (outcome IS NOT NULL AND outcome = 'NA'"
            " AND na_kind IN ('NONE','CANNOT_MEASURE'))",
            name=op.f("ck_result_drafts_na_kind_valid"),
        ),
        sa.CheckConstraint(
            "outcome IS NULL OR outcome IN ('PASS','FAIL','NA')",
            name=op.f("ck_result_drafts_outcome_valid"),
        ),
        sa.CheckConstraint(
            "severity IS NULL OR (outcome IS NOT NULL AND outcome = "
            "'FAIL' AND severity IN ('MINOR','MODERATE','SEVERE'))",
            name=op.f("ck_result_drafts_severity_valid"),
        ),
        sa.CheckConstraint(
            "na_reason IS NULL OR (outcome IS NOT NULL AND outcome = 'NA')",
            name=op.f("ck_result_drafts_na_reason_valid"),
        ),
        sa.CheckConstraint(
            "version >= 1", name=op.f("ck_result_drafts_version_positive")
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_result_drafts_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["saved_by"],
            ["users.id"],
            name=op.f("fk_result_drafts_saved_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_result_drafts_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_result_drafts_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_result_drafts")),
    )
    op.create_index(
        "uq_result_drafts_active_point",
        "result_drafts",
        ["task_id", "source_point_id"],
        unique=True,
        sqlite_where=sa.text("voided_at IS NULL"),
        postgresql_where=sa.text("voided_at IS NULL"),
    )
    op.create_table(
        "task_corrections",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("target_type", sa.String(length=24), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("before", sa.JSON(), nullable=False),
        sa.Column("after", sa.JSON(), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("corrected_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("is_original_inspector", sa.Boolean(), nullable=False),
        sa.Column("upload_key", sa.Uuid(), nullable=True),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=True),
        sa.Column("response", sa.JSON(none_as_null=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "target_type IN ('RESULT', 'PHOTO_CAPTION', "
            "'PHOTO_FIELD_VERSION', 'TASK_META')",
            name=op.f("ck_task_corrections_target_type_valid"),
        ),
        sa.CheckConstraint(
            "target_type NOT IN ('PHOTO_FIELD_VERSION','TASK_META') OR "
            "reason IS NOT NULL",
            name=op.f("ck_task_corrections_replacement_reason_required"),
        ),
        sa.CheckConstraint(
            "reason IS NULL OR (length(trim(reason)) > 0 AND "
            "length(reason) <= 200)",
            name=op.f("ck_task_corrections_reason_length"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_corrections_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_task_corrections_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_corrections_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_task_corrections")),
        sa.UniqueConstraint(
            "task_id", "upload_key", name=op.f("uq_task_corrections_task_id")
        ),
    )
    op.create_index(
        "ix_task_corrections_task_created",
        "task_corrections",
        ["task_id", "created_at"],
        unique=False,
    )
    op.create_table(
        "task_inspection_items",
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("project_inspection_item_id", sa.Uuid(), nullable=False),
        sa.Column(
            "item_status",
            sa.String(length=16),
            server_default="PENDING",
            nullable=False,
        ),
        sa.Column(
            "needs_reinspection",
            sa.Boolean(),
            server_default="0",
            nullable=False,
        ),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "item_status IN ('PENDING', 'COMPLETED')",
            name=op.f(
                "ck_task_inspection_items_task_inspection_item_status_valid"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_inspection_items_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["project_inspection_item_id", "project_id"],
            [
                "project_inspection_items.id",
                "project_inspection_items.project_id",
            ],
            name=op.f(
                "fk_task_inspection_items_project_inspection_item_id_project_inspection_items"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_task_inspection_items_task_id_inspection_tasks"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_inspection_items_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_task_inspection_items")),
        sa.UniqueConstraint(
            "task_id",
            "project_inspection_item_id",
            name=op.f("uq_task_inspection_items_task_id"),
        ),
    )
    op.create_table(
        "task_requirement_snapshots",
        sa.Column("task_inspection_item_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("source_standard_revision", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("instruction", sa.String(), nullable=False),
        sa.Column("source_template_name", sa.String(), nullable=True),
        sa.Column("is_current", sa.Boolean(), nullable=False),
        sa.Column("superseded_reason", sa.String(length=32), nullable=True),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "superseded_reason IS NULL OR superseded_reason IN "
            "('STANDARD_CHANGED', 'TEXT_CORRECTED')",
            name=op.f(
                "ck_task_requirement_snapshots_task_snapshot_superseded_reason_valid"
            ),
        ),
        sa.CheckConstraint(
            "(is_current AND superseded_reason IS NULL AND "
            "superseded_at IS NULL) OR (NOT is_current AND "
            "superseded_reason IS NOT NULL AND superseded_at IS NOT "
            "NULL)",
            name=op.f(
                "ck_task_requirement_snapshots_task_snapshot_current_consistent"
            ),
        ),
        sa.CheckConstraint(
            "revision >= 1",
            name=op.f(
                "ck_task_requirement_snapshots_task_snapshot_revision_positive"
            ),
        ),
        sa.CheckConstraint(
            "source_standard_revision >= 1",
            name=op.f(
                "ck_task_requirement_snapshots_task_snapshot_source_revision_positive"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_requirement_snapshots_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["task_inspection_item_id"],
            ["task_inspection_items.id"],
            name=op.f(
                "fk_task_requirement_snapshots_task_inspection_item_id_task_inspection_items"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_requirement_snapshots_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_task_requirement_snapshots")
        ),
        sa.UniqueConstraint(
            "task_inspection_item_id",
            "revision",
            name=op.f("uq_task_requirement_snapshots_task_inspection_item_id"),
        ),
    )
    op.create_index(
        "uq_task_requirement_snapshots_current",
        "task_requirement_snapshots",
        ["task_inspection_item_id"],
        unique=True,
        sqlite_where=sa.text("is_current = 1"),
        postgresql_where=sa.text("is_current = true"),
    )
    op.create_table(
        "inspection_results",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("task_inspection_item_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("snapshot_revision", sa.Integer(), nullable=False),
        sa.Column("outcome", sa.String(length=4), nullable=False),
        sa.Column("severity", sa.String(length=8), nullable=True),
        sa.Column("comment", sa.String(length=1000), nullable=True),
        sa.Column("na_reason", sa.String(length=500), nullable=True),
        sa.Column(
            "revision", sa.Integer(), server_default="1", nullable=False
        ),
        sa.Column(
            "filled_by_snapshot", sa.JSON(none_as_null=True), nullable=False
        ),
        sa.Column("judged_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("na_kind", sa.String(length=16), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(outcome = 'FAIL' AND severity IS NOT NULL AND severity IN"
            " ('MINOR', 'MODERATE', 'SEVERE')) OR (outcome <> 'FAIL' "
            "AND severity IS NULL)",
            name=op.f("ck_inspection_results_severity_valid"),
        ),
        sa.CheckConstraint(
            "(outcome = 'NA' AND na_kind IS NOT NULL AND na_kind IN "
            "('NONE','CANNOT_MEASURE') AND (na_kind <> 'CANNOT_MEASURE'"
            " OR (na_reason IS NOT NULL AND length(trim(na_reason)) > "
            "0))) OR (outcome <> 'NA' AND na_reason IS NULL AND na_kind"
            " IS NULL)",
            name=op.f("ck_inspection_results_na_reason_valid"),
        ),
        sa.CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR (voided_at "
            "IS NOT NULL AND void_reason IS NOT NULL AND void_reason = "
            "'STANDARD_CHANGED')",
            name=op.f("ck_inspection_results_voiding_consistent"),
        ),
        sa.CheckConstraint(
            "outcome <> 'FAIL' OR (comment IS NOT NULL AND "
            "length(trim(comment)) > 0)",
            name=op.f("ck_inspection_results_failure_comment_required"),
        ),
        sa.CheckConstraint(
            "outcome IN ('PASS', 'FAIL', 'NA')",
            name=op.f("ck_inspection_results_outcome_valid"),
        ),
        sa.CheckConstraint(
            "comment IS NULL OR length(comment) <= 1000",
            name=op.f("ck_inspection_results_comment_length"),
        ),
        sa.CheckConstraint(
            "revision >= 1",
            name=op.f("ck_inspection_results_revision_positive"),
        ),
        sa.CheckConstraint(
            "snapshot_revision >= 1",
            name=op.f("ck_inspection_results_snapshot_revision_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_inspection_results_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_inspection_results_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_inspection_item_id", "snapshot_revision"],
            [
                "task_requirement_snapshots.task_inspection_item_id",
                "task_requirement_snapshots.revision",
            ],
            name="fk_inspection_results_item_snapshot",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_inspection_results_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inspection_results")),
    )
    op.create_index(
        "ix_inspection_results_item_revision",
        "inspection_results",
        ["task_inspection_item_id", "snapshot_revision"],
        unique=False,
    )
    op.create_index(
        "ix_inspection_results_project_id",
        "inspection_results",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "uq_inspection_results_active_point",
        "inspection_results",
        ["task_id", "source_point_id"],
        unique=True,
        sqlite_where=sa.text("voided_at IS NULL"),
        postgresql_where=sa.text("voided_at IS NULL"),
    )
    op.create_table(
        "task_snapshot_points",
        sa.Column("snapshot_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("instruction", sa.String(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_points_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["snapshot_id"],
            ["task_requirement_snapshots.id"],
            name=op.f(
                "fk_task_snapshot_points_snapshot_id_task_requirement_snapshots"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_points_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_task_snapshot_points")),
        sa.UniqueConstraint(
            "snapshot_id", "sequence", name="uq_snapshot_point_sequence"
        ),
        sa.UniqueConstraint(
            "snapshot_id", "source_point_id", name="uq_snapshot_point_source"
        ),
    )
    op.create_table(
        "result_deficiencies",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("result_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("place_note", sa.String(length=200), nullable=True),
        sa.Column("description", sa.String(length=1000), nullable=False),
        sa.Column("severity", sa.String(length=8), nullable=False),
        sa.Column("origin", sa.String(length=8), nullable=False),
        sa.Column("created_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "origin IN ('AUTO','MANUAL')",
            name=op.f("ck_result_deficiencies_origin_valid"),
        ),
        sa.CheckConstraint(
            "severity IN ('MINOR','MODERATE','SEVERE')",
            name=op.f("ck_result_deficiencies_severity_valid"),
        ),
        sa.CheckConstraint(
            "length(trim(description)) BETWEEN 1 AND 1000",
            name=op.f("ck_result_deficiencies_description_valid"),
        ),
        sa.CheckConstraint(
            "seq >= 1", name=op.f("ck_result_deficiencies_seq_positive")
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_result_deficiencies_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["result_id"],
            ["inspection_results.id"],
            name=op.f("fk_result_deficiencies_result_id_inspection_results"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_result_deficiencies_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_result_deficiencies_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_result_deficiencies")),
        sa.UniqueConstraint(
            "result_id", "seq", name=op.f("uq_result_deficiencies_result_id")
        ),
    )
    op.create_table(
        "result_measurements",
        sa.Column("result_id", sa.Uuid(), nullable=False),
        sa.Column("source_field_id", sa.Uuid(), nullable=False),
        sa.Column("value", sa.String(length=500), nullable=False),
        sa.Column("unit", sa.String(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(value) <= 500 AND length(trim(value)) > 0",
            name=op.f("ck_result_measurements_value_length"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_result_measurements_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["result_id"],
            ["inspection_results.id"],
            name=op.f("fk_result_measurements_result_id_inspection_results"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_result_measurements_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_result_measurements")),
        sa.UniqueConstraint(
            "result_id",
            "source_field_id",
            name=op.f("uq_result_measurements_result_id"),
        ),
    )
    op.create_table(
        "task_snapshot_evidence_requirements",
        sa.Column("point_id", sa.Uuid(), nullable=False),
        sa.Column("evidence_type", sa.String(length=16), nullable=False),
        sa.Column("required", sa.Boolean(), nullable=False),
        sa.Column("min_count", sa.Integer(), nullable=False),
        sa.Column("max_count", sa.Integer(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "evidence_type = 'photo'",
            name=op.f(
                "ck_task_snapshot_evidence_requirements_task_snapshot_evidence_photo"
            ),
        ),
        sa.CheckConstraint(
            "max_count IS NULL",
            name=op.f(
                "ck_task_snapshot_evidence_requirements_task_snapshot_evidence_unbounded"
            ),
        ),
        sa.CheckConstraint(
            "min_count >= 1",
            name=op.f(
                "ck_task_snapshot_evidence_requirements_task_snapshot_evidence_min_positive"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f(
                "fk_task_snapshot_evidence_requirements_created_by_users"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["point_id"],
            ["task_snapshot_points.id"],
            name=op.f(
                "fk_task_snapshot_evidence_requirements_point_id_task_snapshot_points"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f(
                "fk_task_snapshot_evidence_requirements_updated_by_users"
            ),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_task_snapshot_evidence_requirements")
        ),
        sa.UniqueConstraint(
            "point_id",
            "evidence_type",
            name=op.f("uq_task_snapshot_evidence_requirements_point_id"),
        ),
    )
    op.create_table(
        "task_snapshot_measurement_fields",
        sa.Column("point_id", sa.Uuid(), nullable=False),
        sa.Column("source_field_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("field_type", sa.String(length=16), nullable=False),
        sa.Column("unit", sa.String(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column(
            "required", sa.Boolean(), server_default="true", nullable=False
        ),
        sa.Column(
            "value_format",
            sa.String(length=8),
            server_default="PLAIN",
            nullable=False,
        ),
        sa.Column("time_role", sa.String(length=8), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "field_type != 'number' OR unit IS NOT NULL",
            name=op.f(
                "ck_task_snapshot_measurement_fields_task_snapshot_number_field_requires_unit"
            ),
        ),
        sa.CheckConstraint(
            "field_type IN ('text', 'number')",
            name=op.f(
                "ck_task_snapshot_measurement_fields_task_snapshot_field_type_valid"
            ),
        ),
        sa.CheckConstraint(
            "time_role IS NULL OR (value_format = 'DATETIME' AND "
            "time_role IN ('START', 'END'))",
            name=op.f(
                "ck_task_snapshot_measurement_fields_task_snapshot_field_time_role_valid"
            ),
        ),
        sa.CheckConstraint(
            "value_format != 'DATETIME' OR (field_type = 'text' AND "
            "unit IS NULL)",
            name=op.f(
                "ck_task_snapshot_measurement_fields_task_snapshot_datetime_field_shape_valid"
            ),
        ),
        sa.CheckConstraint(
            "value_format IN ('PLAIN', 'DATETIME')",
            name=op.f(
                "ck_task_snapshot_measurement_fields_task_snapshot_field_value_format_valid"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_measurement_fields_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["point_id"],
            ["task_snapshot_points.id"],
            name=op.f(
                "fk_task_snapshot_measurement_fields_point_id_task_snapshot_points"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_measurement_fields_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_task_snapshot_measurement_fields")
        ),
        sa.UniqueConstraint(
            "point_id",
            "source_field_id",
            "field_type",
            "unit",
            name="uq_snapshot_field_point_source_type_unit",
        ),
        sa.UniqueConstraint(
            "point_id",
            "source_field_id",
            name=op.f("uq_task_snapshot_measurement_fields_point_id"),
        ),
    )
    op.create_table(
        "task_snapshot_text_standards",
        sa.Column("point_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.String(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_text_standards_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["point_id"],
            ["task_snapshot_points.id"],
            name=op.f(
                "fk_task_snapshot_text_standards_point_id_task_snapshot_points"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_text_standards_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_task_snapshot_text_standards")
        ),
        sa.UniqueConstraint(
            "point_id", name=op.f("uq_task_snapshot_text_standards_point_id")
        ),
    )
    op.create_table(
        "deficiency_follow_ups",
        sa.Column("deficiency_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("method", sa.String(length=16), nullable=True),
        sa.Column("note", sa.String(length=1000), nullable=False),
        sa.Column("upload_key", sa.Uuid(), nullable=False),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=False),
        sa.Column("response", sa.JSON(), nullable=False),
        sa.Column("created_by_snapshot", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "method IS NULL OR method IN "
            "('RETURN','EXCHANGE','RECHECK','REPAIR','REWORK','RETEST','OTHER')",
            name=op.f("ck_deficiency_follow_ups_method_valid"),
        ),
        sa.CheckConstraint(
            "state IN ('IMPROVING','IMPROVED')",
            name=op.f("ck_deficiency_follow_ups_state_valid"),
        ),
        sa.CheckConstraint(
            "length(trim(note)) BETWEEN 1 AND 1000",
            name=op.f("ck_deficiency_follow_ups_note_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_deficiency_follow_ups_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["deficiency_id"],
            ["result_deficiencies.id"],
            name=op.f(
                "fk_deficiency_follow_ups_deficiency_id_result_deficiencies"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_deficiency_follow_ups_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deficiency_follow_ups")),
        sa.UniqueConstraint(
            "deficiency_id",
            "upload_key",
            name=op.f("uq_deficiency_follow_ups_deficiency_id"),
        ),
    )
    op.create_table(
        "task_snapshot_numeric_standards",
        sa.Column("point_id", sa.Uuid(), nullable=False),
        sa.Column("value", sa.String(), nullable=True),
        sa.Column("condition", sa.String(), nullable=False),
        sa.Column("unit", sa.String(), nullable=False),
        sa.Column("tolerance", sa.String(), nullable=True),
        sa.Column("range_form", sa.String(length=16), nullable=True),
        sa.Column("lower_bound", sa.String(), nullable=True),
        sa.Column("upper_bound", sa.String(), nullable=True),
        sa.Column("source_measurement_field_id", sa.Uuid(), nullable=False),
        sa.Column(
            "measurement_field_type",
            sa.String(length=16),
            server_default="number",
            nullable=False,
        ),
        sa.Column("measurement_field_unit", sa.String(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "condition IN ('<=', '>=', '<', '>', '=', 'range')",
            name=op.f(
                "ck_task_snapshot_numeric_standards_task_snapshot_numeric_condition_valid"
            ),
        ),
        sa.CheckConstraint(
            "measurement_field_type = 'number'",
            name=op.f(
                "ck_task_snapshot_numeric_standards_task_snapshot_numeric_requires_number_field"
            ),
        ),
        sa.CheckConstraint(
            "unit = measurement_field_unit",
            name=op.f(
                "ck_task_snapshot_numeric_standards_task_snapshot_numeric_unit_matches_field"
            ),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_numeric_standards_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            [
                "point_id",
                "source_measurement_field_id",
                "measurement_field_type",
                "measurement_field_unit",
            ],
            [
                "task_snapshot_measurement_fields.point_id",
                "task_snapshot_measurement_fields.source_field_id",
                "task_snapshot_measurement_fields.field_type",
                "task_snapshot_measurement_fields.unit",
            ],
            name=op.f(
                "fk_task_snapshot_numeric_standards_point_id_task_snapshot_measurement_fields"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["point_id"],
            ["task_snapshot_points.id"],
            name=op.f(
                "fk_task_snapshot_numeric_standards_point_id_task_snapshot_points"
            ),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_task_snapshot_numeric_standards_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_task_snapshot_numeric_standards")
        ),
        sa.UniqueConstraint(
            "point_id",
            name=op.f("uq_task_snapshot_numeric_standards_point_id"),
        ),
    )
    op.create_table(
        "evidence",
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("task_inspection_item_id", sa.Uuid(), nullable=False),
        sa.Column("result_id", sa.Uuid(), nullable=True),
        sa.Column("follow_up_id", sa.Uuid(), nullable=True),
        sa.Column("deficiency_id", sa.Uuid(), nullable=True),
        sa.Column("snapshot_revision", sa.Integer(), nullable=False),
        sa.Column("upload_key", sa.Uuid(), nullable=False),
        sa.Column("capture_source", sa.String(length=8), nullable=True),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=False),
        sa.Column("is_overview", sa.Boolean(), nullable=False),
        sa.Column("caption", sa.String(length=500), nullable=True),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "uploader_snapshot", sa.JSON(none_as_null=True), nullable=False
        ),
        sa.Column("label_source", sa.JSON(none_as_null=True), nullable=False),
        sa.Column("label_layer", sa.JSON(none_as_null=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_by", sa.Uuid(), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR (voided_at "
            "IS NOT NULL AND void_reason IS NOT NULL AND void_reason = "
            "'STANDARD_CHANGED')",
            name=op.f("ck_evidence_voiding_consistent"),
        ),
        sa.CheckConstraint(
            "capture_source IS NULL OR capture_source IN ('camera', "
            "'library')",
            name=op.f("ck_evidence_capture_source_valid"),
        ),
        sa.CheckConstraint(
            "(deleted_at IS NULL AND deleted_by IS NULL) OR (deleted_at"
            " IS NOT NULL AND deleted_by IS NOT NULL)",
            name=op.f("ck_evidence_deletion_consistent"),
        ),
        sa.CheckConstraint(
            "caption IS NULL OR length(caption) <= 500",
            name=op.f("ck_evidence_caption_length"),
        ),
        sa.CheckConstraint(
            "follow_up_id IS NULL OR (result_id IS NOT NULL AND "
            "deficiency_id IS NOT NULL)",
            name=op.f("ck_evidence_follow_up_requires_result"),
        ),
        sa.CheckConstraint(
            "length(request_fingerprint) = 64",
            name=op.f("ck_evidence_fingerprint_length"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_evidence_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["deficiency_id"],
            ["result_deficiencies.id"],
            name=op.f("fk_evidence_deficiency_id_result_deficiencies"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["deleted_by"],
            ["users.id"],
            name=op.f("fk_evidence_deleted_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["follow_up_id"],
            ["deficiency_follow_ups.id"],
            name="fk_evidence_follow_up_id_deficiency_follow_ups",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["result_id"],
            ["inspection_results.id"],
            name="fk_evidence_result_id_inspection_results",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            name=op.f("fk_evidence_task_id_inspection_tasks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["task_inspection_item_id", "snapshot_revision"],
            [
                "task_requirement_snapshots.task_inspection_item_id",
                "task_requirement_snapshots.revision",
            ],
            name="fk_evidence_item_snapshot",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_evidence_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_evidence")),
        sa.UniqueConstraint(
            "task_id", "upload_key", name=op.f("uq_evidence_task_id")
        ),
    )
    op.create_index(
        "ix_evidence_follow_up_id", "evidence", ["follow_up_id"], unique=False
    )
    op.create_index(
        "ix_evidence_item_revision",
        "evidence",
        ["task_inspection_item_id", "snapshot_revision"],
        unique=False,
    )
    op.create_index(
        "ix_evidence_project_id", "evidence", ["project_id"], unique=False
    )
    op.create_index(
        "ix_evidence_result_id", "evidence", ["result_id"], unique=False
    )
    op.create_index(
        "ix_evidence_task_item_created_id",
        "evidence",
        ["task_id", "task_inspection_item_id", "created_at", "id"],
        unique=False,
    )
    op.create_table(
        "evidence_point_links",
        sa.Column("evidence_id", sa.Uuid(), nullable=False),
        sa.Column("source_point_id", sa.Uuid(), nullable=False),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("void_reason", sa.String(length=32), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(voided_at IS NULL AND void_reason IS NULL) OR (voided_at "
            "IS NOT NULL AND void_reason IS NOT NULL AND void_reason = "
            "'STANDARD_CHANGED')",
            name=op.f("ck_evidence_point_links_voiding_consistent"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_evidence_point_links_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["evidence_id"],
            ["evidence.id"],
            name=op.f("fk_evidence_point_links_evidence_id_evidence"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_evidence_point_links_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_evidence_point_links")),
        sa.UniqueConstraint(
            "evidence_id",
            "source_point_id",
            name=op.f("uq_evidence_point_links_evidence_id"),
        ),
    )
    op.create_index(
        "ix_evidence_point_links_source_point_id",
        "evidence_point_links",
        ["source_point_id"],
        unique=False,
    )
    op.create_table(
        "evidence_variants",
        sa.Column("evidence_id", sa.Uuid(), nullable=False),
        sa.Column("variant_type", sa.String(length=6), nullable=False),
        sa.Column("storage_key", sa.Uuid(), nullable=False),
        sa.Column("content_type", sa.String(length=10), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("edit_params", sa.JSON(none_as_null=True), nullable=True),
        sa.Column("edited_by", sa.Uuid(), nullable=True),
        sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("label_rule", sa.JSON(none_as_null=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "content_type = 'image/jpeg'",
            name=op.f("ck_evidence_variants_jpeg_only"),
        ),
        sa.CheckConstraint(
            "variant_type = 'OFFICE' OR (edited_at IS NULL AND "
            "edited_by IS NULL AND label_rule IS NULL)",
            name=op.f("ck_evidence_variants_office_metadata_only"),
        ),
        sa.CheckConstraint(
            "variant_type IN ('FIELD', 'OFFICE')",
            name=op.f("ck_evidence_variants_type_valid"),
        ),
        sa.CheckConstraint(
            "(edited_at IS NULL AND edited_by IS NULL) OR (edited_at IS"
            " NOT NULL AND edited_by IS NOT NULL)",
            name=op.f("ck_evidence_variants_edit_consistent"),
        ),
        sa.CheckConstraint(
            "byte_size > 0", name=op.f("ck_evidence_variants_size_positive")
        ),
        sa.CheckConstraint(
            "length(sha256) = 64",
            name=op.f("ck_evidence_variants_sha256_length"),
        ),
        sa.CheckConstraint(
            "width > 0 AND height > 0",
            name=op.f("ck_evidence_variants_dimensions_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_evidence_variants_created_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["edited_by"],
            ["users.id"],
            name=op.f("fk_evidence_variants_edited_by_users"),
        ),
        sa.ForeignKeyConstraint(
            ["evidence_id"],
            ["evidence.id"],
            name=op.f("fk_evidence_variants_evidence_id_evidence"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"],
            ["users.id"],
            name=op.f("fk_evidence_variants_updated_by_users"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_evidence_variants")),
        sa.UniqueConstraint(
            "evidence_id",
            "variant_type",
            name=op.f("uq_evidence_variants_evidence_id"),
        ),
        sa.UniqueConstraint(
            "storage_key", name=op.f("uq_evidence_variants_storage_key")
        ),
    )
