"""FEV-AC17／28：隔離 schema 的點位互換與兩種上傳／作廢交錯。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.orm import Session

from app.models import Evidence, TaskInspectionItem, TaskSnapshotPoint
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_evidence_upload_review import _ready
from tests.api.test_inspection_planning_api import (
    _patch_item_from_open_version,
)
from tests.db.test_evidence_office_postgresql import (
    migrated_url as migrated_url,
)
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine as _dispose_shared_engine,
)
from tests.db.test_evidence_upload_postgresql import db_session as db_session
from tests.db.test_evidence_upload_postgresql import engine as engine
from tests.db.test_evidence_upload_postgresql import make_client as make_client
from tests.db.test_evidence_upload_postgresql import (
    test_kd55_change_wins_before_upload_item_lock,
)
from tests.db.test_project_item_edit_concurrency import (
    test_project_item_patch_can_swap_point_sequences_on_postgresql,
)

__all__ = [
    "test_kd55_change_wins_before_upload_item_lock",
    "test_project_item_patch_can_swap_point_sequences_on_postgresql",
]


def test_upload_wins_then_kd55_voids_the_committed_photo(
    db_session, engine, make_client, tmp_path, monkeypatch
):
    """AC28：先持有上傳交易，確認 KD-55 真正等鎖，再提交與作廢。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world, task, item, point = _ready(db_session, make_client)
    project_id, source_id = world["project"].id, world["item"].id
    db_session.commit()
    ready, release = Event(), Event()
    uploader_pid = None

    def mark(session, *_):
        if any(isinstance(row, Evidence) for row in session.new):
            session.info["w794_upload"] = True

    def pause(session):
        nonlocal uploader_pid
        if not session.info.pop("w794_upload", False):
            return
        uploader_pid = session.scalar(text("SELECT pg_backend_pid()"))
        ready.set()
        if not release.wait(20):
            raise TimeoutError("upload was not released")

    listed = world["admin"].get(
        f"/api/v1/projects/{project_id}/inspection-items",
        params={"limit": 100, "include": "points"},
    )
    assert listed.status_code == 200, listed.text
    checklist = next(
        row for row in listed.json()["items"] if row["id"] == str(source_id)
    )
    changed_points = [
        {
            "id": row["id"],
            "sequence": row["sequence"],
            "title": row["title"],
            "instruction": row["instruction"],
            "text_standard": {"text": "修改後標準"},
            "numeric_standard": None,
            "measurement_fields": [
                {
                    "id": field["id"],
                    "client_id": field["id"],
                    "name": field["name"],
                    "field_type": field["field_type"],
                    "unit": field["unit"],
                    "required": field["required"],
                    "time_role": field["time_role"],
                }
                for field in row["measurement_fields"]
            ],
            # 檢查表項次至少要有一條照片要求；示範項次原本沒有，補一條
            # 後仍是會作廢現場紀錄的變更（結構或標準），照片都要被作廢。
            "evidence_requirements": [
                {"min_count": req["min_count"]}
                for req in row["evidence_requirements"]
            ]
            or [{"min_count": 1}],
        }
        for row in checklist["inspection_points"]
    ]
    event.listen(Session, "before_flush", mark)
    event.listen(Session, "before_commit", pause)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            uploaded = executor.submit(
                _upload, world, task, item, point, _jpeg(), uuid4()
            )
            assert ready.wait(15)
            # 與畫面相同：內容版本 → 預覽 → 明示套用到未完成單。
            # 只改標題不算標準變更（TEXT_ONLY、不作廢照片），所以這裡
            # 保留項次識別、只換文字標準，才是 KD-55 要保護的 STANDARD。
            changed = executor.submit(
                _patch_item_from_open_version,
                world["admin"],
                f"/api/v1/projects/{project_id}/inspection-items/{source_id}",
                json={
                    "inspection_points": changed_points,
                    "reinspect": True,
                    "apply_to_open_sheets": True,
                },
            )
            try:
                deadline = monotonic() + 15
                while monotonic() < deadline:
                    with engine.connect() as connection:
                        schema = connection.scalar(
                            text("SELECT current_schema()")
                        )
                        assert schema.startswith("w793_")
                        blockers = (
                            connection.execute(
                                text(
                                    "SELECT pg_blocking_pids(pid) "
                                    "FROM pg_stat_activity "
                                    "WHERE datname = current_database() "
                                    "AND pid <> pg_backend_pid() "
                                    "AND state = 'active'"
                                )
                            )
                            .scalars()
                            .all()
                        )
                    if any(uploader_pid in value for value in blockers):
                        break
                    sleep(0.05)
                else:
                    early = changed.result(0) if changed.done() else None
                    raise AssertionError(
                        "KD-55 did not wait for upload: "
                        f"{early.status_code} {early.text}"
                        if early is not None
                        else "KD-55 did not wait for upload"
                    )
            finally:
                release.set()
            response = uploaded.result(25)
            result = changed.result(25)
    finally:
        release.set()
        event.remove(Session, "before_flush", mark)
        event.remove(Session, "before_commit", pause)
    assert response.status_code == 201, response.text
    # 上傳先提交，預覽時看不到這張照片：儲存必須被擋成「預覽過期」，
    # 且什麼都沒套用，照片仍有效（不能讓舊預覽默默作廢現場資料）。
    assert result.status_code == 409, result.text
    assert result.json()["error"]["code"] == (
        "project_inspection_item.preview_stale"
    )
    db_session.expire_all()
    pending = db_session.get(Evidence, UUID(response.json()["id"]))
    assert pending.void_reason is None
    # 畫面的作法：看新的影響、重新預覽後再明示套用，這次才作廢照片。
    result = _patch_item_from_open_version(
        world["admin"],
        f"/api/v1/projects/{project_id}/inspection-items/{source_id}",
        json={
            "inspection_points": changed_points,
            "reinspect": True,
            "apply_to_open_sheets": True,
        },
    )
    assert result.status_code == 200, result.text
    db_session.expire_all()
    photo = db_session.get(Evidence, UUID(response.json()["id"]))
    assert photo.void_reason == "STANDARD_CHANGED"
    task_item = db_session.get(TaskInspectionItem, item)
    assert task_item.needs_reinspection is False
    check = world["field"].get(
        f"/api/v1/field/inspection-tasks/{task}/completion-check"
    )
    assert check.status_code == 200, check.text
    assert check.json()["ready"] is False
    assert any(
        p["kind"] == "result_missing" and p["point_id"] == str(point)
        for p in check.json()["problems"]
    )
    point_ids = set(
        db_session.scalars(select(TaskSnapshotPoint.source_point_id))
    )
    assert point in point_ids


def test_parallel_deletes_wait_and_write_one_deletion_event(
    db_session, engine, make_client, tmp_path, monkeypatch
):
    """AC14／21：兩個真 DELETE 互擋，僅第一筆成功並寫一筆事件。"""
    from sqlalchemy import func

    from app.models import AuditLog

    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    root = tmp_path / "photos"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    world, task, item, point = _ready(db_session, make_client)
    uploaded = _upload(world, task, item, point, _jpeg(), uuid4())
    assert uploaded.status_code == 201, uploaded.text
    photo_id = UUID(uploaded.json()["id"])
    url = f"/api/v1/inspection-tasks/{task}/photos/{photo_id}"
    files = {p.name: p.read_bytes() for p in root.iterdir()}
    db_session.commit()
    ready, release = Event(), Event()
    deleting_pid = None

    def mark(session, *_):
        if any(
            isinstance(row, AuditLog)
            and row.event_type == "evidence.photo_deleted"
            for row in session.new
        ):
            session.info["w794_r1_delete"] = True

    def pause(session):
        nonlocal deleting_pid
        if not session.info.pop("w794_r1_delete", False) or ready.is_set():
            return
        deleting_pid = session.scalar(text("SELECT pg_backend_pid()"))
        ready.set()
        if not release.wait(20):
            raise TimeoutError("first DELETE was not released")

    event.listen(Session, "before_flush", mark)
    event.listen(Session, "before_commit", pause)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(world["field"].delete, url)
            assert ready.wait(15)
            # 不同身分／session，避免以同一登入 touch 鎖冒充照片交易鎖。
            second = executor.submit(world["admin"].delete, url)
            try:
                deadline = monotonic() + 15
                while monotonic() < deadline:
                    with engine.connect() as connection:
                        schema = connection.scalar(
                            text("SELECT current_schema()")
                        )
                        assert schema.startswith("w793_")
                        blockers = (
                            connection.execute(
                                text(
                                    "SELECT pg_blocking_pids(pid) "
                                    "FROM pg_stat_activity "
                                    "WHERE datname = current_database() "
                                    "AND pid <> pg_backend_pid() "
                                    "AND state = 'active'"
                                )
                            )
                            .scalars()
                            .all()
                        )
                    if any(deleting_pid in value for value in blockers):
                        assert not second.done()
                        break
                    sleep(0.05)
                else:
                    raise AssertionError("second DELETE did not wait")
            finally:
                release.set()
            accepted, denied = first.result(25), second.result(25)
    finally:
        release.set()
        event.remove(Session, "before_flush", mark)
        event.remove(Session, "before_commit", pause)
    assert accepted.status_code == 204, accepted.text
    assert denied.status_code == 409, denied.text
    error = denied.json()["error"]
    assert error["code"] == "evidence.photo_locked"
    assert error["details"] == {"reason": "deleted"}
    db_session.expire_all()
    assert db_session.get(Evidence, photo_id).deleted_at is not None
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.entity_id == photo_id,
                AuditLog.event_type == "evidence.photo_deleted",
            )
        )
        == 1
    )
    assert {p.name: p.read_bytes() for p in root.iterdir()} == files
