"""專案批次標籤與系統選單；權限沿用查驗單及檢查表（SHT-R05、R06）。"""

from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.v1.inspection_sheets_open import (
    Db,
    call_operation,
    project_scope,
)
from app.auth.access import require_project_permission
from app.schemas.inspection_sheet import (
    BatchItem,
    BatchList,
    BatchWrite,
    SystemList,
)
from app.services import inspection_sheets_open as service

router = APIRouter(
    tags=["inspection-batches"],
    dependencies=[Depends(project_scope, scope="function")],
)


@router.get(
    "/projects/{project_id}/inspection-batches",
    response_model=BatchList,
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
    response_model=BatchItem,
    dependencies=[
        Depends(
            require_project_permission("inspection_task.manage"),
            scope="function",
        )
    ],
)
def create_batch(project_id: UUID, body: BatchWrite, db: Db):
    """建立專案內名稱不重複的標籤。"""
    return call_operation(db, service.save_batch, project_id, body.name)


@router.patch(
    "/projects/{project_id}/inspection-batches/{batch_id}",
    response_model=BatchItem,
    dependencies=[
        Depends(
            require_project_permission(
                "inspection_task.manage", uuid_path_params=("batch_id",)
            ),
            scope="function",
        )
    ],
)
def rename_batch(project_id: UUID, batch_id: UUID, body: BatchWrite, db: Db):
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
    response_model=SystemList,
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
