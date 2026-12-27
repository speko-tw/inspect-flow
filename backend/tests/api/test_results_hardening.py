"""T10FIX：多裝置、照片權限、更正與整筆重試的真 HTTP 回歸。"""

import hashlib
import sqlite3
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from app.models import (
    AuditLog,
    InspectionTask,
    ResultDraft,
    ResultMeasurement,
    TaskInspectionItem,
)
from tests.api.test_evidence_upload import _jpeg
from tests.api.test_inspection_results import (
    add_field,
    draft,
    put,
    result_world,
)
from tests.api.test_inspection_results import (
    migrated_url as migrated_url,
)
from tests.api.test_inspection_results import (
    sqlite_head_template as sqlite_head_template,
)


def test_last_photo_only_offers_photos_the_actor_can_reuse(
    db_session, make_client, tmp_path, monkeypatch
):
    """兩位查核人員共填時，各自只拿到可修改對應的本人照片。"""
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world = result_world(db_session, make_client, count=2)
    item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == world["task_id"]
        )
    )
    image = _jpeg()
    ids = {}
    for actor in ("field", "field_two"):
        uploaded = world[actor].post(
            world["base"] + "/photos",
            headers={"Idempotency-Key": str(uuid4())},
            data={
                "sha256": hashlib.sha256(image).hexdigest(),
                "item_id": str(item.id),
                "is_overview": "false",
                "point_ids": [world["points"][0]],
                "capture_source": "camera",
            },
            files={"file": ("DEMO.jpg", image, "image/jpeg")},
        )
        assert uploaded.status_code == 201, uploaded.text
        ids[actor] = uploaded.json()["id"]
    for actor in ("field", "field_two", "admin"):
        detail = world[actor].get(world["base"])
        assert detail.status_code == 200, detail.text
        expected = ids["field_two" if actor == "admin" else actor]
        assert detail.json()["last_photo"]["id"] == expected
    reused = world["field"].patch(
        world["base"] + f"/photos/{ids['field']}",
        json={"point_ids": world["points"]},
    )
    assert reused.status_code == 200, reused.text


def test_completed_datetime_correction_keeps_start_end_order(
    db_session, make_client
):
    """完成後更正不能把 END 改到 START 以前，失敗不留更正紀錄。"""
    world = result_world(db_session, make_client, count=2)
    start = add_field(db_session, world, 0, kind="datetime", role="START")
    end = add_field(db_session, world, 1, kind="datetime", role="END")
    for index, field, value in (
        (0, start, "2026-12-26T10:00"),
        (1, end, "2026-12-26T11:00"),
    ):
        response = put(
            world,
            index,
            outcome="PASS",
            measurements=[{"field_id": field, "value": value}],
        )
        assert response.status_code == 201, response.text
    task = db_session.get(InspectionTask, world["task_id"])
    task.status = "COMPLETED"
    db_session.commit()
    path = world["base"] + f"/results/{world['points'][1]}"
    body = {
        "expected_revision": 1,
        "reason": "DEMO 更正",
        "measurements": [{"field_id": end, "value": "2026-12-26T09:00"}],
    }
    rejected = world["admin"].patch(path, json=body)
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["error"]["code"] == (
        "inspection_result.end_before_start"
    )
    assert rejected.json()["error"]["fields"] == [
        {"path": "/measurements/0/value", "code": "field.invalid"}
    ]
    body["measurements"][0]["value"] = "2026-12-26T12:00"
    accepted = world["admin"].patch(path, json=body)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["revision"] == 2


@pytest.mark.parametrize("kind", ["na_kind", "na_reason", "comment"])
def test_overwrite_keeps_na_details_and_failure_comment_history(
    db_session, make_client, kind
):
    """不適用種類／原因與不符合說明的變動也保留完整前一版。"""
    world = result_world(db_session, make_client, count=1)
    original = (
        {"outcome": "FAIL", "severity": "MINOR", "comment": "DEMO 原因"}
        if kind == "comment"
        else {"outcome": "NA", "na_kind": "NONE", "na_reason": "DEMO 原因"}
    )
    first = world["field"].put(
        world["base"] + f"/results/{world['points'][0]}", json=original
    )
    assert first.status_code == 201, first.text
    changed = {
        **original,
        kind: ("CANNOT_MEASURE" if kind == "na_kind" else "DEMO 新原因"),
    }
    second = world["field"].put(
        world["base"] + f"/results/{world['points'][0]}",
        json={**changed, "expected_revision": 1},
    )
    assert second.status_code == 200, second.text
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_result.overwritten"
        )
    )
    assert event.before["result"][kind] == original[kind]
    assert event.after["result"][kind] == changed[kind]


@pytest.mark.parametrize("operation", ["result", "draft", "delete", "bulk"])
def test_fill_write_retries_rollback_partial_attempt(
    db_session, make_client, monkeypatch, operation
):
    """第一次寫後 busy 必須回滾整筆重跑，事件與版本只能提交一次。"""
    from app.api.v1 import inspection_results as api
    from app.services import inspection_results_drafts as service

    world = result_world(db_session, make_client, count=1)
    saved = None
    if operation == "delete":
        saved = draft(world, expected_version=None, comment="DEMO")
        assert saved.status_code == 201, saved.text
    module, name = {
        "result": (api, "write_result"),
        "draft": (service, "save_result_draft"),
        "delete": (service, "delete_result_draft"),
        "bulk": (service, "bulk_mark_not_applicable"),
    }[operation]
    actual = getattr(module, name)
    calls = []

    def busy_once(*args, **kwargs):
        value = actual(*args, **kwargs)
        calls.append(1)
        if len(calls) == 1:
            raise OperationalError(
                "DEMO", None, sqlite3.OperationalError("database is locked")
            )
        return value

    monkeypatch.setattr(module, name, busy_once)
    if operation == "result":
        response = put(world, outcome="NA", na_kind="NONE")
    elif operation == "draft":
        response = draft(world, expected_version=None, comment="DEMO")
    elif operation == "delete":
        assert saved is not None
        response = world["field"].request(
            "DELETE",
            world["base"] + f"/result-drafts/{world['points'][0]}",
            json={"expected_version": saved.json()["version"]},
        )
    else:
        response = world["field"].post(
            world["base"] + "/results:bulk-na",
            json={"point_ids": world["points"]},
        )
    assert response.status_code in {200, 201, 204}, response.text
    assert len(calls) == 2
    db_session.expire_all()
    if operation == "bulk":
        events = db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "inspection_task.bulk_na"
            )
        ).all()
        assert len(events) == 1
    if operation == "delete":
        assert db_session.scalar(select(ResultDraft)) is None
    if operation == "draft":
        assert len(db_session.scalars(select(ResultDraft)).all()) == 1


@pytest.mark.parametrize(
    "operation,expected",
    [
        ("draft", 404),
        ("delete", 404),
        ("bulk", 403),
    ],
)
def test_fill_permission_precedes_readonly_project_state(
    db_session, make_client, operation, expected
):
    """T7 整合：未具寫入權限者不能先取得生命週期錯誤。"""
    world = result_world(db_session, make_client, count=1)
    world["project"].lifecycle_state = "CLOSED"
    db_session.commit()
    path = world["base"] + f"/result-drafts/{world['points'][0]}"
    method, suffix, body = {
        "draft": ("PUT", path, {"expected_version": None, "comment": "DEMO"}),
        "delete": ("DELETE", path, {"expected_version": None}),
        "bulk": (
            "POST",
            world["base"] + "/results:bulk-na",
            {"point_ids": world["points"]},
        ),
    }[operation]
    denied = world["reader"].request(method, suffix, json=body)
    assert denied.status_code == expected, denied.text
    allowed = world["field"].request(method, suffix, json=body)
    assert allowed.status_code == 409, allowed.text


def test_legacy_inverted_times_locate_measurement_group(
    db_session, make_client
):
    """舊起訖已顛倒時，只改其他實測也必須回傳可定位的欄位錯誤。"""
    world = result_world(db_session, make_client, count=2)
    start = add_field(db_session, world, 0, kind="datetime", role="START")
    end = add_field(db_session, world, 1, kind="datetime", role="END")
    other = add_field(db_session, world, 0, kind="text", required=False)
    for index, measurements in (
        (
            0,
            [
                {"field_id": start, "value": "2026-12-26T10:00"},
                {"field_id": other, "value": "DEMO old"},
            ],
        ),
        (1, [{"field_id": end, "value": "2026-12-26T11:00"}]),
    ):
        saved = put(world, index, outcome="PASS", measurements=measurements)
        assert saved.status_code == 201, saved.text
    legacy = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.source_field_id == UUID(end)
        )
    )
    assert legacy is not None
    legacy.value = "2026-12-26T09:00"
    task = db_session.get(InspectionTask, world["task_id"])
    assert task is not None
    task.status = "COMPLETED"
    db_session.commit()
    path = world["base"] + f"/results/{world['points'][0]}"
    body = {
        "expected_revision": 1,
        "reason": "DEMO 更正",
        "measurements": [{"field_id": other, "value": "DEMO new"}],
    }
    denied = world["admin"].patch(path, json=body)
    assert denied.status_code == 422, denied.text
    assert denied.json()["error"]["code"] == (
        "inspection_result.end_before_start"
    )
    assert denied.json()["error"]["fields"] == [
        {"path": "/measurements", "code": "field.invalid"}
    ]
    db_session.expire_all()
    unchanged = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.source_field_id == UUID(other)
        )
    )
    assert unchanged is not None and unchanged.value == "DEMO old"
    body["measurements"].append(
        {"field_id": start, "value": "2026-12-26T08:00"}
    )
    accepted = world["admin"].patch(path, json=body)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["revision"] == 2
