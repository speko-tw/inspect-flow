"""CMV-AC08～AC12、AC25、AC36：完成預檢、交易與代登。"""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.api.errors import ErrorCode
from app.models import (
    AuditLog,
    Evidence,
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ResultDeficiency,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from tests.api.result_payloads import not_applicable_result
from tests.api.test_evidence_upload import _jpeg, _upload
from tests.api.test_results_write import _put, _result_world
from tests.fixed_roles import set_member_role


def _check(world):
    return world["field"].get(
        f"/api/v1/field/inspection-tasks/{world['task_id']}/completion-check"
    )


def _complete(world, body=None):
    return world["field"].post(
        f"/api/v1/inspection-tasks/{world['task_id']}:complete", json=body
    )


def _member_id(db, project, user):
    """取得使用者在專案中的 ProjectMember id（代登身分鍵）。"""
    return str(
        db.scalar(
            select(ProjectMember.id).where(
                ProjectMember.project_id == project.id,
                ProjectMember.user_id == user.id,
            )
        )
    )


def _assert_defect_projections(world, count):
    """CMV-AC11：詳情與內外業清單須即時推導相同旗標。"""
    paths = [
        (world["admin"], f"/api/v1/inspection-tasks/{world['task_id']}"),
        (world["field"], f"/api/v1/field/inspection-tasks/{world['task_id']}"),
    ]
    rows = []
    for client, path in paths:
        response = client.get(path)
        assert response.status_code == 200, response.text
        rows.append(response.json())
    for client, path, params in [
        (
            world["admin"],
            f"/api/v1/projects/{world['project'].id}/inspection-tasks",
            {},
        ),
        (
            world["field"],
            "/api/v1/field/inspection-tasks",
            {"view": "DONE", "assigned_to_me": "false"},
        ),
    ]:
        response = client.get(path, params=params)
        assert response.status_code == 200, response.text
        matched = [
            r for r in response.json()["items"] if r["id"] == world["task_id"]
        ]
        assert len(matched) == 1
        rows.extend(matched)
    for row in rows:
        assert row["status"] == "COMPLETED"
        # 缺失數由有效不符合即時推導；沒有改善紀錄時未結案等於總數。
        assert row["deficiency"] == {"total": count, "open": count}


def _ready(world, monkeypatch, tmp_path, *, defect=False):
    """以真實結果與照片 API 備齊兩項照片、一項不適用。"""
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    for index, point in enumerate(world["points"]):
        body = {"outcome": "PASS"}
        if index == 2:
            body = not_applicable_result("無法量測")
        elif defect and index == 1:
            body = {
                "outcome": "FAIL",
                "severity": "MINOR",
                "comment": "破損",
            }
        response = _put(world, body, point_id=point.source_point_id)
        assert response.status_code == 201, response.text
    response = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        [p.source_point_id for p in world["points"][:2]],
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 201, response.text


def test_missing_results_precheck_and_complete_match_and_are_atomic(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    world = _result_world(db_session, make_client)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    response = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        world["points"][0].source_point_id,
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 201, response.text
    checked = _check(world)
    assert checked.status_code == 200, checked.text
    data = checked.json()
    assert not data["ready"]
    assert len(data["problems"]) == 3
    assert {p["kind"] for p in data["problems"]} == {"result_missing"}
    failed = _complete(world)
    assert failed.status_code == 409, failed.text
    assert failed.json()["error"] == {
        "code": "inspection_task.items_incomplete",
        "details": {"problems": data["problems"]},
    }
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by is task.completed_at is None
    assert task.completed_by_snapshot is None
    assert db_session.scalar(select(InspectionResult)) is None


@pytest.mark.parametrize("defect", [False, True])
def test_ready_completes_plan_and_preserves_actor_snapshot(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    defect,
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path, defect=defect)
    checked = _check(world)
    assert checked.status_code == 200, checked.text
    assert checked.json() == {
        "ready": True,
        "problems": [],
        "summary": {
            "point_count": 3,
            "answered_count": 3,
            "pass_count": 1 if defect else 2,
            "fail_count": 1 if defect else 0,
            "na_count": 1,
        },
    }
    response = _complete(world)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "COMPLETED"
    assert response.json()["deficiency"]["total"] == int(defect)
    _assert_defect_projections(world, int(defect))
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    actor = world["field_user"]
    identity = dict(task.completed_by_snapshot)
    assert task.completed_by == actor.id
    assert task.completed_at is not None
    assert set(identity) == {
        "name_zh",
        "name_source",
        "company_name",
        "department",
        "is_external_collaborator",
    }
    assert identity["name_source"] == "event_time"
    original = actor.name_zh
    actor.name_zh = "改名後"
    db_session.commit()
    detail = (
        world["admin"]
        .get(f"/api/v1/inspection-tasks/{world['task_id']}")
        .json()
    )
    assert detail["completed_by_user"]["name_zh"] == original
    db_session.expire_all()
    assert task.completed_by_snapshot == identity
    again = _complete(world)
    assert again.status_code == 409, again.text
    locked = _put(
        world,
        {"outcome": "PASS", "expected_revision": 1},
    )
    assert locked.status_code == 409, locked.text


@pytest.mark.parametrize(
    ("body", "code", "path", "field_code"),
    [
        (
            {"proxy_entry": True},
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_identity_type",
            "required",
        ),
        (
            {"proxy_entry": True, "actual_inspector": "王工"},
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_identity_type",
            "required",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector_identity_type": "EXTERNAL",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector",
            "required",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": " \t ",
                "actual_inspector_identity_type": "EXTERNAL",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector",
            "required",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": "x" * 101,
                "actual_inspector_identity_type": "EXTERNAL",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector",
            "too_long",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": "x\x00y",
                "actual_inspector_identity_type": "EXTERNAL",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector",
            "invalid",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": "王工",
                "actual_inspector_identity_type": "EXTERNAL",
                "actual_inspector_project_member_id": str(uuid4()),
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_project_member_id",
            "invalid",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": "王工",
                "actual_inspector_identity_type": "GUEST",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_identity_type",
            "invalid",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector_identity_type": "PROJECT_MEMBER",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_project_member_id",
            "required",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector_identity_type": "PROJECT_MEMBER",
                "actual_inspector_project_member_id": "not-a-uuid",
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_project_member_id",
            "invalid",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector_identity_type": "PROJECT_MEMBER",
                "actual_inspector_project_member_id": str(uuid4()),
            },
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_project_member_id",
            "invalid",
        ),
        (
            {"actual_inspector": "someone"},
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector",
            "invalid",
        ),
        (
            {"actual_inspector_identity_type": "EXTERNAL"},
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_identity_type",
            "invalid",
        ),
        (
            {"actual_inspector_project_member_id": str(uuid4())},
            ErrorCode.INSPECTION_RESULT_INVALID.value,
            "/actual_inspector_project_member_id",
            "invalid",
        ),
        (
            {
                "proxy_entry": True,
                "actual_inspector": "x" * 401,
                "actual_inspector_identity_type": "EXTERNAL",
            },
            ErrorCode.REQUEST_VALIDATION_FAILED.value,
            None,
            None,
        ),
        (
            {"all_points_satisfied": True},
            ErrorCode.REQUEST_VALIDATION_FAILED.value,
            None,
            None,
        ),
        (
            {"proxy_entry": 1},
            ErrorCode.REQUEST_VALIDATION_FAILED.value,
            None,
            None,
        ),
    ],
)
def test_proxy_errors_do_not_complete(
    db_session,
    make_client,
    body,
    code,
    path,
    field_code,
):
    world = _result_world(db_session, make_client)
    response = _complete(world, body)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == code
    if field_code:
        assert {
            "path": path,
            "code": "field." + field_code,
        } in response.json()["error"]["fields"]
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by_snapshot is None
    assert not task.proxy_entry
    assert task.actual_inspector is None
    assert task.actual_inspector_identity_type is None
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None


def test_proxy_member_from_another_project_or_inactive_is_rejected(
    db_session,
    make_client,
):
    from app.models import Project

    world = _result_world(db_session, make_client)
    admin = world["admin_user"]
    other = Project(
        project_code="PLAN-API-OTHER",
        name="另一個專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(other)
    db_session.flush()
    foreign = ProjectMember(
        project_id=other.id,
        user_id=world["field_user_two"].id,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(foreign)
    db_session.commit()
    body = {
        "proxy_entry": True,
        "actual_inspector_identity_type": "PROJECT_MEMBER",
    }
    for member_id in (
        str(foreign.id),
        _member_id(db_session, world["project"], world["field_user_two"]),
    ):
        if member_id != str(foreign.id):
            world["field_user_two"].is_active = False
            db_session.commit()
        response = _complete(
            world, {**body, "actual_inspector_project_member_id": member_id}
        )
        assert response.status_code == 422, response.text
        assert {
            "path": "/actual_inspector_project_member_id",
            "code": "field.invalid",
        } in response.json()["error"]["fields"]
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None


def test_inspector_candidates_list_active_members_with_minimal_fields(
    db_session, make_client
):
    """CMV-AC36：現場以專用端點取得可選的實際檢查人。"""
    world = _result_world(db_session, make_client)
    url = f"/api/v1/inspection-tasks/{world['task_id']}/inspector-candidates"
    response = world["field"].get(url)
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert set(response.json()) == {"items"}
    assert all(set(i) == {"project_member_id", "name"} for i in items)
    members = db_session.scalars(
        select(ProjectMember).where(
            ProjectMember.project_id == world["project"].id
        )
    ).all()
    assert {i["project_member_id"] for i in items} == {
        str(m.id) for m in members
    }
    names = [i["name"] for i in items]
    assert names == sorted(names)
    # 候選的鍵可直接拿去代登，姓名由後端帶入。
    chosen = next(
        i
        for i in items
        if i["project_member_id"]
        == _member_id(db_session, world["project"], world["field_user_two"])
    )
    assert chosen["name"] == world["field_user_two"].name_zh
    # 停用的成員不列出，也不能被選為代登人。
    world["field_user_two"].is_active = False
    db_session.commit()
    after = world["field"].get(url).json()["items"]
    assert chosen["project_member_id"] not in {
        i["project_member_id"] for i in after
    }
    assert len(after) == len(items) - 1


def test_inspector_candidates_access_matrix(db_session, make_client):
    world = _result_world(db_session, make_client)
    url = f"/api/v1/inspection-tasks/{world['task_id']}/inspector-candidates"
    assert world["admin"].get(url).status_code == 200
    # 有專案成員身分但沒有 inspection_task.inspect。
    assert world["reader"].get(url).status_code == 403
    # 非本專案成員不得探測任務是否存在。
    assert world["outsider"].get(url).status_code == 404
    missing = f"/api/v1/inspection-tasks/{uuid4()}/inspector-candidates"
    assert world["field"].get(missing).status_code == 404


def test_proxy_member_name_must_match_the_member(db_session, make_client):
    world = _result_world(db_session, make_client)
    response = _complete(
        world,
        {
            "proxy_entry": True,
            "actual_inspector": "別人",
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": _member_id(
                db_session, world["project"], world["field_user_two"]
            ),
        },
    )
    assert response.status_code == 422, response.text
    assert {"path": "/actual_inspector", "code": "field.invalid"} in (
        response.json()["error"]["fields"]
    )


def test_proxy_external_success_normalizes_and_records_submitter(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    response = _complete(
        world,
        {
            "proxy_entry": True,
            "actual_inspector": "  " + "王" * 100 + "  ",
            "actual_inspector_identity_type": "EXTERNAL",
        },
    )
    assert response.status_code == 200, response.text
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.proxy_entry is True
    assert task.actual_inspector == "王" * 100
    assert task.actual_inspector_identity_type == "EXTERNAL"
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None
    assert task.completed_by == world["field_user"].id


def test_proxy_member_success_takes_name_from_member(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    member_user = world["field_user_two"]
    member_user.name_zh = "  王小明  "
    db_session.commit()
    member_id = _member_id(db_session, world["project"], member_user)
    response = _complete(
        world,
        {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": member_id,
        },
    )
    assert response.status_code == 200, response.text
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.proxy_entry is True
    assert task.actual_inspector == "王小明"
    assert task.actual_inspector_identity_type == "PROJECT_MEMBER"
    assert str(task.actual_inspector_project_member_id) == member_id
    assert task.actual_inspector_user_id == member_user.id
    assert task.completed_by == world["field_user"].id


def test_non_proxy_completion_stores_no_proxy_identity(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    response = _complete(world)
    assert response.status_code == 200, response.text
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.proxy_entry is False
    assert task.actual_inspector is None
    assert task.actual_inspector_identity_type is None
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None


def test_all_photo_and_reinspection_problems_are_returned(
    db_session,
    make_client,
):
    world = _result_world(db_session, make_client)
    for point in world["points"]:
        response = _put(
            world, {"outcome": "PASS"}, point_id=point.source_point_id
        )
        assert response.status_code == 201, response.text
    world["task_item"].needs_reinspection = True
    db_session.commit()
    problems = _check(world).json()["problems"]
    assert len(problems) == 3
    assert "needs_reinspection" not in {p["kind"] for p in problems}
    assert "needs_refill" not in {p["kind"] for p in problems}
    assert [p["kind"] for p in problems].count("photos_insufficient") == 3
    assert all(
        p["required"] == 1 and p["covered"] == 0
        for p in problems
        if p["kind"] == "photos_insufficient"
    )
    assert _complete(world).json()["error"]["details"]["problems"] == problems


def test_defensive_matrix_revalidates_current_snapshot(
    db_session,
    make_client,
):
    from tests.api.test_results_write import _measurement_fields

    world = _result_world(db_session, make_client)
    assert _put(world, {"outcome": "PASS"}).status_code == 201
    fields = _measurement_fields(db_session, world)
    problems = _check(world).json()["problems"]
    for field in fields:
        assert {
            "item_id": str(world["task_item"].id),
            "point_id": str(world["points"][0].source_point_id),
            "kind": "result_incomplete",
            "field": "/measurements",
            "reason": "field.required",
            "measurement_field_id": str(field.source_field_id),
        } in problems
    failed = _complete(world)
    assert failed.status_code == 409, failed.text
    assert failed.json()["error"]["details"]["problems"] == problems


def test_old_zero_point_snapshot_is_not_backfilled(
    db_session,
    make_client,
):
    world = _result_world(db_session, make_client)
    for point in world["points"]:
        db_session.delete(point)
    db_session.commit()
    assert _check(world).json()["ready"] is True
    response = _complete(world)
    assert response.status_code == 200, response.text
    assert response.json()["deficiency"]["total"] == 0
    assert db_session.scalar(select(InspectionResult)) is None


@pytest.mark.parametrize("first", ["complete", "result"])
def test_complete_and_result_write_serialize_in_both_orders(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    first,
    capsys,
):
    """CMV-AC32：持有實際 Task 鎖後才啟動競爭 HTTP 請求。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from sqlalchemy import event

    from app.db.engine import get_engine

    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    held, competing, release = Event(), Event(), Event()
    holder = []
    backend_pids = {}
    waiting_sql = {}

    def before(conn, _cursor, statement, _params, _context, _many):
        if (
            holder
            and conn is not holder[0]
            and (
                (
                    conn.dialect.name == "sqlite"
                    and statement.lstrip().upper().startswith("UPDATE")
                )
                or (
                    conn.dialect.name == "postgresql"
                    and statement.startswith("SELECT inspection_tasks.")
                    and "FOR UPDATE" in statement
                )
            )
        ):
            if conn.dialect.name == "postgresql":
                backend_pids["waiter"] = _cursor.connection.info.backend_pid
                waiting_sql["task"] = statement
            competing.set()

    def after(conn, _cursor, statement, _params, _context, _many):
        locked = (
            statement.startswith("UPDATE inspection_tasks SET updated_at=")
            if conn.dialect.name == "sqlite"
            else statement.startswith("SELECT inspection_tasks.")
            and "FOR UPDATE" in statement
        )
        if not holder and locked:
            holder.append(conn)
            if conn.dialect.name == "postgresql":
                backend_pids["holder"] = _cursor.connection.info.backend_pid
            held.set()
            timeout = 10 if conn.dialect.name == "sqlite" else 20
            assert release.wait(timeout=timeout), "競爭請求未啟動"

    def write():
        return _put(
            world,
            {
                "outcome": "FAIL",
                "severity": "SEVERE",
                "comment": "並行新結果",
                "expected_revision": 1,
            },
            # 不同使用者避免 auth 列鎖先將兩個請求序列化。
            client=world["field_two"],
        )

    def confirm_task_lock_wait(engine):
        """CMV-AC32：確認 PG 等待者卡在持有者的 Task 列鎖。"""
        from time import monotonic

        from sqlalchemy import text

        deadline = monotonic() + 10
        observed = None
        with engine.connect().execution_options(
            isolation_level="AUTOCOMMIT"
        ) as probe:
            assert probe.exec_driver_sql("SELECT current_database()").scalar()
            while monotonic() < deadline:
                observed = probe.execute(
                    text(
                        "SELECT wait_event_type, query, "
                        "pg_blocking_pids(pid) AS blockers "
                        "FROM pg_stat_activity WHERE pid = :pid"
                    ),
                    {"pid": backend_pids["waiter"]},
                ).one_or_none()
                if (
                    observed is not None
                    and observed.wait_event_type == "Lock"
                    and backend_pids["holder"] in observed.blockers
                    # pg_stat_activity 可能只保留 SELECT 前 1024 bytes。
                    # 完整鎖 SQL 取自同一 cursor，並以 PID、前綴驗真。
                    and observed.query.startswith("SELECT inspection_tasks.")
                    and waiting_sql["task"].startswith(observed.query)
                    and "FROM inspection_tasks" in waiting_sql["task"]
                    and "FOR UPDATE" in waiting_sql["task"]
                ):
                    with capsys.disabled():
                        print(
                            f"CMV-AC32 {first}: PostgreSQL Task lock verified",
                            flush=True,
                        )
                    return
                release.wait(0.01)
        raise AssertionError(f"no PostgreSQL Task lock wait: {observed}")

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", before)
    event.listen(engine, "after_cursor_execute", after)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = (
                pool.submit(_complete, world)
                if first == "complete"
                else (pool.submit(write))
            )
            assert held.wait(timeout=10), "第一筆未取得鎖"
            trail = (
                pool.submit(write)
                if first == "complete"
                else (pool.submit(_complete, world))
            )
            try:
                assert competing.wait(timeout=10), "未觀察到競爭 SQL"
                if engine.dialect.name == "postgresql":
                    confirm_task_lock_wait(engine)
            finally:
                release.set()
            leading = lead.result(timeout=15)
            trailing = trail.result(timeout=15)
        assert leading.status_code == 200, leading.text
        assert trailing.status_code == (409 if first == "complete" else 200)
        db_session.expire_all()
        task = db_session.get(InspectionTask, UUID(world["task_id"]))
        assert task.status == "COMPLETED"
        result = db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.source_point_id
                == world["points"][0].source_point_id,
            )
        )
        assert result.outcome == ("PASS" if first == "complete" else "FAIL")
        assert result.revision == (1 if first == "complete" else 2)
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "after_cursor_execute", after)


def test_failure_during_completion_rolls_back_all_metadata(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path, defect=True)

    task_id = UUID(world["task_id"])
    before_results = [
        (
            row.id,
            row.outcome,
            row.revision,
            row.voided_at,
            row.filled_by_snapshot,
            row.judged_by_snapshot,
        )
        for row in db_session.scalars(
            select(InspectionResult).where(InspectionResult.task_id == task_id)
        )
    ]
    before_photos = [
        (row.id, row.voided_at)
        for row in db_session.scalars(
            select(Evidence).where(Evidence.task_id == task_id)
        )
    ]
    before_deficiencies = [
        (row.id, row.result_id, row.origin)
        for row in db_session.scalars(
            select(ResultDeficiency).where(ResultDeficiency.task_id == task_id)
        )
    ]
    before_audit = [
        (row.id, row.event_type, row.before, row.after)
        for row in db_session.scalars(
            select(AuditLog).where(AuditLog.task_id == task_id)
        )
    ]

    def fail_before_auto_deficiency_flush(session, _flush_context, _instances):
        if any(
            isinstance(row, ResultDeficiency) and row.origin == "AUTO"
            for row in session.new
        ):
            raise RuntimeError("completion rollback probe")

    event.listen(Session, "before_flush", fail_before_auto_deficiency_flush)
    try:
        with pytest.raises(RuntimeError, match="completion rollback probe"):
            _complete(
                world,
                {
                    "proxy_entry": True,
                    "actual_inspector": "王工",
                    "actual_inspector_identity_type": "EXTERNAL",
                },
            )
    finally:
        event.remove(
            Session, "before_flush", fail_before_auto_deficiency_flush
        )
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by is task.completed_at is None
    assert task.completed_by_snapshot is task.actual_inspector is None
    assert not task.proxy_entry
    assert task.actual_inspector_identity_type is None
    assert task.actual_inspector_project_member_id is None
    assert task.actual_inspector_user_id is None
    assert [
        (
            row.id,
            row.outcome,
            row.revision,
            row.voided_at,
            row.filled_by_snapshot,
            row.judged_by_snapshot,
        )
        for row in db_session.scalars(
            select(InspectionResult).where(
                InspectionResult.task_id == UUID(world["task_id"])
            )
        )
    ] == before_results
    assert [
        (row.id, row.voided_at)
        for row in db_session.scalars(
            select(Evidence).where(Evidence.task_id == UUID(world["task_id"]))
        )
    ] == before_photos
    assert [
        (row.id, row.result_id, row.origin)
        for row in db_session.scalars(
            select(ResultDeficiency).where(
                ResultDeficiency.task_id == UUID(world["task_id"])
            )
        )
    ] == before_deficiencies
    assert [
        (row.id, row.event_type, row.before, row.after)
        for row in db_session.scalars(
            select(AuditLog).where(AuditLog.task_id == UUID(world["task_id"]))
        )
    ] == before_audit


@pytest.mark.parametrize("excluded", ["overview", "deleted", "voided"])
def test_excluded_photos_never_satisfy_completion(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
    excluded,
):
    from app.db.clock import utc_now
    from app.models import Evidence

    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    photo = db_session.scalar(select(Evidence))
    if excluded == "overview":
        photo.is_overview = True
    elif excluded == "deleted":
        actor_id = world["field_user"].id
        photo.deleted_at = utc_now()
        photo.deleted_by = actor_id
    else:
        photo.voided_at = utc_now()
        photo.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    problems = _check(world).json()["problems"]
    assert len(problems) == 2
    assert all(p["kind"] == "photos_insufficient" for p in problems)
    assert _complete(world).status_code == 409


def test_precheck_permissions_draft_and_revoked_role(
    db_session,
    make_client,
):
    world = _result_world(db_session, make_client)
    path = (
        f"/api/v1/field/inspection-tasks/{world['task_id']}/completion-check"
    )
    assert world["field"].get(path).status_code == 200
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    task.status = "DRAFT"
    db_session.commit()
    assert _check(world).status_code == 404
    task.status = "IN_PROGRESS"
    # 失去專案角色（固定角色，AUT-R19）後預檢與完成都被拒絕。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role=None,
    )
    # 現場層對沒有 inspect 的人隱藏專案：預檢 404、完成 403。
    assert _check(world).status_code == 404
    assert _complete(world).status_code == 403
    # 只剩查閱角色也不能完成（沒有 inspect）。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role="viewer",
    )
    assert _complete(world).status_code == 403


def test_photo_minimum_is_snapshot_based_and_matches_fev(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    from app.models import TaskSnapshotEvidenceRequirement
    from app.services.evidence_queries import calculate_photo_coverage

    world = _result_world(db_session, make_client)
    requirement = db_session.scalar(
        select(TaskSnapshotEvidenceRequirement).where(
            TaskSnapshotEvidenceRequirement.point_id == world["points"][0].id,
        )
    )
    if requirement is None:
        requirement = TaskSnapshotEvidenceRequirement(
            point_id=world["points"][0].id,
            evidence_type="photo",
            required=True,
            min_count=2,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        db_session.add(requirement)
    else:
        requirement.min_count = 2
    db_session.commit()
    _ready(world, monkeypatch, tmp_path)
    coverage = calculate_photo_coverage(
        db_session,
        UUID(world["task_id"]),
    )["items"][0]["points"][0]
    problems = _check(world).json()["problems"]
    assert problems == [
        {
            "item_id": str(world["task_item"].id),
            "point_id": str(world["points"][0].source_point_id),
            "kind": "photos_insufficient",
            "required": coverage["min_count"],
            "covered": coverage["photo_count"],
        }
    ]
    assert problems[0]["required"] == 2
    assert problems[0]["covered"] == 1
    assert _complete(world).status_code == 409
    response = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        world["points"][0].source_point_id,
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 201, response.text
    assert _check(world).json()["ready"]
    assert _complete(world).status_code == 200


def test_all_severities_complete_and_only_current_active_defects_count(
    db_session,
    make_client,
    monkeypatch,
    tmp_path,
):
    from app.db.clock import utc_now

    world = _result_world(db_session, make_client)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    for index, severity in enumerate(["MINOR", "MODERATE", "SEVERE"]):
        response = _put(
            world,
            {
                "outcome": "FAIL",
                "severity": severity,
                "comment": "缺失",
            },
            point_id=world["points"][index].source_point_id,
        )
        assert response.status_code == 201, response.text
    response = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        [p.source_point_id for p in world["points"]],
        _jpeg(),
        uuid4(),
    )
    assert response.status_code == 201, response.text
    assert _check(world).json()["summary"]["fail_count"] == 3
    response = _complete(world)
    assert response.status_code == 200, response.text
    assert response.json()["deficiency"]["total"] == 3
    _assert_defect_projections(world, 3)
    result = db_session.scalar(select(InspectionResult))
    result.voided_at = utc_now()
    result.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    detail = (
        world["admin"]
        .get(f"/api/v1/inspection-tasks/{world['task_id']}")
        .json()
    )
    assert detail["deficiency"]["total"] == 2
    field = (
        world["field"]
        .get(f"/api/v1/field/inspection-tasks/{world['task_id']}")
        .json()
    )
    assert field["deficiency"]["total"] == 2
    _assert_defect_projections(world, 2)


def test_all_four_problem_kinds_are_atomic(
    db_session, make_client, monkeypatch, tmp_path
):
    """SHT 完成預檢：聚合新缺項種類並保持失敗原子性。"""
    from tests.api.test_results_write import _measurement_fields

    world = _result_world(db_session, make_client, multiple_items=True)
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    photo_only = world["points"][1].source_point_id
    uploaded = _upload(
        world,
        world["task_id"],
        world["task_item"].id,
        photo_only,
        _jpeg(),
        uuid4(),
    )
    assert uploaded.status_code == 201, uploaded.text
    assert _put(world, {"outcome": "PASS"}).status_code == 201
    _measurement_fields(db_session, world)
    other = next(
        item
        for item, _snapshot in world["task_items"]
        if item.id != world["task_item"].id
    )
    other_point = db_session.scalar(
        select(TaskSnapshotPoint)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .where(TaskRequirementSnapshot.task_inspection_item_id == other.id)
        .order_by(TaskSnapshotPoint.sequence)
    )
    assert other_point is not None
    old_result = _put(
        world,
        {"outcome": "PASS"},
        point_id=other_point.source_point_id,
    )
    assert old_result.status_code == 201, old_result.text
    from app.db.clock import utc_now

    history = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.source_point_id == other_point.source_point_id
        )
    )
    assert history is not None
    history.voided_at = utc_now()
    history.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    task_before = db_session.get(InspectionTask, UUID(world["task_id"]))
    before = task_before.status
    checked = _check(world)
    assert checked.status_code == 200, checked.text
    problems = checked.json()["problems"]
    assert {p["kind"] for p in problems} == {
        "result_missing",
        "result_incomplete",
        "photos_insufficient",
        "needs_refill",
    }
    assert {
        "item_id": str(world["task_item"].id),
        "point_id": str(photo_only),
        "kind": "result_missing",
    } in problems
    assert {
        "item_id": str(other.id),
        "point_id": str(other_point.source_point_id),
        "kind": "needs_refill",
    } in problems
    failed = _complete(world)
    assert failed.status_code == 409, failed.text
    assert failed.json()["error"]["details"]["problems"] == problems
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by is task.completed_at is None
    assert task.completed_by_snapshot is None
    assert task.status == before


def test_missing_current_snapshot_rejects_completion(db_session, make_client):
    """CMV-AC08：缺快照不能當成零項次舊任務而放行。"""
    world = _result_world(db_session, make_client)
    from app.db.clock import utc_now

    world["snapshot"].is_current = False
    world["snapshot"].superseded_reason = "STANDARD_CHANGED"
    world["snapshot"].superseded_at = utc_now()
    db_session.commit()
    expected = [
        {
            "item_id": str(world["task_item"].id),
            "point_id": None,
            "kind": "result_invalid",
            "field": "/snapshot",
            "reason": "field.required",
        }
    ]
    checked = _check(world)
    assert checked.status_code == 200, checked.text
    assert checked.json()["ready"] is False
    assert checked.json()["problems"] == expected
    failed = _complete(world)
    assert failed.status_code == 409, failed.text
    assert failed.json()["error"]["details"]["problems"] == expected
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by is task.completed_at is None


def test_generic_patch_cannot_complete_task(db_session, make_client):
    """CMV-AC25：直接寫狀態須由結構驗證拒絕，不能繞過完成覆核。"""
    world = _result_world(db_session, make_client)
    response = world["admin"].patch(
        f"/api/v1/inspection-tasks/{world['task_id']}",
        json={"status": "COMPLETED"},
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == ("request.validation_failed")
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.status == "IN_PROGRESS"
    assert task.completed_by is task.completed_at is None


@pytest.mark.parametrize("mode", ["self", "member", "external"])
def test_field_detail_exposes_completion_identity_snapshots(
    db_session, make_client, monkeypatch, tmp_path, mode
):
    """#1004：完成資訊回讀不可由作答者或成員改名後資料推測。"""
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    path = f"/api/v1/field/inspection-tasks/{world['task_id']}"
    before = world["field"].get(path).json()
    assert before["completed_by"] is None
    assert before["actual_inspector"] is None
    assert before["proxy_entry"] is False
    actor = world["field_user"]
    inspector = world["field_user_two"]
    original_name = actor.name_zh
    expected_inspector = original_name
    body = {"proxy_entry": mode != "self"}
    if mode == "member":
        body.update(
            actual_inspector_identity_type="PROJECT_MEMBER",
            actual_inspector_project_member_id=_member_id(
                db_session, world["project"], inspector
            ),
        )
        expected_inspector = inspector.name_zh
    elif mode == "external":
        body.update(
            actual_inspector_identity_type="EXTERNAL",
            actual_inspector="外部檢查王工",
        )
        expected_inspector = "外部檢查王工"
    response = _complete(world, body)
    assert response.status_code == 200, response.text
    actor.name_zh = "完成者已改名"
    inspector.name_zh = "代登成員已改名"
    db_session.commit()
    detail = world["field"].get(path)
    assert detail.status_code == 200, detail.text
    data = detail.json()
    # 舊現場頁過渡欄位：完成者姓名與是否本人（T40 隨舊頁移除）。
    assert data["completed_by"] == {
        "name_zh": original_name,
        "is_me": True,
        "name_source": "event_time",
    }
    assert data["actual_inspector"] == expected_inspector
    assert data["proxy_entry"] is (mode != "self")
    other = world["field_two"].get(path)
    assert other.status_code == 200, other.text
    assert other.json()["completed_by"] == {
        "name_zh": original_name,
        "is_me": False,
        "name_source": "event_time",
    }
    # 內業單張的完成者姓名也是事件當時的快照。
    office = world["admin"].get(f"/api/v1/inspection-tasks/{world['task_id']}")
    assert office.json()["completed_by_user"]["name_zh"] == original_name


def test_precheck_maps_stored_measurements_to_display_field_ids(
    db_session, make_client
):
    """預檢索引沿用已存列，欄位 id 不受畫面排序影響。"""
    from app.models import ResultMeasurement
    from tests.api.test_results_write import _measurement_fields

    world = _result_world(db_session, make_client)
    fields = _measurement_fields(db_session, world)
    stored_order = sorted(fields, key=lambda field: field.source_field_id)
    for index, field in enumerate(reversed(stored_order)):
        field.sort_order = index
    db_session.commit()
    response = _put(
        world,
        {
            "outcome": "PASS",
            "measurements": [
                {
                    "field_id": str(f.source_field_id),
                    "value": "1.2" if f.field_type == "number" else "text",
                }
                for f in fields
            ],
        },
    )
    assert response.status_code == 201, response.text
    numeric = fields[0]
    row = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.source_field_id == numeric.source_field_id
        )
    )
    row.value = "bad-number"
    db_session.commit()
    problems = _check(world).json()["problems"]
    index = stored_order.index(numeric)
    assert index != numeric.sort_order
    expected = {
        "item_id": str(world["task_item"].id),
        "point_id": str(world["points"][0].source_point_id),
        "kind": "result_invalid",
        "field": f"/measurements/{index}/value",
        "reason": "field.invalid",
        "measurement_field_id": str(numeric.source_field_id),
    }
    assert expected in problems
    assert _complete(world).json()["error"]["details"]["problems"] == problems
