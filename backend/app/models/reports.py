"""RPT-R20：報告資料定義集中於此；歷史系列與取消版次永久保留。"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    event,
    inspect,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import Uuid

from app.db.base import Base, TimestampedBase, UTCDateTime
from app.models._audit import AuditMixin


class ReportSeries(AuditMixin, TimestampedBase):
    """RPT-R10、R21：編號可釋放，系列身分與 tombstone 不可重用。"""

    __tablename__ = "report_series"

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    document_number: Mapped[str] = mapped_column(String(100), nullable=False)
    released_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    __table_args__ = (
        UniqueConstraint("id", "project_id"),
        CheckConstraint(
            "length(trim(document_number)) > 0 "
            "AND length(document_number) <= 100",
            name="number_length",
        ),
        Index(
            "uq_report_series_reserved_number",
            "project_id",
            "document_number",
            unique=True,
            sqlite_where=text("released_at IS NULL"),
            postgresql_where=text("released_at IS NULL"),
        ),
    )


class ReportSequence(AuditMixin, TimestampedBase):
    """RPT-R10：保存每個專案已配發序號的高水位，不受文件改名影響。"""

    __tablename__ = "report_sequences"

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    scope_key: Mapped[str] = mapped_column(
        String(200), nullable=False, default="", server_default=""
    )
    last_sequence: Mapped[int] = mapped_column(nullable=False, default=0)
    __table_args__ = (
        UniqueConstraint("project_id", "scope_key"),
        CheckConstraint("last_sequence >= 0", name="sequence_nonnegative"),
    )


class Report(AuditMixin, TimestampedBase):
    """RPT-R11～R15：每列是一個版次，編號只從系列讀取。"""

    __tablename__ = "reports"

    series_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    revision: Mapped[int] = mapped_column(nullable=False)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="DRAFT", server_default="DRAFT"
    )
    template_version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("report_template_versions.id", ondelete="RESTRICT"),
        nullable=False,
    )
    snapshot_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    form_revision: Mapped[int] = mapped_column(
        nullable=False, default=1, server_default="1"
    )
    # RPT-R02：文字覆寫只屬於本報告，不回寫查核來源或樣板。
    name_override: Mapped[str | None] = mapped_column(String(200))
    # 使用者看過並決定的預設名稱：挑選範圍改變後，預設名稱與它不同、
    # 又與目前名稱不同時，才提示「新預設」；選「保留」就記在這裡，
    # 重新整理或從列表接續都不會再問同一個預設。
    name_default_ack: Mapped[str | None] = mapped_column(String(200))
    text_overrides_json: Mapped[dict[str, str]] = mapped_column(
        JSON(none_as_null=True), nullable=False, default=dict
    )
    # RPT-R12：失敗或來源異動不能讓舊預覽誤成可核發。
    preview_stale: Mapped[bool] = mapped_column(
        nullable=False, default=True, server_default=text("true")
    )
    preview_docx_storage_key: Mapped[str | None] = mapped_column(
        String(500), unique=True
    )
    preview_pdf_storage_key: Mapped[str | None] = mapped_column(
        String(500), unique=True
    )
    issued_docx_storage_key: Mapped[str | None] = mapped_column(
        String(500), unique=True
    )
    issued_pdf_storage_key: Mapped[str | None] = mapped_column(
        String(500), unique=True
    )
    preview_docx_sha256: Mapped[str | None] = mapped_column(String(64))
    preview_pdf_sha256: Mapped[str | None] = mapped_column(String(64))
    issued_docx_sha256: Mapped[str | None] = mapped_column(String(64))
    issued_pdf_sha256: Mapped[str | None] = mapped_column(String(64))
    preview_docx_byte_size: Mapped[int | None] = mapped_column(BigInteger)
    preview_pdf_byte_size: Mapped[int | None] = mapped_column(BigInteger)
    issued_docx_byte_size: Mapped[int | None] = mapped_column(BigInteger)
    issued_pdf_byte_size: Mapped[int | None] = mapped_column(BigInteger)
    issued_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT")
    )
    issued_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # RPT-R14／#909：歷史不隨帳號更名或新版說明改變。
    issued_by_name: Mapped[str | None] = mapped_column(String(200))
    revision_note: Mapped[str | None] = mapped_column(String(2000))
    # 樣板版本被移除、改接使用中版本時記下原版次；重新產生後清空。
    replaced_template_version: Mapped[int | None]
    supersedes_report_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    # RPT-R31/R32：版次與送出次數在工作版重算，核發後固定。
    letter_index: Mapped[int] = mapped_column(
        nullable=False, server_default="1"
    )
    send_no: Mapped[int] = mapped_column(nullable=False, server_default="1")
    sent_on: Mapped[date | None] = mapped_column(
        Date, server_default=text("NULL")
    )
    sent_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"),
        server_default=text("NULL"),
    )
    sent_by_name: Mapped[str | None] = mapped_column(
        String(200), server_default=text("NULL")
    )
    optional_pages: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, server_default=text("'[]'")
    )
    series: Mapped[ReportSeries] = relationship()

    @property
    def document_number(self) -> str:
        """RPT-R10：避免 Report 與系列各自保存編號而分歧。"""
        return self.series.document_number

    @property
    def revision_label(self) -> str:
        """RPT-AC09：統一提供唯讀版次標籤。"""
        from app.services.report_numbering import revision_label

        return revision_label(self.letter_index or 1)

    __table_args__ = (
        ForeignKeyConstraint(
            ["series_id", "project_id"],
            ["report_series.id", "report_series.project_id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint("series_id", "revision"),
        UniqueConstraint("id", "series_id"),
        ForeignKeyConstraint(
            ["supersedes_report_id", "series_id"],
            ["reports.id", "reports.series_id"],
            name="fk_reports_predecessor_series",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["snapshot_id", "id"],
            ["report_snapshots.id", "report_snapshots.report_id"],
            name="fk_reports_owned_snapshot",
            use_alter=True,
        ),
        CheckConstraint("revision >= 1", name="revision_positive"),
        CheckConstraint("letter_index >= 1", name="letter_index_positive"),
        CheckConstraint("send_no >= 1", name="send_no_positive"),
        CheckConstraint(
            "(sent_on IS NULL) = (sent_by IS NULL) "
            "AND (sent_on IS NULL) = (sent_by_name IS NULL) "
            "AND (sent_on IS NULL OR status IN ('ISSUED', 'SUPERSEDED'))",
            name="sent_consistent",
        ),
        CheckConstraint("form_revision >= 1", name="form_revision_positive"),
        CheckConstraint(
            "(preview_docx_byte_size IS NULL OR preview_docx_byte_size >= 0) "
            "AND (preview_pdf_byte_size IS NULL OR "
            "preview_pdf_byte_size >= 0) "
            "AND (issued_docx_byte_size IS NULL OR "
            "issued_docx_byte_size >= 0) "
            "AND (issued_pdf_byte_size IS NULL OR issued_pdf_byte_size >= 0)",
            name="file_byte_sizes_nonnegative",
        ),
        CheckConstraint(
            "status IN ('DRAFT', 'GENERATING', 'PENDING_ISSUE', "
            "'ISSUED', 'SUPERSEDED', 'CANCELLED')",
            name="status_valid",
        ),
        CheckConstraint(
            "(status IN ('ISSUED', 'SUPERSEDED') AND issued_at IS NOT NULL "
            "AND issued_by IS NOT NULL AND snapshot_id IS NOT NULL "
            "AND issued_docx_storage_key IS NOT NULL "
            "AND issued_pdf_storage_key IS NOT NULL "
            "AND issued_docx_sha256 IS NOT NULL "
            "AND issued_pdf_sha256 IS NOT NULL) OR "
            "(status NOT IN ('ISSUED', 'SUPERSEDED') AND issued_at IS NULL "
            "AND issued_by IS NULL AND issued_docx_storage_key IS NULL "
            "AND issued_pdf_storage_key IS NULL "
            "AND issued_docx_sha256 IS NULL AND issued_pdf_sha256 IS NULL)",
            name="issuance_consistent",
        ),
        Index(
            "uq_reports_current_issued",
            "series_id",
            unique=True,
            sqlite_where=text("status = 'ISSUED'"),
            postgresql_where=text("status = 'ISSUED'"),
        ),
        Index("ix_reports_series_letter", "series_id", "letter_index"),
        Index("ix_reports_project_id", "project_id"),
    )


class ReportEvent(Base):
    """RPT-R33/R46：只追加報告歷程，不允許修改或刪除事件。"""

    __tablename__ = "report_events"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, default=uuid.uuid4
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    series_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    report_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    audience: Mapped[str] = mapped_column(String(8), nullable=False)
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(String(2000))
    slot: Mapped[str | None] = mapped_column(String(16))
    slot_no: Mapped[int | None] = mapped_column()
    void_of_event_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("report_events.id", ondelete="RESTRICT")
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False)
    payload_json: Mapped[dict[str, object]] = mapped_column(
        JSON, nullable=False, server_default=text("'{}'")
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)

    __table_args__ = (
        UniqueConstraint("id", "series_id"),
        ForeignKeyConstraint(
            ["series_id", "project_id"],
            ["report_series.id", "report_series.project_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["report_id", "series_id"],
            ["reports.id", "reports.series_id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "kind IN ('CREATED', 'REVISION_STARTED', 'REVISION_CANCELLED', "
            "'ISSUED', 'SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY', 'EVENT_VOIDED')",
            name="kind_valid",
        ),
        CheckConstraint(
            "audience IN ('EXTERNAL', 'INTERNAL') AND ("
            "(kind IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED') AND audience = 'EXTERNAL') OR "
            "(kind IN ('CREATED', 'REVISION_STARTED', 'REVISION_CANCELLED', "
            "'ISSUED', 'PRINT_READY') AND audience = 'INTERNAL') OR "
            "kind = 'EVENT_VOIDED')",
            name="audience_valid",
        ),
        CheckConstraint(
            "kind NOT IN ('OWNER_REJECTED', 'EVENT_VOIDED') OR "
            "note IS NOT NULL",
            name="note_required",
        ),
        CheckConstraint(
            "(kind IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY') AND slot IS NOT NULL AND ("
            "(kind = 'SENT' AND slot = 'SENT') OR "
            "(kind IN ('OWNER_ACCEPTED', 'OWNER_REJECTED') "
            "AND slot = 'RESPONSE') OR "
            "(kind = 'PAPER_RETURNED' AND slot = 'PAPER_RETURN') OR "
            "(kind = 'PRINT_READY' AND slot = 'PRINT')) OR "
            "(kind NOT IN ('SENT', 'OWNER_ACCEPTED', 'OWNER_REJECTED', "
            "'PAPER_RETURNED', 'PRINT_READY') AND slot IS NULL))",
            name="slot_matches_kind",
        ),
        CheckConstraint(
            "(slot IS NULL AND slot_no IS NULL) OR "
            "(slot IS NOT NULL AND slot_no IS NOT NULL AND slot_no >= 1)",
            name="slot_number_consistent",
        ),
        CheckConstraint(
            "(kind = 'EVENT_VOIDED') = (void_of_event_id IS NOT NULL)",
            name="void_target_consistent",
        ),
        Index(
            "uq_report_events_slot",
            "report_id",
            "slot",
            "slot_no",
            unique=True,
            sqlite_where=text("slot IS NOT NULL"),
            postgresql_where=text("slot IS NOT NULL"),
        ),
        Index(
            "uq_report_events_void",
            "void_of_event_id",
            unique=True,
            sqlite_where=text("void_of_event_id IS NOT NULL"),
            postgresql_where=text("void_of_event_id IS NOT NULL"),
        ),
        Index("ix_report_events_series", "series_id", "created_at", "id"),
    )


class ReportSnapshot(AuditMixin, TimestampedBase):
    """RPT-R12：保存一次產製的固定輸入與來源修訂，不放影像位元組。"""

    __tablename__ = "report_snapshots"

    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reports.id", ondelete="RESTRICT"), nullable=False
    )
    form_revision: Mapped[int] = mapped_column(nullable=False)
    source_revision_hash: Mapped[str] = mapped_column(String(64))
    data_snapshot_json: Mapped[dict] = mapped_column(
        JSON(none_as_null=True), nullable=False
    )
    snapshot_sha256: Mapped[str] = mapped_column(String(64))
    __table_args__ = (
        UniqueConstraint("id", "report_id"),
        UniqueConstraint("report_id", "form_revision", "snapshot_sha256"),
        CheckConstraint("form_revision >= 1", name="form_revision_positive"),
    )


class ReportGenerationAttempt(AuditMixin, TimestampedBase):
    """RPT-R11、R12：失敗、取消及逾時都能依起始狀態安全返回。"""

    __tablename__ = "report_generation_attempts"

    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reports.id", ondelete="RESTRICT"), nullable=False
    )
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False)
    # RPT-R11：快照擷取本身可能失敗，attempt 必須先存在才能留下錯誤。
    snapshot_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    status: Mapped[str] = mapped_column(String(12), nullable=False)
    origin_status: Mapped[str] = mapped_column(String(20), nullable=False)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    error_code: Mapped[str | None] = mapped_column(String(100))
    lease_expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    worker_heartbeat_at: Mapped[datetime] = mapped_column(UTCDateTime)
    __table_args__ = (
        UniqueConstraint("report_id", "idempotency_key"),
        ForeignKeyConstraint(
            ["snapshot_id", "report_id"],
            ["report_snapshots.id", "report_snapshots.report_id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "status <> 'SUCCEEDED' OR snapshot_id IS NOT NULL",
            name="successful_snapshot_required",
        ),
        CheckConstraint(
            "origin_status IN ('DRAFT', 'PENDING_ISSUE')",
            name="origin_status_valid",
        ),
        CheckConstraint(
            "status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')",
            name="status_valid",
        ),
        CheckConstraint(
            "(status = 'RUNNING' AND finished_at IS NULL) OR "
            "(status <> 'RUNNING' AND finished_at IS NOT NULL)",
            name="completion_consistent",
        ),
        Index(
            "uq_report_attempt_running",
            "report_id",
            unique=True,
            sqlite_where=text("status = 'RUNNING'"),
            postgresql_where=text("status = 'RUNNING'"),
        ),
    )


class ReportTemplate(AuditMixin, TimestampedBase):
    """RPT-R06：全域與各專案分別保留唯一名稱及啟用版本。"""

    __tablename__ = "report_templates"

    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT")
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        String(2000), nullable=False, default="", server_default=""
    )
    is_builtin: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default="false"
    )
    active_version_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    # 只用於內建樣板：空值代表管理者沒有自選，跟著系統最新版面。
    version_chosen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # 名稱與說明的修訂號；兩人同時修改時，後存的不會蓋掉前一人。
    metadata_revision: Mapped[int] = mapped_column(
        nullable=False, default=1, server_default="1"
    )
    __table_args__ = (
        UniqueConstraint("project_id", "name"),
        ForeignKeyConstraint(
            ["active_version_id", "id"],
            [
                "report_template_versions.id",
                "report_template_versions.template_id",
            ],
            name="fk_report_templates_owned_active_version",
            use_alter=True,
        ),
        Index(
            "uq_report_templates_global_name",
            "name",
            unique=True,
            sqlite_where=text("project_id IS NULL"),
            postgresql_where=text("project_id IS NULL"),
        ),
    )


class ReportTemplateVersion(AuditMixin, TimestampedBase):
    """RPT-R06：版本與 mapping 固定，啟用切換只改父樣板。"""

    __tablename__ = "report_template_versions"

    template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("report_templates.id", ondelete="RESTRICT"), nullable=False
    )
    version: Mapped[int] = mapped_column(nullable=False)
    docx_storage_key: Mapped[str] = mapped_column(
        String(500), unique=True, nullable=False
    )
    mapping_json: Mapped[dict] = mapped_column(
        JSON(none_as_null=True), nullable=False
    )
    removed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    upload_request_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    content_sha256: Mapped[str | None] = mapped_column(String(64))
    # 系統隨程式出貨的內建版面；管理者上傳的一律為 False。
    is_system: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default="false"
    )
    change_note: Mapped[str] = mapped_column(
        String(500), nullable=False, default="", server_default=""
    )
    __table_args__ = (
        UniqueConstraint("template_id", "version"),
        Index(
            "uq_report_template_versions_upload_request",
            "template_id",
            "upload_request_id",
            unique=True,
        ),
        UniqueConstraint("id", "template_id"),
        CheckConstraint("version >= 1", name="version_positive"),
    )


class ReportTemplateLease(TimestampedBase):
    """報告產製／核發讀取樣板期間的短期跨程序租約。"""

    __tablename__ = "report_template_leases"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("report_template_versions.id", ondelete="CASCADE"),
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    __table_args__ = (
        Index("ix_report_template_leases_version_id", "version_id"),
    )


class ReportSelection(AuditMixin, TimestampedBase):
    """RPT-R03：來源為多型 UUID，三層選擇由 T3 查詢驗證。"""

    __tablename__ = "report_selections"

    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reports.id", ondelete="RESTRICT"), nullable=False
    )
    source_record_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    selection_type: Mapped[str] = mapped_column(String(32), nullable=False)
    selected: Mapped[bool] = mapped_column(nullable=False)
    display_order: Mapped[int] = mapped_column(nullable=False)
    __table_args__ = (
        UniqueConstraint("report_id", "source_record_id", "selection_type"),
        CheckConstraint(
            "display_order >= 0", name="display_order_nonnegative"
        ),
    )


class ReportCompanyRoleMapping(AuditMixin, TimestampedBase):
    """RPT-R09：報告覆寫值與來源修訂不回寫公司資料。"""

    __tablename__ = "report_company_role_mappings"

    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reports.id", ondelete="RESTRICT"), nullable=False
    )
    role_key: Mapped[str] = mapped_column(String(100), nullable=False)
    company_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT")
    )
    field_overrides_json: Mapped[dict] = mapped_column(
        JSON(none_as_null=True), nullable=False
    )
    source_revision: Mapped[str | None] = mapped_column(String(100))
    __table_args__ = (UniqueConstraint("report_id", "role_key"),)


class ReportPhotoBlob(AuditMixin, TimestampedBase):
    """RPT-R16：專案內以原始照片 SHA-256 共用不可變 UUID blob。"""

    __tablename__ = "report_photo_blobs"

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    # 舊資料大小無法由 SHA 推導；首次驗證讀取後才回填。
    byte_size: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (
        UniqueConstraint("project_id", "sha256"),
        UniqueConstraint("storage_key"),
        CheckConstraint("length(sha256) = 64", name="sha256_length"),
        CheckConstraint(
            "byte_size IS NULL OR byte_size >= 0",
            name="byte_size_nonnegative",
        ),
    )


class ReportPhotoReference(AuditMixin, TimestampedBase):
    """RPT-R16：草稿引用可釋放，核發引用固定報告自己的照片副本。"""

    __tablename__ = "report_photo_references"

    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reports.id", ondelete="RESTRICT"), nullable=False
    )
    evidence_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("evidence.id", ondelete="RESTRICT"), nullable=False
    )
    source_sha256: Mapped[str | None] = mapped_column(String(64))
    blob_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("report_photo_blobs.id", ondelete="RESTRICT")
    )
    report_storage_key: Mapped[str | None] = mapped_column(String(500))
    issued: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default=text("false")
    )
    __table_args__ = (
        UniqueConstraint("report_id", "evidence_id"),
        CheckConstraint(
            "NOT issued OR (source_sha256 IS NOT NULL "
            "AND (blob_id IS NOT NULL OR report_storage_key IS NOT NULL))",
            name="issued_copy_required",
        ),
    )


def _reject_immutable_change(mapper, connection, target) -> None:
    # RPT-R06/R12：移除樣板版本唯一允許的變更為 removed_at None->time。
    state = inspect(target)
    changed = [
        name
        for name, attr in state.attrs.items()
        if attr.history.has_changes()
    ]
    if (
        isinstance(target, ReportTemplateVersion)
        and changed == ["removed_at"]
        and state.attrs.removed_at.history.deleted == [None]
        and state.attrs.removed_at.history.added
    ):
        return
    if changed:
        raise ValueError("IMMUTABLE_REPORT_INPUT")


def _reject_immutable_delete(mapper, connection, target) -> None:
    raise ValueError("IMMUTABLE_REPORT_INPUT")


# 正常寫入經 ORM/service；migration downgrade 以 Core 移除所屬結構與資料。
for _immutable_model in (ReportSnapshot, ReportTemplateVersion):
    event.listen(_immutable_model, "before_update", _reject_immutable_change)
    event.listen(_immutable_model, "before_delete", _reject_immutable_delete)


def _reject_report_event_change(mapper, connection, target) -> None:
    """RPT-R33：事件只能追加；誤登記以另一筆事件作廢。"""
    state = inspect(target)
    if any(attr.history.has_changes() for attr in state.attrs.values()):
        raise ValueError("IMMUTABLE_REPORT_EVENT")


def _reject_report_event_delete(mapper, connection, target) -> None:
    """RPT-R33：誤登記以另一筆事件作廢，不能刪除。"""
    raise ValueError("IMMUTABLE_REPORT_EVENT")


event.listen(ReportEvent, "before_update", _reject_report_event_change)
event.listen(ReportEvent, "before_delete", _reject_report_event_delete)
