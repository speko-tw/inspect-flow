"""T8 整筆重試、重新授權與缺失歷史的原子性。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError

from app.api.errors import APIError
from app.api.v1.inspection_sheets_open import call_operation
from app.models import (
    AuditLog,
    InspectionBatch,
    InspectionResult,
    ResultDeficiency,
    TaskInspectionItem,
)
from app.services import inspection_sheets_open as service
from tests.db.test_inspection_sheets_open import _ids, _open
from tests.db.test_sheets_open_core import setup_open as setup_open
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session


@pytest.mark.parametrize("state", ["40001", "40P01", "sqlite_busy"])
@pytest.mark.parametrize("exhausted", [True, False])
def test_retry_rolls_back_real_writes_and_reauthorizes(
    session,
    operator,
    setup_open,
    monkeypatch,
    state,
    exhausted,
):
    """R50：每次busy／死結重跑守門與授權，耗盡503且沒有局部批次。"""
    project = setup_open[0]
    calls = []
    guard = service.require_project_writable
    authorize = service._require_permission

    def guarded(db, identity):
        calls.append("guard")
        return guard(db, identity)

    def authorized(db, identity, code):
        calls.append("authorize:" + code)
        return authorize(db, identity, code)

    monkeypatch.setattr(service, "require_project_writable", guarded)
    monkeypatch.setattr(service, "_require_permission", authorized)
    attempts = []

    class ConflictError(Exception):
        sqlstate = None if state == "sqlite_busy" else state

    def operation(db):
        result = service.save_batch(db, project, "DEMO retry")
        attempts.append(result["id"])
        if exhausted or len(attempts) < 3:
            raise OperationalError(
                "DEMO transaction conflict",
                {},
                ConflictError(
                    "database is locked"
                    if state == "sqlite_busy"
                    else "DEMO conflict"
                ),
            )
        return result

    if exhausted:
        with pytest.raises(APIError) as raised:
            call_operation(session, operation)
        assert raised.value.status_code == 503
        assert raised.value.code == "server.busy"
    else:
        assert call_operation(session, operation)["name"] == "DEMO retry"
        session.commit()
    assert len(attempts) == 3
    assert (
        calls
        == [
            "guard",
            "authorize:inspection_task.manage",
            "authorize:inspection_task.read",
        ]
        * 3
    )
    assert session.scalar(
        select(func.count()).select_from(InspectionBatch)
    ) == (0 if exhausted else 1)
    assert session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.event_type == "inspection_batch.created")
    ) == (0 if exhausted else 1)


def test_deficiency_and_its_result_block_undo(session, operator, setup_open):
    """R41：真實缺失與其結果存在時，整批復原保留所有單及紀錄。"""
    opened = _open(session, setup_open)
    task = _ids(opened)[0]
    item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task)
    )
    audit = {"created_by": operator.id, "updated_by": operator.id}
    result = InspectionResult(
        project_id=setup_open[0],
        task_id=task,
        task_inspection_item_id=item.id,
        source_point_id=uuid4(),
        snapshot_revision=1,
        outcome="FAIL",
        comment="DEMO failure",
        severity="MINOR",
        filled_by_snapshot={},
        judged_by_snapshot={},
        **audit,
    )
    session.add(result)
    session.flush()
    session.add(
        ResultDeficiency(
            project_id=setup_open[0],
            task_id=task,
            result_id=result.id,
            source_point_id=result.source_point_id,
            seq=1,
            description="DEMO deficiency",
            severity="MINOR",
            origin="AUTO",
            created_by_snapshot={},
            **audit,
        )
    )
    session.commit()
    with pytest.raises(service.SheetOpenError) as raised:
        service.undo_creation_group(
            session, setup_open[0], UUID(opened["creation_group_id"])
        )
    assert raised.value.details == {
        "blocked": [{"task_id": str(task), "reason": "HAS_RECORD"}]
    }
