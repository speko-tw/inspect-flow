"""T8 承接T6非法來源的真HTTP拒絕與整批回滾。"""

import json
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    IdempotencyRequest,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from tests.api.test_inspection_sheets_open import _base
from tests.api.test_inspection_sheets_open import world as world
from tests.api.test_sheets_open_core import _request


@pytest.mark.parametrize("kind", ["empty", "foreign"])
def test_invalid_checklist_is_atomic_and_records_core_error_contract(
    world, db_session, record_property, kind
):
    """AC28：零點或外來檢查表拒絕全批；記錄核心錯誤供T6交接。"""
    actor = world["admin_user"].id
    project = world["project"].id
    audit = {"created_by": actor, "updated_by": actor}
    if kind == "foreign":
        foreign = Project(
            project_code="DEMO-FOREIGN-CHECKLIST",
            name="DEMO foreign",
            client_name="示範公司",
            site_location="DEMO",
            **audit,
        )
        db_session.add(foreign)
        db_session.flush()
        project = foreign.id
    checklist = ProjectInspectionItem(
        project_id=project,
        sequence=9,
        title="DEMO checklist",
        instruction="DEMO",
        source_template_name="DEMO",
        applied_at=utc_now(),
        **audit,
    )
    db_session.add(checklist)
    db_session.commit()
    models = [
        InspectionTask,
        IdempotencyRequest,
        TaskInspectionItem,
        TaskRequirementSnapshot,
        AuditLog,
    ]
    before = [
        db_session.scalar(select(func.count()).select_from(model))
        for model in models
    ]
    body = _request(world)
    body["rows"].append({**body["rows"][0], "checklist_id": str(checklist.id)})
    response = world["admin"].post(
        _base(world) + "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == (
        "inspection_task.item_without_points"
        if kind == "empty"
        else "inspection_task.invalid_project_item"
    )
    record_property("core_validation_response", json.dumps(response.json()))
    assert response.json()["error"].get("fields") == [
        {
            "path": "/rows/1/checklist_id",
            "code": response.json()["error"]["code"],
        }
    ]
    db_session.expire_all()
    assert [
        db_session.scalar(select(func.count()).select_from(model))
        for model in models
    ] == before
