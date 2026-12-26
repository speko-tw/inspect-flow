"""查核任務（Task）與其查核項目的資料模型，守住地點與檢查層級邊界。"""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, validates
from sqlalchemy.types import Uuid

from app.company_roles import SELF_INSPECTION, SPOT_CHECK
from app.db.base import TimestampedBase, UTCDateTime
from app.models._audit import AuditMixin
from app.models._bounded_string import BoundedString


def _check_location_text(value: str) -> None:
    if len(value) > 256:
        raise ValueError("InspectionTask.location_text is too long")


def _check_task_name(value: str) -> None:
    if len(value) > 128:
        raise ValueError("InspectionTask.name must be at most 128 characters")


# IP-R16：檢查層級的合法值；值的定義與對應角色在 ``company_roles``。
_INSPECTION_LEVELS = frozenset({SELF_INSPECTION, SPOT_CHECK})


class InspectionTask(AuditMixin, TimestampedBase):
    """表示含獨立名稱、建議指派與地點的任務；派出前依 IP-R09 不可見。"""

    __tablename__ = "inspection_tasks"

    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    name: Mapped[str] = mapped_column(
        BoundedString(128, _check_task_name),
        nullable=False,
    )
    location_text: Mapped[str | None] = mapped_column(
        BoundedString(256, _check_location_text)
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="DRAFT", server_default="DRAFT"
    )
    dispatched_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    cancelled_from_status: Mapped[str | None] = mapped_column(String(16))
    cancellation_reason: Mapped[str | None] = mapped_column(String)
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id")
    )
    started_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id")
    )
    # DOM-R93：保留開始查核當下姓名，刪除帳號後仍能顯示歷史操作者。
    started_by_snapshot: Mapped[dict | None] = mapped_column(
        JSON(none_as_null=True), server_default=text("NULL")
    )
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    completed_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id")
    )
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # CMV-R22：四欄身分快照；歷史任務不以現在身分回填。
    completed_by_snapshot: Mapped[dict | None] = mapped_column(
        JSON(none_as_null=True), server_default=text("NULL")
    )
    # CMV-R22：代登資訊獨立保存，不能藏在一般備註；完成驗證由 T3 寫入。
    proxy_entry: Mapped[bool] = mapped_column(
        nullable=False, server_default="0"
    )
    # 將 NULL 視為資料庫預設，避免 ORM INSERT 帶入歷史 schema 尚未有的欄位。
    # 未指定預設的資料庫欄位也預設為 NULL，migration 不需另加預設運算式。
    actual_inspector: Mapped[str | None] = mapped_column(
        String(100), server_default=text("NULL")
    )
    # CMV-R22：代登實際檢查人的身分鍵（``PROJECT_MEMBER`` 或
    # ``EXTERNAL``）。成員鍵不設外部鍵：成員移出專案後歷史紀錄仍須保留。
    actual_inspector_identity_type: Mapped[str | None] = mapped_column(
        String(16), server_default=text("NULL")
    )
    actual_inspector_project_member_id: Mapped[uuid.UUID | None] = (
        mapped_column(Uuid, server_default=text("NULL"))
    )
    # 成員移出再加入會換新的 ProjectMember id，故另存可追溯到使用者的
    # 穩定鍵供原檢查人判定；外部人員沒有這個鍵。同樣不設外部鍵。
    actual_inspector_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, server_default=text("NULL")
    )
    # IP-R16：檢查層級於建立時由後端依專案當時的 ``company_role`` 帶入，
    # 之後專案改角色不回改；服務層一律明確寫入，不依賴這個預設。
    # ``server_default`` 與 migration 一致（既有 Task 回填為
    # ``self_inspection``），也讓舊結構資料庫上的歷史 migration 測試仍能
    # 用 ORM 寫入 Task（INSERT 不含此欄）。
    inspection_level: Mapped[str] = mapped_column(
        String(32), nullable=False, server_default=SELF_INSPECTION
    )
    name_key: Mapped[str] = mapped_column(String(512), nullable=False)
    inspection_type: Mapped[str] = mapped_column(String(8), nullable=False)
    system_name: Mapped[str] = mapped_column(String(64), nullable=False)
    system_code: Mapped[str | None] = mapped_column(String(16))
    phase: Mapped[str | None] = mapped_column(String(8))
    due_date: Mapped[date | None] = mapped_column(Date)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    arrival_date: Mapped[date | None] = mapped_column(Date)
    delivery_no: Mapped[str | None] = mapped_column(String(64))
    storage_location: Mapped[str | None] = mapped_column(String(128))
    received_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3))
    received_qty_unit: Mapped[str | None] = mapped_column(String(16))
    medium: Mapped[str | None] = mapped_column(String(64))
    test_pressure: Mapped[str | None] = mapped_column(String(64))
    inspection_date: Mapped[date | None] = mapped_column(Date)
    cancelled_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    cancelled_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id")
    )
    dispatched_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id")
    )
    creation_group_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    row_version: Mapped[int] = mapped_column(
        nullable=False, default=1, server_default="1"
    )
    __table_args__ = (
        UniqueConstraint("id", "project_id"),
        ForeignKeyConstraint(
            ["project_id"], ["projects.id"], ondelete="RESTRICT"
        ),
        ForeignKeyConstraint(
            ["project_id", "batch_id"],
            ["inspection_batches.project_id", "inspection_batches.id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["project_id", "zone_id"],
            ["project_zones.project_id", "project_zones.id"],
            ondelete="RESTRICT",
        ),
        Index(
            "ix_inspection_tasks_project_status_created_id",
            "project_id",
            "status",
            "created_at",
            "id",
        ),
        Index(
            "ix_inspection_tasks_project_type_system",
            "project_id",
            "inspection_type",
            "system_name",
        ),
        Index(
            "ix_inspection_tasks_intake_name",
            "project_id",
            "inspection_type",
            "name_key",
            "received_qty_unit",
        ),
        Index(
            "ix_inspection_tasks_due_date",
            "project_id",
            "due_date",
            sqlite_where=text("status IN ('PENDING', 'IN_PROGRESS')"),
            postgresql_where=text("status IN ('PENDING', 'IN_PROGRESS')"),
        ),
        *(
            Index(f"ix_inspection_tasks_{column}", column)
            for column in (
                "assignee_id",
                "batch_id",
                "creation_group_id",
                "dispatched_by",
                "started_by",
                "completed_by",
            )
        ),
        *(
            CheckConstraint(condition, name=f"inspection_task_{name}")
            for name, condition in (
                (
                    "status_valid",
                    "status IN ('DRAFT','PENDING',"
                    "'IN_PROGRESS','COMPLETED','CANCELLED')",
                ),
                ("name_valid", "length(trim(name)) BETWEEN 1 AND 128"),
                (
                    "system_name_valid",
                    "length(trim(system_name)) BETWEEN 1 AND 64",
                ),
                ("type_valid", "inspection_type IN ('INTAKE','BUILD','TEST')"),
                (
                    "phase_valid",
                    "(phase IS NULL OR phase IN "
                    "('BEFORE','DURING','AFTER')) AND "
                    "(inspection_type <> 'INTAKE' OR phase IS NULL)",
                ),
                (
                    "build_zone",
                    "inspection_type <> 'BUILD' OR zone_id IS NOT NULL",
                ),
                (
                    "intake_fields",
                    "inspection_type = 'INTAKE' OR "
                    "(arrival_date IS NULL AND delivery_no IS NULL AND "
                    "storage_location IS NULL AND received_qty IS NULL "
                    "AND received_qty_unit IS NULL)",
                ),
                (
                    "test_fields",
                    "inspection_type = 'TEST' OR "
                    "(medium IS NULL AND test_pressure IS NULL)",
                ),
                (
                    "quantity_valid",
                    "received_qty IS NULL OR "
                    "(received_qty > 0 AND received_qty <= 999999999.999)",
                ),
                (
                    "quantity_unit",
                    "(received_qty IS NULL AND "
                    "received_qty_unit IS NULL) OR (received_qty IS NOT NULL "
                    "AND received_qty_unit IS NOT NULL AND "
                    "length(trim(received_qty_unit)) BETWEEN 1 AND 16)",
                ),
                ("row_version", "row_version >= 1"),
                (
                    "cancelled_from_valid",
                    "cancelled_from_status IS NULL OR "
                    "cancelled_from_status IN "
                    "('PENDING','IN_PROGRESS','COMPLETED')",
                ),
                (
                    "cancellation_consistent",
                    "(status = 'CANCELLED' AND "
                    "cancelled_from_status IS NOT NULL AND "
                    "cancellation_reason IS NOT NULL AND "
                    "length(trim(cancellation_reason)) > 0 AND "
                    "cancelled_at IS NOT NULL AND "
                    "cancelled_by IS NOT NULL) OR "
                    "(status <> 'CANCELLED' AND cancelled_from_status IS NULL "
                    "AND cancellation_reason IS NULL AND cancelled_at IS NULL "
                    "AND cancelled_by IS NULL)",
                ),
            )
        ),
    )

    @validates("name")
    def validate_name(self, key: str, value: str) -> str:
        """正規化獨立任務名稱，避免更新項目或地點時改變識別名稱。"""
        normalized = value.strip()
        if not normalized or len(normalized) > 128:
            raise ValueError(
                "InspectionTask.name must contain 1-128 characters"
            )
        self.name_key = normalized.casefold()
        return normalized

    @validates("inspection_level")
    def validate_inspection_level(self, key: str, value: str) -> str:
        """只收登記的檢查層級；值不放資料庫 enum（DOM-R76 的同一理由）。"""
        if value not in _INSPECTION_LEVELS:
            raise ValueError(
                f"InspectionTask.inspection_level {value!r} is not a "
                "registered inspection level (IP-R16)"
            )
        return value


class TaskInspectionItem(AuditMixin, TimestampedBase):
    """連結 Task 與專案項目，隔離 KD-55 的項目級重查狀態。"""

    __tablename__ = "task_inspection_items"

    task_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    project_inspection_item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, nullable=False
    )
    item_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="PENDING", server_default="PENDING"
    )
    needs_reinspection: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default="0"
    )
    __table_args__ = (
        UniqueConstraint("task_id", "project_inspection_item_id"),
        ForeignKeyConstraint(
            ["task_id", "project_id"],
            ["inspection_tasks.id", "inspection_tasks.project_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["project_inspection_item_id", "project_id"],
            [
                "project_inspection_items.id",
                "project_inspection_items.project_id",
            ],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "item_status IN ('PENDING', 'COMPLETED')",
            name="task_inspection_item_status_valid",
        ),
    )
