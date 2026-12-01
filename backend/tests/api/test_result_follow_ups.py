"""CMV-AC17、AC18、AC20、AC26：改善複查 API 與照片關聯。"""

import hashlib
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models import (
    AuditLog,
    Evidence,
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    ResultFollowUp,
)
from tests.api.query_count import select_count
from tests.api.test_completion_validation import _complete, _ready
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_results_voiding import _change
from tests.api.test_results_write import _put, _result_world


def _completed_defects(world, db_session, monkeypatch, tmp_path):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    for point in world["points"]:
        response = _put(
            world,
            {"outcome": "FAIL", "severity": "MINOR", "comment": "待改善"},
            point_id=point.source_point_id,
        )
        assert response.status_code == 201, response.text
    uploaded = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        [point.source_point_id for point in world["points"]],
        _jpeg(),
        uuid4(),
    )
    assert uploaded.status_code == 201, uploaded.text
    completed = _complete(world)
    assert completed.status_code == 200, completed.text
    return UUID(world["task_id"]), uploaded.json()["id"]


def _url(world, point_id, suffix="follow-ups"):
    return (
        f"/api/v1/inspection-tasks/{world['task_id']}/results/"
        f"{point_id}/{suffix}"
    )


def test_follow_up_history_and_latest_state_are_append_only(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    url = _url(world, point_id)

    for outcome, note in [
        ("NOT_IMPROVED", "仍待處理"),
        ("IMPROVED", "已完成"),
        ("NOT_IMPROVED", "仍需追蹤"),
    ]:
        photo_ids = []
        if outcome == "IMPROVED":
            image = _jpeg()
            photo = world["admin"].post(
                _url(world, point_id, "follow-up-photos"),
                headers={"Idempotency-Key": str(uuid4())},
                data={
                    "sha256": hashlib.sha256(image).hexdigest(),
                    "capture_source": "library",
                },
                files={"file": ("follow-up.jpg", image, "image/jpeg")},
            )
            assert photo.status_code == 201, photo.text
            photo_ids = [photo.json()["id"]]
        saved = world["admin"].post(
            url,
            json={"outcome": outcome, "note": note, "photo_ids": photo_ids},
        )
        assert saved.status_code == 201, saved.text
        if outcome == "IMPROVED":
            task = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
            assert task.status_code == 200, task.text
            assert task.json()["improved_count"] == 1
            office = world["admin"].get(
                f"/api/v1/inspection-tasks/{task_id}/results"
            )
            assert office.status_code == 200, office.text
            points = [
                point
                for item in office.json()["items"]
                for point in item["points"]
                if point["point_id"] == str(point_id)
            ]
            assert points[0]["result"]["follow_up"]["status"] == "IMPROVED"
            assert points[0]["result"]["follow_up"]["count"] == 2

    history = world["admin"].get(url)
    assert history.status_code == 200, history.text
    assert [row["outcome"] for row in history.json()["items"]] == [
        "NOT_IMPROVED",
        "IMPROVED",
        "NOT_IMPROVED",
    ]
    result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == point_id
        )
    )
    assert result is not None
    saved_rows = list(
        db_session.scalars(
            select(ResultFollowUp).where(ResultFollowUp.result_id == result.id)
        )
    )
    assert len(saved_rows) == 3
    assert result.outcome == "FAIL"
    assert db_session.get(InspectionTask, task_id).status == "COMPLETED"
    events = list(
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "inspection_result.follow_up_registered"
            )
        )
    )
    assert len(events) == 3
    assert all(
        {"project_id", "task_id", "point_id", "outcome", "note"}
        <= set(event.after)
        for event in events
    )
    task = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert task.json()["has_defects"] is True
    assert task.json()["improved_count"] == 0


def test_follow_up_invalid_targets_required_photo_and_authorization(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    url = _url(world, point_id)

    missing_photo = world["admin"].post(
        url,
        json={"outcome": "IMPROVED", "note": "完成", "photo_ids": []},
    )
    assert missing_photo.status_code == 422
    assert missing_photo.json()["error"]["code"] == (
        "inspection_result.follow_up_invalid"
    )
    missing_paths = {
        field["path"] for field in missing_photo.json()["error"]["fields"]
    }
    assert missing_paths == {"/photo_ids"}
    blank_note = world["admin"].post(
        url,
        json={"outcome": "NOT_IMPROVED", "note": "  ", "photo_ids": []},
    )
    assert blank_note.status_code == 422
    assert blank_note.json()["error"]["code"] == (
        "inspection_result.follow_up_invalid"
    )
    assert "/note" in {
        field["path"] for field in blank_note.json()["error"]["fields"]
    }

    unknown_target = world["admin"].post(
        _url(world, uuid4()),
        json={"outcome": "NOT_IMPROVED", "note": "追蹤", "photo_ids": []},
    )
    assert unknown_target.status_code == 422
    assert unknown_target.json()["error"]["code"] == (
        "inspection_result.follow_up_target_invalid"
    )

    reader_denied = world["reader"].post(
        url,
        json={"outcome": "NOT_IMPROVED", "note": "追蹤", "photo_ids": []},
    )
    assert reader_denied.status_code == 403
    inspect_only = world["field"].post(
        url,
        json={"outcome": "NOT_IMPROVED", "note": "追蹤", "photo_ids": []},
    )
    assert inspect_only.status_code == 403

    audit_rows = list(db_session.scalars(select(AuditLog)))
    assert not any(
        row.event_type == "inspection_result.follow_up_registered"
        for row in audit_rows
    )
    assert db_session.scalar(select(ResultFollowUp)) is None


def test_follow_up_rejects_photo_uploaded_for_another_result(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_one, point_two = world["points"][:2]
    image = _jpeg()
    uploaded = world["admin"].post(
        _url(world, point_two.source_point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert uploaded.status_code == 201, uploaded.text
    rejected = world["admin"].post(
        _url(world, point_one.source_point_id),
        json={
            "outcome": "IMPROVED",
            "note": "完成",
            "photo_ids": [uploaded.json()["id"]],
        },
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["code"] == (
        "inspection_result.follow_up_invalid"
    )
    assert rejected.json()["error"]["fields"] == [
        {"path": "/photo_ids", "code": "field.invalid"}
    ]
    assert db_session.scalar(select(ResultFollowUp)) is None


@pytest.mark.parametrize("state", ["IN_PROGRESS", "CANCELLED", "ARCHIVED"])
def test_follow_up_requires_completed_unarchived_task(
    db_session, make_client, monkeypatch, tmp_path, state
):
    world = _result_world(db_session, make_client)
    if state == "ARCHIVED":
        task_id, _ = _completed_defects(
            world, db_session, monkeypatch, tmp_path
        )
    else:
        task_id = UUID(world["task_id"])
    task = db_session.get(InspectionTask, task_id)
    plan = db_session.get(InspectionPlan, UUID(world["plan_id"]))
    assert task is not None and plan is not None
    if state == "ARCHIVED":
        plan.is_archived = True
        db_session.commit()
    elif state == "CANCELLED":
        cancelled = world["admin"].post(
            f"/api/v1/inspection-tasks/{task_id}:cancel",
            json={"reason": "test cancellation"},
        )
        assert cancelled.status_code == 200, cancelled.text

    response = world["admin"].post(
        _url(world, world["points"][0].source_point_id),
        json={"outcome": "NOT_IMPROVED", "note": "追蹤", "photo_ids": []},
    )
    assert response.status_code == 409
    expected = (
        "inspection_plan.archived"
        if state == "ARCHIVED"
        else "inspection_result.task_locked"
    )
    assert response.json()["error"]["code"] == expected, response.text
    assert db_session.scalar(select(ResultFollowUp)) is None


def test_standard_change_preserves_follow_up_and_its_photo(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    _ready(world, monkeypatch, tmp_path, defect=True)
    completed = _complete(world)
    assert completed.status_code == 200, completed.text
    point_id = world["points"][1].source_point_id
    image = _jpeg()
    photo = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert photo.status_code == 201, photo.text
    saved = world["admin"].post(
        _url(world, point_id),
        json={
            "outcome": "IMPROVED",
            "note": "已改善",
            "photo_ids": [photo.json()["id"]],
        },
    )
    assert saved.status_code == 201, saved.text

    changed = _change(world)
    assert changed.status_code == 200, changed.text
    result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == point_id
        )
    )
    assert result is not None and result.voided_at is not None
    follow_up = db_session.scalar(
        select(ResultFollowUp).where(ResultFollowUp.result_id == result.id)
    )
    assert follow_up is not None
    stored_photo = db_session.get(Evidence, UUID(photo.json()["id"]))
    assert stored_photo is not None
    assert stored_photo.follow_up_id == follow_up.id
    assert stored_photo.deleted_at is None


def test_follow_up_and_audit_event_roll_back_together(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)

    def fail_audit(*args, **kwargs):
        raise RuntimeError("audit insert failed")

    monkeypatch.setattr(
        "app.services.result_follow_ups.record_audit_event", fail_audit
    )
    with pytest.raises(RuntimeError, match="audit insert failed"):
        world["admin"].post(
            _url(world, world["points"][0].source_point_id),
            json={
                "outcome": "NOT_IMPROVED",
                "note": "追蹤",
                "photo_ids": [],
            },
        )
    db_session.rollback()
    assert db_session.scalar(select(ResultFollowUp)) is None


def test_improved_count_list_queries_do_not_grow_with_task_page(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    for index in range(4):
        created = world["admin"].post(
            f"/api/v1/inspection-plans/{world['plan_id']}/tasks",
            json={
                "name": f"查詢計數任務 {index}",
                "item_ids": [str(world["item"].id)],
            },
        )
        assert created.status_code == 201, created.text
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    image = _jpeg()
    photo = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert photo.status_code == 201, photo.text
    saved = world["admin"].post(
        _url(world, point_id),
        json={
            "outcome": "IMPROVED",
            "note": "已改善",
            "photo_ids": [photo.json()["id"]],
        },
    )
    assert saved.status_code == 201, saved.text

    task_url = f"/api/v1/projects/{world['project'].id}/inspection-tasks"
    small, small_items = select_count(world["admin"], task_url, limit=1)
    large, large_items = select_count(world["admin"], task_url, limit=100)
    assert small_items == 1
    assert large_items >= 5
    assert small == large
    task = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert task.json()["improved_count"] == 1


def test_all_defects_improved_remain_defects_and_project_three(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    for point in world["points"]:
        image = _jpeg()
        photo = world["admin"].post(
            _url(world, point.source_point_id, "follow-up-photos"),
            headers={"Idempotency-Key": str(uuid4())},
            data={
                "sha256": hashlib.sha256(image).hexdigest(),
                "capture_source": "library",
            },
            files={"file": ("follow-up.jpg", image, "image/jpeg")},
        )
        assert photo.status_code == 201, photo.text
        registered = world["admin"].post(
            _url(world, point.source_point_id),
            json={
                "outcome": "IMPROVED",
                "note": "已改善",
                "photo_ids": [photo.json()["id"]],
            },
        )
        assert registered.status_code == 201, registered.text

    detail = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["has_defects"] is True
    assert detail.json()["defect_count"] == 3
    assert detail.json()["improved_count"] == 3
    plan = world["admin"].get(f"/api/v1/inspection-plans/{world['plan_id']}")
    assert plan.status_code == 200, plan.text
    task_rows = [
        row for row in plan.json()["tasks"] if row["id"] == str(task_id)
    ]
    assert task_rows[0]["improved_count"] == 3


def test_follow_up_upload_reuses_existing_evidence_pipeline(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    image = _jpeg()
    response = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(key := uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert response.status_code == 201, response.text
    photo = db_session.scalar(
        select(Evidence).where(Evidence.upload_key == key)
    )
    assert photo is not None
    assert photo.result_id is not None
    assert photo.follow_up_id is None
    replay = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(key)},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["id"] == response.json()["id"]
