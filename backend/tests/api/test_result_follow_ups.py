"""CMV-AC17、AC18、AC20、AC26：改善複查 API 與照片關聯。"""

import hashlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Event
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Company,
    Evidence,
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ResultFollowUp,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from tests.api.query_count import select_count
from tests.api.test_completion_validation import _complete, _ready
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_inspection_planning_api import _dispatched_field_task
from tests.api.test_results_voiding import _change
from tests.api.test_results_write import _put, _result_world
from tests.fixed_roles import set_member_role


def _completed_defects(
    world, db_session, monkeypatch, tmp_path, outcomes=None
):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    outcomes = outcomes or ["FAIL"] * len(world["points"])
    for point, outcome in zip(world["points"], outcomes, strict=True):
        body = (
            {"outcome": "FAIL", "severity": "MINOR", "comment": "待改善"}
            if outcome == "FAIL"
            else (
                {"outcome": "NA", "na_reason": "未施作"}
                if outcome == "NA"
                else {"outcome": "PASS", "comment": "符合"}
            )
        )
        response = _put(world, body, point_id=point.source_point_id)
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


@pytest.mark.parametrize(
    ("captured_at", "expected"),
    [("2026-12-01T03:04:05.987Z", "2026-12-01T03:04:05Z"), (None, None)],
)
def test_follow_up_history_preserves_photo_capture_time(
    db_session, make_client, monkeypatch, tmp_path, captured_at, expected
):
    """改善歷程讀回保存時間；缺值不得冒用上傳時間（FEV-R26）。"""
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    image = _jpeg()
    data = {
        "sha256": hashlib.sha256(image).hexdigest(),
        "capture_source": "library",
    }
    if captured_at is not None:
        data["captured_at"] = captured_at
    uploaded = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data=data,
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert uploaded.status_code == 201, uploaded.text
    photo_id = uploaded.json()["id"]
    saved = world["admin"].post(
        _url(world, point_id),
        json={
            "outcome": "IMPROVED",
            "note": "示範改善完成",
            "photo_ids": [photo_id],
        },
    )
    assert saved.status_code == 201, saved.text
    photo = db_session.get(Evidence, UUID(photo_id))
    assert photo is not None
    assert photo.captured_at == (
        datetime.fromisoformat(captured_at) if captured_at else None
    )
    history = world["admin"].get(_url(world, point_id))
    assert history.status_code == 200, history.text
    history_photo = history.json()["items"][0]["photos"][0]
    assert history_photo["id"] == photo_id
    assert history_photo["captured_at"] == expected
    assert history_photo["uploaded_at"] is not None
    if expected is not None:
        assert history_photo["captured_at"] != history_photo["uploaded_at"]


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
    history_photo = history.json()["items"][1]["photos"][0]
    assert history_photo["image_version"] == photo.json()["image_version"]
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


def test_office_user_can_register_and_read_follow_up(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    # 追蹤改善紀錄限專案工程師以上（inspection_result.follow_up）。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["reader_user"].id,
        role="engineer",
    )
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id

    saved = world["reader"].post(
        _url(world, point_id),
        json={"outcome": "NOT_IMPROVED", "note": "持續追蹤"},
    )
    assert saved.status_code == 201, saved.text
    history = world["reader"].get(_url(world, point_id))
    assert history.status_code == 200, history.text
    assert history.json()["items"][0]["outcome"] == "NOT_IMPROVED"
    follow_up = db_session.scalar(select(ResultFollowUp))
    assert follow_up is not None
    snapshot = history.json()["items"][0]["created_by"]
    reader = db_session.get(User, follow_up.created_by)
    assert reader is not None
    company = (
        db_session.get(Company, reader.company_id)
        if reader.company_id
        else None
    )
    assert snapshot == {
        "name_zh": reader.name_zh,
        "company_name": company.name if company else None,
        "department": reader.department,
        "is_external_collaborator": reader.is_external_collaborator,
    }
    reader.name_zh = "已修改姓名"
    reader.department = "已修改單位"
    db_session.commit()
    history_after_profile_change = world["reader"].get(_url(world, point_id))
    assert history_after_profile_change.status_code == 200
    assert history_after_profile_change.json()["items"][0]["created_by"] == (
        snapshot
    )
    results = world["reader"].get(
        f"/api/v1/inspection-tasks/{task_id}/results"
    )
    assert results.status_code == 200, results.text
    points = [
        point
        for item in results.json()["items"]
        for point in item["points"]
        if point["point_id"] == str(point_id)
    ]
    assert points[0]["result"]["follow_up"]["status"] == "NOT_IMPROVED"
    assert points[0]["result"]["follow_up"]["count"] == 1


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
    # 專案查核人員可填複查結果，但「登記已改善」限專案工程師以上
    # （負責人裁定 10）。
    inspect_improved = world["field"].post(
        url,
        json={"outcome": "IMPROVED", "note": "完成", "photo_ids": []},
    )
    assert inspect_improved.status_code == 403
    plain_denied = world["plain"].post(
        url,
        json={"outcome": "NOT_IMPROVED", "note": "追蹤", "photo_ids": []},
    )
    assert plain_denied.status_code == 403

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


@pytest.mark.parametrize("target_outcome", ["PASS", "NA", "VOIDED"])
def test_follow_up_photo_and_registration_reject_invalid_targets(
    db_session, make_client, monkeypatch, tmp_path, target_outcome
):
    world = _result_world(db_session, make_client)
    outcomes = ["FAIL"] * len(world["points"])
    outcomes[0] = "FAIL" if target_outcome == "VOIDED" else target_outcome
    _, _ = _completed_defects(
        world, db_session, monkeypatch, tmp_path, outcomes=outcomes
    )
    point_id = world["points"][0].source_point_id
    if target_outcome == "VOIDED":
        result = db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.task_id == UUID(world["task_id"]),
                InspectionResult.source_point_id == point_id,
            )
        )
        assert result is not None
        result.voided_at = utc_now()
        result.void_reason = "STANDARD_CHANGED"
        db_session.commit()

    register = world["admin"].post(
        _url(world, point_id),
        json={"outcome": "NOT_IMPROVED", "note": "追蹤"},
    )
    assert register.status_code == 422
    assert register.json()["error"]["code"] == (
        "inspection_result.follow_up_target_invalid"
    )

    image = _jpeg()
    upload = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert upload.status_code == 422
    assert upload.json()["error"]["code"] == (
        "inspection_result.follow_up_target_invalid"
    )
    assert db_session.scalar(select(ResultFollowUp)) is None


def test_follow_up_rejects_unknown_and_other_task_photos(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id

    other_plan_id, other_task_id = _dispatched_field_task(
        world, "另一個照片任務"
    )
    started = world["field"].post(
        f"/api/v1/inspection-tasks/{other_task_id}:start"
    )
    assert started.status_code == 200, started.text
    other_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(other_task_id)
        )
    )
    assert other_item is not None
    other_snapshot = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == other_item.id
        )
    )
    assert other_snapshot is not None
    other_points = list(
        db_session.scalars(
            select(TaskSnapshotPoint)
            .where(TaskSnapshotPoint.snapshot_id == other_snapshot.id)
            .order_by(TaskSnapshotPoint.sequence)
        )
    )
    other_world = dict(world)
    other_world.update(
        task_id=other_task_id,
        plan_id=other_plan_id,
        task_item=other_item,
        points=other_points,
    )
    for point in other_points:
        saved = _put(
            other_world,
            {"outcome": "FAIL", "severity": "MINOR", "comment": "待改善"},
            point_id=point.source_point_id,
        )
        assert saved.status_code == 201, saved.text
    image = _jpeg()
    uploaded = _upload(
        other_world,
        UUID(other_task_id),
        other_item.id,
        [point.source_point_id for point in other_points],
        image,
        uuid4(),
    )
    assert uploaded.status_code == 201, uploaded.text
    completed = _complete(other_world)
    assert completed.status_code == 200, completed.text

    invalid_photo_ids = [uuid4(), UUID(uploaded.json()["id"])]
    for photo_id in invalid_photo_ids:
        rejected = world["admin"].post(
            _url(world, point_id),
            json={
                "outcome": "IMPROVED",
                "note": "完成",
                "photo_ids": [str(photo_id)],
            },
        )
        assert rejected.status_code == 422
        assert rejected.json()["error"]["code"] == (
            "inspection_result.follow_up_invalid"
        )
        assert rejected.json()["error"]["fields"] == [
            {"path": "/photo_ids", "code": "field.invalid"}
        ]

    assert db_session.get(InspectionTask, task_id).status == "COMPLETED"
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
    replay_key = uuid4()
    replay_image = _jpeg()
    first_upload = None
    if state == "ARCHIVED":
        first_upload = world["admin"].post(
            _url(
                world,
                world["points"][0].source_point_id,
                "follow-up-photos",
            ),
            headers={"Idempotency-Key": str(replay_key)},
            data={
                "sha256": hashlib.sha256(replay_image).hexdigest(),
                "capture_source": "library",
            },
            files={"file": ("follow-up.jpg", replay_image, "image/jpeg")},
        )
        assert first_upload.status_code == 201, first_upload.text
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

    image = replay_image if state == "ARCHIVED" else _jpeg()
    upload = world["admin"].post(
        _url(world, world["points"][0].source_point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(replay_key)},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    if state == "ARCHIVED":
        assert first_upload is not None
        assert upload.status_code == 200, upload.text
        assert upload.json()["id"] == first_upload.json()["id"]
    else:
        assert upload.status_code == 409
        assert upload.json()["error"]["code"] == expected, upload.text
    assert (
        db_session.scalar(
            select(Evidence).where(Evidence.follow_up_id.is_not(None))
        )
        is None
    )


@pytest.mark.parametrize("wait_stage", ["multipart", "image_slot"])
def test_follow_up_upload_rechecks_revoked_permission_after_wait(
    db_session,
    engine,
    make_client,
    monkeypatch,
    tmp_path,
    wait_stage,
):
    import app.api.v1.result_follow_ups as follow_up_api

    world = _result_world(db_session, make_client)
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["reader_user"].id,
        role="engineer",
    )
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    waiting = Event()
    release = Event()
    original_parser = follow_up_api._parse_evidence_form
    original_run_sync = follow_up_api.to_thread.run_sync

    async def pause_parser(request, max_file_bytes):
        form = await original_parser(request, max_file_bytes)
        waiting.set()
        if not release.wait(timeout=15):
            raise TimeoutError("test did not release multipart parser")
        return form

    async def pause_worker(function, *args, **kwargs):
        waiting.set()
        if not release.wait(timeout=15):
            raise TimeoutError("test did not release image slot")
        return await original_run_sync(function, *args, **kwargs)

    if wait_stage == "multipart":
        monkeypatch.setattr(
            follow_up_api, "_parse_evidence_form", pause_parser
        )
    else:
        monkeypatch.setattr(follow_up_api.to_thread, "run_sync", pause_worker)

    image = _jpeg()
    key = uuid4()
    try:
        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(
                world["reader"].post,
                _url(
                    world,
                    world["points"][0].source_point_id,
                    "follow-up-photos",
                ),
                headers={"Idempotency-Key": str(key)},
                data={
                    "sha256": hashlib.sha256(image).hexdigest(),
                    "capture_source": "library",
                },
                files={"file": ("follow-up.jpg", image, "image/jpeg")},
            )
            assert waiting.wait(timeout=15)
            with Session(engine) as concurrent:
                member = concurrent.scalar(
                    select(ProjectMember).where(
                        ProjectMember.project_id == world["project"].id,
                        ProjectMember.user_id == world["reader_user"].id,
                    )
                )
                assert member is not None
                # 降為查閱人員：失去 follow_up 權限。
                member.role = "viewer"
                concurrent.commit()
            release.set()
            response = future.result(timeout=20)
    finally:
        release.set()

    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == "permission.denied"
    assert (
        db_session.scalar(select(Evidence).where(Evidence.upload_key == key))
        is None
    )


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
    old_history_url = f"{_url(world, point_id)}?result_id={result.id}"
    old_history = world["admin"].get(old_history_url)
    assert old_history.status_code == 200, old_history.text
    assert [row["note"] for row in old_history.json()["items"]] == ["已改善"]

    answered_again = _put(
        world,
        {"outcome": "FAIL", "severity": "MINOR", "comment": "複查"},
        point_id=point_id,
    )
    assert answered_again.status_code == 201, answered_again.text
    new_result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == point_id,
            InspectionResult.voided_at.is_(None),
        )
    )
    assert new_result is not None and new_result.id != result.id
    old_history = world["admin"].get(old_history_url)
    assert old_history.status_code == 200, old_history.text
    assert [row["note"] for row in old_history.json()["items"]] == ["已改善"]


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


def test_inspector_can_add_photos_and_recheck_but_not_register_improved(
    db_session, make_client, monkeypatch, tmp_path
):
    """負責人裁定 10：查核人員以上可補拍改善照片、填複查結果；登記已
    改善仍限工程師以上，查閱人員什麼都不行。
    """
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    image = _jpeg()

    def upload(client):
        return client.post(
            _url(world, point_id, "follow-up-photos"),
            headers={"Idempotency-Key": str(uuid4())},
            data={
                "sha256": hashlib.sha256(image).hexdigest(),
                "capture_source": "library",
            },
            files={"file": ("follow-up.jpg", image, "image/jpeg")},
        )

    assert upload(world["reader"]).status_code == 403
    assert upload(world["outsider"]).status_code == 403
    photo = upload(world["field"])
    assert photo.status_code == 201, photo.text
    recheck = world["field"].post(
        _url(world, point_id),
        json={"outcome": "NOT_IMPROVED", "note": "仍需追蹤", "photo_ids": []},
    )
    assert recheck.status_code == 201, recheck.text
    improved = world["field"].post(
        _url(world, point_id),
        json={
            "outcome": "IMPROVED",
            "note": "完成",
            "photo_ids": [photo.json()["id"]],
        },
    )
    assert improved.status_code == 403
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role="engineer",
    )
    ok = world["field"].post(
        _url(world, point_id),
        json={
            "outcome": "IMPROVED",
            "note": "完成",
            "photo_ids": [photo.json()["id"]],
        },
    )
    assert ok.status_code == 201, ok.text
