"""RPT-R06：驗證 DOCX 並保存不可變樣板版本。"""

from __future__ import annotations

import hashlib
import math
import unicodedata
from collections.abc import Sequence
from datetime import datetime, timedelta
from io import BytesIO
from typing import BinaryIO
from uuid import UUID

from sqlalchemy import delete, event, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import User
from app.models.reports import (
    Report,
    ReportGenerationAttempt,
    ReportTemplate,
    ReportTemplateLease,
    ReportTemplateVersion,
)
from app.report_template_syntax import (
    MAX_TEMPLATE_BYTES,
    TEMPLATE_ERROR_HINTS,
    PlacementRules,
    parse_template,
)
from app.services.audit import record_audit_event
from app.services.report_numbering import has_control_text
from app.services.report_state import lock_template_row
from app.services.storage_cleanup import (
    cleanup_new_files,
    cleanup_unreferenced_files,
    commit_attempted,
    reset_commit_attempt,
)
from app.services.storage_guard import deletion_guard
from app.storage.base import Storage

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
    "代登資訊": (
        "自主檢查表",
        "inspection_item.proxy_note",
        False,
        "每個已勾選查核項目",
        "非代登略過",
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
# 目錄先列出、系統還沒有資料來源的欄位；放進樣板只會印成空白。
UNAVAILABLE_FIELDS = frozenset(
    {
        "公司Logo",
        "表單編號",
        "專業別",
        "種類",
        "自主查驗結果",
        "改善前照片",
        "改善中照片",
        "改善後照片",
        "複查日期",
        "複查人員",
    }
)
# 隨查核項目不同的欄位；放在內文區塊外時，該頁會逐項目各印一份。
ITEM_FIELDS = frozenset(
    name
    for name, (_, path, *_) in FIELD_CATALOG.items()
    if path.startswith("inspection_item.")
)
# 依目錄的重複單位決定欄位只能放在哪個區塊。照片放在外面會讓每次產製都
# 失敗，其餘一律印成空白。
_REPEAT_BLOCKS = {
    "每張已勾照片": "照片",
    "每個已勾選項次": "項次",
    "每個已勾選不符合項次": "項次",
}
BLOCK_FIELDS = {
    name: _REPEAT_BLOCKS[repeat]
    for name, (_, _, _, repeat, _) in FIELD_CATALOG.items()
    if repeat in _REPEAT_BLOCKS and name not in UNAVAILABLE_FIELDS
}


# 還沒定案的報告；移除樣板版本只會動到這些。
_OPEN_REPORT_STATES = ("DRAFT", "GENERATING", "PENDING_ISSUE")
_ISSUED_REPORT_STATES = ("ISSUED", "SUPERSEDED")
MAX_CHANGE_NOTE = 500


class ReportTemplateError(ValueError):
    """樣板名稱、版本或欄位映射不符合契約。"""

    def __init__(self, code: str) -> None:
        self.code = code
        self.hint = TEMPLATE_ERROR_HINTS[code]
        super().__init__(f"{code}；{self.hint}")


class TemplateVersionBusyError(ReportTemplateError):
    """版本仍被占用；附上最晚何時可再試，不帶任何報告內容。"""

    def __init__(self, retry_at: datetime | None, now: datetime) -> None:
        super().__init__("TEMPLATE_VERSION_BUSY")
        self.retry_at = retry_at
        self.retry_after_seconds: int | None = None
        if retry_at is not None:
            self.retry_after_seconds = max(
                1, math.ceil((retry_at - now).total_seconds())
            )
            minutes = math.ceil(self.retry_after_seconds / 60)
            self.hint = (
                "有人正在用這版樣板產生、核發、預覽或下載檔案，"
                "通常很快就完成，請稍等再試。"
                f"若對方中途斷線，最晚 {minutes} 分鐘後就可以移除"
            )


def _clean_name(name: str) -> str:
    """去除首尾空白；拒絕換行、控制字元與整串都看不見的名稱。"""
    cleaned = name.strip()
    visible = any(
        unicodedata.category(char) not in {"Cc", "Cf", "Zs", "Zl", "Zp"}
        for char in cleaned
    )
    if (
        not visible
        or len(cleaned) > 200
        or has_control_text(cleaned)
        or any(unicodedata.category(c) in {"Zl", "Zp"} for c in cleaned)
    ):
        raise ReportTemplateError("INVALID_TEMPLATE_NAME")
    return cleaned


def _check_description(description: str) -> None:
    # NUL 會讓 PostgreSQL 寫入失敗；換行與跳格在說明裡是正常內容。
    if len(description) > 2000 or has_control_text(
        description, allow_whitespace=True
    ):
        raise ReportTemplateError("INVALID_TEMPLATE_NAME")


def _check_change_note(note: str) -> None:
    if len(note) > MAX_CHANGE_NOTE or has_control_text(
        note, allow_whitespace=True
    ):
        raise ReportTemplateError("INVALID_CHANGE_NOTE")


def _cleanup_storage(session: Session) -> None:
    """回滾後鎖住可能仍在提交的列，再重新確認檔案引用。"""
    pending = session.info.pop("report_template_storage_cleanup", [])
    # 沒呼叫過 commit 就回滾：新檔不可能被引用，直接刪；否則保守清理。
    attempted = commit_attempted(session)
    for storage, key, owner in pending:
        cleanup_new_files(
            session,
            storage,
            [key],
            commit_attempted=attempted,
            lock_rows=[owner],
        )


@event.listens_for(Session, "after_soft_rollback")
def _cleanup_after_rollback(session: Session, transaction) -> None:
    if transaction.parent is None:
        _cleanup_storage(session)
        session.info.pop("report_template_deleted_after_commit", None)


@event.listens_for(Session, "after_commit")
def _forget_cleanup_after_commit(session: Session) -> None:
    if not session.in_nested_transaction():
        session.info.pop("report_template_storage_cleanup", None)
        for storage, key, owner in session.info.pop(
            "report_template_deleted_after_commit", []
        ):
            cleanup_unreferenced_files(
                session, storage, [key], lock_rows=[owner]
            )


def _queue_storage_cleanup(
    db: Session, storage: Storage, key: UUID, owner: tuple[type, UUID]
) -> None:
    """登記待清理檔；owner 是提交中的寫入者會鎖住的列。"""
    # 新檔落盤後才開始計算「是否嘗試過提交」。
    reset_commit_attempt(db)
    pending = db.info.setdefault("report_template_storage_cleanup", [])
    pending.append((storage, key, owner))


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
            "available": name not in UNAVAILABLE_FIELDS,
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
    return {"mapping": _mapping_json(_parse_upload(content))}


def template_mapping(content: bytes) -> dict:
    """已存入樣板的 mapping；不套用後來才加的位置檢查，讓舊樣板仍可試印。"""
    return _mapping_json(
        parse_template(
            content,
            allowed_fields=frozenset(FIELD_CATALOG),
            required_fields=REQUIRED_FIELDS,
        )
    )


def _parse_upload(content: bytes):
    """檢查與匯入共用同一套規則，畫面說通過的檔案一定存得進去。"""
    return parse_template(
        content,
        allowed_fields=frozenset(FIELD_CATALOG),
        required_fields=REQUIRED_FIELDS,
        placement=PlacementRules(
            BLOCK_FIELDS, ITEM_FIELDS, UNAVAILABLE_FIELDS
        ),
    )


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
    is_system: bool = False,
    change_note: str = "",
    upload_request_id: UUID | None = None,
    actor_id: UUID,
) -> tuple[ReportTemplate, ReportTemplateVersion]:
    """驗證後新增不可變樣板版本；失敗時清理已保存 DOCX。

    ``is_builtin`` 建立內建樣板；其第一版與 ``is_system`` 的後續版本是
    系統出貨版面，管理者上傳的版本兩者皆為 False。
    """
    if db.in_nested_transaction():
        raise ReportTemplateError("NESTED_TRANSACTION_UNSUPPORTED")
    name = _clean_name(name)
    _check_description(description)
    _check_change_note(change_note)
    raw = (
        content
        if isinstance(content, bytes)
        else content.read(MAX_TEMPLATE_BYTES + 1)
    )
    syntax = _parse_upload(raw)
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
    # 新樣板的列在提交前看不到；改鎖新列所參照的建立者，才能等到提交結果。
    lock_owner = (
        (ReportTemplate, template_id)
        if template_id is not None
        else (User, actor_id)
    )
    key = storage.save(BytesIO(raw))
    _queue_storage_cleanup(db, storage, key, lock_owner)
    version: int | None = None
    try:
        if template_id is None:
            template = ReportTemplate(
                name=name,
                description=description,
                is_builtin=is_builtin,
                created_by=actor_id,
                updated_by=actor_id,
            )
            db.add(template)
            db.flush()
            version = 1
        else:
            template = _lock_global_template(db, template_id)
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
                    db.info.setdefault(
                        "report_template_deleted_after_commit", []
                    ).append((storage, key, (ReportTemplate, template.id)))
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
            is_system=is_builtin or is_system,
            change_note=change_note,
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
                        ReportTemplate.name == name,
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


def _lock_global_template(db: Session, template_id: UUID) -> ReportTemplate:
    """鎖住全域樣板列；不存在或屬於專案時一律當作找不到。"""
    template = lock_template_row(db, template_id)
    if template is None or template.project_id is not None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    return template


def _latest_system_version_id(db: Session, template_id: UUID) -> UUID | None:
    """這份內建樣板裡，系統最後出貨且尚未移除的版本。"""
    return db.scalar(
        select(ReportTemplateVersion.id)
        .where(
            ReportTemplateVersion.template_id == template_id,
            ReportTemplateVersion.is_system.is_(True),
            ReportTemplateVersion.removed_at.is_(None),
        )
        .order_by(ReportTemplateVersion.version.desc())
        .limit(1)
    )


def activate_template_version(
    db: Session, *, template_id: UUID, version_id: UUID, actor_id: UUID
) -> ReportTemplate:
    """只切換同一樣板擁有的不可變版本。

    內建樣板另外記住這是不是管理者的選擇：選了系統最新版面以外的版本，
    之後系統更新就不再自動更換；選回系統最新版面即恢復自動跟著更新。
    """
    template = _lock_global_template(db, template_id)
    version = db.get(ReportTemplateVersion, version_id, populate_existing=True)
    if version is None:
        raise ReportTemplateError("TEMPLATE_NOT_FOUND")
    if version.template_id != template.id:
        raise ReportTemplateError("VERSION_OWNER_MISMATCH")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    template.active_version_id = version.id
    if template.is_builtin:
        template.version_chosen_at = (
            None
            if version.id == _latest_system_version_id(db, template.id)
            else utc_now()
        )
    template.updated_by = actor_id
    db.flush()
    return template


def follow_system_version(
    db: Session, version: ReportTemplateVersion, *, actor_id: UUID
) -> bool:
    """讓沒有自選的內建樣板改用系統版面；管理者剛選過就不動，回傳 False。"""
    template = _lock_global_template(db, version.template_id)
    if template.version_chosen_at is not None:
        return False
    if template.active_version_id != version.id:
        template.active_version_id = version.id
        template.updated_by = actor_id
        db.flush()
    return True


def _usable_builtin_versions(
    db: Session,
) -> list[tuple[ReportTemplate, ReportTemplateVersion]]:
    return [
        (template, version)
        for template, version in db.execute(
            select(ReportTemplate, ReportTemplateVersion)
            .join(
                ReportTemplateVersion,
                ReportTemplateVersion.id == ReportTemplate.active_version_id,
            )
            .where(
                ReportTemplate.project_id.is_(None),
                ReportTemplate.is_builtin.is_(True),
                ReportTemplateVersion.removed_at.is_(None),
            )
        )
    ]


def chosen_builtin_version(db: Session) -> ReportTemplateVersion | None:
    """管理者自選的內建版本；從 v0.7.4 升級的站台可能有兩份，取最後選的。"""
    chosen = [
        (template.version_chosen_at, version)
        for template, version in _usable_builtin_versions(db)
        if template.version_chosen_at is not None
    ]
    return max(chosen, key=lambda row: row[0])[1] if chosen else None


def default_builtin_version(db: Session) -> ReportTemplateVersion | None:
    """沒有指定樣板時會採用的內建版本；只讀資料庫，不補建。"""
    chosen = chosen_builtin_version(db)
    if chosen is not None:
        return chosen
    shipped = [
        version
        for _, version in _usable_builtin_versions(db)
        if version.is_system
    ]
    return max(shipped, key=lambda v: (v.created_at, v.id), default=None)


def _usage_counts(
    db: Session, version_ids: Sequence[UUID]
) -> dict[UUID, tuple[int, int]]:
    """一次查出各版本的（未核發, 已核發）報告份數，查詢數與版本數無關。"""
    counts = {version_id: [0, 0] for version_id in version_ids}
    if not version_ids:
        return {}
    for version_id, status, count in db.execute(
        select(Report.template_version_id, Report.status, func.count())
        .where(Report.template_version_id.in_(version_ids))
        .group_by(Report.template_version_id, Report.status)
    ):
        if status in _OPEN_REPORT_STATES:
            counts[version_id][0] += count
        elif status in _ISSUED_REPORT_STATES:
            counts[version_id][1] += count
    return {key: (value[0], value[1]) for key, value in counts.items()}


def _uploader_name(user: User | None) -> str | None:
    if user is None:
        return None
    return user.name_zh or ("系統管理員" if user.is_system else user.username)


def _version_items(
    db: Session, templates: Sequence[ReportTemplate], *, include_usage: bool
) -> dict[UUID, list[dict[str, object]]]:
    """各樣板的版本清單；份數是全系統資料，只在 ``include_usage`` 時給。"""
    items: dict[UUID, list[dict[str, object]]] = {
        template.id: [] for template in templates
    }
    active = {template.active_version_id for template in templates}
    rows = db.execute(
        select(ReportTemplateVersion, User)
        .outerjoin(User, User.id == ReportTemplateVersion.created_by)
        .where(ReportTemplateVersion.template_id.in_(items))
        .order_by(ReportTemplateVersion.version)
    ).all()
    usage = (
        _usage_counts(db, [row.id for row, _ in rows]) if include_usage else {}
    )
    for row, uploader in rows:
        pending, issued = usage.get(row.id, (None, None))
        items[row.template_id].append(
            {
                "id": row.id,
                "version": row.version,
                "mapping": row.mapping_json,
                "active": row.id in active,
                "is_system": row.is_system,
                "change_note": row.change_note,
                "created_at": row.created_at,
                "created_by_name": (
                    "系統" if row.is_system else _uploader_name(uploader)
                ),
                "removed_at": row.removed_at,
                "pending_report_count": pending,
                "issued_report_count": issued,
            }
        )
    return items


def list_global_templates(
    db: Session, *, include_usage: bool = True
) -> list[dict[str, object]]:
    """列出全域樣板、版本與目前啟用版本，不含專案範圍樣板。"""
    rows = db.scalars(
        select(ReportTemplate)
        .where(ReportTemplate.project_id.is_(None))
        .order_by(ReportTemplate.name, ReportTemplate.id)
    ).all()
    versions = _version_items(db, rows, include_usage=include_usage)
    default = default_builtin_version(db)
    items = []
    for row in rows:
        active = next(
            (item for item in versions[row.id] if item["active"]), None
        )
        changed = [row.updated_at] + [
            stamp
            for item in versions[row.id]
            for stamp in (item["created_at"], item["removed_at"])
            if isinstance(stamp, datetime)
        ]
        items.append(
            {
                "id": row.id,
                "name": row.name,
                "description": row.description,
                "metadata_revision": row.metadata_revision,
                "is_builtin": row.is_builtin,
                "is_default": default is not None
                and default.template_id == row.id,
                # 內建樣板是否跟著系統更新；自己上傳的樣板沒有這件事。
                "follows_system": row.is_builtin
                and row.version_chosen_at is None,
                "active_version_id": row.active_version_id,
                "active_version": active["version"] if active else None,
                "issued_report_count": active["issued_report_count"]
                if active
                else None,
                "pending_report_count": active["pending_report_count"]
                if active
                else None,
                "updated_at": max(changed),
                "versions": versions[row.id],
            }
        )
    return items


def list_global_template_versions(
    db: Session, *, template_id: UUID, include_usage: bool = True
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
    return _version_items(db, [template], include_usage=include_usage)[
        template.id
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
    return _usage_counts(db, [version_id])[version_id][0]


def update_global_template(
    db: Session,
    *,
    template_id: UUID,
    name: str,
    description: str,
    expected_revision: int,
    actor_id: UUID,
) -> ReportTemplate:
    """更新樣板中繼資料並寫入稽核事件；開啟編輯後有人改過就拒絕。"""
    normalized = _clean_name(name)
    _check_description(description)
    row = _lock_global_template(db, template_id)
    if row.metadata_revision != expected_revision:
        raise ReportTemplateError("TEMPLATE_METADATA_CHANGED")
    before_name, before_description = row.name, row.description
    changed = []
    if row.name != normalized:
        changed.append("name")
    if row.description != description:
        changed.append("description")
    row.name = normalized
    row.description = description
    if changed:
        row.metadata_revision += 1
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


def _busy_error(
    db: Session, version_id: UUID, busy_report_ids: Sequence[UUID]
) -> TemplateVersionBusyError | None:
    """版本仍被讀取或產製時，回傳附有最晚可再試時間的錯誤。"""
    now = utc_now()
    expirations = [
        db.scalar(
            select(func.max(ReportTemplateLease.expires_at)).where(
                ReportTemplateLease.version_id == version_id,
                ReportTemplateLease.expires_at > now,
            )
        )
    ]
    if busy_report_ids:
        expirations.append(
            db.scalar(
                select(
                    func.max(ReportGenerationAttempt.lease_expires_at)
                ).where(
                    ReportGenerationAttempt.report_id.in_(busy_report_ids),
                    ReportGenerationAttempt.status == "RUNNING",
                )
            )
        )
    known = [value for value in expirations if value is not None]
    if not known and not busy_report_ids:
        return None
    return TemplateVersionBusyError(max(known, default=None), now)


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
    """建立 tombstone 並重綁未核發報告，提交後移除檔案；自行提交交易。

    先用獨立短交易回收已逾時的產製：程序中斷會讓報告一直停在產生中，
    只有打開那一份報告才會解除，而範本管理者看不到是哪一份。

    提交與刪檔須與線上備份互斥（DPL-R17），否則備份的資料庫仍引用這份
    樣板、檔案卻已不在。等鎖前先結束交易，才不會占住 SQLite 的寫鎖；
    版本、狀態與影響份數都在鎖內重新讀取。
    """
    from app.services.report_generation import recover_expired_attempts

    recover_expired_attempts(
        db, actor_id=actor_id, template_version_id=version_id
    )
    # 沒有搶到任何產製時，回收仍可能握著報告列鎖；先結束交易，
    # 才能維持「樣板列 → 報告列」的鎖序。
    db.commit()
    with deletion_guard():
        result = _remove_template_version_locked(
            db,
            storage,
            template_id=template_id,
            version_id=version_id,
            actor_id=actor_id,
            expected_pending_report_count=expected_pending_report_count,
            expected_replacement_version=expected_replacement_version,
            expected_replacement_version_provided=(
                expected_replacement_version_provided
            ),
        )
        db.commit()
    return result


def _remove_template_version_locked(
    db: Session,
    storage: Storage,
    *,
    template_id: UUID,
    version_id: UUID,
    actor_id: UUID,
    expected_pending_report_count: int | None,
    expected_replacement_version: int | None,
    expected_replacement_version_provided: bool,
) -> dict[str, object]:
    template = _lock_global_template(db, template_id)
    open_reports = db.execute(
        select(Report.id, Report.status)
        .where(
            Report.template_version_id == version_id,
            Report.status.in_(_OPEN_REPORT_STATES),
        )
        .order_by(Report.id)
        .with_for_update()
    ).all()
    version = db.scalar(
        select(ReportTemplateVersion)
        .where(
            ReportTemplateVersion.id == version_id,
            ReportTemplateVersion.template_id == template_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if version is None:
        raise ReportTemplateError("TEMPLATE_VERSION_NOT_FOUND")
    if version.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_VERSION_REMOVED")
    if template.active_version_id == version.id:
        raise ReportTemplateError("TEMPLATE_VERSION_ACTIVE")
    replacement = (
        db.get(
            ReportTemplateVersion,
            template.active_version_id,
            populate_existing=True,
        )
        if template.active_version_id is not None
        else None
    )
    if replacement is not None and replacement.removed_at is not None:
        raise ReportTemplateError("TEMPLATE_ACTIVE_VERSION_REQUIRED")
    busy = _busy_error(
        db,
        version.id,
        [row.id for row in open_reports if row.status == "GENERATING"],
    )
    if busy is not None:
        raise busy
    count = len(open_reports)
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
    if replacement is not None and count:
        # 比照改表單退回草稿並把舊預覽標成過期，但不加表單修訂：沒有人
        # 改過表單，原因另記在 replaced_template_version。條件再帶一次狀態
        # 與版本，已核發的紀錄無論如何都不會被改到。
        rebound = db.execute(
            update(Report)
            .where(
                Report.template_version_id == version.id,
                Report.status.in_(("DRAFT", "PENDING_ISSUE")),
            )
            .values(
                template_version_id=replacement.id,
                status="DRAFT",
                preview_stale=True,
                # 連續換版時，保留產生現有預覽的那一版。
                replaced_template_version=func.coalesce(
                    Report.replaced_template_version, version.version
                ),
            )
            .execution_options(synchronize_session=False)
            .returning(Report.id)
        ).all()
        if len(rebound) != count:
            raise ReportTemplateError("TEMPLATE_VERSION_IMPACT_CHANGED")
        db.expire_all()
    key = UUID(version.docx_storage_key)
    version.removed_at = utc_now()
    record_audit_event(
        db,
        "report.template_version_removed",
        entity_id=version.id,
        before=None,
        after={
            "template_id": str(template.id),
            "template_name": template.name,
            "version": version.version,
            "replacement_version_id": (
                str(replacement.id) if replacement is not None else None
            ),
            "affected_report_count": count,
        },
    )
    db.flush()
    db.info.setdefault("report_template_deleted_after_commit", []).append(
        (storage, key, (ReportTemplate, template.id))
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
    template = lock_template_row(db, version_template_id, shared=True)
    version = db.scalar(
        select(ReportTemplateVersion)
        .where(
            ReportTemplateVersion.id == version_id,
            ReportTemplateVersion.template_id == version_template_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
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
