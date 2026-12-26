"""完成與改善登記的暫時性資料庫錯誤，不得留下半套資料或回 500。"""

import sqlite3
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError

from app.api.v1 import inspection_planning_tasks, result_deficiency_core
from app.models import (
    AuditLog,
    DeficiencyFollowUp,
    InspectionTask,
    ResultDeficiency,
)
from app.services import completion_validation
from app.services import result_deficiency_core as follow_service
from tests.api.test_completion_validation import _complete, _ready
from tests.api.test_result_follow_ups import _completed_defects, _url
from tests.api.test_results_write import _result_world


class TransientPostgresError(Exception):
    """保留真實 driver 的 sqlstate 介面以注入可重試資料庫錯誤。"""

    def __init__(self, sqlstate):
        self.sqlstate = sqlstate
        super().__init__("DEMO transient database conflict")


@pytest.mark.parametrize("operation", ["complete", "follow_up"])
@pytest.mark.parametrize("kind", ["sqlite_busy", "40P01", "40001"])
@pytest.mark.parametrize("failures", [2, 3])
def test_retry_rolls_back_partial_writes_and_reauthorizes(
    db_session, make_client, monkeypatch, tmp_path, operation, kind, failures
):
    """前兩次衝突可成功，第三次仍衝突回 503；所有失敗寫入必須回滾。"""
    world = _result_world(db_session, make_client)
    if operation == "complete":
        _ready(world, monkeypatch, tmp_path, defect=True)
        route_module = inspection_planning_tasks
        service_module = completion_validation
        function_name = "complete_inspection_task"
    else:
        _completed_defects(world, db_session, monkeypatch, tmp_path)
        route_module = result_deficiency_core
        service_module = follow_service
        function_name = "register_follow_up"
    before = {
        model: db_session.scalar(select(func.count(model.id)))
        for model in (AuditLog, ResultDeficiency, DeficiencyFollowUp)
    }
    calls, authorizations = [], []
    original = getattr(route_module, function_name)
    authorize = service_module.authorize_results

    def reauthorize(*args, **kwargs):
        authorizations.append(True)
        return authorize(*args, **kwargs)

    def fail_after_write(*args, **kwargs):
        calls.append(True)
        result = original(*args, **kwargs)
        if len(calls) <= failures:
            cause = (
                sqlite3.OperationalError("database is locked")
                if kind == "sqlite_busy"
                else TransientPostgresError(kind)
            )
            raise OperationalError("DEMO write", {}, cause)
        return result

    monkeypatch.setattr(service_module, "authorize_results", reauthorize)
    monkeypatch.setattr(route_module, function_name, fail_after_write)
    if operation == "complete":
        response = _complete(world)
    else:
        response = world["field"].post(
            _url(world, world["points"][0].source_point_id),
            json={"state": "IMPROVING", "note": "DEMO 改善中"},
            headers={"Idempotency-Key": str(uuid4())},
        )
    assert len(calls) == len(authorizations) == 3
    exhausted = failures == 3
    assert response.status_code == (
        503 if exhausted else 200 if operation == "complete" else 201
    ), response.text
    if exhausted:
        assert response.json()["error"]["code"] == "server.busy"
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == (
        "IN_PROGRESS" if exhausted and operation == "complete" else "COMPLETED"
    )
    if exhausted:
        assert {
            model: db_session.scalar(select(func.count(model.id)))
            for model in before
        } == before
    elif operation == "complete":
        assert db_session.scalar(select(func.count(ResultDeficiency.id))) == 1
        assert (
            db_session.scalar(select(func.count(DeficiencyFollowUp.id))) == 0
        )
    else:
        assert (
            db_session.scalar(select(func.count(DeficiencyFollowUp.id))) == 1
        )
