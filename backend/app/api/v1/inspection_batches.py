"""專案批次的讀取、改名與刪除（SHT-R06）。"""

from uuid import UUID

from fastapi import Depends
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.v1.inspection_planning_common import (
    StrictBody,
    _db_dependency,
    _project_exists,
    router,
)
from app.api.v1.project_zones import _write
from app.auth.access import require_project_permission
from app.models import InspectionBatch, InspectionTask
from app.services.access_summary import has_project_office_access
from app.services.inspection_batches import (
    create_inspection_batch,
    delete_inspection_batch,
    rename_inspection_batch,
)
from app.services.operator import get_current_operator


class BatchName(StrictBody):
    """批次名稱上限 64 字，不接受狀態或日期。"""

    name: str = Field(min_length=1, max_length=64)


def _response(batch: InspectionBatch, count: int = 0):
    return {"id": batch.id, "name": batch.name, "sheet_count": count}


def _counts(db: Session, project_id: UUID) -> dict[UUID, int]:
    statement = select(InspectionTask.batch_id, func.count()).where(
        InspectionTask.project_id == project_id
    )
    if not has_project_office_access(
        db, user_id=get_current_operator(db).id, project_id=project_id
    ):
        statement = statement.where(InspectionTask.status != "DRAFT")
    return {
        identity: count
        for identity, count in db.execute(
            statement.group_by(InspectionTask.batch_id)
        )
        if identity is not None
    }


def _find(db: Session, project_id: UUID, batch_id: UUID) -> InspectionBatch:
    batch = db.scalar(
        select(InspectionBatch).where(
            InspectionBatch.project_id == project_id,
            InspectionBatch.id == batch_id,
        )
    )
    if batch is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return batch


@router.get(
    "/projects/{project_id}/inspection-batches",
    dependencies=[
        Depends(
            require_project_permission("inspection_task.read"),
            scope="function",
        )
    ],
)
def batches(project_id: UUID, db: Session = _db_dependency):
    """以固定查詢數列出批次，低角色的張數不含草稿。"""
    _project_exists(db, project_id)
    counts = _counts(db, project_id)
    return {
        "items": [
            _response(batch, counts.get(batch.id, 0))
            for batch in db.scalars(
                select(InspectionBatch)
                .where(InspectionBatch.project_id == project_id)
                .order_by(InspectionBatch.name, InspectionBatch.id)
            )
        ]
    }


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
def add_batch(
    project_id: UUID,
    body: BatchName,
    db: Session = _db_dependency,
):
    """建立專案內唯一名稱的批次。"""
    return _response(
        _write(
            create_inspection_batch, db, project_id=project_id, name=body.name
        )
    )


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
def patch_batch(
    project_id: UUID,
    batch_id: UUID,
    body: BatchName,
    db: Session = _db_dependency,
):
    """只允許批次改名，不新增日期或封存狀態。"""
    batch = _write(
        rename_inspection_batch,
        db,
        _find(db, project_id, batch_id),
        name=body.name,
    )
    return _response(batch, _counts(db, project_id).get(batch.id, 0))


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
def remove_batch(
    project_id: UUID,
    batch_id: UUID,
    db: Session = _db_dependency,
):
    """僅刪除未被單使用的批次。"""
    _write(delete_inspection_batch, db, _find(db, project_id, batch_id))
