"""專案查核項目寫入 API：建立、修改、刪除、停用與啟用。"""

from __future__ import annotations

import re
from typing import Literal
from uuid import UUID

from fastapi import Depends
from pydantic import (
    Field,
    StrictBool,
    field_validator,
    model_validator,
)
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.limits import (
    LONG_TEXT_MAX,
    MEASUREMENT_FIELDS_MAX,
    POINTS_MAX,
    TITLE_MAX,
)
from app.api.v1.inspection_planning_common import (
    StrictBody,
    _call,
    _db_dependency,
    router,
)
from app.api.v1.template_library import (
    MeasurementFieldBody,
    NumericStandardBody,
    PointBody,
)
from app.auth.access import (
    require_project_permission,
)
from app.auth.dependencies import get_request_effective_access_cache
from app.services.planning_common import _require_permission
from app.services.project_inspection_items import (
    create_project_inspection_item,
    delete_project_inspection_item,
    set_project_inspection_item_active,
)
from app.services.project_inspection_items_edit import (
    edit_project_inspection_item,
    preview_checklist_apply,
)
from app.services.project_lifecycle import require_project_writable


class ProjectNumericStandardBody(NumericStandardBody):
    """以 client_id 綁定同項次實測欄位，讓新欄位尚無 id 時也可建立對應。"""

    measurement_field_client_id: UUID


class ProjectMeasurementFieldBody(MeasurementFieldBody):
    """保留欄位身分，供 IP-R13 判別新增與更正。"""

    id: UUID | None = None
    client_id: UUID
    field_type: Literal["text", "number", "datetime"]
    required: StrictBool = True
    time_role: Literal["START", "END"] | None = None

    @model_validator(mode="after")
    def datetime_shape(self):
        """SHT-R09：日期時間不得帶單位，起訖只屬於日期時間欄。"""
        if self.field_type == "datetime":
            if self.unit is not None:
                raise ValueError("datetime fields cannot have units")
        elif self.time_role is not None:
            raise ValueError("time_role requires datetime")
        return self

    @property
    def value_format(self) -> str:
        """API 日期時間型別對應保留域的儲存格式，不另開 wire 欄位。"""
        return "DATETIME" if self.field_type == "datetime" else "PLAIN"


class ProjectPointBody(PointBody):
    """保留項次身分，供 SHT-R48 逐張比對項目結構。"""

    id: UUID | None = None
    numeric_standard: ProjectNumericStandardBody | None = None
    measurement_fields: list[ProjectMeasurementFieldBody] = Field(
        default_factory=list, max_length=MEASUREMENT_FIELDS_MAX
    )


class ProjectCreateMeasurementFieldBody(ProjectMeasurementFieldBody):
    """IP-R34：新項目尚無欄位身分，id 只能省略或為 null。"""

    id: None = None


class ProjectCreatePointBody(ProjectPointBody):
    """IP-R34：新項目尚無項次身分；非空 id 由請求模型回欄位錯誤。"""

    id: None = None
    measurement_fields: list[ProjectCreateMeasurementFieldBody] = Field(
        default_factory=list, max_length=MEASUREMENT_FIELDS_MAX
    )


class ChecklistSystemBody(StrictBody):
    """SHT-R08：預設系統與開單使用相同的名稱、代碼長度。"""

    name: str = Field(min_length=1, max_length=64)
    code: str | None = Field(default=None, max_length=16)

    @field_validator("name", "code")
    @classmethod
    def nonblank(cls, value: str | None) -> str | None:
        """預設值須可直接帶入開單，不能儲存空白名稱或代碼。"""
        if value is not None and not value.strip():
            raise ValueError("system must not be blank")
        return value.strip() if value is not None else None

    @field_validator("code")
    @classmethod
    def code_shape(cls, code: str | None) -> str | None:
        """SHT-R05：系統代碼沿用開單的英數、底線與連字號格式。"""
        if code is not None and not re.fullmatch(r"[A-Za-z0-9_-]{1,16}", code):
            raise ValueError("invalid system code")
        return code


class ProjectItemPatchBody(StrictBody):
    """承載完整結構及 SHT-R48 的套用與重新查核選擇。"""

    title: str | None = Field(default=None, min_length=1, max_length=TITLE_MAX)
    instruction: str | None = Field(default=None, max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectPointBody] | None = Field(
        default=None, min_length=1, max_length=POINTS_MAX
    )
    reinspect: StrictBool | None = None
    apply_to_open_sheets: StrictBool | None = None
    preview_token: str | None = None
    content_version: str
    inspection_type: Literal["INTAKE", "BUILD", "TEST"] | None = None
    default_system: ChecklistSystemBody | None = None


class ProjectItemCreateBody(StrictBody):
    """IP-R34：只收自建內容，來源、配號、修訂與重查選擇不由用戶端指定。"""

    title: str = Field(min_length=1, max_length=TITLE_MAX)
    instruction: str = Field(max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectCreatePointBody] = Field(
        min_length=1, max_length=POINTS_MAX
    )

    inspection_type: Literal["INTAKE", "BUILD", "TEST"] | None = None
    default_system: ChecklistSystemBody | None = None

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, title: str) -> str:
        """空白名稱須回 title 欄位錯誤，不能儲存看似空白的項目。"""
        if not title.strip():
            raise ValueError("title cannot be blank")
        return title.strip()


@router.post(
    "/projects/{project_id}/inspection-items",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit", param_name="project_id"
            ),
            scope="function",
        )
    ],
)
def create_project_item(
    project_id: UUID,
    body: ProjectItemCreateBody,
    db: Session = _db_dependency,
):
    """IP-R34：不要求範本權限，直接建立專案自有查核項目。"""
    return _checklist_call(
        create_project_inspection_item, db, project_id=project_id, body=body
    )


@router.patch(
    "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def patch_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: ProjectItemPatchBody,
    db: Session = _db_dependency,
):
    """依 SHT-R48 修改檢查表；套用選擇與交易由服務層處理。"""
    return _checklist_call(
        edit_project_inspection_item,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        body=body,
    )


@router.delete(
    "/projects/{project_id}/inspection-items/{project_inspection_item_id}",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def delete_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> None:
    """#435：刪除沒有任務明細引用的專案查核項目。"""
    _checklist_call(
        delete_project_inspection_item,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
    )


@router.post(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}:deactivate",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def deactivate_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> dict:
    """依 IP-R23 停用項目，保留既有任務與查核紀錄。"""
    return _checklist_call(
        set_project_inspection_item_active,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        active=False,
    )


@router.post(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}:activate",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def activate_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    db: Session = _db_dependency,
) -> dict:
    """依 IP-R23 恢復項目，重新開放選用與編輯。"""
    return _checklist_call(
        set_project_inspection_item_active,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        active=True,
    )


@router.post(
    "/projects/{project_id}/inspection-items/"
    "{project_inspection_item_id}:preview-change",
    dependencies=[
        Depends(
            require_project_permission(
                "project_inspection_item.edit",
                param_name="project_id",
                uuid_path_params=("project_inspection_item_id",),
            ),
            scope="function",
        )
    ],
)
def preview_project_item(
    project_id: UUID,
    project_inspection_item_id: UUID,
    body: ProjectItemPatchBody,
    db: Session = _db_dependency,
) -> dict:
    """SHT-R48：以每張單現有快照預覽，不更新來源或消耗識別字。"""
    return _checklist_call(
        preview_checklist_apply,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        body=body,
    )


def _checklist_call(function, db: Session, **kwargs):
    """SHT-R50：死結與忙碌整筆回滾，重新守門及授權後最多重試兩次。"""
    for attempt in range(3):
        try:
            if db.get_bind().dialect.name == "postgresql":
                db.execute(text("SET LOCAL lock_timeout = '10s'"))
            _call(
                _require_permission,
                db,
                project_id=kwargs["project_id"],
                permission="project_inspection_item.edit",
            )
            require_project_writable(db, kwargs["project_id"])
            return _call(function, db, **kwargs)
        except OperationalError as exc:
            state = getattr(exc.orig, "sqlstate", None)
            retryable = state in {"40001", "40P01", "55P03", "57014"} or (
                "database is locked" in str(exc.orig)
            )
            if not retryable:
                raise
            db.rollback()
            cache = get_request_effective_access_cache()
            if cache is not None:
                cache.clear()
            if attempt == 2:
                raise APIError(ErrorCode.SERVER_BUSY, 503) from exc
    raise AssertionError("unreachable")
