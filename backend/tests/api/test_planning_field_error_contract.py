"""規劃區段 422 欄位錯誤的前後端共用契約（#451）。

前端規劃區段的測試會重播下方的 JSON fixture，證明每個 ``fields[].path``
都綁到正確的輸入欄。本檔把對應的無效請求送到真實 API，斷言回應與
fixture 相同，任何一邊走樣測試都會轉紅。
"""

import json
from pathlib import Path
from uuid import uuid4

import pytest

from app.api.limits import (
    LOCATION_TEXT_MAX,
    LONG_TEXT_MAX,
    PLANNING_NAME_MAX,
)
from tests.api.test_inspection_planning_api import _planning_world

_FIXTURES = (
    Path(__file__).resolve().parents[3]
    / "frontend/src/admin/planning/fixtures"
)


def _fixture(name: str) -> dict:
    root = (
        _FIXTURES
        if name == "name-too-long-422.json"
        else Path(__file__).parents[1] / "fixtures" / "api-errors"
    )
    return json.loads((root / name).read_text(encoding="utf-8"))


def _draft_task(world) -> str:
    """從正式新開單入口建立草稿，保留仍有效的欄位錯誤契約。"""
    admin = world["admin"]
    task = admin.post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "欄位錯誤任務",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(world["item"].id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert task.status_code == 201, task.text
    return task.json()["items"][0]["sheet"]["id"]


def test_zone_name_too_long_matches_frontend_fixture(db_session, make_client):
    world = _planning_world(db_session, make_client)

    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}/zones",
        json={"name": "區" * (PLANNING_NAME_MAX + 1)},
    )

    assert response.status_code == 422, response.text
    assert response.json() == _fixture("name-too-long-422.json")


@pytest.mark.parametrize(
    "field,value,path,code",
    [
        (
            "name",
            "名" * (PLANNING_NAME_MAX + 1),
            "/rows/0/name",
            "field.too_long",
        ),
        (
            "zone_id",
            "not-a-uuid",
            "/rows/0/locations/0/zone_id",
            "field.invalid",
        ),
        (
            "location_text",
            "址" * (LOCATION_TEXT_MAX + 1),
            "/rows/0/location_text",
            "field.too_long",
        ),
        ("assignee_id", "not-a-uuid", "/rows/0/assignee_id", "field.invalid"),
    ],
)
def test_sheet_open_validation_preserves_field_contract(
    db_session, make_client, field, value, path, code
):
    """舊建立任務表單撤回；有效長度與UUID斷言搬到新巢狀列路徑。"""
    from app.api.errors import ErrorCode

    world = _planning_world(db_session, make_client)
    row = {
        "name": "DEMO",
        "inspection_type": "TEST",
        "system": {"name": "DEMO"},
        "checklist_id": str(world["item"].id),
        "locations": [{"zone_id": None}],
    }
    if field == "zone_id":
        row["locations"][0][field] = value
    else:
        row[field] = value
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={"mode": "DRAFT", "rows": [row]},
    )
    assert response.status_code == 422, response.text
    assert response.json() == {
        "error": {
            "code": ErrorCode.REQUEST_VALIDATION_FAILED.value,
            "fields": [{"path": path, "code": code}],
        }
    }


def test_task_location_validation_matches_frontend_fixture(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    task_id = _draft_task(world)

    response = world["admin"].patch(
        f"/api/v1/inspection-tasks/{task_id}",
        json={
            "zone_id": "not-a-uuid",
            "location_text": "址" * (LOCATION_TEXT_MAX + 1),
        },
    )

    assert response.status_code == 422, response.text
    assert response.json() == _fixture("task-location-validation-422.json")


def test_task_assignee_validation_matches_frontend_fixture(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    task_id = _draft_task(world)

    response = world["admin"].post(
        f"/api/v1/inspection-tasks/{task_id}:assign",
        json={"assignee_id": "not-a-uuid"},
    )

    assert response.status_code == 422, response.text
    assert response.json() == _fixture("task-assignee-validation-422.json")


def test_task_cancel_validation_matches_frontend_fixture(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    task_id = _draft_task(world)

    response = world["admin"].post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "因" * (LONG_TEXT_MAX + 1)},
    )

    assert response.status_code == 422, response.text
    assert response.json() == _fixture("task-cancel-validation-422.json")
