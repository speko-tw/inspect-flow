"""SHT-AC20、AC59：正式 HTTP 開單與冪等錯誤契約。"""

from uuid import uuid4

import pytest

from app.api.errors import ErrorCode
from tests.api.test_inspection_planning_api import _planning_world


def _request(world):
    return {
        "mode": "DRAFT",
        "rows": [
            {
                "name": "DEMO sheet",
                "inspection_type": "TEST",
                "system": {"name": "DEMO"},
                "checklist_id": str(world["item"].id),
                "locations": [{"zone_id": None}],
            }
        ],
    }


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("received_qty", 1),
        ("received_qty", 1.5),
        ("received_qty", "1e2"),
        ("due_date", 20261226),
        ("due_date", "20261226"),
        ("arrival_date", "2026-W52-6"),
    ],
)
def test_open_rejects_non_wire_quantity_and_dates(
    db_session, make_client, field, value
):
    """SHT-R07/R19：HTTP 數量與日期遵守共用契約，不隱式轉型。"""
    from sqlalchemy import func, select

    from app.models import IdempotencyRequest, InspectionTask

    world = _planning_world(db_session, make_client)
    body = _request(world)
    row = body["rows"][0]
    row["inspection_type"] = "INTAKE"
    if field == "received_qty":
        row["locations"][0][field] = value
        row["received_qty_unit"] = "組"
    else:
        row[field] = value
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert db_session.scalar(select(func.count(InspectionTask.id))) == 0
    assert db_session.scalar(select(func.count(IdempotencyRequest.id))) == 0


def test_open_accepts_wire_quantity_and_dates(db_session, make_client):
    """標準格式可經正式入口寫入，避免僅以拒絕案例證明驗證有效。"""
    world = _planning_world(db_session, make_client)
    body = _request(world)
    body["rows"][0].update(
        inspection_type="INTAKE",
        locations=[{"zone_id": None, "received_qty": "1.125"}],
        received_qty_unit="組",
        arrival_date="2026-12-25",
        due_date="2026-12-26",
    )
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    sheet = response.json()["items"][0]["sheet"]
    assert sheet["due_date"] == "2026-12-26"
    assert sheet["intake"]["arrival_date"] == "2026-12-25"
    assert sheet["intake"]["received_qty"] == "1.125"


@pytest.mark.parametrize("level", ["row", "location", "system"])
@pytest.mark.parametrize(
    "field", ["status", "plan_id", "row_version", "completed_by"]
)
def test_open_rejects_unknown_nested_fields_without_creating_sheets(
    db_session, make_client, level, field
):
    """SHT-R20：各層白名單都拒絕額外欄位，失敗不得留單或冪等列。"""
    from sqlalchemy import func, select

    from app.models import IdempotencyRequest, InspectionTask

    world = _planning_world(db_session, make_client)
    body = _request(world)
    row = body["rows"][0]
    target = {
        "row": row,
        "location": row["locations"][0],
        "system": row["system"],
    }[level]
    target[field] = "COMPLETED"
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "request.validation_failed"
    assert response.json()["error"]["fields"] == [
        {"path": "/rows", "code": "field.invalid"}
    ]
    assert db_session.scalar(select(func.count(InspectionTask.id))) == 0
    assert db_session.scalar(select(func.count(IdempotencyRequest.id))) == 0


@pytest.mark.parametrize("row_index", [0, 1])
def test_system_code_conflict_is_a_field_error_without_creation(
    db_session, make_client, row_index
):
    """範本庫代碼不可被另一系統名稱使用，且錯誤不能變成 500。"""
    from copy import deepcopy

    from sqlalchemy import func, select

    from app.models import (
        IdempotencyRequest,
        InspectionTask,
        TemplateCategory,
        TemplateSystem,
    )

    world = _planning_world(db_session, make_client)
    audit = {
        "created_by": world["admin_user"].id,
        "updated_by": world["admin_user"].id,
    }
    category = TemplateCategory(name="DEMO 類別", **audit)
    db_session.add(category)
    db_session.flush()
    db_session.add(
        TemplateSystem(
            category_id=category.id, name="DEMO 原系統", code="DEMO", **audit
        )
    )
    db_session.commit()
    body = _request(world)
    if row_index:
        body["rows"].append(deepcopy(body["rows"][0]))
    body["rows"][row_index]["system"] = {
        "name": "DEMO 另一系統",
        "code": "demo",
    }
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"] == {
        "code": "inspection_task.system_code_conflict",
        "fields": [
            {"path": f"/rows/{row_index}/system/code", "code": "field.invalid"}
        ],
    }
    assert db_session.scalar(select(func.count(InspectionTask.id))) == 0

    assert db_session.scalar(select(func.count(IdempotencyRequest.id))) == 0


def test_http_open_replays_original_response(db_session, make_client):
    """成功201、同內容200及不同內容409都走真實路由。"""
    world = _planning_world(db_session, make_client)
    path = (
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch"
    )
    headers = {"Idempotency-Key": str(uuid4())}
    body = _request(world)
    first = world["admin"].post(path, json=body, headers=headers)
    assert first.status_code == 201, first.text
    second = world["admin"].post(path, json=body, headers=headers)
    assert second.status_code == 200, second.text
    assert second.headers["Idempotent-Replay"] == "true"
    assert second.json() == first.json()
    body["rows"][0]["name"] = "DEMO changed"
    changed = world["admin"].post(path, json=body, headers=headers)
    assert changed.status_code == 409, changed.text
    assert (
        changed.json()["error"]["code"]
        == "inspection_task.idempotency_conflict"
    )


def test_http_deleted_references_return_validation(db_session, make_client):
    """不存在的檢查表、位置與批次均回422，不把FK例外洩漏為500。"""
    world = _planning_world(db_session, make_client)
    path = (
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch"
    )
    for field in ("checklist_id", "batch_id", "zone_id"):
        body = _request(world)
        if field == "zone_id":
            body["rows"][0]["locations"][0][field] = str(uuid4())
        else:
            body["rows"][0][field] = str(uuid4())
        response = world["admin"].post(
            path, json=body, headers={"Idempotency-Key": str(uuid4())}
        )
        assert response.status_code == 422, response.text


def test_http_open_rejects_unknown_mode_without_creating_a_sheet(
    db_session, make_client
):
    """OpenAPI uses an untyped object, so validate the mode at runtime."""
    from sqlalchemy import func, select

    from app.models import InspectionTask

    world = _planning_world(db_session, make_client)
    body = _request(world)
    body["mode"] = "REOPEN"
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"] == [
        {"path": "/rows", "code": "field.invalid"}
    ]
    assert (
        db_session.scalar(select(func.count()).select_from(InspectionTask))
        == 0
    )


def test_http_collects_row_field_errors(db_session, make_client):
    """SHT-AC21：不同列的必填與失效位置一併定位，全批拒絕。"""
    from sqlalchemy import func, select

    from app.models import InspectionTask

    world = _planning_world(db_session, make_client)
    body = _request(world)
    body["rows"].extend(
        [
            {**body["rows"][0], "name": ""},
            {**body["rows"][0], "locations": [{"zone_id": str(uuid4())}]},
        ]
    )
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    assert {row["path"] for row in response.json()["error"]["fields"]} == {
        "/rows/1/name",
        "/rows/2/locations/0/zone_id",
    }
    assert (
        db_session.scalar(select(func.count()).select_from(InspectionTask))
        == 0
    )


def test_http_inactive_checklist_is_conflict(db_session, make_client):
    """停用來源回409；已成功的同鍵回放由核心測試另驗。"""
    world = _planning_world(db_session, make_client)
    world["item"].is_active = False
    db_session.commit()
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=_request(world),
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 409, response.text
    assert (
        response.json()["error"]["code"] == "project_inspection_item.inactive"
    )


def test_opening_type_overrides_checklist_default(db_session, make_client):
    """SHT-R08/R29：開單類型可覆寫檢查表預設，來源預設不變。"""
    world = _planning_world(db_session, make_client)
    checklist = world["item"]
    checklist.inspection_type = "BUILD"
    db_session.commit()
    body = _request(world)
    body["rows"][0]["inspection_type"] = "TEST"
    opened = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert opened.status_code == 201, opened.text
    sheet = opened.json()["items"][0]["sheet"]
    from uuid import UUID

    from sqlalchemy import select

    from app.models import InspectionTask, TaskInspectionItem

    stored = db_session.get(InspectionTask, UUID(sheet["id"]))
    assert stored is not None
    assert stored.inspection_type == "TEST"
    assert stored.system_name == "DEMO"
    association = db_session.scalar(
        select(TaskInspectionItem.project_inspection_item_id).where(
            TaskInspectionItem.task_id == stored.id
        )
    )
    assert association == checklist.id
    detail = world["admin"].get(f"/api/v1/inspection-tasks/{sheet['id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["checklist"]["title"] == checklist.title
    db_session.refresh(checklist)
    assert checklist.inspection_type == "BUILD"


@pytest.mark.parametrize(
    "field", ["inspection_type", "checklist_id", "item_ids"]
)
def test_checklist_and_type_cannot_be_replaced_by_patch(
    db_session, make_client, field
):
    """SHT-AC02：原草稿替換項目動作撤回，單的表與類型不可修改。"""
    from app.api.errors import ErrorCode

    world = _planning_world(db_session, make_client)
    opened = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=_request(world),
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert opened.status_code == 201, opened.text
    task_id = opened.json()["items"][0]["sheet"]["id"]
    path = f"/api/v1/inspection-tasks/{task_id}"
    before = world["admin"].get(path)
    assert before.status_code == 200, before.text
    changed = world["admin"].patch(
        path,
        json={
            field: "DEMO replacement",
            "expected_row_version": before.json()["row_version"],
        },
    )
    assert changed.status_code == 422, changed.text
    # API-R11：未宣告的鍵停在根路徑，不回顯請求提供的欄位名。
    assert changed.json()["error"]["fields"] == [
        {"path": "", "code": "field.invalid"}
    ]
    assert field not in changed.text
    assert changed.json() == {
        "error": {
            "code": ErrorCode.REQUEST_VALIDATION_FAILED.value,
            "fields": [{"path": "", "code": "field.invalid"}],
        }
    }
    assert world["admin"].get(path).json() == before.json()


@pytest.mark.parametrize(
    "case,code,path",
    [
        (
            "assignee",
            ErrorCode.INSPECTION_TASK_INVALID_ASSIGNEE.value,
            "assignee_id",
        ),
        ("batch", ErrorCode.INSPECTION_TASK_INVALID_BATCH.value, "batch_id"),
        ("phase", "field.invalid", "phase"),
        (
            "intake_phase",
            ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED.value,
            "phase",
        ),
        (
            "zone",
            ErrorCode.INSPECTION_TASK_ZONE_REQUIRED.value,
            "locations/0/zone_id",
        ),
        (
            "duplicate",
            ErrorCode.INSPECTION_TASK_INVALID_ZONE.value,
            "locations/1/zone_id",
        ),
        (
            "qty",
            ErrorCode.INSPECTION_TASK_QTY_INVALID.value,
            "locations/0/received_qty",
        ),
        (
            "unit",
            ErrorCode.INSPECTION_TASK_QTY_INVALID.value,
            "locations/0/received_qty",
        ),
        (
            "medium",
            ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED.value,
            "medium",
        ),
        (
            "delivery",
            ErrorCode.INSPECTION_TASK_FIELD_NOT_ALLOWED.value,
            "delivery_no",
        ),
        ("date", "field.invalid", "due_date"),
    ],
)
def test_open_validation_codes_identify_row_and_column(
    db_session, make_client, case, code, path
):
    """R20：逐碼核對 mock 的列／欄路徑，拒絕後全批無寫入。"""
    from sqlalchemy import func, select

    from app.models import IdempotencyRequest, InspectionTask

    world = _planning_world(db_session, make_client)
    body = _request(world)
    row = body["rows"][0]
    if case == "assignee":
        body["mode"] = "DISPATCH"
        row["assignee_id"] = str(world["reader_user"].id)
    elif case == "batch":
        row["batch_id"] = str(uuid4())
    elif case == "phase":
        row["phase"] = "DEMO"
    elif case == "intake_phase":
        row.update(inspection_type="INTAKE", phase="DURING")
    elif case == "zone":
        row["inspection_type"] = "BUILD"
    elif case == "duplicate":
        row["locations"] *= 2
    elif case in {"qty", "unit"}:
        row["inspection_type"] = "INTAKE"
        row["locations"][0]["received_qty"] = "-1" if case == "qty" else "1"
        if case == "qty":
            row["received_qty_unit"] = "組"
    elif case == "medium":
        row.update(inspection_type="INTAKE", medium="DEMO")
    elif case == "delivery":
        row["delivery_no"] = "DEMO"
    else:
        row["due_date"] = "invalid"
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 422, response.text
    expected_top = (
        "request.validation_failed" if code.startswith("field.") else code
    )
    assert response.json()["error"] == {
        "code": expected_top,
        "fields": [{"path": f"/rows/0/{path}", "code": code}],
    }
    assert db_session.scalar(select(func.count(InspectionTask.id))) == 0
    assert db_session.scalar(select(func.count(IdempotencyRequest.id))) == 0
