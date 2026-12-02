"""RPT-R06：T4 的授權注入式樣板 API adapter。"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.report_template_syntax import TemplateSyntaxError
from app.services.report_templates import (
    ReportTemplateError,
    activate_template_version,
    create_template_version,
    field_catalog,
    list_global_template_versions,
    list_global_templates,
    read_global_template_docx,
)
from app.storage.base import Storage


def _api_error(exc: Exception) -> APIError:
    """回傳安全錯誤代碼與必要的標記位置，不洩漏 XML 或 DB 原文。"""
    code = getattr(exc, "code", "INVALID_TEMPLATE")
    status = (
        409
        if code
        in {
            "TEMPLATE_NAME_CONFLICT",
            "TEMPLATE_VERSION_CONFLICT",
        }
        else 422
    )
    details: dict[str, object] = {"code": code}
    if isinstance(exc, TemplateSyntaxError):
        details["location"] = str(exc.location)
    return APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        status,
        details=details,
    )


def create_report_template_router(
    *,
    require_template_manage: Callable[..., Any] | None,
    db_dependency: Callable[..., Any],
    storage_dependency: Callable[..., Any],
    actor_id_dependency: Callable[..., Any],
) -> APIRouter:
    """建立授權依賴由 T2 提供的 router；缺依賴時拒絕建立。"""
    if (
        require_template_manage is None
        or storage_dependency is None
        or actor_id_dependency is None
    ):
        raise ValueError("REPORT_TEMPLATE_AUTH_DEPENDENCY_REQUIRED")
    router = APIRouter(prefix="/reports/templates", tags=["report-templates"])
    write = [Depends(require_template_manage)]

    @router.get("/fields", dependencies=write)
    def list_fields() -> dict:
        """回傳 RPT-R08 欄位目錄，供管理者建立對映。"""
        return {"fields": field_catalog()}

    @router.get("", dependencies=write)
    def list_templates(db: Annotated[Session, Depends(db_dependency)]) -> dict:
        """列出目前可選用的全域樣板。"""
        return {"items": list_global_templates(db)}

    @router.get("/{template_id}/versions", dependencies=write)
    def list_versions(
        template_id: UUID,
        db: Annotated[Session, Depends(db_dependency)],
    ) -> dict:
        """回傳樣板不可變版本與欄位 mapping。"""
        try:
            items = list_global_template_versions(db, template_id=template_id)
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        return {"items": items}

    @router.get(
        "/{template_id}/versions/{version_id}/docx",
        dependencies=write,
    )
    def download_version(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency)],
        storage: Annotated[Storage, Depends(storage_dependency)],
    ) -> StreamingResponse:
        """讀取版本化 DOCX，供管理者比對匯入成果。"""
        try:
            content = read_global_template_docx(
                db,
                storage,
                template_id=template_id,
                version_id=version_id,
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        return StreamingResponse(
            iter([content]),
            media_type=(
                "application/vnd.openxmlformats-officedocument."
                "wordprocessingml.document"
            ),
        )

    @router.post("", status_code=201, dependencies=write)
    def import_template(
        name: Annotated[str, Form(max_length=200)],
        file: Annotated[UploadFile, File()],
        db: Annotated[Session, Depends(db_dependency)],
        storage: Annotated[Storage, Depends(storage_dependency)],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
        template_id: Annotated[UUID | None, Form()] = None,
    ) -> dict:
        """驗證 DOCX 後建立新樣板或追加不可變版本。"""
        try:
            template, version = create_template_version(
                db,
                storage,
                name=name,
                content=file.file,
                template_id=template_id,
                actor_id=actor_id,
            )
        except (ReportTemplateError, ValueError) as exc:
            raise _api_error(exc) from exc
        return {
            "template_id": template.id,
            "version_id": version.id,
            "version": version.version,
            "active_version_id": template.active_version_id,
        }

    @router.post(
        "/{template_id}/versions/{version_id}:activate",
        dependencies=write,
    )
    def activate(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency)],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
    ) -> dict:
        """切換啟用版本，授權依賴在此路由明確套用。"""
        try:
            row = activate_template_version(
                db,
                template_id=template_id,
                version_id=version_id,
                actor_id=actor_id,
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        return {
            "template_id": row.id,
            "active_version_id": row.active_version_id,
        }

    return router
