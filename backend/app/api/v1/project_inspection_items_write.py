"""專案查核項目寫入 API：建立、修改、刪除、停用與啟用。"""

from __future__ import annotations

from uuid import UUID

from fastapi import Depends
from pydantic import (
    Field,
    field_validator,
)
from sqlalchemy.orm import Session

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
from app.services.project_inspection_items import (
    create_project_inspection_item,
    delete_project_inspection_item,
    set_project_inspection_item_active,
)
from app.services.project_inspection_items_edit import (
    edit_project_inspection_item,
)


class ProjectNumericStandardBody(NumericStandardBody):
    """以 client_id 綁定同項次實測欄位，讓新欄位尚無 id 時也可建立對應。"""

    measurement_field_client_id: UUID


class ProjectMeasurementFieldBody(MeasurementFieldBody):
    """保留欄位身分，供 IP-R13 判別新增與更正。"""

    id: UUID | None = None
    client_id: UUID


class ProjectPointBody(PointBody):
    """保留項次身分，供 IP-R13 限制不重查時的結構變動。"""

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


class ProjectItemPatchBody(StrictBody):
    """承載完整結構及 KD-55 的重新查核選擇。"""

    title: str | None = Field(default=None, min_length=1, max_length=TITLE_MAX)
    instruction: str | None = Field(default=None, max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectPointBody] | None = Field(
        default=None, max_length=POINTS_MAX
    )
    reinspect: bool | None = None


class ProjectItemCreateBody(StrictBody):
    """IP-R34：只收自建內容，來源、配號、修訂與重查選擇不由用戶端指定。"""

    title: str = Field(min_length=1, max_length=TITLE_MAX)
    instruction: str = Field(default="", max_length=LONG_TEXT_MAX)
    inspection_points: list[ProjectCreatePointBody] = Field(
        default_factory=list, max_length=POINTS_MAX
    )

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
    return _call(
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
    """依 KD-55 修改專案項目；實際讀寫由服務層處理。"""
    return _call(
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
    _call(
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
    return _call(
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
    return _call(
        set_project_inspection_item_active,
        db,
        project_id=project_id,
        project_inspection_item_id=project_inspection_item_id,
        active=True,
    )
