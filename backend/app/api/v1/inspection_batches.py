"""專案批次標籤與系統選單；權限沿用查驗單及檢查表（SHT-R05、R06）。"""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field, field_validator

from app.api.v1.inspection_sheets_open import (
    Db,
    StrictBody,
    call_operation,
    project_scope,
)
from app.auth.access import require_project_permission
from app.services import inspection_sheets_open as service

router = APIRouter(
    tags=["inspection-batches"],
    dependencies=[Depends(project_scope, scope="function")],
)


class BatchBody(StrictBody):
    """批次只有名稱，不帶狀態或日期。"""

    name: str = Field(min_length=1, max_length=64)

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value):
        """名稱限制在 trim 後計算（SHT-R06）。"""
        return value.strip() if isinstance(value, str) else value


@router.get(
    "/projects/{project_id}/inspection-batches",
    dependencies=[
        Depends(
            require_project_permission("inspection_task.read"),
            scope="function",
        )
    ],
)
def batches(project_id: UUID, db: Db):
    """列出批次及角色可見的使用張數。"""
    return {"items": call_operation(db, service.list_batches, project_id)}


@router.post(
    "/projects/{project_id}/inspection-batches",
    status_code=201,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.manage"),
            scope="function",
        )
    ],
)
def create_batch(project_id: UUID, body: BatchBody, db: Db):
    """建立專案內名稱不重複的標籤。"""
    return call_operation(db, service.save_batch, project_id, body.name)


@router.patch(
    "/projects/{project_id}/inspection-batches/{batch_id}",
    dependencies=[
        Depends(
            require_project_permission(
                "inspection_task.manage", uuid_path_params=("batch_id",)
            ),
            scope="function",
        )
    ],
)
def rename_batch(project_id: UUID, batch_id: UUID, body: BatchBody, db: Db):
    """改名後所有引用都讀取同一標籤的新名稱。"""
    return call_operation(
        db, service.save_batch, project_id, body.name, batch_id=batch_id
    )


@router.delete(
    "/projects/{project_id}/inspection-batches/{batch_id}",
    status_code=204,
    dependencies=[
        Depends(
            require_project_permission(
                "inspection_task.manage", uuid_path_params=("batch_id",)
            ),
            scope="function",
        )
    ],
)
def remove_batch(project_id: UUID, batch_id: UUID, db: Db):
    """只有完全沒有單引用的批次可以刪除。"""
    call_operation(db, service.delete_batch, project_id, batch_id)


@router.get(
    "/projects/{project_id}/inspection-systems",
    dependencies=[
        Depends(
            require_project_permission("project_inspection_item.read"),
            scope="function",
        )
    ],
)
def systems(project_id: UUID, db: Db):
    """範本庫與專案使用過的系統合併、同名去重。"""
    return {"items": call_operation(db, service.list_systems, project_id)}
