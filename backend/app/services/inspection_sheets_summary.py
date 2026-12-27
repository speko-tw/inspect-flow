"""批次派出回應；以當前單及需求快照回傳完整 Sheet。"""

from sqlalchemy.orm import Session

from app.models import (
    InspectionTask,
)


def dispatched_sheet(session: Session, task: InspectionTask) -> dict:
    """批次派出回應的一張單；與清單、單頁共用同一個序列化。"""
    from app.services.sheet_scope import viewer_for_project
    from app.services.sheet_serialize import sheets_out

    return sheets_out(
        session, [task], viewer_for_project(session, task.project_id)
    )[0]
