"""SHT-AC07、AC48：檢查表編輯與真實作答／完成服務整合。"""

import hashlib
from uuid import uuid4

from tests.api.test_evidence_upload import _jpeg
from tests.api.test_project_item_creation import path
from tests.db.test_checklist_sheet_apply import (
    add_preview_token,
)
from tests.db.test_checklist_sheet_apply import (
    db_session as db_session,
)
from tests.db.test_checklist_sheet_apply import (
    engine as engine,
)
from tests.db.test_checklist_sheet_apply import (
    make_client as make_client,
)
from tests.db.test_checklist_sheet_apply import (
    patch_body,
)
from tests.db.test_checklist_sheet_apply import (
    world as world,
)


def _live_sheet(world, monkeypatch, tmp_path):
    """使用真實檢查表與開單 API，涵蓋三種實測型別和選填欄。"""
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    body = {
        "title": "DEMO optional measurements",
        "instruction": "DEMO",
        "inspection_type": "TEST",
        "default_system": {"name": "DEMO system", "code": "DEMO"},
        "inspection_points": [
            {
                "sequence": 1,
                "title": "DEMO point",
                "instruction": "DEMO",
                "text_standard": {"text": "DEMO standard"},
                "measurement_fields": [
                    {
                        "client_id": str(uuid4()),
                        "name": "DEMO number",
                        "field_type": "number",
                        "unit": "mm",
                    },
                    {
                        "client_id": str(uuid4()),
                        "name": "DEMO optional",
                        "field_type": "text",
                        "required": False,
                    },
                    {
                        "client_id": str(uuid4()),
                        "name": "DEMO start",
                        "field_type": "datetime",
                        "time_role": "START",
                    },
                    {
                        "client_id": str(uuid4()),
                        "name": "DEMO end",
                        "field_type": "datetime",
                        "time_role": "END",
                    },
                ],
                "evidence_requirements": [{"min_count": 1}],
            }
        ],
    }
    created = world.office.post(path(world), json=body)
    assert created.status_code == 201, created.text
    checklist = created.json()
    assert checklist["default_system"] == body["default_system"]
    fields = checklist["inspection_points"][0]["measurement_fields"]
    opened = world.office.post(
        f"/api/v1/projects/{world.project_id}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DISPATCH",
            "rows": [
                {
                    "name": "DEMO optional sheet",
                    "inspection_type": "TEST",
                    "system": checklist["default_system"],
                    "checklist_id": checklist["id"],
                    "assignee_id": str(world.office_id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert opened.status_code == 201, opened.text
    identity = opened.json()["items"][0]["sheet"]["id"]
    base = f"/api/v1/inspection-tasks/{identity}"
    started = world.office.post(base + ":start")
    assert started.status_code == 200, started.text
    point_id = checklist["inspection_points"][0]["id"]
    values = {
        fields[0]["id"]: "12",
        fields[2]["id"]: "2026-12-26T08:00",
        fields[3]["id"]: "2026-12-26T09:00",
    }
    saved = world.office.put(
        base + f"/results/{point_id}",
        json={
            "outcome": "PASS",
            "measurements": [
                {"field_id": key, "value": value}
                for key, value in values.items()
            ],
        },
    )
    assert saved.status_code == 201, saved.text
    assert {
        m["field_id"]: m["value"] for m in saved.json()["measurements"]
    } == values
    _photo(world, base, point_id)
    return checklist, base


def _photo(world, base, point_id):
    """完整度驗收使用真 JPEG 上傳，滿足必要照片守門。"""
    current = world.office.get(base + "/results")
    assert current.status_code == 200, current.text
    item_id = current.json()["items"][0]["item_id"]
    image = _jpeg()
    photo = world.office.post(
        base + "/photos",
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "item_id": item_id,
            "is_overview": "false",
            "capture_source": "camera",
            "point_ids": [point_id],
        },
        files={"file": ("DEMO.jpg", image, "image/jpeg")},
    )
    assert photo.status_code == 201, photo.text


def test_optional_empty_datetime_roundtrip_can_complete(
    world, monkeypatch, tmp_path
):
    """選填文字空白不擋完成；日期時間由檢查表經快照寫入、讀回。"""
    checklist, base = _live_sheet(world, monkeypatch, tmp_path)
    result = world.office.get(base + "/results")
    assert result.status_code == 200, result.text
    point = result.json()["items"][0]["points"][0]
    fields = checklist["inspection_points"][0]["measurement_fields"]
    values = {
        measurement["field_id"]: measurement["value"]
        for measurement in point["result"]["measurements"]
    }
    assert values[fields[2]["id"]] == "2026-12-26T08:00"
    assert values[fields[3]["id"]] == "2026-12-26T09:00"
    assert fields[1]["id"] not in values
    assert [field["field_type"] for field in point["measurement_fields"]] == [
        "number",
        "text",
        "datetime",
        "datetime",
    ]
    completed = world.office.post(base + ":complete")
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "COMPLETED"
    read = world.office.get(path(world) + "?include=points")
    assert read.status_code == 200, read.text
    row = next(
        entry
        for entry in read.json()["items"]
        if entry["id"] == checklist["id"]
    )
    assert row["inspection_type"] == "TEST"
    assert row["default_system"] == checklist["default_system"]


def test_new_required_field_cannot_reuse_old_result_for_completion(
    world, monkeypatch, tmp_path
):
    """結構變更新增必填欄後，舊結果歷史化，完成服務必須要求重填。"""
    checklist, base = _live_sheet(world, monkeypatch, tmp_path)
    changes = patch_body(checklist)
    changes["inspection_points"][0]["measurement_fields"].append(
        {
            "client_id": str(uuid4()),
            "name": "DEMO required new",
            "field_type": "text",
            "required": True,
        }
    )
    changes.update(apply_to_open_sheets=True, reinspect=False)
    add_preview_token(world, checklist, changes)
    applied = world.office.patch(
        path(world) + f"/{checklist['id']}", json=changes
    )
    assert applied.status_code == 200, applied.text
    _photo(world, base, checklist["inspection_points"][0]["id"])
    blocked = world.office.post(base + ":complete")
    assert blocked.status_code == 409, blocked.text
    assert (
        blocked.json()["error"]["code"] == "inspection_task.items_incomplete"
    )
