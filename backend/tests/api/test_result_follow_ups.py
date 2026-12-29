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
    DeficiencyFollowUp,
    Evidence,
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from tests.api.query_count import select_count
from tests.api.result_payloads import not_applicable_result
from tests.api.test_completion_validation import _complete
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_inspection_planning_api import _dispatched_field_task
from tests.api.test_results_voiding import _change
from tests.api.test_results_write import _put, _result_world
from tests.fixed_roles import set_member_role


def _completed_defects(
    world, db_session, monkeypatch, tmp_path, outcomes=None, proxy=False
):
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    outcomes = outcomes or ["FAIL"] * len(world["points"])
    for point, outcome in zip(world["points"], outcomes, strict=True):
        body = (
            {"outcome": "FAIL", "severity": "MINOR", "comment": "待改善"}
            if outcome == "FAIL"
            else (
                not_applicable_result("未施作", kind="NONE")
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
    completed = _complete(
        world,
        {
            "proxy_entry": True,
            "actual_inspector_identity_type": "EXTERNAL",
            "actual_inspector": "DEMO 檢查人",
        }
        if proxy
        else None,
    )
    assert completed.status_code == 200, completed.text
    world["deficiency_ids"] = {
        row.source_point_id: row.id
        for row in db_session.scalars(
            select(ResultDeficiency).where(
                ResultDeficiency.task_id == UUID(world["task_id"])
            )
        )
    }
    return UUID(world["task_id"]), uploaded.json()["id"]


def _url(world, point_id, suffix="follow-ups"):
    if point_id not in world.get("deficiency_ids", {}):
        response = world["admin"].get(_deficiencies_url(world))
        assert response.status_code == 200, response.text
        world.setdefault("deficiency_ids", {}).update(
            {
                UUID(row["point_id"]): UUID(row["id"])
                for row in response.json()["items"]
            }
        )
    deficiency_id = world.get("deficiency_ids", {}).get(point_id, point_id)
    return (
        f"/api/v1/inspection-tasks/{world['task_id']}/deficiencies/"
        f"{deficiency_id}/{suffix}"
    )


def _deficiencies_url(world):
    return f"/api/v1/inspection-tasks/{world['task_id']}/deficiencies"


def _history_items(response, point_id):
    """由真實缺失集合取該點的改善列，不偽造HTTP狀態或回應。"""
    return [
        record
        for deficiency in response.json()["items"]
        if deficiency["point_id"] == str(point_id)
        for record in deficiency["follow_ups"]
    ]


def _photo_metadata(world, photo_id):
    response = world["admin"].get(
        f"/api/v1/inspection-tasks/{world['task_id']}/photos/{photo_id}"
    )
    assert response.status_code == 200, response.text
    return response.json()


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
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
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
    history = world["admin"].get(_deficiencies_url(world))
    assert history.status_code == 200, history.text
    history_photo_id = _history_items(history, point_id)[0]["photos"][0]
    assert history_photo_id == photo_id
    history_photo = _photo_metadata(world, photo_id)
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
    reader_list = world["reader"].get(_deficiencies_url(world))
    field_list = world["field"].get(_deficiencies_url(world))
    assert reader_list.status_code == 200, reader_list.text
    assert field_list.status_code == 200, field_list.text
    assert reader_list.json()["items"][0]["allowed_actions"] == []
    assert field_list.json()["items"][0]["allowed_actions"] == [
        "register_improving"
    ]
    url = _url(world, point_id)

    photo = None
    for outcome, note in [
        ("IMPROVING", "仍待處理"),
        ("IMPROVED", "已完成"),
        ("IMPROVING", "仍需追蹤"),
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
            headers={"Idempotency-Key": str(uuid4())},
            json={"state": outcome, "note": note, "photo_ids": photo_ids},
        )
        assert saved.status_code == 201, saved.text
        if outcome == "IMPROVED":
            task = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
            assert task.status_code == 200, task.text
            deficiency = task.json()["deficiency"]
            # 契約只有總數與未結案數；已改善數是兩者的差。
            assert deficiency["total"] - deficiency["open"] == 1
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
            assert points[0]["result"]["outcome"] == "FAIL"
            current = world["admin"].get(_deficiencies_url(world))
            assert current.status_code == 200, current.text
            records = _history_items(current, point_id)
            assert records[0]["state"] == "IMPROVED"
            assert len(records) == 2

    history = world["admin"].get(_deficiencies_url(world))
    assert history.status_code == 200, history.text
    history_photo_id = _history_items(history, point_id)[1]["photos"][0]
    history_photo = _photo_metadata(world, history_photo_id)
    assert photo is not None
    assert history_photo["image_version"] == photo.json()["image_version"]
    assert [row["state"] for row in _history_items(history, point_id)] == [
        "IMPROVING",
        "IMPROVED",
        "IMPROVING",
    ]
    result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == point_id
        )
    )
    assert result is not None
    saved_rows = list(
        db_session.scalars(
            select(DeficiencyFollowUp)
            .join(ResultDeficiency)
            .where(ResultDeficiency.result_id == result.id)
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
        {"project_id", "task_id", "point_id", "deficiency_id", "state", "note"}
        <= set(event.after)
        for event in events
    )
    task = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert task.json()["deficiency"]["total"] > 0
    assert (
        task.json()["deficiency"]["open"]
        == (task.json()["deficiency"]["total"])
    )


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
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "持續追蹤"},
    )
    assert saved.status_code == 201, saved.text
    history = world["reader"].get(_deficiencies_url(world))
    assert history.status_code == 200, history.text
    assert _history_items(history, point_id)[0]["state"] == "IMPROVING"
    follow_up = db_session.scalar(select(DeficiencyFollowUp))
    assert follow_up is not None
    snapshot = _history_items(history, point_id)[0]["created_by"]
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
    history_after_profile_change = world["reader"].get(
        _deficiencies_url(world)
    )
    assert history_after_profile_change.status_code == 200
    assert _history_items(history_after_profile_change, point_id)[0][
        "created_by"
    ] == (snapshot)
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
    assert points[0]["result"]["outcome"] == "FAIL"
    records = _history_items(history_after_profile_change, point_id)
    assert records[0]["state"] == "IMPROVING"
    assert len(records) == 1


def test_follow_up_invalid_targets_required_photo_and_authorization(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    url = _url(world, point_id)

    missing_photo = world["admin"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVED", "note": "完成", "photo_ids": []},
    )
    assert missing_photo.status_code == 422
    assert missing_photo.json()["error"]["code"] == (
        "deficiency.photo_required"
    )
    blank_note = world["admin"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "  ", "photo_ids": []},
    )
    assert blank_note.status_code == 422
    assert blank_note.json()["error"]["code"] == ("request.validation_failed")
    assert "/note" in {
        field["path"] for field in blank_note.json()["error"]["fields"]
    }

    unknown_target = world["admin"].post(
        _url(world, uuid4()),
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "追蹤", "photo_ids": []},
    )
    assert unknown_target.status_code == 404
    assert unknown_target.json()["error"]["code"] == ("resource.not_found")

    reader_denied = world["reader"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "追蹤", "photo_ids": []},
    )
    assert reader_denied.status_code == 403
    # 專案查核人員可填複查結果，但「登記已改善」限專案工程師以上
    # （負責人裁定 10）。
    inspect_improved = world["field"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVED", "note": "完成", "photo_ids": []},
    )
    assert inspect_improved.status_code == 403
    plain_denied = world["plain"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "追蹤", "photo_ids": []},
    )
    assert plain_denied.status_code == 403

    audit_rows = list(db_session.scalars(select(AuditLog)))
    assert not any(
        row.event_type == "inspection_result.follow_up_registered"
        for row in audit_rows
    )
    assert db_session.scalar(select(DeficiencyFollowUp)) is None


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
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
            "note": "完成",
            "photo_ids": [uploaded.json()["id"]],
        },
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["code"] == ("request.validation_failed")
    assert rejected.json()["error"]["fields"] == [
        {"path": "/photo_ids/0", "code": "field.invalid"}
    ]
    assert db_session.scalar(select(DeficiencyFollowUp)) is None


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
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "追蹤"},
    )
    assert register.status_code == 404
    assert register.json()["error"]["code"] == "resource.not_found"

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
    assert db_session.scalar(select(DeficiencyFollowUp)) is None


def test_follow_up_rejects_unknown_and_other_task_photos(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id

    _, other_task_id = _dispatched_field_task(world, "另一個照片任務")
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
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "state": "IMPROVED",
                "note": "完成",
                "photo_ids": [str(photo_id)],
            },
        )
        assert rejected.status_code == 422
        assert rejected.json()["error"]["code"] == (
            "request.validation_failed"
        )
        assert rejected.json()["error"]["fields"] == [
            {"path": "/photo_ids/0", "code": "field.invalid"}
        ]

    assert db_session.get(InspectionTask, task_id).status == "COMPLETED"
    assert db_session.scalar(select(DeficiencyFollowUp)) is None


@pytest.mark.parametrize("state", ["IN_PROGRESS", "CANCELLED", "ARCHIVED"])
def test_follow_up_requires_completed_unarchived_task(
    db_session, make_client, monkeypatch, tmp_path, state
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    task = db_session.get(InspectionTask, task_id)
    assert task is not None
    if state in {"IN_PROGRESS", "CANCELLED"}:
        task.status = "IN_PROGRESS"
        db_session.commit()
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
        world["project"].lifecycle_state = "ARCHIVED"
        db_session.commit()
    elif state == "CANCELLED":
        cancelled = world["admin"].post(
            f"/api/v1/inspection-tasks/{task_id}:cancel",
            json={"reason": "test cancellation"},
        )
        assert cancelled.status_code == 200, cancelled.text

    response = world["admin"].post(
        _url(world, world["points"][0].source_point_id),
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "追蹤", "photo_ids": []},
    )
    assert response.status_code == 409
    expected = (
        "project.archived"
        if state == "ARCHIVED"
        else "inspection_result.task_locked"
    )
    assert response.json()["error"]["code"] == expected, response.text
    assert db_session.scalar(select(DeficiencyFollowUp)) is None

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
    assert upload.status_code == 409
    assert upload.json()["error"]["code"] == expected, upload.text
    if state == "ARCHIVED":
        assert first_upload is not None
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
    import app.api.v1.evidence_follow_up as follow_up_api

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
    _completed_defects(
        world,
        db_session,
        monkeypatch,
        tmp_path,
        outcomes=["PASS", "FAIL", "NA"],
    )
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
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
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
    assert result is not None and result.voided_at is None
    follow_up = db_session.scalar(
        select(DeficiencyFollowUp)
        .join(ResultDeficiency)
        .where(ResultDeficiency.result_id == result.id)
    )
    assert follow_up is not None
    stored_photo = db_session.get(Evidence, UUID(photo.json()["id"]))
    assert stored_photo is not None
    assert stored_photo.follow_up_id == follow_up.id
    assert stored_photo.deleted_at is None and stored_photo.voided_at is None
    assert (
        db_session.get(InspectionTask, UUID(world["task_id"])).status
        == "COMPLETED"
    )
    history = world["admin"].get(_deficiencies_url(world))
    assert history.status_code == 200, history.text
    assert [row["note"] for row in _history_items(history, point_id)] == [
        "已改善"
    ]


def test_follow_up_and_audit_event_roll_back_together(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)

    def fail_audit(*args, **kwargs):
        raise RuntimeError("audit insert failed")

    monkeypatch.setattr(
        "app.services.result_deficiency_core.record_audit_event", fail_audit
    )
    with pytest.raises(RuntimeError, match="audit insert failed"):
        world["admin"].post(
            _url(world, world["points"][0].source_point_id),
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "state": "IMPROVING",
                "note": "追蹤",
                "photo_ids": [],
            },
        )
    db_session.rollback()
    assert db_session.scalar(select(DeficiencyFollowUp)) is None


def test_improved_count_list_queries_do_not_grow_with_task_page(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    for index in range(4):
        _dispatched_field_task(world, f"查詢計數任務 {index}")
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
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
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
    deficiency = task.json()["deficiency"]
    assert deficiency["total"] - deficiency["open"] == 1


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
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "state": "IMPROVED",
                "note": "已改善",
                "photo_ids": [photo.json()["id"]],
            },
        )
        assert registered.status_code == 201, registered.text

    detail = world["admin"].get(f"/api/v1/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["deficiency"] == {"total": 3, "open": 0}
    page = world["admin"].get(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks"
    )
    assert page.status_code == 200, page.text
    task_rows = [
        row for row in page.json()["items"] if row["id"] == str(task_id)
    ]
    assert task_rows[0]["deficiency"] == {"total": 3, "open": 0}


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
    assert photo.deficiency_id == world["deficiency_ids"][point_id]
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
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "仍需追蹤", "photo_ids": []},
    )
    assert recheck.status_code == 201, recheck.text
    improved = world["field"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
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
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "state": "IMPROVED",
            "note": "完成",
            "photo_ids": [photo.json()["id"]],
        },
    )
    assert ok.status_code == 201, ok.text


def test_legacy_result_follow_up_routes_are_removed(
    db_session, make_client, monkeypatch, tmp_path
):
    """改善只以缺失為入口，舊逐點側門不能繼續讀取或寫入。"""
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point = world["points"][0].source_point_id
    url = (
        f"/api/v1/inspection-tasks/{world['task_id']}/results/"
        f"{point}/follow-ups"
    )
    assert world["admin"].get(url).status_code == 404
    assert (
        world["admin"]
        .post(
            url,
            headers={"Idempotency-Key": str(uuid4())},
            json={"state": "IMPROVING", "note": "DEMO"},
        )
        .status_code
        == 404
    )


def test_deficiency_registration_is_idempotent_and_rejects_conflicts(
    db_session, make_client, monkeypatch, tmp_path
):
    """同缺失同鍵原樣回放，不同內容不能覆蓋既有改善或重複稽核。"""
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    url = _url(world, world["points"][0].source_point_id)
    headers = {"Idempotency-Key": str(uuid4())}
    body = {"state": "IMPROVING", "method": "RETEST", "note": "DEMO"}
    first = world["admin"].post(url, headers=headers, json=body)
    assert first.status_code == 201, first.text
    replay = world["admin"].post(url, headers=headers, json=body)
    assert replay.status_code == 200, replay.text
    assert replay.headers["Idempotent-Replay"] == "true"
    assert replay.json() == first.json()
    conflict = world["admin"].post(
        url, headers=headers, json={**body, "note": "其他內容"}
    )
    assert conflict.status_code == 409, conflict.text
    assert (
        conflict.json()["error"]["code"] == "deficiency.idempotency_conflict"
    )
    assert len(db_session.scalars(select(DeficiencyFollowUp)).all()) == 1
    assert (
        len(
            db_session.scalars(
                select(AuditLog).where(
                    AuditLog.event_type
                    == "inspection_result.follow_up_registered"
                )
            ).all()
        )
        == 1
    )


def test_deficiency_replay_is_bound_to_the_original_actor(
    db_session, make_client, monkeypatch, tmp_path
):
    """重送保護綁登入者：原登記者重放得 200，其他登入者得 409。"""
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    url = _url(world, world["points"][0].source_point_id)
    headers = {"Idempotency-Key": str(uuid4())}
    body = {"state": "IMPROVING", "method": "RETEST", "note": "DEMO"}
    first = world["admin"].post(url, headers=headers, json=body)
    assert first.status_code == 201, first.text

    other = world["field"].post(url, headers=headers, json=body)

    assert other.status_code == 409, other.text
    assert other.json()["error"]["code"] == "deficiency.idempotency_conflict"
    assert "Idempotent-Replay" not in other.headers
    assert first.json()["id"] not in other.text
    again = world["admin"].post(url, headers=headers, json=body)
    assert again.status_code == 200, again.text
    assert again.json() == first.json()
    assert len(db_session.scalars(select(DeficiencyFollowUp)).all()) == 1


@pytest.mark.parametrize("reader", ["reader", "field"])
@pytest.mark.parametrize("voided", [False, True])
def test_deficiency_history_http_respects_actual_role(
    db_session, make_client, monkeypatch, tmp_path, reader, voided
):
    """A1 四格：查閱人員不能從缺失改善側門取得失效結果。"""
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    saved = world["admin"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "note": "DEMO 歷史"},
    )
    assert saved.status_code == 201, saved.text
    if voided:
        result = db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.task_id == task_id,
                InspectionResult.source_point_id == point_id,
            )
        )
        assert result is not None
        result.voided_at = utc_now()
        result.void_reason = "STANDARD_CHANGED"
        db_session.commit()
    response = world[reader].get(_deficiencies_url(world))
    assert response.status_code == 200, response.text
    records = _history_items(response, point_id)
    assert bool(records) == (reader == "field" or not voided)
    if records:
        assert records[0]["note"] == "DEMO 歷史"


@pytest.mark.parametrize("proxy", [False, True])
def test_manual_deficiency_requires_completed_fail_and_engineer(
    db_session, make_client, monkeypatch, tmp_path, proxy
):
    world = _result_world(db_session, make_client)
    task_id, _ = _completed_defects(
        world,
        db_session,
        monkeypatch,
        tmp_path,
        outcomes=["FAIL", "PASS", "PASS"],
        proxy=proxy,
    )
    point_id = world["points"][0].source_point_id
    url = f"/api/v1/inspection-tasks/{task_id}/results/{point_id}/deficiencies"
    for severity in ("OMITTED", None, "INVALID"):
        invalid_body: dict[str, object] = {"description": "DEMO 缺失"}
        if severity != "OMITTED":
            invalid_body["severity"] = severity
        invalid = world["admin"].post(
            url,
            headers={"Idempotency-Key": str(uuid4())},
            json=invalid_body,
        )
        assert invalid.status_code == 422, invalid.text
    body = {
        "place_note": " 東側第 2 跨 ",
        "description": " 吊架鬆脫 ",
        "severity": "MODERATE",
    }

    denied = world["field"].post(url, json=body)
    assert denied.status_code == 403, denied.text
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["reader_user"].id,
        role="engineer",
    )
    created = world["reader"].post(
        url, headers={"Idempotency-Key": str(uuid4())}, json=body
    )
    assert created.status_code == 201, created.text
    assert created.json()["seq"] == 2
    assert created.json()["origin"] == "MANUAL"
    assert created.json()["place_note"] == "東側第 2 跨"
    assert created.json()["description"] == "吊架鬆脫"
    assert created.json()["severity"] == "MODERATE"

    pass_result = world["admin"].post(
        f"/api/v1/inspection-tasks/{task_id}/results/"
        f"{world['points'][1].source_point_id}/deficiencies",
        headers={"Idempotency-Key": str(uuid4())},
        json={"description": "不應新增", "severity": "SEVERE"},
    )
    assert pass_result.status_code == 404
    another = world["reader"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"description": "合法", "severity": "SEVERE"},
    )
    assert another.status_code == 201, another.text
    assert another.json()["seq"] == 3
    assert another.json()["severity"] == "SEVERE"


@pytest.mark.parametrize(
    ("inspection_type", "allowed", "denied"),
    [
        (
            "INTAKE",
            ["RETURN", "EXCHANGE", "RECHECK", "OTHER", None, "OMITTED"],
            "REPAIR",
        ),
        ("BUILD", ["REPAIR", "REWORK", "OTHER", None, "OMITTED"], "RETURN"),
        ("TEST", ["RETEST", "OTHER", None, "OMITTED"], "REPAIR"),
    ],
)
def test_follow_up_method_is_limited_by_task_type(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    inspection_type,
    allowed,
    denied,
):
    world = _result_world(db_session, make_client)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task is not None
    if inspection_type == "BUILD":
        zone = world["admin"].post(
            f"/api/v1/projects/{world['project'].id}/zones",
            json={"name": "DEMO 施工區"},
        )
        assert zone.status_code == 201, zone.text
        task.zone_id = UUID(zone.json()["id"])
    task.inspection_type = inspection_type
    db_session.commit()
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    url = _url(world, world["points"][0].source_point_id)

    rejected = world["admin"].post(
        url,
        headers={"Idempotency-Key": str(uuid4())},
        json={"state": "IMPROVING", "method": denied, "note": "DEMO"},
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["code"] == "deficiency.method_not_allowed"
    for method in allowed:
        body = {"state": "IMPROVING", "note": "DEMO"}
        if method != "OMITTED":
            body["method"] = method
        accepted = world["admin"].post(
            url,
            headers={"Idempotency-Key": str(uuid4())},
            json=body,
        )
        assert accepted.status_code == 201, accepted.text


def test_follow_up_replay_rechecks_role_and_rejects_duplicate_photos(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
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
    key = str(uuid4())
    body = {
        "state": "IMPROVED",
        "note": "已完成",
        "photo_ids": [photo.json()["id"]],
    }
    saved = world["admin"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": key},
        json=body,
    )
    assert saved.status_code == 201, saved.text
    replay = world["admin"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": key},
        json=body,
    )
    assert replay.status_code == 200, replay.text
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role="inspector",
    )
    revoked = world["field"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": key},
        json=body,
    )
    assert revoked.status_code == 403

    unused_photo = world["admin"].post(
        _url(world, point_id, "follow-up-photos"),
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "capture_source": "library",
        },
        files={"file": ("follow-up.jpg", image, "image/jpeg")},
    )
    assert unused_photo.status_code == 201, unused_photo.text
    duplicate_photo = world["admin"].post(
        _url(world, point_id),
        headers={"Idempotency-Key": str(uuid4())},
        json={
            **body,
            "photo_ids": [unused_photo.json()["id"]] * 2,
        },
    )
    assert duplicate_photo.status_code == 422
    assert duplicate_photo.json()["error"]["fields"] == [
        {"path": "/photo_ids/1", "code": "field.invalid"}
    ]
    assert (
        db_session.get(Evidence, UUID(unused_photo.json()["id"])).follow_up_id
        is None
    )


def test_follow_up_photo_upload_checks_bytes_before_replay(
    db_session, make_client, monkeypatch, tmp_path
):
    world = _result_world(db_session, make_client)
    _completed_defects(world, db_session, monkeypatch, tmp_path)
    point_id = world["points"][0].source_point_id
    key = str(uuid4())
    first_image = _jpeg()
    request = {
        "headers": {"Idempotency-Key": key},
        "data": {
            "sha256": hashlib.sha256(first_image).hexdigest(),
            "capture_source": "library",
        },
    }
    path = _url(world, point_id, "follow-up-photos")
    first = world["admin"].post(
        path,
        **request,
        files={"file": ("follow-up.jpg", first_image, "image/jpeg")},
    )
    assert first.status_code == 201, first.text
    same = world["admin"].post(
        path,
        **request,
        files={"file": ("follow-up.jpg", first_image, "image/jpeg")},
    )
    assert same.status_code == 200, same.text
    for source in (None, "invalid"):
        data = {"sha256": request["data"]["sha256"]}
        if source is not None:
            data["capture_source"] = source
        invalid = world["admin"].post(
            path,
            headers={"Idempotency-Key": str(uuid4())},
            data=data,
            files={"file": ("follow-up.jpg", first_image, "image/jpeg")},
        )
        assert invalid.status_code == 422, invalid.text
    missing = world["admin"].post(
        path,
        headers={"Idempotency-Key": str(uuid4())},
        data=request["data"],
    )
    assert missing.status_code == 422, missing.text
    invalid_image = b"DEMO not JPEG"
    invalid = world["admin"].post(
        path,
        headers={"Idempotency-Key": str(uuid4())},
        data={
            **request["data"],
            "sha256": hashlib.sha256(invalid_image).hexdigest(),
        },
        files={"file": ("follow-up.jpg", invalid_image, "image/jpeg")},
    )
    assert invalid.status_code == 422, invalid.text
    assert invalid.json()["error"]["code"] == "evidence.invalid_image"
    changed_image = _jpeg() + b"changed"
    changed = world["admin"].post(
        path,
        **request,
        files={"file": ("follow-up.jpg", changed_image, "image/jpeg")},
    )
    assert changed.status_code == 422, changed.text
    assert changed.json()["error"]["code"] == "evidence.sha256_mismatch"
    for data, payload in (
        (
            {
                **request["data"],
                "sha256": hashlib.sha256(changed_image).hexdigest(),
            },
            changed_image,
        ),
        ({**request["data"], "caption": "DEMO changed"}, first_image),
    ):
        conflict = world["admin"].post(
            path,
            headers=request["headers"],
            data=data,
            files={"file": ("follow-up.jpg", payload, "image/jpeg")},
        )
        assert conflict.status_code == 409, conflict.text
        assert conflict.json()["error"]["code"] == (
            "evidence.idempotency_conflict"
        )
    other = _url(world, world["points"][1].source_point_id, "follow-up-photos")
    conflict = world["admin"].post(
        other,
        **request,
        files={"file": ("follow-up.jpg", first_image, "image/jpeg")},
    )
    assert conflict.status_code == 409, conflict.text
    assert conflict.json()["error"]["code"] == "evidence.idempotency_conflict"
    assert (
        len(
            db_session.scalars(
                select(Evidence).where(Evidence.upload_key == UUID(key))
            ).all()
        )
        == 1
    )


def test_manual_deficiency_validates_task_result_and_text(
    db_session, make_client, monkeypatch, tmp_path
):
    """SHT-AC73：只收已完成單的有效 FAIL，並保留說明與位置邊界。"""
    world = _result_world(db_session, make_client)
    point_id = world["points"][0].source_point_id
    prefix = f"/api/v1/inspection-tasks/{world['task_id']}/results"
    url = f"{prefix}/{point_id}/deficiencies"
    body = {"description": "DEMO 另一處", "severity": "MINOR"}
    locked = world["admin"].post(
        url, headers={"Idempotency-Key": str(uuid4())}, json=body
    )
    assert locked.status_code == 409, locked.text
    assert locked.json()["error"]["code"] == "inspection_result.task_locked"
    _completed_defects(
        world,
        db_session,
        monkeypatch,
        tmp_path,
        outcomes=["FAIL", "PASS", "NA"],
    )
    for changes in (
        {"description": " "},
        {"description": "x" * 1001},
        {"place_note": "x" * 201},
    ):
        invalid = world["admin"].post(
            url,
            headers={"Idempotency-Key": str(uuid4())},
            json={**body, **changes},
        )
        assert invalid.status_code == 422, invalid.text
    for point in world["points"][1:]:
        denied = world["admin"].post(
            f"{prefix}/{point.source_point_id}/deficiencies",
            headers={"Idempotency-Key": str(uuid4())},
            json=body,
        )
        assert denied.status_code == 404, denied.text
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
    denied = world["admin"].post(
        url, headers={"Idempotency-Key": str(uuid4())}, json=body
    )
    assert denied.status_code == 404, denied.text
    assert (
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type
                == "inspection_result.deficiency_registered"
            )
        ).all()
        == []
    )
