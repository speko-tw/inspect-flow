"""RPT-R42／SHT-AC56：作廢與收錄、產製、核發的雙向真實交易。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event, get_ident

import pytest
from sqlalchemy import create_engine, delete, event, select, text, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.db.engine import get_engine
from app.models import InspectionTask, Report, ReportSelection
from app.services import inspection_sheets_actions as actions
from app.services import report_generation as generation
from app.services import report_issuance as issuance
from tests.api.test_report_generation import _make_client, _selections
from tests.api.test_report_issuance import pending as pending
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


def _writer_probe(engine, task_id, *, blocked):
    """先以可成功寫入的同路徑驗證探針，再只接受真正的鎖衝突。"""
    probe = (
        create_engine(engine.url, connect_args={"timeout": 0.15})
        if engine.dialect.name == "sqlite"
        else engine
    )
    try:
        with Session(probe) as writer:
            if engine.dialect.name == "postgresql":
                writer.execute(text("SET LOCAL lock_timeout = '150ms'"))
            try:
                result = writer.execute(
                    update(InspectionTask)
                    .where(InspectionTask.id == task_id)
                    .values(updated_at=InspectionTask.updated_at)
                    .returning(InspectionTask.id)
                )
                assert result.scalar_one() == task_id
                assert not blocked, "持有交易未保住查驗單寫入鎖"
            except OperationalError as exc:
                assert blocked
                code = getattr(exc.orig, "sqlite_errorcode", 0)
                assert getattr(
                    exc.orig, "sqlstate", None
                ) == "55P03" or code & 255 in {5, 6}, str(exc)
            finally:
                writer.rollback()
    finally:
        if probe is not engine:
            probe.dispose()


@pytest.mark.parametrize("operation", ["COLLECT", "GENERATE", "ISSUE"])
@pytest.mark.parametrize("first", ["VOID", "REPORT"])
def test_void_and_report_actions_serialize_both_directions(
    pending, db_session, engine, make_client, monkeypatch, operation, first
):
    world, actor, report_client, base, report_id = pending
    task_id = world["task"].id
    cancel_client = _make_client(make_client, db_session, actor)
    if operation == "COLLECT":
        db_session.execute(
            delete(ReportSelection).where(
                ReportSelection.report_id == report_id
            )
        )
        db_session.commit()
    detail = report_client.get(base)
    assert detail.status_code == 200, detail.text
    snapshot_id = detail.json()["snapshot_id"]
    revision = detail.json()["form_revision"]
    selections = _selections(world, include_photo=True)
    db_session.rollback()
    _writer_probe(engine, task_id, blocked=False)
    held, release, contender_query = Event(), Event(), Event()
    gated = []
    main_thread = get_ident()

    def gate():
        if gated:
            return
        gated.append(True)
        held.set()
        assert release.wait(10), "測試未釋放持鎖交易"

    if first == "VOID":
        real = actions._lock

        def lock(db, identifier):
            row = real(db, identifier)
            if identifier == task_id:
                gate()
            return row

        monkeypatch.setattr(actions, "_lock", lock)
    elif operation == "COLLECT":
        from app.api.v1 import report_records

        real = report_records.save_report_selections

        def collect(*args, **kwargs):
            value = real(*args, **kwargs)
            gate()
            return value

        monkeypatch.setattr(report_records, "save_report_selections", collect)
    elif operation == "GENERATE":
        real = generation.complete_preview

        def complete(*args, **kwargs):
            value = real(*args, **kwargs)
            gate()
            return value

        monkeypatch.setattr(generation, "complete_preview", complete)
    else:
        real = issuance._attach_photos

        def attach(*args, **kwargs):
            value = real(*args, **kwargs)
            gate()
            return value

        monkeypatch.setattr(issuance, "_attach_photos", attach)

    def report_action():
        if operation == "COLLECT":
            return report_client.put(
                base + "/selections",
                json={
                    "expected_form_revision": revision,
                    "selections": selections,
                },
            )
        if operation == "GENERATE":
            return report_client.post(base + ":generate")
        return report_client.post(
            base + ":issue", json={"expected_snapshot_id": snapshot_id}
        )

    def void_action():
        return cancel_client.post(
            f"/api/v1/inspection-tasks/{task_id}:cancel",
            json={"reason": "DEMO 交易交錯"},
        )

    def observe(_conn, _cursor, statement, _parameters, _context, _many):
        if get_ident() != main_thread and (
            "inspection_tasks" in statement.lower()
            or "reports" in statement.lower()
            or "projects" in statement.lower()
        ):
            contender_query.set()

    # HTTP dependency 使用快取 engine，fixture engine 只是同 URL 的另一個
    # 物件；先用成功 GET 正向驗證探針，不能把沒收到 SQL 當成請求被擋。
    request_engine = get_engine()
    assert request_engine.url == engine.url
    event.listen(request_engine, "before_cursor_execute", observe)
    try:
        control = report_client.get(base)
        assert control.status_code == 200, control.text
        assert contender_query.is_set(), "HTTP SQL 探針未命中正向案例"
    finally:
        event.remove(request_engine, "before_cursor_execute", observe)
    contender_query.clear()
    winner = void_action if first == "VOID" else report_action
    contender = report_action if first == "VOID" else void_action
    with ThreadPoolExecutor(max_workers=2) as pool:
        one = pool.submit(winner)
        try:
            assert held.wait(10), "先行動作未到達持鎖點"
            event.listen(request_engine, "before_cursor_execute", observe)
            two = pool.submit(contender)
            assert contender_query.wait(10), "後行請求未存取實際資源"
            _writer_probe(engine, task_id, blocked=True)
            assert not two.done(), "後行請求未等待先行交易"
        finally:
            release.set()
            if event.contains(
                request_engine, "before_cursor_execute", observe
            ):
                event.remove(request_engine, "before_cursor_execute", observe)
        first_result, second_result = one.result(10), two.result(10)
    report_result, cancel_result = (
        (second_result, first_result)
        if first == "VOID"
        else (first_result, second_result)
    )
    db_session.expire_all()
    task = db_session.get(InspectionTask, task_id)
    report = db_session.get(Report, report_id)
    selected = list(
        db_session.scalars(
            select(ReportSelection).where(
                ReportSelection.report_id == report_id,
                ReportSelection.selected.is_(True),
            )
        )
    )
    if first == "REPORT" and operation == "ISSUE":
        assert report_result.status_code == 200, report_result.text
        assert cancel_result.status_code == 409, cancel_result.text
        assert cancel_result.json()["error"]["code"] == (
            "inspection_task.in_issued_report"
        )
        assert task.status == "COMPLETED"
        assert report.status == "ISSUED" and selected
    else:
        assert cancel_result.status_code == 200, cancel_result.text
        assert task.status == "CANCELLED" and not selected
        assert report.preview_stale is True
        if first == "REPORT":
            assert report_result.status_code == 200, report_result.text
        else:
            assert report_result.status_code in {409, 422}, report_result.text
            assert report.status != "ISSUED"
        blocked = report_client.post(
            base + ":issue", json={"expected_snapshot_id": snapshot_id}
        )
        assert blocked.status_code == 409, blocked.text
    report_client.close()
    cancel_client.close()


@pytest.mark.parametrize("exhausted", [False, True])
def test_reference_change_retries_whole_void_with_authorization(
    pending, db_session, monkeypatch, exhausted
):
    """收錄集合改變最多回滾兩次；每次重新授權，耗盡時不寫任何取消。"""
    world, _actor, client, _base, report_id = pending
    task_id = world["task"].id
    original_lock = actions.report_hooks.lock_open_reports_for_task
    original_permissions = actions.project_permissions_for
    attempts, authorizations = [], []

    def changing(db, identifier):
        locked = original_lock(db, identifier)
        attempts.append(identifier)
        return [] if exhausted or len(attempts) < 3 else locked

    def permissions(db, project_id):
        authorizations.append(project_id)
        return original_permissions(db, project_id)

    monkeypatch.setattr(
        actions.report_hooks, "lock_open_reports_for_task", changing
    )
    monkeypatch.setattr(actions, "project_permissions_for", permissions)
    response = client.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "DEMO 收錄集合交錯"},
    )
    assert len(attempts) == len(authorizations) == 3
    db_session.expire_all()
    task = db_session.get(InspectionTask, task_id)
    collected = list(
        db_session.scalars(
            select(ReportSelection).where(
                ReportSelection.report_id == report_id,
                ReportSelection.selected.is_(True),
            )
        )
    )
    if exhausted:
        assert response.status_code == 503, response.text
        assert response.json()["error"]["code"] == "server.busy"
        assert task.status == "COMPLETED" and collected
    else:
        assert response.status_code == 200, response.text
        assert task.status == "CANCELLED" and not collected
    client.close()


def test_completed_void_authorizes_before_issued_report_guard(
    pending, db_session, make_client
):
    """同一份已核發來源：工程師先 403；經理才會看到 409 與編號。"""
    from app.models import ProjectMember
    from tests.db.conftest import create_root_user_with_company

    world, actor, manager, base, report_id = pending
    snapshot = manager.get(base).json()["snapshot_id"]
    issued = manager.post(
        base + ":issue", json={"expected_snapshot_id": snapshot}
    )
    assert issued.status_code == 200, issued.text
    engineer = create_root_user_with_company(db_session, "DEMO-RPT-ENG")
    engineer.is_admin = False
    db_session.add(
        ProjectMember(
            project_id=world["project"].id,
            user_id=engineer.id,
            role="engineer",
            created_by=actor.id,
            updated_by=actor.id,
        )
    )
    db_session.commit()
    engineer_client = _make_client(make_client, db_session, engineer)
    path = f"/api/v1/inspection-tasks/{world['task'].id}:cancel"
    refused = engineer_client.post(path, json={"reason": "DEMO"})
    assert refused.status_code == 403, refused.text
    assert refused.json()["error"]["code"] == "permission.denied"
    blocked = manager.post(path, json={"reason": "DEMO"})
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == (
        "inspection_task.in_issued_report"
    )
    db_session.expire_all()
    report = db_session.get(Report, report_id)
    assert blocked.json()["error"]["details"] == {
        "report_id": str(report_id),
        "report_number": report.series.document_number,
    }
    assert (
        db_session.get(InspectionTask, world["task"].id).status == "COMPLETED"
    )
    assert report.status == "ISSUED"
    engineer_client.close()
    manager.close()
