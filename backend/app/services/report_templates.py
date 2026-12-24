"""RPT-R06：驗證 DOCX 並保存不可變樣板版本。"""

from __future__ import annotations

import hashlib
import logging
import re
from datetime import timedelta
from io import BytesIO
from typing import BinaryIO
from uuid import UUID

from docx import Document
from docx.oxml.ns import qn
from sqlalchemy import delete, event, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models.reports import (
    Report,
    ReportTemplate,
    ReportTemplateLease,
    ReportTemplateVersion,
)
from app.report_template_syntax import (
    MAX_TEMPLATE_BYTES,
    TEMPLATE_ERROR_HINTS,
    parse_template,
)
from app.services.audit import (
    AuditEventKind,
    record_audit_event,
    register_audit_event,
)
from app.storage.base import Storage

logger = logging.getLogger(__name__)

register_audit_event(
    "report.template_updated",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("name", "description", "changed_fields"),
)
register_audit_event(
    "report.template_version_removed",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=(
        "template_id",
        "version",
        "replacement_version_id",
        "affected_report_count",
    ),
    nullable_fields=("replacement_version_id",),
)

FIELD_CATALOG = {
    # RPT-R08：key 是唯一錨點名；不接受別名，避免兩個範本解析成不同來源。
    "公司Logo": (
        "每頁共用表頭",
        "company.logo",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司名稱": (
        "每頁共用表頭",
        "company.name",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司英文名稱": (
        "每頁共用表頭",
        "company.english_name",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司統編": (
        "每頁共用表頭",
        "company.tax_id",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司地址": (
        "每頁共用表頭",
        "company.address",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司電話": (
        "每頁共用表頭",
        "company.phone",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司傳真": (
        "每頁共用表頭",
        "company.fax",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司Email": (
        "每頁共用表頭",
        "company.email",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "公司網站": (
        "每頁共用表頭",
        "company.website",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "工程名稱": (
        "每頁共用表頭",
        "project.name",
        True,
        "每份報告",
        "必要識別不得空白",
    ),
    "業務編號": (
        "每頁共用表頭",
        "project.business_number",
        True,
        "每份報告",
        "空值略過",
    ),
    "業主": (
        "每頁共用表頭",
        "company.client",
        True,
        "公司角色／每頁",
        "空值略過",
    ),
    "地點": ("每頁共用表頭", "project.location", True, "每份報告", "空值略過"),
    "文件編號": (
        "每頁共用表頭",
        "report.document_number",
        True,
        "每份報告",
        "必要識別不得空白",
    ),
    "報告日期": ("每頁共用表頭", "report.date", True, "每份報告", "產製當天"),
    "版次": (
        "每頁共用表頭",
        "report.revision_label",
        False,
        "每份報告",
        "系統帶入",
    ),
    "表單編號": (
        "每頁共用表頭",
        "template.form_number",
        False,
        "固定樣板",
        "空值略過",
    ),
    "頁碼": (
        "每頁共用表頭",
        "render.page_number",
        False,
        "每頁",
        "產製時計算",
    ),
    "總頁數": (
        "每頁共用表尾",
        "render.page_count",
        False,
        "每份報告",
        "產製時計算",
    ),
    "分項": (
        "自主檢查表",
        "inspection_item.section",
        False,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "任務名稱": (
        "自主檢查表",
        "inspection_item.task_name",
        False,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "檢查人員": (
        "自主檢查表",
        "inspection_item.inspector",
        False,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "承包商": (
        "自主檢查表",
        "company.contractor",
        True,
        "每份報告",
        "空值略過",
    ),
    "查核位置": (
        "自主檢查表",
        "inspection_item.location",
        False,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "查核日期": (
        "自主檢查表",
        "inspection_item.date",
        False,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "流程": (
        "自主檢查表",
        "report.workflow",
        True,
        "每個已勾選查核項目",
        "空值略過",
    ),
    "項次": (
        "自主檢查表",
        "inspection_result.item_number",
        False,
        "每個已勾選項次",
        "未勾選不輸出",
    ),
    "項次名稱": (
        "自主檢查表",
        "inspection_result.title",
        False,
        "每個已勾選項次",
        "空值略過",
    ),
    "查核說明": (
        "自主檢查表",
        "inspection_result.instruction",
        False,
        "每個已勾選項次",
        "空值略過",
    ),
    "項次照片編號": (
        "自主檢查表",
        "inspection_result.photo_numbers",
        False,
        "每個已勾選項次",
        "未勾照片不輸出",
    ),
    "標準": (
        "自主檢查表",
        "inspection_result.standard",
        False,
        "每個已勾選項次",
        "空值略過",
    ),
    "實際情形": (
        "自主檢查表",
        "inspection_result.actual_condition",
        False,
        "每個已勾選項次",
        "空值略過",
    ),
    "結果": (
        "自主檢查表",
        "inspection_result.result",
        False,
        "每個已勾選項次",
        "來源唯讀",
    ),
    "備註": (
        "自主檢查表",
        "inspection_result.note",
        False,
        "每個已勾選項次",
        "空值略過",
    ),
    "照片編號": (
        "自主檢查表",
        "evidence.number",
        False,
        "每張已勾照片",
        "未勾照片不輸出",
    ),
    "統計": (
        "自主檢查表",
        "report.result_summary",
        False,
        "每份報告",
        "無資料不輸出",
    ),
    "照片": (
        "查驗照片頁",
        "evidence.image",
        False,
        "每張已勾照片",
        "OQ-07 缺圖規則待定",
    ),
    "照片註記": (
        "查驗照片頁",
        "evidence.note",
        False,
        "每張已勾照片",
        "空值略過",
    ),
    "照片日期": (
        "查驗照片頁",
        "evidence.created_at",
        False,
        "每張已勾照片",
        "空值略過",
    ),
    "照片時間標籤": (
        "查驗照片頁",
        "evidence.time_label",
        False,
        "每張已勾照片",
        "拍攝時間優先；缺值標示上傳時間",
    ),
    "照片項次": (
        "查驗照片頁",
        "evidence.points",
        False,
        "每張已勾照片",
        "空值表示總覽照片",
    ),
    "照片位置": (
        "查驗照片頁",
        "evidence.location",
        False,
        "每張已勾照片",
        "空值略過",
    ),
    "照片結果": (
        "查驗照片頁",
        "inspection_result.result",
        False,
        "每張已勾照片",
        "來源唯讀",
    ),
    "文件名稱": ("封面送審表", "report.name", True, "每份報告", "空值略過"),
    "專業別": (
        "封面送審表",
        "template.discipline",
        False,
        "固定樣板",
        "空值略過",
    ),
    "種類": ("封面送審表", "template.kind", False, "固定樣板", "空值略過"),
    "會簽意見": (
        "封面送審表",
        "report.review_note",
        True,
        "每份報告",
        "空值留白",
    ),
    "簽名欄": (
        "封面送審表",
        "template.signature_role",
        False,
        "固定樣板",
        "留白供親簽",
    ),
    "申請填表日期": (
        "查驗申請單",
        "report.application_date",
        True,
        "每份報告",
        "空值略過",
    ),
    "承商": ("查驗申請單", "company.contractor", True, "每份報告", "空值略過"),
    "查驗類別": (
        "查驗申請單",
        "report.inspection_category",
        True,
        "每份報告",
        "空值略過",
    ),
    "規範圖號": (
        "查驗申請單",
        "report.specification_reference",
        True,
        "每份報告",
        "空值略過",
    ),
    "自主查驗結果": (
        "查驗申請單",
        "report.selection.self_inspection_result",
        False,
        "每份報告",
        "空值留白",
    ),
    "業主審核欄": (
        "查驗申請單",
        "template.client_review",
        False,
        "固定樣板",
        "留白供簽認",
    ),
    "缺失項次": (
        "缺失複查頁",
        "inspection_result.item_number",
        False,
        "每個已勾選不符合項次",
        "無符合項次不產頁",
    ),
    "缺失說明": (
        "缺失複查頁",
        "inspection_result.note",
        False,
        "每個已勾選不符合項次",
        "空值略過",
    ),
    "改善前照片": (
        "缺失複查頁",
        "deficiency.before_photo",
        False,
        "每個改善階段照片",
        "空值略過",
    ),
    "改善中照片": (
        "缺失複查頁",
        "deficiency.during_photo",
        False,
        "每個改善階段照片",
        "空值略過",
    ),
    "改善後照片": (
        "缺失複查頁",
        "deficiency.after_photo",
        False,
        "每個改善階段照片",
        "空值略過",
    ),
    "複查日期": (
        "缺失複查頁",
        "deficiency.reviewed_at",
        False,
        "每個已勾選不符合項次",
        "空值略過",
    ),
    "複查人員": (
        "缺失複查頁",
        "deficiency.reviewer",
        False,
        "每個已勾選不符合項次",
        "空值略過",
    ),
}
REQUIRED_FIELDS = frozenset({"工程名稱", "文件編號"})


class ReportTemplateError(ValueError):
    """樣板名稱、版本或欄位映射不符合契約。"""

    def __init__(self, code: str) -> None:
        self.code = code
        self.hint = TEMPLATE_ERROR_HINTS[code]
        super().__init__(f"{code}；{self.hint}")


def _cleanup_storage(session: Session) -> None:
    """資料庫 rollback 時清除尚未提交的樣板 blob。"""
    pending = session.info.pop("report_template_storage_cleanup", [])
    for storage, key in pending:
        try:
            storage.delete(key)
        except Exception:
            # 清理須盡力完成全部項目，不能遮蔽觸發 rollback 的原始錯誤。
            logger.exception("樣板檔案清理失敗：%s", key)


@event.listens_for(Session, "after_soft_rollback")
def _cleanup_after_rollback(session: Session, transaction) -> None:
    if transaction.parent is None:
        _cleanup_storage(session)
        session.info.pop("report_template_deleted_after_commit", None)


@event.listens_for(Session, "after_commit")
def _forget_cleanup_after_commit(session: Session) -> None:
    if not session.in_nested_transaction():
        session.info.pop("report_template_storage_cleanup", None)
        for storage, key in session.info.pop(
            "report_template_deleted_after_commit", []
        ):
            try:
                storage.delete(key)
            except Exception:
                logger.exception("已移除樣板檔案清理失敗：%s", key)


def _queue_storage_cleanup(db: Session, storage: Storage, key: UUID) -> None:
    pending = db.info.setdefault("report_template_storage_cleanup", [])
    pending.append((storage, key))


def field_catalog() -> list[dict[str, object]]:
    """回傳 RPT-R08 欄位目錄，不含專案或公司實際資料。"""
    return [
        {
            "name": name,
            "section": section,
            "source_path": source_path,
            "editable": editable,
            "repeat": repeat,
            "empty": empty,
            "required": name in REQUIRED_FIELDS,
        }
        for name, (
            section,
            source_path,
            editable,
            repeat,
            empty,
        ) in FIELD_CATALOG.items()
    ]


def check_template(content: bytes) -> dict[str, object]:
    """只檢查合成 DOCX bytes，回傳 mapping，完全不寫 Storage 或資料庫。"""
    syntax = parse_template(
        content,
        allowed_fields=frozenset(FIELD_CATALOG),
        required_fields=REQUIRED_FIELDS,
    )
    return {"mapping": _mapping_json(syntax)}


def _mapping_json(syntax) -> dict:
    return {
        "fields": [
            {
                "name": item.name,
                "source_path": FIELD_CATALOG[item.name][1],
                "location": str(item.location),
            }
            for item in syntax.fields
        ],
        "blocks": [
            {
                "kind": item.kind,
                "name": item.name,
                "location": str(item.location),
            }
            for item in syntax.blocks
        ],
        "schema": "report-template-mapping-v1",
    }


def create_template_version(
    db: Session,
    storage: Storage,
    *,
    name: str,
    content: bytes | BinaryIO,
    template_id: UUID | None = None,
    description: str = "",
    is_builtin: bool = False,
    upload_request_id: UUID | None = None,
    actor_id: UUID,
) -> tuple[ReportTemplate, ReportTemplateVersion]:
    """驗證後新增不可變樣板版本；失敗時清理已保存 DOCX。"""
    if db.in_nested_transaction():
        raise ReportTemplateError("NESTED_TRANSACTION_UNSUPPORTED")
    if not name.strip() or len(name) > 200 or len(description) > 2000:
        raise ReportTemplateError("INVALID_TEMPLATE_NAME")
    raw = (
        content
        if isinstance(content, bytes)
        else content.read(MAX_TEMPLATE_BYTES + 1)
    )
    syntax = parse_template(
        raw,
        allowed_fields=frozenset(FIELD_CATALOG),
        required_fields=REQUIRED_FIELDS,
    )
    digest = hashlib.sha256(raw).hexdigest()
    if template_id is not None and upload_request_id is not None:
        existing = db.scalar(
            select(ReportTemplateVersion).where(
                ReportTemplateVersion.template_id == template_id,
                ReportTemplateVersion.upload_request_id == upload_request_id,
            )
        )
        if existing is not None:
            if existing.content_sha256 != digest:
                raise ReportTemplateError("IDEMPOTENCY_KEY_REUSED")
            template = db.get(ReportTemplate, template_id)
            if template is None:
                raise ReportTemplateError("TEMPLATE_NOT_FOUND")
            return template, existing
    key = storage.save(BytesIO(raw))
    _queue_storage_cleanup(db, storage, key)
    version: int | None = None
    try:
        if template_id is None:
            template = ReportTemplate(
                name=name.strip(),
                description=description,
                is_builtin=is_builtin,
                created_by=actor_id,
                updated_by=actor_id,
            )
            db.add(template)
            db.flush()
            version = 1
        else:
            template = db.execute(
                select(ReportTemplate)
                .where(
                    ReportTemplate.id == template_id,
                    ReportTemplate.project_id.is_(None),
                )
                .with_for_update()
            ).scalar_one_or_none()
            if template is None:
                raise ReportTemplateError("TEMPLATE_NOT_FOUND")
            if upload_request_id is not None:
                existing = db.scalar(
                    select(ReportTemplateVersion).where(
                        ReportTemplateVersion.template_id == template.id,
                        ReportTemplateVersion.upload_request_id
                        == upload_request_id,
                    )
                )
                if existing is not None:
                    if existing.content_sha256 != digest:
                        raise ReportTemplateError("IDEMPOTENCY_KEY_REUSED")
                    storage.delete(UUID(str(key)))
                    db.info["report_template_storage_cleanup"] = [
                        entry
                        for entry in db.info.get(
                            "report_template_storage_cleanup", []
                        )
                        if entry != (storage, key)
                    ]
                    return template, existing
            version = (
                db.scalar(
                    select(func.max(ReportTemplateVersion.version)).where(
                        ReportTemplateVersion.template_id == template.id
                    )
                )
                or 0
            ) + 1
        row = ReportTemplateVersion(
            template_id=template.id,
            version=version,
            docx_storage_key=str(key),
            mapping_json=_mapping_json(syntax),
            upload_request_id=upload_request_id,
            content_sha256=digest,
            created_by=actor_id,
            updated_by=actor_id,
        )
        db.add(row)
        db.flush()
        return template, row
    except IntegrityError as exc:
        db.rollback()
        _cleanup_storage(db)
        constraint = getattr(
            getattr(exc.orig, "diag", None), "constraint_name", None
        )
        code = {
            "uq_report_templates_global_name": "TEMPLATE_NAME_CONFLICT",
            "uq_report_template_versions_template_id": (
                "TEMPLATE_VERSION_CONFLICT"
            ),
        }.get(constraint or "")
        # SQLite 的 UNIQUE 錯誤只帶結構化 errorname；回查業務鍵，
        # 不把其他 constraint 或帶有表名的錯誤訊息誤判成衝突。
        if code is None and getattr(exc.orig, "sqlite_errorname", None) == (
            "SQLITE_CONSTRAINT_UNIQUE"
        ):
            if (
                template_id is None
                and db.scalar(
                    select(ReportTemplate.id).where(
                        ReportTemplate.project_id.is_(None),
                        ReportTemplate.name == name.strip(),
                    )
                )
                is not None
            ):
                code = "TEMPLATE_NAME_CONFLICT"
            elif (
                template_id is not None
                and version is not None
                and db.scalar(
                    select(ReportTemplateVersion.id).where(
                        ReportTemplateVersion.template_id == template_id,
                        ReportTemplateVersion.version == version,
                    )
                )
                is not None
            ):
                code = "TEMPLATE_VERSION_CONFLICT"
        if code is None:
            raise
        raise ReportTemplateError(code) from exc
    except Exception:
        db.rollback()
        _cleanup_storage(db)
        raise


def activate_template_version(
    db: Session, *, template_id: UUID, version_id: UUID, actor_id: UUID
) -> ReportTemplate:
    """只切換同一樣板擁有的不可變版本。"""
    template = db.execute(
        select(ReportTemplate)
        .where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
        )
        .with_for_update()
    ).scalar_one_or_none()
    version = db.get(ReportTemplateVersion, version_id)
    if template is None or version is None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    if version.template_id != template.id:
        raise ReportTemplateError("VERSION_OWNER_MISMATCH")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    template.active_version_id = version.id
    template.updated_by = actor_id
    db.flush()
    return template


def list_global_templates(db: Session) -> list[dict[str, object]]:
    """列出全域樣板及目前啟用版本，不含專案範圍樣板。"""
    rows = db.scalars(
        select(ReportTemplate)
        .where(ReportTemplate.project_id.is_(None))
        .order_by(ReportTemplate.name, ReportTemplate.id)
    ).all()
    items = []
    for row in rows:
        active = (
            db.get(ReportTemplateVersion, row.active_version_id)
            if row.active_version_id is not None
            else None
        )
        items.append(
            {
                "id": row.id,
                "name": row.name,
                "description": row.description,
                "is_builtin": row.is_builtin,
                "active_version_id": row.active_version_id,
                "active_version": active.version
                if active is not None
                else None,
                "updated_at": row.updated_at,
            }
        )
    return items


def list_global_template_versions(
    db: Session, *, template_id: UUID
) -> list[dict[str, object]]:
    """回傳單一全域樣板的版本與 mapping 中繼資料。"""
    template = db.scalar(
        select(ReportTemplate).where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
        )
    )
    if template is None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    rows = db.scalars(
        select(ReportTemplateVersion)
        .where(ReportTemplateVersion.template_id == template.id)
        .order_by(ReportTemplateVersion.version)
    ).all()
    return [
        {
            "id": row.id,
            "version": row.version,
            "mapping": row.mapping_json,
            "active": row.id == template.active_version_id,
            "removed_at": row.removed_at,
            "pending_report_count": pending_report_count(db, row.id),
        }
        for row in rows
    ]


def read_global_template_docx(
    db: Session,
    storage: Storage,
    *,
    template_id: UUID,
    version_id: UUID,
    commit_before_storage: bool = False,
) -> bytes:
    """讀取同一全域樣板的指定不可變 DOCX 版本。"""
    row = db.scalar(
        select(ReportTemplateVersion)
        .join(
            ReportTemplate,
            ReportTemplate.id == ReportTemplateVersion.template_id,
        )
        .where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
            ReportTemplateVersion.id == version_id,
        )
    )
    if row is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    if row.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    try:
        key = UUID(row.docx_storage_key)
    except ValueError as exc:
        raise ReportTemplateError("TEMPLATE_STORAGE_KEY_INVALID") from exc
    if commit_before_storage:
        db.commit()
    try:
        with storage.open(key) as source:
            return source.read(MAX_TEMPLATE_BYTES + 1)
    except FileNotFoundError as exc:
        raise ReportTemplateError("TEMPLATE_STORAGE_FILE_NOT_FOUND") from exc


def read_project_template_docx(
    db: Session,
    storage: Storage,
    *,
    project_id: UUID,
    template_id: UUID,
    version_id: UUID,
) -> bytes:
    """讀取該專案目前啟用的不可變樣板版本 DOCX。"""
    row = db.scalar(
        select(ReportTemplateVersion)
        .join(
            ReportTemplate,
            ReportTemplate.id == ReportTemplateVersion.template_id,
        )
        .where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id == project_id,
            ReportTemplate.active_version_id == version_id,
            ReportTemplateVersion.id == version_id,
        )
    )
    if row is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    try:
        key = UUID(row.docx_storage_key)
    except ValueError as exc:
        raise ReportTemplateError("TEMPLATE_STORAGE_KEY_INVALID") from exc
    try:
        with storage.open(key) as source:
            return source.read(MAX_TEMPLATE_BYTES + 1)
    except FileNotFoundError as exc:
        raise ReportTemplateError("TEMPLATE_STORAGE_FILE_NOT_FOUND") from exc


def pending_report_count(db: Session, version_id: UUID) -> int:
    """計算仍引用指定版本的未核發報告。"""
    return int(
        db.scalar(
            select(func.count())
            .select_from(Report)
            .where(
                Report.template_version_id == version_id,
                Report.status.not_in(("ISSUED", "SUPERSEDED", "CANCELLED")),
            )
        )
        or 0
    )


def update_global_template(
    db: Session,
    *,
    template_id: UUID,
    name: str,
    description: str,
    actor_id: UUID,
) -> ReportTemplate:
    """更新樣板中繼資料並寫入稽核事件。"""
    normalized = name.strip()
    if not normalized or len(normalized) > 200 or len(description) > 2000:
        raise ReportTemplateError("INVALID_TEMPLATE_NAME")
    row = db.scalar(
        select(ReportTemplate)
        .where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
        )
        .with_for_update()
    )
    if row is None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    before_name, before_description = row.name, row.description
    changed = []
    if row.name != normalized:
        changed.append("name")
    if row.description != description:
        changed.append("description")
    row.name = normalized
    row.description = description
    row.updated_by = actor_id
    try:
        if changed:
            with db.no_autoflush:
                record_audit_event(
                    db,
                    "report.template_updated",
                    entity_id=row.id,
                    before={
                        field: value
                        for field, value in (
                            ("name", before_name),
                            ("description", before_description),
                        )
                        if field in changed
                    },
                    after={
                        field: value
                        for field, value in (
                            ("name", row.name),
                            ("description", row.description),
                        )
                        if field in changed
                    }
                    | {
                        "changed_fields": changed,
                    },
                )
        db.flush()
    except IntegrityError as exc:
        constraint = getattr(
            getattr(exc.orig, "diag", None), "constraint_name", None
        )
        detail = str(exc.orig).lower()
        sqlite_unique = (
            getattr(exc.orig, "sqlite_errorname", None)
            == "SQLITE_CONSTRAINT_UNIQUE"
        )
        db.rollback()
        conflict = (
            constraint == "uq_report_templates_global_name"
            or "uq_report_templates_global_name" in detail
            or (
                sqlite_unique
                and "unique constraint failed: report_templates.name" in detail
            )
        )
        if conflict:
            raise ReportTemplateError("TEMPLATE_NAME_CONFLICT") from exc
        raise
    return row


def removal_impact(
    db: Session, *, template_id: UUID, version_id: UUID
) -> dict[str, object]:
    """回報移除阻擋條件與受影響筆數，不改動資料。"""
    template = db.scalar(
        select(ReportTemplate).where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
        )
    )
    version = db.scalar(
        select(ReportTemplateVersion).where(
            ReportTemplateVersion.id == version_id,
            ReportTemplateVersion.template_id == template_id,
        )
    )
    if template is None or version is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    replacement = (
        db.get(ReportTemplateVersion, template.active_version_id)
        if template.active_version_id is not None
        else None
    )
    if replacement is not None and replacement.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_ACTIVE_VERSION_REQUIRED")
    if template.active_version_id == version.id:
        raise ReportTemplateError("TEMPLATE_VERSION_ACTIVE")
    return {
        "pending_report_count": pending_report_count(db, version.id),
        "replacement_version": (
            replacement.version if replacement is not None else None
        ),
    }


def remove_template_version(
    db: Session,
    storage: Storage,
    *,
    template_id: UUID,
    version_id: UUID,
    actor_id: UUID,
    expected_pending_report_count: int | None = None,
    expected_replacement_version: int | None = None,
    expected_replacement_version_provided: bool = False,
) -> dict[str, object]:
    """建立 tombstone 並重綁未核發報告，檔案於 commit 後移除。"""
    template = db.scalar(
        select(ReportTemplate)
        .where(
            ReportTemplate.id == template_id,
            ReportTemplate.project_id.is_(None),
        )
        .with_for_update()
    )
    if template is None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    # 先取得報告列並鎖定，再鎖版本，排序固定且移除交易不跨 Storage I/O。
    affected = list(
        db.scalars(
            select(Report)
            .where(Report.template_version_id == version_id)
            .order_by(Report.id)
            .with_for_update()
        )
    )
    version = db.scalar(
        select(ReportTemplateVersion)
        .where(
            ReportTemplateVersion.id == version_id,
            ReportTemplateVersion.template_id == template_id,
        )
        .with_for_update()
    )
    if version is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    if template.active_version_id == version.id:
        raise ReportTemplateError("TEMPLATE_VERSION_ACTIVE")
    replacement = (
        db.get(ReportTemplateVersion, template.active_version_id)
        if template.active_version_id is not None
        else None
    )
    if replacement is not None and replacement.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_ACTIVE_VERSION_REQUIRED")
    has_lease = db.scalar(
        select(ReportTemplateLease.id).where(
            ReportTemplateLease.version_id == version.id,
            ReportTemplateLease.expires_at > utc_now(),
        )
    )
    if has_lease or any(report.status == "GENERATING" for report in affected):
        raise ReportTemplateError("TEMPLATE_VERSION_BUSY")
    editable_ids = [
        report.id
        for report in affected
        if report.status not in {"ISSUED", "SUPERSEDED", "CANCELLED"}
    ]
    count = len(editable_ids)
    if count and replacement is None:
        raise ReportTemplateError("TEMPLATE_ACTIVE_VERSION_REQUIRED")
    if (
        expected_pending_report_count is not None
        and expected_pending_report_count != count
    ) or (
        expected_replacement_version_provided
        and expected_replacement_version
        != (replacement.version if replacement is not None else None)
    ):
        raise ReportTemplateError("TEMPLATE_VERSION_IMPACT_CHANGED")
    for report in affected:
        if report.id not in editable_ids:
            continue
        for key_value in (
            report.preview_docx_storage_key,
            report.preview_pdf_storage_key,
        ):
            if key_value:
                try:
                    db.info.setdefault(
                        "report_template_deleted_after_commit", []
                    ).append((storage, UUID(key_value)))
                except ValueError:
                    logger.warning("忽略無效預覽檔識別碼")
    if editable_ids:
        assert replacement is not None
        db.query(Report).filter(Report.id.in_(editable_ids)).update(
            {
                Report.template_version_id: replacement.id,
                Report.preview_stale: True,
                Report.form_revision: Report.form_revision + 1,
                Report.preview_docx_storage_key: None,
                Report.preview_pdf_storage_key: None,
                Report.preview_docx_sha256: None,
                Report.preview_pdf_sha256: None,
                Report.preview_docx_byte_size: None,
                Report.preview_pdf_byte_size: None,
            },
            synchronize_session=False,
        )
    key = UUID(version.docx_storage_key)
    version.removed_at = utc_now()
    record_audit_event(
        db,
        "report.template_version_removed",
        entity_id=version.id,
        before=None,
        after={
            "template_id": str(template.id),
            "version": version.version,
            "replacement_version_id": (
                str(replacement.id) if replacement is not None else None
            ),
            "affected_report_count": count,
        },
    )
    db.flush()
    db.info.setdefault("report_template_deleted_after_commit", []).append(
        (storage, key)
    )
    return {
        "template_id": template.id,
        "removed_version_id": version.id,
        "version": version.version,
        "replacement_version_id": (
            replacement.id if replacement is not None else None
        ),
        "affected_report_count": count,
    }


def acquire_template_lease(
    db: Session, version_id: UUID, *, template_id: UUID | None = None
) -> UUID:
    """依 parent→version 鎖序提交讀取租約，防止移除競態。"""
    version_template_id = db.scalar(
        select(ReportTemplateVersion.template_id).where(
            ReportTemplateVersion.id == version_id
        )
    )
    if version_template_id is None or (
        template_id is not None and version_template_id != template_id
    ):
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    template = db.scalar(
        select(ReportTemplate)
        .where(ReportTemplate.id == version_template_id)
        .with_for_update(read=True)
    )
    version = db.scalar(
        select(ReportTemplateVersion)
        .where(
            ReportTemplateVersion.id == version_id,
            ReportTemplateVersion.template_id == version_template_id,
        )
        .with_for_update()
    )
    if template is None or version is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    lease = ReportTemplateLease(
        version_id=version_id,
        expires_at=utc_now() + timedelta(minutes=5),
    )
    db.add(lease)
    db.commit()
    return lease.id


def release_template_lease(db: Session, lease_id: UUID) -> None:
    """讀取完成後以短交易釋放租約。"""
    db.execute(
        delete(ReportTemplateLease).where(ReportTemplateLease.id == lease_id)
    )
    db.commit()


def synthetic_template_preview(content: bytes) -> bytes:
    """用固定 DEMO 值替換標記，建立不含專案或報告資料的合成 DOCX。"""
    doc = Document(BytesIO(content))
    samples = {
        "工程名稱": "DEMO 工程",
        "文件編號": "DEMO-RPT-001",
        "公司名稱": "示範公司 DEMO",
        "公司英文名稱": "Demo Company",
        "公司統編": "00000000",
        "報告日期": "2026-01-01",
        "版次": "初版",
        "項次": "1",
        "結果": "合格",
        "照片註記": "DEMO 合成預覽資料",
        "照片編號": "DEMO-PHOTO-01",
    }

    def replace_paragraph(paragraph) -> None:
        nodes = list(paragraph._p.iter(qn("w:t")))
        text = "".join(node.text or "" for node in nodes)
        marker = re.compile(
            r"\{\{\s*[#/]\s*[^{}]+\s*\}\}"
            r"|\{\{([^{}#/]+)\}\}"
        )
        for match in reversed(list(marker.finditer(text))):
            field_name = match.group(1)
            replacement = (
                ""
                if field_name is None
                else samples.get(field_name.strip(), "DEMO")
            )
            start, end = match.span()
            offset = 0
            first = None
            prefix = ""
            for node in nodes:
                content = node.text or ""
                stop = offset + len(content)
                if offset <= start < stop:
                    first = node
                    prefix = content[: start - offset]
                if first is not None and offset < end:
                    suffix = (
                        content[max(0, end - offset) :] if stop >= end else ""
                    )
                    node.text = (
                        prefix + replacement + suffix
                        if node is first
                        else suffix
                    )
                offset = stop

    def replace_table(table) -> None:
        for row in table.rows:
            for cell in row.cells:
                for paragraph in cell.paragraphs:
                    replace_paragraph(paragraph)
                for nested in cell.tables:
                    replace_table(nested)

    for paragraph in doc.paragraphs:
        replace_paragraph(paragraph)
    for table in doc.tables:
        replace_table(table)
    for section in doc.sections:
        for part in (section.header, section.footer):
            for paragraph in part.paragraphs:
                replace_paragraph(paragraph)
            for table in part.tables:
                replace_table(table)
    output = BytesIO()
    doc.save(output)
    return output.getvalue()
