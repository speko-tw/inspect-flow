"""RPT-R06：T4 的授權注入式樣板 API adapter。"""

from collections.abc import Callable
from typing import Annotated, Any
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Body, Depends, File, Form, UploadFile
from fastapi.responses import Response, StreamingResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, StrictInt, StrictStr
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from starlette.types import Message, Receive, Scope, Send

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_project_permission
from app.models.reports import ReportTemplate, ReportTemplateVersion
from app.report_template_syntax import (
    MAX_TEMPLATE_BYTES,
    TemplatePackageError,
    TemplateSyntaxError,
)
from app.services.report_generation_limits import (
    RETRY_AFTER_SECONDS,
    GenerationBusyError,
    generation_slot,
)
from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf
from app.services.report_template_example import (
    EXAMPLE_FILENAME,
    build_example_template,
)
from app.services.report_template_preview import render_template_preview
from app.services.report_templates import (
    MAX_CHANGE_NOTE,
    ReportTemplateError,
    TemplateVersionBusyError,
    acquire_template_lease,
    activate_template_version,
    check_template,
    create_template_version,
    default_builtin_version,
    field_catalog,
    list_global_template_versions,
    list_global_templates,
    read_global_template_docx,
    release_template_lease,
    removal_impact,
    remove_template_version,
    update_global_template,
)
from app.storage.base import Storage

_DOCX_MEDIA_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)


def _api_error(exc: Exception) -> APIError:
    """回傳安全錯誤代碼與必要的標記位置，不洩漏 XML 或 DB 原文。"""
    code = getattr(exc, "code", "INVALID_TEMPLATE")
    envelope = ErrorCode.REQUEST_VALIDATION_FAILED
    if code in {
        "TEMPLATE_NOT_FOUND",
        "TEMPLATE_VERSION_NOT_FOUND",
        "TEMPLATE_STORAGE_FILE_NOT_FOUND",
    }:
        status = 404
        envelope = ErrorCode.RESOURCE_NOT_FOUND
    elif code == "TEMPLATE_TOO_LARGE":
        status = 413
    elif code in {"TEMPLATE_NAME_CONFLICT", "TEMPLATE_VERSION_CONFLICT"}:
        status = 409
    elif code in {
        "TEMPLATE_VERSION_ACTIVE",
        "TEMPLATE_VERSION_BUSY",
        "TEMPLATE_VERSION_REMOVED",
        "TEMPLATE_VERSION_IMPACT_CHANGED",
        "TEMPLATE_METADATA_CHANGED",
        "IDEMPOTENCY_KEY_REUSED",
    }:
        status = 409
    else:
        status = 422
    details: dict[str, object] = {"code": code}
    headers: dict[str, str] | None = None
    if isinstance(exc, TemplateSyntaxError):
        details["location"] = str(exc.location)
        # RPT-R06：一次列出全部問題，使用者改一次就能再傳。
        details["issues"] = [
            {
                "code": issue.code,
                "marker": issue.marker,
                "location": str(issue.location),
                "hint": issue.hint,
                "suggestion": issue.suggestion,
            }
            for issue in exc.issues
        ]
    if isinstance(exc, TemplateVersionBusyError) and exc.retry_at is not None:
        details["retry_at"] = exc.retry_at.isoformat()
        headers = {"Retry-After": str(exc.retry_after_seconds)}
    if isinstance(
        exc, (TemplateSyntaxError, TemplatePackageError, ReportTemplateError)
    ):
        details["hint"] = exc.hint
    return APIError(
        envelope,
        status,
        details=details,
        headers=headers,
    )


# multipart 邊界與表單欄位預留有限空間；檔案本身仍限制為 10 MiB。
_MULTIPART_OVERHEAD_MAX = 64 * 1024


class VersionDeleteConfirmation(BaseModel):
    """防止確認前移除影響數量或替代版本已改變。"""

    expected_pending_report_count: int = Field(ge=0)
    expected_replacement_version: int | None = Field(default=None, ge=1)


_OPTIONAL_DELETE_BODY = Body(default=None)


class ReportTemplateRoute(APIRoute):
    """RPT-R06：multipart parser 寫暫存檔前限制匯入本文。"""

    async def handle(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["method"] != "POST" or self.name not in {
            "import_template",
            "check",
        }:
            await super().handle(scope, receive, send)
            return
        limit = MAX_TEMPLATE_BYTES + _MULTIPART_OVERHEAD_MAX
        length = dict(scope["headers"]).get(b"content-length")
        if length and length.isdigit() and int(length) > limit:
            raise _api_error(TemplatePackageError("TEMPLATE_TOO_LARGE"))
        messages: list[Message] = []
        total = 0
        while True:
            message = await receive()
            if message["type"] == "http.request":
                total += len(message.get("body", b""))
                if total > limit:
                    raise _api_error(
                        TemplatePackageError("TEMPLATE_TOO_LARGE")
                    )
            messages.append(message)
            if message["type"] == "http.disconnect" or (
                message["type"] == "http.request"
                and not message.get("more_body", False)
            ):
                break
        index = 0

        async def replay() -> Message:
            nonlocal index
            if index < len(messages):
                message = messages[index]
                index += 1
                return message
            return await receive()

        await super().handle(scope, replay, send)


def create_report_template_router(
    *,
    require_template_manage: Callable[..., Any] | None,
    db_dependency: Callable[..., Any],
    storage_dependency: Callable[..., Any],
    actor_id_dependency: Callable[..., Any],
    read_dependency: Callable[..., Any] | None = None,
    can_manage_dependency: Callable[..., bool] | None = None,
) -> APIRouter:
    """建立授權依賴由 T2 提供的 router；缺依賴時拒絕建立。"""
    if (
        require_template_manage is None
        or storage_dependency is None
        or actor_id_dependency is None
    ):
        raise ValueError("REPORT_TEMPLATE_AUTH_DEPENDENCY_REQUIRED")
    router = APIRouter(
        prefix="/reports/templates",
        tags=["report-templates"],
        route_class=ReportTemplateRoute,
    )
    # 沒有另外提供判斷時，讀取者就是通過管理守門的人。
    can_manage = can_manage_dependency or (lambda: True)
    write = [Depends(require_template_manage)]
    read = [Depends(read_dependency or require_template_manage)]

    @router.get("/fields", dependencies=read)
    def list_fields() -> dict:
        """回傳 RPT-R08 欄位目錄，供管理者建立對映。"""
        return {"fields": field_catalog()}

    @router.get("/example", dependencies=read)
    def download_example() -> Response:
        """下載可照著改的示範樣板；內容完全虛構，不屬於任何專案。"""
        return Response(
            build_example_template(),
            media_type=_DOCX_MEDIA_TYPE,
            headers={
                "Content-Disposition": (
                    f"attachment; filename*=UTF-8''{quote(EXAMPLE_FILENAME)}"
                )
            },
        )

    @router.get("", dependencies=read)
    def list_templates(
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        manages: Annotated[bool, Depends(can_manage, scope="function")],
    ) -> dict:
        """列出全域樣板與版本；報告份數只給有範本管理權的人。"""
        return {"items": list_global_templates(db, include_usage=manages)}

    @router.get("/{template_id}/versions", dependencies=read)
    def list_versions(
        template_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        manages: Annotated[bool, Depends(can_manage, scope="function")],
    ) -> dict:
        """回傳樣板不可變版本、上傳資訊與欄位 mapping。"""
        try:
            items = list_global_template_versions(
                db, template_id=template_id, include_usage=manages
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        return {"items": items}

    @router.get(
        "/{template_id}/versions/{version_id}/docx",
        dependencies=read,
    )
    def download_version(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        storage: Annotated[Storage, Depends(storage_dependency)],
    ) -> StreamingResponse:
        """讀取版本化 DOCX，供管理者比對匯入成果。"""
        lease_id: UUID | None = None
        try:
            lease_id = acquire_template_lease(
                db, version_id, template_id=template_id
            )
            content = read_global_template_docx(
                db,
                storage,
                template_id=template_id,
                version_id=version_id,
                commit_before_storage=True,
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        finally:
            if lease_id is not None:
                release_template_lease(db, lease_id)
        return StreamingResponse(
            iter([content]),
            media_type=_DOCX_MEDIA_TYPE,
        )

    @router.get(
        "/{template_id}/versions/{version_id}/preview",
        dependencies=read,
    )
    def preview_version(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        storage: Annotated[Storage, Depends(storage_dependency)],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
    ) -> StreamingResponse:
        """用固定示範資料走正式產製程式試印，不載入任何正式報告。"""
        try:
            lease_id = acquire_template_lease(
                db, version_id, template_id=template_id
            )
            try:
                content = read_global_template_docx(
                    db,
                    storage,
                    template_id=template_id,
                    version_id=version_id,
                    commit_before_storage=True,
                )
            finally:
                release_template_lease(db, lease_id)
            template = db.get(ReportTemplate, template_id)
            builtin = bool(template and template.is_builtin)
            # Storage／轉檔不持有資料庫交易，樣板身分由資料列授權。
            db.commit()
            with generation_slot(actor_id):
                docx = render_template_preview(
                    content, builtin_template=builtin
                )
                pdf = convert_docx_to_pdf(docx, preview=True)
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        except GenerationBusyError as exc:
            raise APIError(
                ErrorCode.REPORT_GENERATION_BUSY,
                429,
                details={"scope": exc.scope},
                headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
            ) from exc
        except PdfConversionError as exc:
            raise APIError(
                ErrorCode.REQUEST_VALIDATION_FAILED,
                503,
                details={"code": "PREVIEW_UNAVAILABLE"},
            ) from exc
        return StreamingResponse(iter([pdf]), media_type="application/pdf")

    @router.post(":check", dependencies=write)
    def check(
        file: Annotated[UploadFile, File()],
    ) -> dict:
        """檢查尚未存入系統的 DOCX，回 mapping 與來源位置。"""
        try:
            return check_template(file.file.read(MAX_TEMPLATE_BYTES + 1))
        except (
            ReportTemplateError,
            TemplatePackageError,
            TemplateSyntaxError,
        ) as exc:
            raise _api_error(exc) from exc

    @router.post("", status_code=201, dependencies=write)
    def import_template(
        name: Annotated[str, Form(max_length=200)],
        file: Annotated[UploadFile, File()],
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        storage: Annotated[Storage, Depends(storage_dependency)],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
        template_id: Annotated[UUID | None, Form()] = None,
        description: Annotated[str, Form(max_length=2000)] = "",
        change_note: Annotated[str, Form(max_length=MAX_CHANGE_NOTE)] = "",
        upload_request_id: Annotated[UUID | None, Form()] = None,
    ) -> dict:
        """驗證 DOCX 後建立新樣板或追加不可變版本。"""
        try:
            template, version = create_template_version(
                db,
                storage,
                name=name,
                content=file.file,
                template_id=template_id,
                description=description,
                change_note=change_note.strip(),
                upload_request_id=upload_request_id,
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

    class TemplateUpdate(BaseModel):
        """允許編輯樣板名稱與說明。"""

        name: StrictStr = Field(min_length=1, max_length=200)
        description: StrictStr = Field(max_length=2000)
        expected_revision: StrictInt = Field(ge=1)

    @router.patch("/{template_id}", dependencies=write)
    def update_template(
        template_id: UUID,
        body: TemplateUpdate,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
    ) -> dict:
        """編輯全域樣板名稱與說明，不改已建立報告快照。"""
        try:
            row = update_global_template(
                db,
                template_id=template_id,
                name=body.name,
                description=body.description,
                expected_revision=body.expected_revision,
                actor_id=actor_id,
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc
        return {
            "id": row.id,
            "name": row.name,
            "description": row.description,
            "metadata_revision": row.metadata_revision,
            "is_builtin": row.is_builtin,
            "active_version_id": row.active_version_id,
        }

    @router.get(
        "/{template_id}/versions/{version_id}/removal-impact",
        dependencies=write,
    )
    def get_removal_impact(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
    ) -> dict:
        """回傳移除影響數量供確認畫面呈現。"""
        try:
            return removal_impact(
                db, template_id=template_id, version_id=version_id
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc

    @router.delete(
        "/{template_id}/versions/{version_id}",
        status_code=200,
        dependencies=write,
    )
    def delete_version(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
        storage: Annotated[Storage, Depends(storage_dependency)],
        actor_id: Annotated[UUID, Depends(actor_id_dependency)],
        confirmation: VersionDeleteConfirmation | None = _OPTIONAL_DELETE_BODY,
    ) -> dict:
        """移除非啟用版本並保留版次 tombstone。"""
        try:
            return remove_template_version(
                db,
                storage,
                template_id=template_id,
                version_id=version_id,
                actor_id=actor_id,
                expected_pending_report_count=(
                    confirmation.expected_pending_report_count
                    if confirmation is not None
                    else None
                ),
                expected_replacement_version=(
                    confirmation.expected_replacement_version
                    if confirmation is not None
                    else None
                ),
                expected_replacement_version_provided=confirmation is not None,
            )
        except ReportTemplateError as exc:
            raise _api_error(exc) from exc

    @router.post(
        "/{template_id}/versions/{version_id}:activate",
        dependencies=write,
    )
    def activate(
        template_id: UUID,
        version_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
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


def create_report_template_candidate_router(
    *, db_dependency: Callable[..., Any]
) -> APIRouter:
    """專案工程師只讀取可供新報告選用的啟用樣板中繼資料。"""
    router = APIRouter(tags=["report-templates"])

    @router.get(
        "/projects/{project_id}/report-templates",
        dependencies=[Depends(require_project_permission("report.generate"))],
    )
    def list_candidates(
        project_id: UUID,
        db: Annotated[Session, Depends(db_dependency, scope="function")],
    ) -> dict:
        """列出每一份啟用中的樣板；`is_default` 是沒有另選時會用的那份。"""
        default = default_builtin_version(db)
        rows = db.execute(
            select(ReportTemplate, ReportTemplateVersion)
            .join(
                ReportTemplateVersion,
                ReportTemplateVersion.id == ReportTemplate.active_version_id,
            )
            .where(
                or_(
                    ReportTemplate.project_id.is_(None),
                    ReportTemplate.project_id == project_id,
                ),
                ReportTemplateVersion.removed_at.is_(None),
            )
            .order_by(ReportTemplate.name, ReportTemplate.id)
        )
        items = [
            {
                "id": template.id,
                "name": template.name,
                "description": template.description,
                "is_builtin": template.is_builtin,
                "is_default": default is not None and version.id == default.id,
                "active_version_id": version.id,
                "version": version.version,
            }
            for template, version in rows
        ]
        # 預設的排最前面，其餘維持名稱順序。
        return {"items": sorted(items, key=lambda i: not i["is_default"])}

    return router
