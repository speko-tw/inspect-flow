"""Task 需求快照的資料模型，依 IP-R03 固定標準並保留 KD-55 更正歷史。"""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.db.base import TimestampedBase, UTCDateTime
from app.models._audit import AuditMixin


class TaskRequirementSnapshot(AuditMixin, TimestampedBase):
    """依 IP-R03 保存當時需求及 KD-55 更新後可追溯的修訂。"""

    __tablename__ = "task_requirement_snapshots"

    task_inspection_item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_inspection_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    revision: Mapped[int] = mapped_column(nullable=False)
    source_standard_revision: Mapped[int] = mapped_column(nullable=False)
    title: Mapped[str] = mapped_column(String, nullable=False)
    instruction: Mapped[str] = mapped_column(String, nullable=False)
    source_template_name: Mapped[str | None] = mapped_column(String)
    is_current: Mapped[bool] = mapped_column(nullable=False, default=True)
    superseded_reason: Mapped[str | None] = mapped_column(String(32))
    superseded_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    __table_args__ = (
        UniqueConstraint("task_inspection_item_id", "revision"),
        # SQLite 與 PostgreSQL 的布林語法不同，兩者都只限制
        # 同一 Task 項目同時最多一筆目前快照（IP-R03）。
        Index(
            "uq_task_requirement_snapshots_current",
            "task_inspection_item_id",
            unique=True,
            sqlite_where=text("is_current = 1"),
            postgresql_where=text("is_current = true"),
        ),
        CheckConstraint(
            "revision >= 1", name="task_snapshot_revision_positive"
        ),
        CheckConstraint(
            "source_standard_revision >= 1",
            name="task_snapshot_source_revision_positive",
        ),
        CheckConstraint(
            "superseded_reason IS NULL OR superseded_reason IN "
            "('STANDARD_CHANGED', 'TEXT_CORRECTED')",
            name="task_snapshot_superseded_reason_valid",
        ),
        CheckConstraint(
            "(is_current AND superseded_reason IS NULL "
            "AND superseded_at IS NULL) OR "
            "(NOT is_current AND superseded_reason IS NOT NULL "
            "AND superseded_at IS NOT NULL)",
            name="task_snapshot_current_consistent",
        ),
    )


class TaskSnapshotPoint(AuditMixin, TimestampedBase):
    """保存項次來源 id，讓 IP-R13 的結構身分可追溯。"""

    __tablename__ = "task_snapshot_points"

    snapshot_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_requirement_snapshots.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_point_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    sequence: Mapped[int] = mapped_column(nullable=False)
    title: Mapped[str] = mapped_column(String, nullable=False)
    instruction: Mapped[str] = mapped_column(String, nullable=False)
    __table_args__ = (
        UniqueConstraint(
            "snapshot_id", "source_point_id", name="uq_snapshot_point_source"
        ),
        UniqueConstraint(
            "snapshot_id", "sequence", name="uq_snapshot_point_sequence"
        ),
    )


class TaskSnapshotTextStandard(AuditMixin, TimestampedBase):
    """保存該 Snapshot 修訂的文字標準，以保留 KD-55 更正歷史。"""

    __tablename__ = "task_snapshot_text_standards"

    point_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_snapshot_points.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    text: Mapped[str] = mapped_column(String, nullable=False)


class TaskSnapshotNumericStandard(AuditMixin, TimestampedBase):
    """維持快照內部一致，確保數值標準與綁定欄位的類型、單位相符。"""

    __tablename__ = "task_snapshot_numeric_standards"

    point_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_snapshot_points.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    value: Mapped[str | None] = mapped_column(String)
    condition: Mapped[str] = mapped_column(String, nullable=False)
    unit: Mapped[str] = mapped_column(String, nullable=False)
    tolerance: Mapped[str | None] = mapped_column(String)
    range_form: Mapped[str | None] = mapped_column(String(16))
    lower_bound: Mapped[str | None] = mapped_column(String)
    upper_bound: Mapped[str | None] = mapped_column(String)
    source_measurement_field_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, nullable=False
    )
    measurement_field_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="number", server_default="number"
    )
    measurement_field_unit: Mapped[str] = mapped_column(String, nullable=False)
    __table_args__ = (
        ForeignKeyConstraint(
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
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "condition IN ('<=', '>=', '<', '>', '=', 'range')",
            name="task_snapshot_numeric_condition_valid",
        ),
        CheckConstraint(
            "measurement_field_type = 'number'",
            name="task_snapshot_numeric_requires_number_field",
        ),
        CheckConstraint(
            "unit = measurement_field_unit",
            name="task_snapshot_numeric_unit_matches_field",
        ),
    )


class TaskSnapshotMeasurementField(AuditMixin, TimestampedBase):
    """保存實測欄位的來源 id 與型別供數值標準引用。"""

    __tablename__ = "task_snapshot_measurement_fields"

    point_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_snapshot_points.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_field_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    field_type: Mapped[str] = mapped_column(String(16), nullable=False)
    unit: Mapped[str | None] = mapped_column(String)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    required: Mapped[bool] = mapped_column(
        nullable=False, default=True, server_default="true"
    )
    value_format: Mapped[str] = mapped_column(
        String(8), nullable=False, default="PLAIN", server_default="PLAIN"
    )
    time_role: Mapped[str | None] = mapped_column(String(8))
    __table_args__ = (
        UniqueConstraint("point_id", "source_field_id"),
        UniqueConstraint(
            "point_id",
            "source_field_id",
            "field_type",
            "unit",
            name="uq_snapshot_field_point_source_type_unit",
        ),
        CheckConstraint(
            "field_type IN ('text', 'number')",
            name="task_snapshot_field_type_valid",
        ),
        CheckConstraint(
            "field_type != 'number' OR unit IS NOT NULL",
            name="task_snapshot_number_field_requires_unit",
        ),
        CheckConstraint(
            "value_format IN ('PLAIN', 'DATETIME')",
            name="task_snapshot_field_value_format_valid",
        ),
        CheckConstraint(
            "time_role IS NULL OR (value_format = 'DATETIME' "
            "AND time_role IN ('START', 'END'))",
            name="task_snapshot_field_time_role_valid",
        ),
        CheckConstraint(
            "value_format != 'DATETIME' OR "
            "(field_type = 'text' AND unit IS NULL)",
            name="task_snapshot_datetime_field_shape_valid",
        ),
    )


class TaskSnapshotEvidenceRequirement(AuditMixin, TimestampedBase):
    """保存項次照片需求，避免來源修改影響既有 Task。"""

    __tablename__ = "task_snapshot_evidence_requirements"

    point_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("task_snapshot_points.id", ondelete="CASCADE"),
        nullable=False,
    )
    evidence_type: Mapped[str] = mapped_column(String(16), nullable=False)
    required: Mapped[bool] = mapped_column(nullable=False)
    min_count: Mapped[int] = mapped_column(nullable=False)
    max_count: Mapped[int | None] = mapped_column()
    __table_args__ = (
        UniqueConstraint("point_id", "evidence_type"),
        CheckConstraint(
            "evidence_type = 'photo'", name="task_snapshot_evidence_photo"
        ),
        CheckConstraint(
            "min_count >= 1", name="task_snapshot_evidence_min_positive"
        ),
        CheckConstraint(
            "max_count IS NULL", name="task_snapshot_evidence_unbounded"
        ),
    )
