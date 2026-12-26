"""查驗單在授權後、取鎖前消失時，以正式 HTTP 錯誤取代索引例外。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from app.models import InspectionResult, InspectionTask
from app.services import lock_rows as locks
from app.services import result_deficiency_core
from tests.api.test_completion_validation import _complete
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _put, _result_world


@pytest.mark.parametrize(
    "operation", ["start", "complete", "result", "follow_up", "correction"]
)
def test_task_missing_after_authorization_returns_not_found(
    db_session, make_client, monkeypatch, tmp_path, operation
):
    """SHT-AC49：五個取鎖入口都處理空集合，拒絕且不留下額外結果。"""
    world = _result_world(db_session, make_client)
    if operation in {"follow_up", "correction"}:
        _completed_defects(world, db_session, monkeypatch, tmp_path)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    if operation == "start":
        task.status = "PENDING"
        task.started_by = task.started_at = None
        db_session.commit()
    before_status = task.status
    before_count = db_session.scalar(select(func.count(InspectionResult.id)))
    calls = []
    original = locks.lock_rows

    def missing(session, model, ids, **kwargs):
        if model is InspectionTask:
            calls.append(list(ids))
            return []
        return original(session, model, ids, **kwargs)

    monkeypatch.setattr(locks, "lock_rows", missing)
    monkeypatch.setattr(result_deficiency_core, "lock_rows", missing)
    path = f"/api/v1/inspection-tasks/{world['task_id']}"
    if operation == "result":
        response = _put(world, {"outcome": "PASS"})
    elif operation == "complete":
        response = _complete(world)
    elif operation == "start":
        response = world["field"].post(path + ":start")
    elif operation == "follow_up":
        response = world["field"].post(
            _url(world, world["points"][0].source_point_id),
            json={"state": "IMPROVING", "note": "DEMO"},
            headers={"Idempotency-Key": str(uuid4())},
        )
    else:
        response = world["field"].patch(
            f"{path}/results/{world['points'][0].source_point_id}",
            json={
                "expected_revision": 1,
                "comment": "DEMO 更正",
                "reason": "DEMO 原因",
            },
        )
    assert calls == [[UUID(world["task_id"])]]
    assert response.status_code == 404, response.text
    assert response.json()["error"]["code"] == "resource.not_found"
    db_session.expire_all()
    assert db_session.get(InspectionTask, task.id).status == before_status
    assert (
        db_session.scalar(select(func.count(InspectionResult.id)))
        == before_count
    )
