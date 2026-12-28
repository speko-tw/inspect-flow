"""契約端點的時間欄位一律到秒、Z 結尾（API-R09、KD-14）。

靜態檢查：契約模型裡所有名為 `*_at` 的欄位都必須是 `WireUtc`。
實測檢查：下面的流程走過開單、填寫、缺失改善與照片上傳，每個回應都經過
`guard_clients` 逐欄檢查（含冪等重放）。
"""

import hashlib
import json
import typing
from uuid import uuid4

from pydantic import BaseModel

from app.schemas import inspection_sheet as wire
from tests.api.test_evidence_upload import _jpeg
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_result_follow_ups import (
    _completed_defects,
    _deficiencies_url,
    _url,
)
from tests.api.test_results_write import _result_world
from tests.api.test_sheets_open_core import _request
from tests.api.wire_time_guard import guard_clients, stray_times


def _models():
    seen: set[type] = set()

    def walk(model):
        if model in seen:
            return
        seen.add(model)
        for field in model.model_fields.values():
            parts = [field.annotation, *typing.get_args(field.annotation)]
            for part in list(parts):
                parts += typing.get_args(part)
            for part in parts:
                if isinstance(part, type) and issubclass(part, BaseModel):
                    walk(part)

    for endpoint in wire.ENDPOINTS:
        for model in (endpoint.request, endpoint.response):
            if isinstance(model, type) and issubclass(model, BaseModel):
                walk(model)
    return seen


def test_every_contract_time_field_is_a_wire_utc():
    wrong = []
    for model in _models():
        properties = model.model_json_schema().get("properties", {})
        for name in model.model_fields:
            if name.endswith("_at") and "utc" not in json.dumps(
                properties.get(name, {})
            ):
                wrong.append(f"{model.__name__}.{name}")
    assert wrong == []


def test_guard_flags_microseconds_and_offsets():
    assert stray_times({"a": "2026-12-27T01:06:57.393683+00:00"})
    assert stray_times({"a": ["2026-12-27T03:50:06.552083Z"]})
    assert not stray_times({"a": "2026-12-27T00:53:29Z", "b": "2026-12-27"})


def test_sheet_actions_use_the_shared_time_format(db_session, make_client):
    world = guard_clients(_planning_world(db_session, make_client))
    base = f"/api/v1/projects/{world['project'].id}"
    body = _request(world)
    body["mode"] = "DRAFT"
    created = world["admin"].post(
        base + "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    task_id = created.json()["items"][0]["sheet"]["id"]
    sheet = f"/api/v1/inspection-tasks/{task_id}"
    for action, payload in (
        (":assign", {"assignee_id": str(world["field_user"].id)}),
        (":dispatch", None),
        (":cancel", {"reason": "DEMO"}),
        (":restore", None),
    ):
        response = world["admin"].post(sheet + action, json=payload)
        assert response.status_code == 200, (action, response.text)
    for path in (
        sheet,
        base + "/inspection-tasks",
        base + "/zones",
        base + "/inspection-batches",
        base + "/lifecycle",
        "/api/v1/admin/dashboard/overdue-sheets",
        base + "/workflow-summary",
    ):
        response = world["admin"].get(path)
        assert response.status_code == 200, (path, response.text)


def test_follow_up_flow_and_photo_replay_use_the_shared_time_format(
    db_session, make_client, monkeypatch, tmp_path
):
    world = guard_clients(_result_world(db_session, make_client))
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point = world["points"][0].source_point_id
    image = _jpeg()
    key = str(uuid4())
    data = {
        "sha256": hashlib.sha256(image).hexdigest(),
        "capture_source": "camera",
        "captured_at": "2026-12-24T02:58:00Z",
    }
    files = {"file": ("follow-up.jpg", image, "image/jpeg")}
    first = world["admin"].post(
        _url(world, point, "follow-up-photos"),
        headers={"Idempotency-Key": key},
        data=data,
        files=files,
    )
    assert first.status_code == 201, first.text
    receipt = wire.FollowUpPhotoReceipt.model_validate(first.json())
    assert first.json()["uploaded_at"].endswith("Z")
    assert first.json()["captured_at"] == "2026-12-24T02:58:00Z"
    replay = world["admin"].post(
        _url(world, point, "follow-up-photos"),
        headers={"Idempotency-Key": key},
        data=data,
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["uploaded_at"] == first.json()["uploaded_at"]
    saved = world["admin"].post(
        _url(world, point),
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
            "note": "DEMO",
            "photo_ids": [str(receipt.id)],
        },
    )
    assert saved.status_code == 201, saved.text
    listed = world["admin"].get(_deficiencies_url(world))
    assert listed.status_code == 200, listed.text
    for path in (
        f"/api/v1/inspection-tasks/{task_id}/results",
        f"/api/v1/inspection-tasks/{task_id}/result-drafts",
        f"/api/v1/inspection-tasks/{task_id}",
    ):
        response = world["admin"].get(path)
        assert response.status_code == 200, (path, response.text)
