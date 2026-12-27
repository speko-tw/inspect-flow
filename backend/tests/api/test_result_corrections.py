"""CMV-AC13～AC16、AC26：完成後更正的真實 HTTP 與交易驗收。"""

import hashlib
import io
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import (
    AuditLog,
    Evidence,
    EvidencePointLink,
    EvidenceVariant,
    InspectionResult,
    InspectionTask,
    ResultMeasurement,
    TaskCorrection,
)
from app.services import result_corrections as service
from app.services.evidence_office import register_report_reference_checker
from app.storage import LocalStorage
from tests.api.result_payloads import not_applicable_result
from tests.api.test_completion_validation import _complete, _member_id
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_results_write import (
    _measurement_fields,
    _put,
    _result_world,
)
from tests.fixed_roles import set_member_role


def _world(db, make_client, monkeypatch, tmp_path, *, complete=True):
    """透過結果、照片與完成 API 建立合法任務，避免只改狀態假裝完成。"""
    tmp_path = tmp_path / "photos"
    w = _result_world(db, make_client)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    fields = _measurement_fields(db, w)
    for i, point in enumerate(w["points"]):
        body: dict = {"outcome": "PASS", "comment": "原註解"}
        if i == 0:
            body["measurements"] = [
                {"field_id": str(field.source_field_id), "value": value}
                for field, value in zip(
                    fields, ("3.30", "原文字"), strict=True
                )
            ]
        elif i == 1:
            body = {"outcome": "FAIL", "severity": "MINOR", "comment": "缺失"}
        else:
            body = not_applicable_result("無法量測")
        result = _put(w, body, point_id=point.source_point_id)
        assert result.status_code == 201, result.text
    photo = _upload(
        w,
        w["task_id"],
        w["task_item"].id,
        [p.source_point_id for p in w["points"][:2]],
        _jpeg(),
        uuid4(),
        caption="原註記",
    )
    assert photo.status_code == 201, photo.text
    if complete:
        completed = _complete(w)
        assert completed.status_code == 200, completed.text
    w.update(db=db, root=tmp_path, fields=fields, photo=photo.json())
    return w


def _path(w, point=0):
    return (
        f"/api/v1/inspection-tasks/{w['task_id']}/results/"
        f"{w['points'][point].source_point_id}"
    )


def _photo_path(w):
    return f"/api/v1/inspection-tasks/{w['task_id']}/photos/{w['photo']['id']}"


def _history(w, **params):
    response = w["admin"].get(
        f"/api/v1/inspection-tasks/{w['task_id']}/corrections", params=params
    )
    assert response.status_code == 200, response.text
    return response.json()


def _logs(w):
    w["db"].expire_all()
    return (
        w["db"]
        .scalars(
            select(AuditLog)
            .where(
                AuditLog.event_type == "inspection_task.corrected",
                AuditLog.entity_id == UUID(w["task_id"]),
            )
            .order_by(AuditLog.created_at, AuditLog.id)
        )
        .all()
    )


def _replacement(w, *, client=None, content=None, key=None, **changes):
    if content is None:
        out = io.BytesIO()
        Image.new("RGB", (1200, 800), (150, 60, 40)).save(out, "JPEG")
        content = out.getvalue()
    data = {
        "sha256": hashlib.sha256(content).hexdigest(),
        "expected_sha256": w["photo"]["variants"]["field"]["sha256"],
        "reason": "修正照片",
        "capture_source": "library",
        "captured_at": "2026-01-01T00:00:00Z",
    }
    data.update(changes)
    return (client or w["field"]).put(
        _photo_path(w) + "/field-version",
        headers={"Idempotency-Key": str(key or uuid4())},
        data=data,
        files={"file": ("field.jpg", content, "image/jpeg")},
    )


def test_partial_result_history_snapshot_actor_and_unchanged(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    original = (task.status, task.completed_at, task.completed_by)
    changed = w["field"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "新註解",
            "measurements": [
                {
                    "field_id": str(w["fields"][1].source_field_id),
                    "value": "新文字",
                }
            ],
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["revision"] == 2
    assert changed.json()["outcome"] == "PASS"
    records = _history(w)["items"]
    assert len(records) == 1
    record = records[0]
    assert record["is_original_inspector"] is True
    assert record["target_type"] == "RESULT"
    assert set(record["before"]) == {
        "comment",
        f"measurement:{w['fields'][1].source_field_id}",
    }
    assert record["before"]["comment"] == "原註解"
    assert record["after"]["comment"] == "新註解"
    snapshot = record["corrected_by"]
    w["field_user"].name_zh = "後來姓名"
    db_session.commit()
    assert _history(w)["items"][0]["corrected_by"] == snapshot
    # 重開後再由別人完成，也不能改寫先前更正當時的原檢查人判定。
    task.completed_by = w["field_user_two"].id
    db_session.commit()
    assert _history(w)["items"][0]["is_original_inspector"] is True
    task.completed_by = w["field_user"].id
    db_session.commit()
    for body, code, status in (
        (
            {
                "reason": "測試更正原因",
                "expected_revision": 2,
                "comment": "新註解",
            },
            "correction_unchanged",
            422,
        ),
        (
            {
                "reason": "測試更正原因",
                "expected_revision": 1,
                "comment": "衝突",
            },
            "revision_conflict",
            409,
        ),
        (
            {
                "reason": "測試更正原因",
                "expected_revision": 2,
                "outcome": "NA",
            },
            "correction_not_allowed",
            422,
        ),
        (
            {
                "reason": "測試更正原因",
                "expected_revision": 2,
                "severity": None,
            },
            "correction_not_allowed",
            422,
        ),
    ):
        response = w["field"].patch(_path(w), json=body)
        assert response.status_code == status, response.text
        assert response.json()["error"]["code"] == "inspection_result." + code
        if status == 409:
            assert response.json()["current"] == changed.json()
    logs = _logs(w)
    assert len(logs) == 1
    assert logs[0].project_id == w["project"].id
    assert logs[0].created_by == w["field_user"].id
    assert logs[0].after["values"] == record["after"]
    db_session.refresh(task)
    assert original == (
        task.status,
        task.completed_at,
        task.completed_by,
    )
    assert (
        db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.source_point_id
                == w["points"][0].source_point_id
            )
        ).revision
        == 2
    )


@pytest.mark.parametrize(
    ("case", "completer_is_original", "proxied_is_original"),
    [
        ("none", True, False),
        ("member", False, True),
        ("external_same_name", False, False),
    ],
)
def test_original_inspector_follows_completion_identity_key(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    case,
    completer_is_original,
    proxied_is_original,
):
    """CMV-AC36：代登成員以 ProjectMember 對應的人判定，外部同名不算。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path, complete=False)
    proxied = w["field_user_two"]
    body: dict = {}
    if case == "member":
        body = {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, w["project"], proxied
            ),
        }
    elif case == "external_same_name":
        # 外部人員的姓名與系統成員相同，也不得被視為同一人。
        body = {
            "proxy_entry": True,
            "actual_inspector": proxied.name_zh,
            "actual_inspector_identity_type": "EXTERNAL",
        }
    completed = _complete(w, body or None)
    assert completed.status_code == 200, completed.text
    revision = 1
    for client, expected in (
        (w["field"], completer_is_original),
        (w["field_two"], proxied_is_original),
    ):
        response = client.patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": revision,
                "comment": f"更正 {revision}",
            },
        )
        assert response.status_code == 200, response.text
        revision += 1
        latest = _history(w)["items"][-1]
        assert latest["is_original_inspector"] is expected
    flags = [r["is_original_inspector"] for r in _history(w)["items"]]
    # 任務重開再由別人完成：已保存的判定不得被改寫。
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    task.completed_by = w["field_user_two"].id
    task.proxy_entry = False
    task.actual_inspector = None
    task.actual_inspector_identity_type = None
    task.actual_inspector_project_member_id = None
    db_session.commit()
    assert [r["is_original_inspector"] for r in _history(w)["items"]] == flags


def test_member_proxy_original_inspector_is_resolved_at_correction_time(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """被代登的成員之後才更正：判定依完成紀錄，不看任務完成者。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path, complete=False)
    completed = _complete(
        w,
        {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, w["project"], w["field_user_two"]
            ),
        },
    )
    assert completed.status_code == 200, completed.text
    # 管理員（內業）不是原檢查人，被代登者本人才是。
    response = w["field_two"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "本人更正",
        },
    )
    assert response.status_code == 200, response.text
    row = db_session.scalars(select(TaskCorrection)).one()
    assert row.is_original_inspector is True


def test_proxied_member_removed_is_not_original_until_added_again(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """CMV-R11：移出期間不是原檢查人；同一人重新加入（換新成員鍵）判回本人。"""
    from app.models import ProjectMember

    w = _world(db_session, make_client, monkeypatch, tmp_path, complete=False)
    proxied = w["field_user_two"]
    old_id = _member_id(db_session, w["project"], proxied)
    completed = _complete(
        w,
        {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": old_id,
        },
    )
    assert completed.status_code == 200, completed.text
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert task.actual_inspector_user_id == proxied.id
    member = db_session.get(ProjectMember, UUID(old_id))
    old_role = member.role
    admin_id = w["admin_user"].id
    db_session.delete(member)
    db_session.commit()
    # 移出期間：不是專案成員，不能算原檢查人。
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert service._is_original_inspector(db_session, task, proxied) is False
    # 重新加入會得到新的 ProjectMember id，但仍是同一個使用者。
    db_session.add(
        ProjectMember(
            project_id=w["project"].id,
            user_id=proxied.id,
            created_by=admin_id,
            updated_by=admin_id,
            role=old_role,
        )
    )
    db_session.commit()
    assert _member_id(db_session, w["project"], proxied) != old_id
    response = w["field_two"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "重新加入後更正",
        },
    )
    assert response.status_code == 200, response.text
    assert _history(w)["items"][-1]["is_original_inspector"] is True


def test_numbers_reason_matrix_and_partial_field_validation(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    field_id = str(w["fields"][0].source_field_id)
    for value, reason, error in (
        ("3.40", None, ("/reason", "required")),
        ("NaN", "修正", ("/measurements/0/value", "invalid")),
        ("1e3", "修正", ("/measurements/0/value", "invalid")),
        ("3.40", "x" * 201, ("/reason", "too_long")),
    ):
        response = w["field"].patch(
            _path(w),
            json={
                "expected_revision": 1,
                "reason": reason,
                "measurements": [{"field_id": field_id, "value": value}],
            },
        )
        assert response.status_code == 422, response.text
        assert {
            "path": error[0],
            "code": "field." + error[1],
        } in response.json()["error"]["fields"]
    good = w["field"].patch(
        _path(w),
        json={
            "expected_revision": 1,
            "reason": "儀器讀數修正",
            "measurements": [{"field_id": field_id, "value": "3.40"}],
        },
    )
    assert good.status_code == 200, good.text
    assert {m["value"] for m in good.json()["measurements"]} == {
        "3.40",
        "原文字",
    }
    invalid = w["field"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 2,
            "na_reason": "不適用",
        },
    )
    assert invalid.status_code == 422
    assert invalid.json()["error"]["fields"] == [
        {"path": "/na_reason", "code": "field.invalid"}
    ]
    assert (
        w["field"]
        .patch(
            _path(w, 1),
            json={
                "reason": "測試更正原因",
                "expected_revision": 1,
                "comment": " ",
            },
        )
        .status_code
        == 422
    )
    assert (
        w["field"]
        .patch(
            _path(w, 2),
            json={
                "reason": "測試更正原因",
                "expected_revision": 1,
                "na_reason": "尚未施作",
            },
        )
        .status_code
        == 200
    )
    assert len(_history(w)["items"]) == 2


def test_access_status_and_history_permission_matrix(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    read_url = f"/api/v1/inspection-tasks/{w['task_id']}/corrections"
    for client in (w["reader"], w["outsider"]):
        assert (
            client.patch(
                _path(w),
                json={
                    "reason": "測試更正原因",
                    "expected_revision": 1,
                    "comment": "改",
                },
            ).status_code
            == 403
        )
    # 更正歷史限專案查核人員以上（inspection_result.read_history）。
    assert w["reader"].get(read_url).status_code == 403
    assert w["outsider"].get(read_url).status_code == 403
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    assert task is not None
    task.status = "DRAFT"
    db_session.commit()
    assert w["reader"].get(read_url).status_code == 404
    assert w["outsider"].get(read_url).status_code == 404
    for status in ("PENDING", "COMPLETED"):
        task.status = status
        db_session.commit()
        assert w["reader"].get(read_url).status_code == 403
        assert w["outsider"].get(read_url).status_code == 403
    task.status = "COMPLETED"
    db_session.commit()
    # U4 使用具更正權的固定角色（查核人員），不依靠 Admin 放行。
    set_member_role(
        db_session,
        project_id=w["project"].id,
        user_id=w["reader_user"].id,
        role="inspector",
    )
    response = w["reader"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "內業更正",
        },
    )
    assert response.status_code == 200, response.text
    assert _history(w)["items"][0]["is_original_inspector"] is False
    db_session.expire_all()
    unchanged_measurements = db_session.scalars(
        select(ResultMeasurement)
    ).all()
    assert len(unchanged_measurements) == 2
    assert {m.updated_by for m in unchanged_measurements} == {
        w["field_user"].id
    }
    assert (
        w["admin"]
        .patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": 2,
                "comment": "管理更正",
            },
        )
        .status_code
        == 200
    )
    # 失去專案角色後立即不能更正。
    set_member_role(
        db_session,
        project_id=w["project"].id,
        user_id=w["reader_user"].id,
        role=None,
    )
    denied = w["reader"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 3,
            "comment": "拒絕",
        },
    )
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "permission.denied"
    assert len(_history(w)["items"]) == 2
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    for state in ("IN_PROGRESS", "CANCELLED"):
        with db_session.no_autoflush:
            task.status = state
            task.cancelled_from_status = (
                "IN_PROGRESS" if state == "CANCELLED" else None
            )
            task.cancellation_reason = "取消" if state == "CANCELLED" else None
            task.cancelled_at = utc_now() if state == "CANCELLED" else None
            task.cancelled_by = (
                task.updated_by if state == "CANCELLED" else None
            )
        db_session.commit()
        response = w["admin"].patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": 3,
                "comment": "拒絕",
            },
        )
        assert response.status_code == 409, response.text
    with db_session.no_autoflush:
        task.status = "COMPLETED"
        task.cancelled_from_status = None
        task.cancellation_reason = None
        task.cancelled_at = task.cancelled_by = None
        w["project"].lifecycle_state = "ARCHIVED"
        w["project"].archived_at = utc_now()
    db_session.commit()
    archived = w["admin"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 3,
            "comment": "拒絕",
        },
    )
    assert archived.status_code == 409, archived.text
    assert archived.json()["error"]["code"] == "project.archived"


def test_caption_conflict_noop_and_report_reference(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    try:
        register_report_reference_checker(lambda db, photo: True)
        url = _photo_path(w) + "/caption"
        response = w["field_two"].put(
            url,
            json={
                "reason": "測試更正原因",
                "expected_caption": "原註記",
                "caption": "新註記",
            },
        )
        assert response.status_code == 200, response.text
        assert _history(w)["items"][0]["is_original_inspector"] is False
        for expected, caption, status in (
            ("原註記", "另一註記", 409),
            ("新註記", "新註記", 422),
            ("新註記", None, 200),
        ):
            response = w["field"].put(
                url,
                json={
                    "reason": "測試更正原因",
                    "expected_caption": expected,
                    "caption": caption,
                },
            )
            assert response.status_code == status, response.text
            if status == 409:
                assert response.json()["current"] == {"caption": "新註記"}
        logs = _logs(w)
        assert len(logs) == 2
        assert [log.created_by for log in logs] == [
            w["field_user_two"].id,
            w["field_user"].id,
        ]
        assert all(log.after["target_type"] == "PHOTO_CAPTION" for log in logs)
        locked = _replacement(w)
        assert locked.status_code == 409, locked.text
        assert locked.json()["error"]["code"] == "evidence.photo_locked"
    finally:
        register_report_reference_checker(None)


def test_replace_two_versions_idempotency_source_and_office_reset(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    photo_id = UUID(w["photo"]["id"])
    photo = db_session.get(Evidence, photo_id)
    layer = deepcopy(photo.label_layer)
    layer["overrides"] = {"project_name": "覆寫工程"}
    edited = w["admin"].put(
        _photo_path(w) + "/office-version",
        json={"rotation": 90, "layer": layer},
    )
    assert edited.status_code == 200, edited.text
    key = uuid4()
    first = _replacement(w, key=key)
    assert first.status_code == 200, first.text
    assert (
        first.json()["variants"]["field"]["sha256"]
        != w["photo"]["variants"]["field"]["sha256"]
    )
    assert first.json()["image_version"] != w["photo"]["image_version"]
    assert (
        first.json()["image_version"]
        != first.json()["variants"]["field"]["sha256"]
    )
    readback = w["field"].get(
        f"/api/v1/field/inspection-tasks/{w['task_id']}/photos"
    )
    assert readback.status_code == 200, readback.text
    saved = next(
        p for p in readback.json()["items"] if p["id"] == str(photo_id)
    )
    assert saved["image_version"] == first.json()["image_version"]
    replay = _replacement(w, key=key)
    assert replay.status_code == 200 and replay.json() == first.json()
    assert _replacement(w, key=key, reason="另一原因").status_code == 409
    assert _replacement(w).status_code == 409
    db_session.expire_all()
    variants = db_session.scalars(
        select(EvidenceVariant).where(EvidenceVariant.evidence_id == photo_id)
    ).all()
    assert len(list(w["root"].iterdir())) == 2
    assert {str(v.storage_key) for v in variants} == {
        p.name for p in w["root"].iterdir()
    }
    office = next(v for v in variants if v.variant_type == "OFFICE")
    assert office.edit_params == {}
    assert office.edited_by is office.edited_at is None
    photo = db_session.get(Evidence, photo_id)
    assert photo.label_layer == layer
    assert photo.label_source["uploader_name"] == w["field_user"].name_zh
    assert photo.label_source["project_name"] == w["project"].name
    assert photo.capture_source == "library"
    record = _history(w)["items"][0]
    assert set(record["before"]) == {"sha256", "byte_size"}
    assert "storage_key" not in str(record)
    logs = _logs(w)
    assert len(logs) == 1
    assert logs[0].created_by == w["field_user"].id
    assert logs[0].after["target_type"] == "PHOTO_FIELD_VERSION"
    assert record["target_type"] == "PHOTO_FIELD_VERSION"


@pytest.mark.parametrize(
    "failure",
    [
        "reason",
        "jpeg",
        "trailing",
        "sha",
        "stale",
        "audit",
        "delete",
        "commit",
    ],
)
def test_replacement_failure_leaves_rows_and_files_unchanged(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    failure,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    old_files = {p.name: p.read_bytes() for p in w["root"].iterdir()}
    changes = {}
    if failure == "reason":
        changes["reason"] = " "
    elif failure == "jpeg":
        changes["content"] = b"not a jpeg"
    elif failure == "trailing":
        # FEV-R06：EOI 後的資料不得經更正取代混入新 FIELD。
        changes["content"] = _jpeg() + b"\x00trailing"
    elif failure == "sha":
        changes["sha256"] = "0" * 64
    elif failure == "stale":
        changes["expected_sha256"] = "0" * 64

    def fail(*args, **kwargs):
        raise RuntimeError("injected failure")

    if failure == "audit":
        monkeypatch.setattr(service, "record_audit_event", fail)
    elif failure == "delete":
        original = LocalStorage.delete
        calls = []

        def remove_then_fail(self, key):
            original(self, key)
            calls.append(key)
            if len(calls) == 1:
                fail()

        monkeypatch.setattr(LocalStorage, "delete", remove_then_fail)
    elif failure == "commit":
        original_commit = Session.commit

        def fail_commit(session):
            if any(
                isinstance(row, TaskCorrection)
                for row in session.identity_map.values()
            ):
                fail()
            return original_commit(session)

        monkeypatch.setattr(Session, "commit", fail_commit)
    if failure == "delete":
        # 舊檔清理在提交後；清理故障不得撤銷已完成的照片更正。
        response = _replacement(w, **changes)
        assert response.status_code == 200, response.text
        db_session.expire_all()
        variants = db_session.scalars(
            select(EvidenceVariant).where(
                EvidenceVariant.evidence_id == UUID(w["photo"]["id"])
            )
        ).all()
        assert len(variants) == 2
        assert {str(row.storage_key) for row in variants} == {
            path.name for path in w["root"].iterdir()
        }
        for row in variants:
            content = (w["root"] / str(row.storage_key)).read_bytes()
            assert hashlib.sha256(content).hexdigest() == row.sha256
        assert len(_history(w)["items"]) == len(_logs(w)) == 1
        assert (
            response.json()["variants"]["field"]["sha256"]
            != (w["photo"]["variants"]["field"]["sha256"])
        )
        return
    if failure in {"audit", "commit"}:
        with pytest.raises(RuntimeError, match="injected failure"):
            _replacement(w, **changes)
    else:
        response = _replacement(w, **changes)
        assert response.status_code == (409 if failure == "stale" else 422), (
            response.text
        )
        if failure == "stale":
            assert response.json()["current"] == {
                "sha256": w["photo"]["variants"]["field"]["sha256"]
            }
        if failure == "trailing":
            assert response.json()["error"]["code"] == (
                "evidence.invalid_image"
            )
            assert response.json()["error"]["details"] == {
                "reason": "trailing_data"
            }
    assert {p.name: p.read_bytes() for p in w["root"].iterdir()} == old_files
    assert _history(w)["items"] == []
    assert _logs(w) == []
    row = db_session.scalar(
        select(EvidenceVariant).where(EvidenceVariant.variant_type == "FIELD")
    )
    assert row.sha256 == w["photo"]["variants"]["field"]["sha256"]


def test_replacement_checks_sha_before_trailing_data(
    db_session, make_client, monkeypatch, tmp_path
):
    """FEV-R06、AC07：更正取代與一般上傳同序，SHA 不符先回既有錯誤。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    old_files = {p.name: p.read_bytes() for p in w["root"].iterdir()}
    response = _replacement(
        w, content=_jpeg() + b"\x00trailing", sha256="0" * 64
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "evidence.sha256_mismatch"
    assert {p.name: p.read_bytes() for p in w["root"].iterdir()} == old_files


def test_result_audit_failure_rolls_back_values_version_and_history(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    original = service.record_audit_event

    def fail_after_event(*args, **kwargs):
        original(*args, **kwargs)
        raise RuntimeError("after audit")

    monkeypatch.setattr(service, "record_audit_event", fail_after_event)
    with pytest.raises(RuntimeError, match="after audit"):
        w["field"].patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": 1,
                "comment": "失敗",
            },
        )
    assert _history(w)["items"] == []
    assert _logs(w) == []
    row = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == w["points"][0].source_point_id
        )
    )
    assert row.revision == 1 and row.comment == "原註解"


def test_concurrent_corrections_one_winner_and_paginated_constant_queries(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    ready = Barrier(2)

    def request(client):
        ready.wait(timeout=10)
        return client.patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": 1,
                "comment": "競爭更正",
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(request, (w["field"], w["field_two"])))
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert len(_logs(w)) == 1
    for rev in range(2, 7):
        response = w["field"].patch(
            _path(w),
            json={
                "reason": "測試更正原因",
                "expected_revision": rev,
                "comment": f"更正 {rev}",
            },
        )
        assert response.status_code == 200, response.text
    from tests.api.query_count import select_count

    url = f"/api/v1/inspection-tasks/{w['task_id']}/corrections"
    small, one = select_count(w["admin"], url, limit=1)
    large, six = select_count(w["admin"], url, limit=100)
    assert small > 0 and large == small
    assert (one, six) == (1, 6)
    records, cursor = [], None
    while True:
        result = _history(w, limit=2, **({"cursor": cursor} if cursor else {}))
        records.extend(result["items"])
        cursor = result["next_cursor"]
        if cursor is None:
            break
    assert len(records) == len({r["id"] for r in records}) == 6
    assert (
        db_session.scalar(select(func.count()).select_from(TaskCorrection))
        == 6
    )


def test_completed_cannot_add_delete_cancel_or_correct_missing_result(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """CMV-AC15：更正不成為新增／刪除照片或人工重開的旁路。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    response = _upload(
        w,
        w["task_id"],
        w["task_item"].id,
        w["points"][0].source_point_id,
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 409, response.text
    assert w["admin"].delete(_photo_path(w)).status_code == 409
    assert (
        w["admin"]
        .post(f"/api/v1/inspection-tasks/{w['task_id']}:cancel")
        .status_code
        == 409
    )
    missing = _path(w).rsplit("/", 1)[0] + "/" + str(uuid4())
    response = w["field"].patch(
        missing,
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "不可新增",
        },
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "resource.not_found"
    # 真正屬於任務、但沒有有效結果的項次，與未知項次分開回 422。
    from app.db.clock import utc_now
    from app.models import ProjectInspectionPoint

    foreign = db_session.scalar(
        select(ProjectInspectionPoint.id).where(
            ProjectInspectionPoint.project_inspection_item_id
            == w["item_two"].id
        )
    )
    assert foreign is not None
    response = w["field"].patch(
        _path(w).rsplit("/", 1)[0] + "/" + str(foreign),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "其他項次",
        },
    )
    assert response.status_code == 404, response.text
    assert response.json()["error"]["code"] == "resource.not_found"
    row = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == w["points"][0].source_point_id
        )
    )
    row.voided_at = utc_now()
    row.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    response = w["field"].patch(
        _path(w),
        json={
            "reason": "測試更正原因",
            "expected_revision": 1,
            "comment": "不能新增",
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == (
        "inspection_result.correction_not_allowed"
    )
    unchanged = _replacement(w, content=_jpeg())
    assert unchanged.status_code == 422
    assert (
        unchanged.json()["error"]["code"]
        == "inspection_result.correction_unchanged"
    )
    assert _history(w)["items"] == []


def test_replacement_multipart_contract_and_cannot_retarget(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """API-AC06：真更正端點拒絕 JSON，multipart 成功且不能偷改對應。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    url = _photo_path(w) + "/field-version"
    response = w["field"].put(url, json={"file": "base64"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "request.validation_failed"
    assert _replacement(w, item_id=str(uuid4())).status_code == 422
    assert _replacement(w, caption="偷改註記").status_code == 422
    assert _replacement(w, point_ids=[str(uuid4())]).status_code == 422
    response = _replacement(w)
    assert response.status_code == 200, response.text
    assert response.request.headers["content-type"].startswith(
        "multipart/form-data;"
    )


def test_replacement_accepts_the_current_effective_photo_links(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """更正回送的 point_ids 只比對照片目前有效的項次連結。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    links = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == UUID(w["photo"]["id"])
        )
    ).all()
    assert len(links) == 2
    links[0].voided_at = utc_now()
    links[0].void_reason = "STANDARD_CHANGED"
    db_session.commit()

    active_ids = [str(links[1].source_point_id)]
    response = _replacement(w, point_ids=active_ids)
    assert response.status_code == 200, response.text


def test_replacement_capture_flag_uses_current_field_upload_time(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    """FEV-AC34：換圖當下拍攝的 camera 照片不拿最初建立時間判斷。"""
    from datetime import UTC, datetime, timedelta

    from app.api.time_format import format_utc

    w = _world(db_session, make_client, monkeypatch, tmp_path)
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    photo.created_at = datetime.now(UTC) - timedelta(days=1)
    db_session.commit()
    captured = datetime.now(UTC).isoformat()
    response = _replacement(w, capture_source="camera", captured_at=captured)
    assert response.status_code == 200, response.text
    assert (
        response.json()["uploaded_at"]
        == response.json()["labels"]["uploaded_at"]
    )
    read = w["admin"].get(_photo_path(w))
    assert read.status_code == 200, read.text
    assert read.json()["is_non_realtime_capture"] is False
    listing = w["admin"].get(f"/api/v1/inspection-tasks/{w['task_id']}/photos")
    assert listing.status_code == 200, listing.text
    assert listing.json()["items"][0]["is_non_realtime_capture"] is False
    assert listing.json()["items"][0]["uploaded_at"] == format_utc(
        datetime.fromisoformat(response.json()["uploaded_at"])
    )


@pytest.mark.parametrize(
    ("replacement_capture", "expected_title", "expected_value"),
    [
        (
            "2026-12-16T23:30:00Z",
            "拍攝時間",
            "2026/12/17 07:30",
        ),
        ("", "上傳時間", "2026/12/17 09:00"),
    ],
)
def test_replacement_office_labels_use_new_photo_times(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    replacement_capture,
    expected_title,
    expected_value,
):
    """FEV-R22：替換 OFFICE 標示只用本次原圖的 capture/upload 時間。"""
    from datetime import UTC, datetime

    from app.services.evidence_images import _resolved_fields

    replacement_uploaded_at = datetime(2026, 12, 17, 1, tzinfo=UTC)
    old_captured_at = datetime(2026, 12, 14, 8, tzinfo=UTC)
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    assert photo is not None
    photo.captured_at = old_captured_at
    photo.label_source = {
        **photo.label_source,
        "captured_at": old_captured_at.isoformat().replace("+00:00", "Z"),
        "uploaded_at": "2026-12-14T09:00:00Z",
    }
    db_session.commit()
    monkeypatch.setattr(service, "utc_now", lambda: replacement_uploaded_at)

    response = _replacement(
        w,
        capture_source="library",
        captured_at=replacement_capture,
    )

    assert response.status_code == 200, response.text
    labels = response.json()["labels"]
    assert labels["captured_at"] == (replacement_capture or None)
    assert labels["uploaded_at"] == "2026-12-17T01:00:00Z"
    photo = db_session.get(Evidence, photo.id)
    assert photo is not None
    resolved = _resolved_fields(
        photo.label_source, photo.label_layer, "Asia/Taipei"
    )
    assert resolved[-1] == (expected_title, expected_value)
    assert resolved[-1][1] != "2026/12/14 16:00"


@pytest.mark.parametrize("reason", ["deleted", "voided"])
def test_correction_photo_lock_keeps_fev_reason(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    reason,
):
    """CMV-R11／FEV-R12：更正不能繞過已刪除或作廢照片的守門。"""
    from app.db.clock import utc_now

    w = _world(db_session, make_client, monkeypatch, tmp_path)
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    if reason == "deleted":
        photo.deleted_by = w["field_user"].id
        photo.deleted_at = utc_now()
    else:
        photo.voided_at = utc_now()
        photo.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    caption = w["field"].put(
        _photo_path(w) + "/caption",
        json={
            "reason": "測試更正原因",
            "expected_caption": "原註記",
            "caption": "拒絕",
        },
    )
    for response in (caption, _replacement(w)):
        assert response.status_code == 409, response.text
        assert response.json()["error"] == {
            "code": "evidence.photo_locked",
            "details": {"reason": reason},
        }
    assert _history(w)["items"] == []


@pytest.mark.parametrize("drift", ["archived", "caption", "task_status"])
def test_replacement_replay_before_mutable_checks_after_authorization(
    db_session, make_client, monkeypatch, tmp_path, drift
):
    """FEV-R07：守門先於重放；其他可變資料不改寫原回應。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    key = uuid4()
    first = _replacement(w, key=key, caption="原註記")
    assert first.status_code == 200, first.text
    if drift == "archived":
        w["project"].lifecycle_state = "ARCHIVED"
        w["project"].archived_at = utc_now()
        db_session.commit()
    elif drift == "caption":
        changed = w["field_two"].put(
            _photo_path(w) + "/caption",
            json={
                "reason": "測試更正原因",
                "expected_caption": "原註記",
                "caption": "後來註記",
            },
        )
        assert changed.status_code == 200, changed.text
    else:
        task = db_session.get(InspectionTask, UUID(w["task_id"]))
        task.status = "IN_PROGRESS"
        db_session.commit()
    logs = len(_logs(w))
    files = {p.name: p.read_bytes() for p in w["root"].iterdir()}
    replay = _replacement(w, key=key, caption="原註記")
    if drift == "archived":
        assert replay.status_code == 409, replay.text
        assert replay.json()["error"]["code"] == "project.archived"
        w["project"].lifecycle_state = "ACTIVE"
        w["project"].archived_at = None
        db_session.commit()
        replay = _replacement(w, key=key, caption="原註記")
    assert replay.status_code == 200, replay.text
    assert replay.json() == first.json()
    conflict = _replacement(w, key=key, caption="原註記", reason="不同原因")
    assert conflict.status_code == 409, conflict.text
    assert conflict.json()["error"]["code"] == "evidence.idempotency_conflict"
    # 降為查閱人員：失去更正權後同一個 key 的重放也不可再執行。
    set_member_role(
        db_session,
        project_id=w["project"].id,
        user_id=w["field_user"].id,
        role="viewer",
    )
    denied = _replacement(w, key=key, caption="原註記")
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "permission.denied"
    assert len(_logs(w)) == logs
    assert {p.name: p.read_bytes() for p in w["root"].iterdir()} == files
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(TaskCorrection)
            .where(TaskCorrection.upload_key == key)
        )
        == 1
    )


@pytest.mark.parametrize("endpoint", ["caption", "field-version"])
def test_photo_correction_access_and_state_matrix(
    db_session, make_client, monkeypatch, tmp_path, endpoint
):
    """CMV-AC16：兩個照片入口各自覆核權限、外部身分及狀態。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)

    def request(client):
        if endpoint == "field-version":
            return _replacement(w, client=client)
        return client.put(
            _photo_path(w) + "/caption",
            json={
                "reason": "測試更正原因",
                "expected_caption": "原註記",
                "caption": "拒絕",
            },
        )

    for client in (w["reader"], w["outsider"]):
        denied = request(client)
        assert denied.status_code == 403, denied.text
        assert denied.json()["error"]["code"] == "permission.denied"
    # 降為查閱人員（沒有 inspection_task.correct）就不能更正。
    set_member_role(
        db_session,
        project_id=w["project"].id,
        user_id=w["field_user"].id,
        role="viewer",
    )
    denied = request(w["field"])
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "permission.denied"
    set_member_role(
        db_session,
        project_id=w["project"].id,
        user_id=w["field_user"].id,
        role="inspector",
    )
    task = db_session.get(InspectionTask, UUID(w["task_id"]))
    for state in ("IN_PROGRESS", "CANCELLED"):
        with db_session.no_autoflush:
            task.status = state
            task.cancelled_from_status = (
                "IN_PROGRESS" if state == "CANCELLED" else None
            )
            task.cancellation_reason = "取消" if state == "CANCELLED" else None
            task.cancelled_at = utc_now() if state == "CANCELLED" else None
            task.cancelled_by = (
                task.updated_by if state == "CANCELLED" else None
            )
        db_session.commit()
        locked = request(w["field"])
        assert locked.status_code == 409, locked.text
        assert locked.json()["error"]["code"] == (
            "inspection_result.task_locked"
        )
    with db_session.no_autoflush:
        task.status = "COMPLETED"
        task.cancelled_from_status = task.cancellation_reason = None
        task.cancelled_at = task.cancelled_by = None
        w["project"].lifecycle_state = "ARCHIVED"
        w["project"].archived_at = utc_now()
    db_session.commit()
    archived = request(w["field"])
    assert archived.status_code == 409, archived.text
    assert archived.json()["error"]["code"] == "project.archived"
    assert _history(w)["items"] == []
    assert _logs(w) == []
    w["project"].lifecycle_state = "ACTIVE"
    w["project"].archived_at = None
    db_session.commit()
    accepted = request(w["field"])
    assert accepted.status_code == 200, accepted.text


@pytest.mark.parametrize("missing", ["FIELD", "OFFICE", "BOTH"])
def test_replacement_recreates_missing_variant_files(
    db_session, make_client, monkeypatch, tmp_path, missing
):
    """CMV-AC14：缺失舊現場版或內業版時，換圖仍能重產兩檔。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    variants = db_session.scalars(select(EvidenceVariant)).all()
    store = LocalStorage(w["root"])
    for variant in variants:
        if missing in {variant.variant_type, "BOTH"}:
            store.delete(variant.storage_key)
    response = _replacement(w)
    assert response.status_code == 200, response.text
    db_session.expire_all()
    variants = db_session.scalars(select(EvidenceVariant)).all()
    assert len(variants) == len(list(w["root"].iterdir())) == 2
    for variant in variants:
        with store.open(variant.storage_key) as stream:
            data = stream.read()
        assert hashlib.sha256(data).hexdigest() == variant.sha256
        assert len(data) == variant.byte_size
    assert len(_history(w)["items"]) == len(_logs(w)) == 1


def test_concurrent_caption_and_field_version_preserve_both_changes(
    db_session, make_client, monkeypatch, tmp_path
):
    """CMV-R11：照片兩種更正序列化，不因換圖覆寫另一人的註記。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    ready = Barrier(2)

    def request(kind):
        ready.wait(timeout=10)
        if kind == "field":
            return _replacement(w)
        return w["field_two"].put(
            _photo_path(w) + "/caption",
            json={
                "reason": "測試更正原因",
                "expected_caption": "原註記",
                "caption": "並行註記",
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(request, ("caption", "field")))
    assert [r.status_code for r in responses] == [200, 200], [
        r.text for r in responses
    ]
    db_session.expire_all()
    photo = db_session.get(Evidence, UUID(w["photo"]["id"]))
    assert photo.caption == "並行註記"
    assert len(list(w["root"].iterdir())) == 2
    assert {r["target_type"] for r in _history(w)["items"]} == {
        "PHOTO_CAPTION",
        "PHOTO_FIELD_VERSION",
    }
    assert {log.after["target_type"]: log.created_by for log in _logs(w)} == {
        "PHOTO_CAPTION": w["field_user_two"].id,
        "PHOTO_FIELD_VERSION": w["field_user"].id,
    }


@pytest.mark.parametrize("different", [False, True])
def test_concurrent_replacement_idempotency_key_creates_one_correction(
    db_session, make_client, monkeypatch, tmp_path, different
):
    """FEV-R07：同鍵並行只更正一次；指紋相同重放、不同則衝突。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    key, ready = uuid4(), Barrier(2)

    def request(index):
        ready.wait(timeout=10)
        reason = "另一原因" if different and index else "修正照片"
        return _replacement(w, key=key, reason=reason)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(request, (0, 1)))
    assert sorted(r.status_code for r in responses) == (
        [200, 409] if different else [200, 200]
    ), [r.text for r in responses]
    if different:
        conflict = next(r for r in responses if r.status_code == 409)
        assert conflict.json()["error"]["code"] == (
            "evidence.idempotency_conflict"
        )
    else:
        assert responses[0].json() == responses[1].json()
    assert len(_history(w)["items"]) == len(_logs(w)) == 1
    assert len(list(w["root"].iterdir())) == 2


@pytest.mark.parametrize("legacy", [False, True])
def test_trial_correction_preserves_answerer_in_active_and_voided_results(
    db_session, make_client, monkeypatch, tmp_path, legacy
):
    """更正者只進歷史，不能改寫填寫者與其本人旗標。"""
    from app.db.clock import utc_now

    w = _world(db_session, make_client, monkeypatch, tmp_path)
    result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == w["points"][0].source_point_id
        )
    )
    original = dict(result.filled_by_snapshot)
    if legacy:
        result.filled_by_snapshot = {
            k: v for k, v in original.items() if k != "user_id"
        }
        db_session.commit()
    response = w["admin"].patch(
        _path(w),
        json={
            "expected_revision": 1,
            "comment": "內業更正",
            "reason": "依原始紀錄複核",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["recorded_by"] == {
        "name_zh": original["name_zh"],
        "is_me": False,
    }
    active = w["field"].get(
        f"/api/v1/field/inspection-tasks/{w['task_id']}/results"
    )
    assert active.status_code == 200, active.text
    answer = active.json()["items"][0]["points"][0]["result"]
    assert answer["recorded_by"] == {
        "name_zh": original["name_zh"],
        "is_me": True,
    }
    assert _history(w)["items"][0]["corrected_by"]["name_zh"] == (
        w["admin_user"].name_zh
    )
    result.voided_at = utc_now()
    result.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    old = w["admin"].get(
        f"/api/v1/inspection-tasks/{w['task_id']}/voided-results"
    )
    assert old.status_code == 200, old.text
    assert old.json()["items"][0]["recorded_by"] == {
        "name_zh": original["name_zh"],
        "is_me": False,
    }


@pytest.mark.parametrize("target", ["result", "caption", "field"])
@pytest.mark.parametrize("reason", [None, "", "  "])
def test_trial_every_new_correction_requires_reason(
    db_session, make_client, monkeypatch, tmp_path, target, reason
):
    """各更正路徑均拒絕新空原因，不把選填歷史當成新寫入規則。"""
    w = _world(db_session, make_client, monkeypatch, tmp_path)
    if target == "result":
        body = {"expected_revision": 1, "comment": "新註解"}
        if reason is not None:
            body["reason"] = reason
        response = w["admin"].patch(_path(w), json=body)
    elif target == "caption":
        body = {"expected_caption": "原註記", "caption": "新註記"}
        if reason is not None:
            body["reason"] = reason
        response = w["admin"].put(_photo_path(w) + "/caption", json=body)
    else:
        response = _replacement(w, reason=reason or "")
    assert response.status_code == 422, response.text
    assert {"path": "/reason", "code": "field.required"} in (
        response.json()["error"]["fields"]
    )
    assert _history(w)["items"] == []
