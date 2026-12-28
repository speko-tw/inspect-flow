"""CMV-AC01～AC06：逐項作答、矩陣與樂觀鎖的 HTTP 驗收。"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.models import InspectionResult, TaskInspectionItem, TaskSnapshotPoint
from tests.api.result_payloads import not_applicable_result
from tests.api.test_inspection_planning_api import (
    _dispatched_field_task,
    _patch_item_from_open_version,
    _planning_world,
)


def _result_world(
    db, make_client, *, multiple_items=False, suggested_assignee=False
):
    """建立三項次主項目，可另加一個項目驗證讀取分組。"""
    from app.models import ProjectInspectionPoint

    world = _planning_world(db, make_client)
    for sequence in (2, 3):
        db.add(
            ProjectInspectionPoint(
                project_inspection_item_id=world["item"].id,
                sequence=sequence,
                title=f"項次 {sequence}",
                instruction="檢查",
                created_by=world["admin_user"].id,
                updated_by=world["admin_user"].id,
            )
        )
    db.commit()
    _, task_id = _dispatched_field_task(
        world,
        "逐項作答",
        world["field_user"].id if suggested_assignee else None,
    )
    if multiple_items:
        from app.models import InspectionTask
        from app.services.inspection_planning_snapshots import (
            create_task_items,
        )

        # 新開單一單一表；驗證器仍須防禦資料層的額外項目，保留跨項目回歸。
        create_task_items(
            db,
            task=db.get(InspectionTask, UUID(task_id)),
            project_inspection_item_ids=[world["item_two"].id],
            operator_id=world["admin_user"].id,
        )
        db.commit()
    response = world["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert response.status_code == 200, response.text
    from app.models import TaskRequirementSnapshot

    rows = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(TaskInspectionItem.task_id == UUID(task_id))
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
    ).all()
    item, snapshot = next(
        (item, snapshot)
        for item, snapshot in rows
        if item.project_inspection_item_id == world["item"].id
    )
    points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
        .order_by(TaskSnapshotPoint.sequence)
    ).all()
    world.update(
        task_id=task_id,
        task_item=item,
        snapshot=snapshot,
        points=points,
        task_items=rows,
    )
    return world


def _put(world, body, *, client=None, point_id=None):
    point_id = point_id or world["points"][0].source_point_id
    return (client or world["field"]).put(
        f"/api/v1/inspection-tasks/{world['task_id']}/results/{point_id}",
        json=body,
    )


def test_one_point_has_no_defaults_and_records_actual_actor(
    db_session, make_client
):
    world = _result_world(db_session, make_client)
    for body in ({}, {"outcome": "OTHER"}):
        response = _put(world, body)
        assert response.status_code == 422, response.text
        assert response.json()["error"]["code"] == (
            "request.validation_failed"
        )
    response = _put(world, {"outcome": "PASS"}, client=world["field_two"])
    assert response.status_code == 201, response.text
    result = db_session.scalar(select(InspectionResult))
    assert result.created_by == world["field_user_two"].id
    assert result.updated_by == result.created_by
    assert result.filled_by_snapshot["name_zh"] == (
        world["field_user_two"].name_zh
    )
    read = world["field"].get(
        f"/api/v1/field/inspection-tasks/{world['task_id']}/results"
    )
    answers = read.json()["items"][0]["points"]
    assert [point["result"] is None for point in answers] == [
        False,
        True,
        True,
    ]
    assert world["task_item"].item_status == "PENDING"


@pytest.mark.parametrize(
    ("body", "path", "code"),
    [
        ({"outcome": "PASS", "severity": ""}, "/severity", "invalid"),
        ({"outcome": "FAIL"}, "/severity", "required"),
        (
            {"outcome": "FAIL", "severity": "MINOR", "comment": "\t\n"},
            "/comment",
            "required",
        ),
        (
            {
                "outcome": "NA",
                "na_kind": "CANNOT_MEASURE",
                "na_reason": "\t\n",
            },
            "/na_reason",
            "required",
        ),
        (
            {"outcome": "PASS", "na_reason": ""},
            "/na_reason",
            "invalid",
        ),
        ({"outcome": "PASS", "comment": "x" * 1001}, "/comment", "too_long"),
        ({"outcome": "PASS", "comment": "x\x00y"}, "/comment", "invalid"),
        (
            {
                "outcome": "NA",
                "na_kind": "CANNOT_MEASURE",
                "na_reason": "x" * 501,
            },
            "/na_reason",
            "too_long",
        ),
        (
            {"outcome": "FAIL", "severity": "OTHER", "comment": "缺失"},
            "/severity",
            "invalid",
        ),
        (
            {
                "outcome": "NA",
                "na_kind": "CANNOT_MEASURE",
                "na_reason": "不適用",
                "severity": "MINOR",
            },
            "/severity",
            "invalid",
        ),
        (
            {
                "outcome": "FAIL",
                "severity": "MINOR",
                "comment": "缺失",
                "na_reason": "不適用",
            },
            "/na_reason",
            "invalid",
        ),
        ({"outcome": "PASS", "severity": "MINOR"}, "/severity", "invalid"),
    ],
)
def test_matrix_errors_are_safe_and_atomic(
    db_session, make_client, body, path, code
):
    world = _result_world(db_session, make_client)
    response = _put(world, body)
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "inspection_result.invalid"
    assert {"path": path, "code": f"field.{code}"} in error["fields"]
    assert "details" not in error
    assert db_session.scalar(select(InspectionResult)) is None


def test_revision_conflict_returns_current_without_overwriting(
    db_session, make_client
):
    world = _result_world(db_session, make_client)
    created = _put(world, {"outcome": "PASS"})
    assert created.status_code == 201, created.text
    for version in (None, 0, 99):
        body: dict = not_applicable_result("量測受阻")
        if version is not None:
            body["expected_revision"] = version
        response = _put(world, body)
        assert response.status_code == 409, response.text
        assert response.json()["error"] == {
            "code": "inspection_result.revision_conflict"
        }
        assert response.json()["current"]["revision"] == 1
    updated = _put(world, {"outcome": "PASS", "expected_revision": 1})
    assert updated.status_code == 200, updated.text
    assert updated.json()["revision"] == 2


@pytest.mark.parametrize("severity", ["MINOR", "MODERATE", "SEVERE"])
def test_all_failure_severities_and_full_replacement(
    db_session, make_client, severity
):
    world = _result_world(db_session, make_client)
    created = _put(
        world,
        {
            "outcome": "FAIL",
            "severity": severity,
            "comment": "\t 缺失\n",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["comment"] == "缺失"
    replaced = _put(
        world,
        {
            **not_applicable_result("無法量測"),
            "expected_revision": 1,
        },
    )
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["severity"] is None
    assert replaced.json()["comment"] is None


def _measurement_fields(db, world):
    """以任務快照提供文字、數字欄位，不依目前的範本推測。"""
    from uuid import uuid4

    from app.models import TaskSnapshotMeasurementField

    fields = [
        TaskSnapshotMeasurementField(
            point_id=world["points"][0].id,
            source_field_id=uuid4(),
            name=kind,
            field_type=kind,
            unit="m" if kind == "number" else None,
            sort_order=index,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        for index, kind in enumerate(("number", "text"))
    ]
    db.add_all(fields)
    db.flush()
    from app.models import TaskSnapshotNumericStandard

    db.add(
        TaskSnapshotNumericStandard(
            point_id=world["points"][0].id,
            value="3.3",
            condition="range",
            tolerance="0.3",
            unit="m",
            source_measurement_field_id=fields[0].source_field_id,
            measurement_field_type="number",
            measurement_field_unit="m",
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
    )
    db.commit()
    return fields


def test_measurement_matrix_precision_limits_and_ownership(
    db_session, make_client
):
    from uuid import uuid4

    from app.models import ResultMeasurement

    world = _result_world(db_session, make_client)
    number, text = _measurement_fields(db_session, world)
    entries = [
        {"field_id": str(number.source_field_id), "value": "3.30"},
        {"field_id": str(text.source_field_id), "value": "說明"},
    ]
    invalid: list[tuple[dict, str, str]] = [
        ({"outcome": "PASS"}, "/measurements", "required"),
        (
            {"outcome": "FAIL", "severity": "MINOR", "comment": "說明"},
            "/measurements",
            "required",
        ),
        (
            {
                **not_applicable_result("量不到"),
                "measurements": entries,
            },
            "/measurements",
            "invalid",
        ),
    ]
    for outcome in ("PASS", "FAIL"):
        body = {"outcome": outcome}
        if outcome == "FAIL":
            body.update(severity="MINOR", comment="缺失")
        # 缺席的 entry 沒有索引；已提交但空白的值才有 /{i}/value。
        invalid.append(
            (dict(body, measurements=entries[:1]), "/measurements", "required")
        )
        for index in (0, 1):
            for blank in ("", " \t\n "):
                changed = [dict(entry) for entry in entries]
                changed[index]["value"] = blank
                invalid.append(
                    (
                        dict(body, measurements=changed),
                        f"/measurements/{index}/value",
                        "required",
                    )
                )
    for bad in ("abc", "1e3", "NaN", "Infinity", "1,000", "+3", "1."):
        invalid.append(
            (
                {
                    "outcome": "PASS",
                    "measurements": [dict(entries[0], value=bad), entries[1]],
                },
                "/measurements/0/value",
                "invalid",
            )
        )
    for index, length in ((0, 33), (1, 501)):
        changed = [dict(entry) for entry in entries]
        changed[index]["value"] = "1" * length
        invalid.append(
            (
                {"outcome": "PASS", "measurements": changed},
                f"/measurements/{index}/value",
                "too_long",
            )
        )
    invalid.extend(
        [
            (
                {
                    "outcome": "PASS",
                    "measurements": [
                        dict(entries[0], field_id=str(uuid4())),
                        entries[1],
                    ],
                },
                "/measurements/0/field_id",
                "invalid",
            ),
            (
                {"outcome": "PASS", "measurements": entries + [entries[0]]},
                "/measurements/0/field_id",
                "duplicate",
            ),
        ]
    )
    for body, path, code in invalid:
        response = _put(world, body)
        assert response.status_code == 422, response.text
        assert {"path": path, "code": f"field.{code}"} in (
            response.json()["error"]["fields"]
        )
        assert db_session.scalar(select(InspectionResult)) is None
    for changes in ({"unit": "cm"}, {"value": 3.3}):
        response = _put(
            world,
            {
                "outcome": "PASS",
                "measurements": [dict(entries[0], **changes)],
            },
        )
        assert response.status_code == 422, response.text
        assert response.json()["error"]["code"] == "request.validation_failed"
    good = _put(world, {"outcome": "PASS", "measurements": entries})
    assert good.status_code == 201, good.text
    saved = db_session.scalars(select(ResultMeasurement)).all()
    assert {(row.value, row.unit) for row in saved} == {
        ("3.30", "m"),
        ("說明", None),
    }
    # CMV-R01：數值標準不替代人的判定，範圍內外都可選任一結果。
    assert (
        _put(
            world,
            {
                "outcome": "PASS",
                "expected_revision": 1,
                "measurements": [dict(entries[0], value="99999"), entries[1]],
            },
        ).status_code
        == 200
    )
    assert (
        _put(
            world,
            {
                "outcome": "FAIL",
                "severity": "MINOR",
                "comment": "現場判定",
                "expected_revision": 2,
                "measurements": entries,
            },
        ).status_code
        == 200
    )
    partial = _put(
        world,
        {
            **not_applicable_result("量不到"),
            "expected_revision": 3,
        },
    )
    assert partial.status_code == 200, partial.text
    assert partial.json()["measurements"] == []
    assert (
        _put(
            world,
            {
                **not_applicable_result("量不到"),
                "expected_revision": 4,
            },
        ).status_code
        == 200
    )
    assert db_session.scalars(select(ResultMeasurement)).all() == []


@pytest.mark.parametrize(
    "status", ["DRAFT", "PENDING", "COMPLETED", "CANCELLED"]
)
def test_status_matrix_and_draft_hiding(db_session, make_client, status):
    from app.db.clock import utc_now
    from app.models import InspectionTask

    world = _result_world(db_session, make_client)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    with db_session.no_autoflush:
        task.status = status
        if status == "CANCELLED":
            task.cancelled_from_status = "IN_PROGRESS"
            task.cancellation_reason = "測試取消"
            task.cancelled_at = utc_now()
            task.cancelled_by = task.updated_by
    db_session.commit()
    response = _put(world, {"outcome": "PASS"})
    assert response.status_code == (404 if status == "DRAFT" else 409)
    assert response.json()["error"]["code"] == (
        "resource.not_found"
        if status == "DRAFT"
        else "inspection_result.task_locked"
    )
    assert db_session.scalar(select(InspectionResult)) is None
    read = world["field"].get(
        f"/api/v1/field/inspection-tasks/{task.id}/results"
    )
    assert read.status_code == (404 if status == "DRAFT" else 200)
    if status == "DRAFT":
        assert (
            _put(world, {"outcome": "PASS"}, client=world["admin"]).json()[
                "error"
            ]["code"]
            == "inspection_result.task_locked"
        )


def test_archive_permissions_and_reinspection_completion(
    db_session, make_client
):
    from app.db.clock import utc_now

    world = _result_world(db_session, make_client)
    for client in (world["reader"], world["outsider"]):
        assert (
            _put(world, {"outcome": "PASS"}, client=client).status_code == 403
        )
        assert (
            client.get(
                f"/api/v1/field/inspection-tasks/{world['task_id']}/results"
            ).status_code
            == 404
        )
    project = world["project"]
    before = project.updated_at
    world["task_item"].needs_reinspection = False
    db_session.commit()
    for point in world["points"]:
        assert (
            _put(
                world, {"outcome": "PASS"}, point_id=point.source_point_id
            ).status_code
            == 201
        )
    db_session.refresh(world["task_item"])
    assert world["task_item"].item_status == "COMPLETED"
    assert world["task_item"].needs_reinspection is False
    db_session.refresh(project)
    assert project.updated_at == before
    project.lifecycle_state = "ARCHIVED"
    project.archived_at = utc_now()
    db_session.commit()
    response = _put(world, {"outcome": "PASS", "expected_revision": 1})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "project.archived"


def test_concurrent_create_and_update_have_one_winner(db_session, make_client):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    world = _result_world(db_session, make_client)
    for body, expected in (
        ({"outcome": "PASS"}, [201, 409]),
        ({"outcome": "PASS", "expected_revision": 1}, [200, 409]),
    ):
        ready = Barrier(2)

        def request(client, body=body, ready=ready):
            ready.wait(timeout=10)
            return _put(world, body, client=client)

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(
                pool.map(request, [world["field"], world["field_two"]])
            )
        assert sorted(response.status_code for response in responses) == (
            expected
        ), [response.text for response in responses]
    db_session.expire_all()
    rows = db_session.scalars(select(InspectionResult)).all()
    assert len(rows) == 1 and rows[0].revision == 2


def test_standard_replacement_rejects_old_point_and_wrong_task(
    db_session, make_client
):
    from uuid import uuid4

    from app.models import TaskRequirementSnapshot, TaskSnapshotPoint

    world = _result_world(db_session, make_client)
    point_id = world["points"][0].source_point_id
    assert _put(world, {"outcome": "PASS"}).status_code == 201
    original = db_session.scalar(select(InspectionResult))
    assert original is not None
    original_id, revision = original.id, original.revision
    other_world = dict(world, item=world["item_two"])
    _, other_task_id = _dispatched_field_task(other_world, "同專案另一任務")
    started = world["field"].post(
        f"/api/v1/inspection-tasks/{other_task_id}:start"
    )
    assert started.status_code == 200, started.text
    other = world["field"].get(
        f"/api/v1/field/inspection-tasks/{other_task_id}/results"
    )
    assert other.status_code == 200, other.text
    other_point = other.json()["items"][0]["points"][0]["point_id"]
    other_world["task_id"] = other_task_id
    accepted = _put(other_world, {"outcome": "PASS"}, point_id=other_point)
    assert accepted.status_code == 201, accepted.text
    rejected = _put(world, {"outcome": "PASS"}, point_id=other_point)
    assert rejected.status_code == 404, rejected.text
    assert rejected.json()["error"]["code"] == "resource.not_found"
    db_session.refresh(original)
    assert original.revision == revision
    assert original.id == original_id
    assert (
        db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.task_id == UUID(world["task_id"]),
                InspectionResult.source_point_id == UUID(other_point),
            )
        )
        is None
    )
    # 後面的標準換發案例獨立驗證，不讓既有作答影響新點位的建立。
    db_session.delete(original)
    db_session.commit()
    from app.db.clock import utc_now

    world["snapshot"].is_current = False
    world["snapshot"].superseded_reason = "STANDARD_CHANGED"
    world["snapshot"].superseded_at = utc_now()
    db_session.flush()
    snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=world["task_item"].id,
        revision=2,
        source_standard_revision=2,
        title="換新標準",
        instruction="檢查",
        source_template_name="測試範本",
        is_current=True,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(snapshot)
    db_session.flush()
    new_point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=uuid4(),
        sequence=1,
        title="新點",
        instruction="檢查",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(new_point)
    db_session.commit()
    response = _put(world, {"outcome": "PASS"}, point_id=point_id)
    assert response.status_code == 409, response.text
    assert (
        response.json()["error"]["code"]
        == "inspection_result.standard_changed"
    )
    assert (
        db_session.scalar(
            select(InspectionResult).where(
                InspectionResult.task_id == UUID(world["task_id"])
            )
        )
        is None
    )
    assert (
        _put(
            world, {"outcome": "PASS"}, point_id=new_point.source_point_id
        ).status_code
        == 201
    )


@pytest.mark.parametrize("first", ["result", "standard"])
def test_standard_edit_and_result_write_serialize_in_both_orders(
    db_session, make_client, first, capsys
):
    """CMV-AC34 寫入端：真 HTTP 重疊交易，後到的舊點位不再接受。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from sqlalchemy import event

    from app.db.engine import get_engine

    world = _result_world(db_session, make_client)
    held, competing, release = Event(), Event(), Event()
    holder = []
    backend_pids = {}
    backend_sql = {}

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
                backend_sql["waiter"] = statement
            if conn.dialect.name == "sqlite" and not competing.is_set():
                # SQLite 的第一個 UPDATE 已持有全庫寫鎖；由探針釋鎖，
                # 避免主測試執行緒未及時排程而超過 DBAPI 等待期限。
                assert holder[0].in_transaction()
                competing.set()
                release.set()
            else:
                competing.set()

    def after(conn, _cursor, statement, _params, _context, _many):
        target = (
            "UPDATE inspection_tasks SET updated_at="
            if first == "result"
            else "UPDATE project_inspection_items SET"
        )
        # PG 必須等實際取得 Task 鎖，不能以較早的來源 UPDATE
        # 冒充已取得序列化鎖；SQLite 則以第一個寫入持有全庫寫鎖。
        pg_target = "SELECT inspection_tasks."
        locked = (
            statement.startswith(target)
            if conn.dialect.name == "sqlite"
            else statement.startswith(pg_target) and "FOR UPDATE" in statement
        )
        if not holder and locked:
            holder.append(conn)
            if conn.dialect.name == "postgresql":
                backend_pids["holder"] = _cursor.connection.info.backend_pid
            held.set()
            timeout = 10 if conn.dialect.name == "sqlite" else 20
            assert release.wait(timeout=timeout), "competitor never waited"

    def write():
        return _put(world, {"outcome": "PASS"})

    item_url = (
        f"/api/v1/projects/{world['project'].id}/inspection-items/"
        f"{world['item'].id}"
    )
    listed = world["admin"].get(
        item_url.rsplit("/", 1)[0],
        params={"limit": 100, "include": "points"},
    )
    assert listed.status_code == 200, listed.text
    current = next(
        item
        for item in listed.json()["items"]
        if item["id"] == str(world["item"].id)
    )
    proposal = {
        "content_version": current["content_version"],
        "inspection_points": [
            {
                "sequence": 1,
                "title": "換發點位",
                "instruction": "新標準",
                "text_standard": {"text": "新標準"},
                "evidence_requirements": [{"min_count": 1}],
            }
        ],
    }
    # SHT-R48：在交錯前預覽，先提交的結果必須使此 token 過期。
    preview = world["admin"].post(item_url + ":preview-change", json=proposal)
    assert preview.status_code == 200, preview.text
    choices = {"apply_to_open_sheets": True, "reinspect": True}

    def edit():
        return world["admin"].patch(
            item_url,
            json={
                **proposal,
                **choices,
                "preview_token": preview.json()["preview_token"],
            },
        )

    def confirm_task_lock_wait(engine):
        """CMV-AC34：確認 PG 等待者卡在持有者的 Task 列鎖。"""
        from time import monotonic

        from sqlalchemy import text

        deadline = monotonic() + 10
        observed = None
        with engine.connect().execution_options(
            isolation_level="AUTOCOMMIT"
        ) as probe:
            assert probe.exec_driver_sql("SELECT current_database()").scalar()
            query_limit = probe.execute(
                text(
                    "SELECT setting::integer FROM pg_settings "
                    "WHERE name = 'track_activity_query_size'"
                )
            ).scalar_one()
            while monotonic() < deadline:
                observed = probe.execute(
                    text(
                        "SELECT wait_event_type, query, "
                        "pg_blocking_pids(pid) AS blockers "
                        "FROM pg_stat_activity WHERE pid = :pid"
                    ),
                    {"pid": backend_pids["waiter"]},
                ).one_or_none()
                full_query = backend_sql.get("waiter", "")
                server_query = observed.query if observed is not None else ""
                server_has_lock_sql = (
                    "FROM inspection_tasks" in server_query
                    and "FOR UPDATE" in server_query
                )
                server_is_truncated_prefix = (
                    query_limit > 1
                    and len(server_query.encode("utf-8")) == query_limit - 1
                    and full_query.encode("utf-8").startswith(
                        server_query.encode("utf-8")
                    )
                )
                if (
                    observed is not None
                    and observed.wait_event_type == "Lock"
                    and backend_pids["holder"] in observed.blockers
                    and full_query.startswith("SELECT inspection_tasks.")
                    and "FROM inspection_tasks" in full_query
                    and "FOR UPDATE" in full_query
                    and server_query.startswith("SELECT inspection_tasks.")
                    and (server_has_lock_sql or server_is_truncated_prefix)
                ):
                    with capsys.disabled():
                        print(
                            f"CMV-AC34 {first}: PostgreSQL Task lock verified",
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
            leading = pool.submit(write if first == "result" else edit)
            assert held.wait(timeout=10), "first request did not acquire lock"
            trailing = pool.submit(edit if first == "result" else write)
            try:
                assert competing.wait(timeout=10), "no competing SQL update"
                if engine.dialect.name == "postgresql":
                    confirm_task_lock_wait(engine)
                # SQLite 的 probe 只證明兩個 HTTP 請求有重疊；PG 另以
                # pg_stat_activity 證明等待者卡在持有者的 Task 列鎖。
            finally:
                release.set()
            lead, trail = (
                leading.result(timeout=15),
                trailing.result(timeout=15),
            )
        assert lead.status_code == (201 if first == "result" else 200), (
            lead.text
        )
        assert trail.status_code == 409, trail.text
        if first == "standard":
            assert trail.json()["error"]["code"] == (
                "inspection_result.standard_changed"
            )
            assert db_session.scalar(select(InspectionResult)) is None
        else:
            assert trail.json()["error"]["code"] == (
                "project_inspection_item.preview_stale"
            )
            db_session.expire_all()
            original = db_session.scalar(select(InspectionResult))
            assert original is not None
            assert original.revision == 1 and original.voided_at is None
            assert set(
                db_session.scalars(
                    select(TaskSnapshotPoint.source_point_id).where(
                        TaskSnapshotPoint.snapshot_id == world["snapshot"].id
                    )
                )
            ) == {point.source_point_id for point in world["points"]}
            # 舊 token 沒有改寫結果；重新預覽確認後才可換發標準。
            refreshed = _patch_item_from_open_version(
                world["admin"], item_url, json={**proposal, **choices}
            )
            assert refreshed.status_code == 200, refreshed.text
            # T4 另驗重新確認後保留舊結果為作廢歷史。
            rejected = _put(world, {"outcome": "PASS", "expected_revision": 1})
            assert rejected.status_code == 409, rejected.text
            assert rejected.json()["error"]["code"] == (
                "inspection_result.standard_changed"
            )
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "after_cursor_execute", after)


@pytest.mark.parametrize(
    ("outcome", "name", "value", "expected"),
    [
        ("PASS", "comment", " \t\n ", None),
        ("NA", "comment", " \t\n ", None),
        ("PASS", "comment", "  " + "x" * 1000 + "  ", "x" * 1000),
        ("NA", "na_reason", "  " + "x" * 500 + "  ", "x" * 500),
        ("FAIL", "severity", " MINOR ", "MINOR"),
    ],
    ids=[
        "blank-pass",
        "blank-na",
        "comment-limit",
        "reason-limit",
        "severity",
    ],
)
def test_optional_text_normalizes_before_storage_and_limits(
    db_session, make_client, outcome, name, value, expected
):
    """CMV-R02／D4：檢查與保存同一份去前後空白的文字。"""
    world = _result_world(db_session, make_client)
    body = {"outcome": outcome}
    if outcome == "FAIL":
        body.update(severity="MINOR", comment="缺失")
    if outcome == "NA":
        body.update(not_applicable_result("無法量測"))
    body[name] = value
    response = _put(world, body)
    assert response.status_code == 201, response.text
    assert response.json()[name] == expected
    row = db_session.scalar(select(InspectionResult))
    assert getattr(row, name) == expected


@pytest.mark.parametrize("index,length", [(0, 32), (1, 500)])
def test_measurement_limits_use_trimmed_value(
    db_session, make_client, index, length
):
    """CMV-R03／D4：文字與數字上限依實際保存值判斷。"""
    world = _result_world(db_session, make_client)
    fields = _measurement_fields(db_session, world)
    entries = [
        {"field_id": str(field.source_field_id), "value": "值" if i else "3"}
        for i, field in enumerate(fields)
    ]
    entries[index]["value"] = " \t" + "1" * length + "\n "
    response = _put(world, {"outcome": "PASS", "measurements": entries})
    assert response.status_code == 201, response.text
    values = {
        row["field_id"]: row["value"]
        for row in response.json()["measurements"]
    }
    assert values[str(fields[index].source_field_id)] == "1" * length


def test_non_assignee_updates_actual_actor_without_replacing_creator(
    db_session, make_client
):
    """CMV-AC06：建議指派不是作答限制，最後填寫者與建立者分開保存。"""
    from app.models import Company, InspectionTask

    world = _result_world(db_session, make_client, suggested_assignee=True)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    assert task.assignee_id == world["field_user"].id
    company = db_session.get(Company, world["field_user_two"].company_id)
    created = _put(world, {"outcome": "PASS"})
    assert created.status_code == 201, created.text
    changed = _put(
        world,
        {"outcome": "PASS", "expected_revision": 1},
        client=world["field_two"],
    )
    assert changed.status_code == 200, changed.text
    row = db_session.scalar(select(InspectionResult))
    assert row.created_by == world["field_user"].id
    assert row.updated_by == world["field_user_two"].id
    assert row.filled_by_snapshot == {
        "user_id": str(world["field_user_two"].id),
        "name_zh": world["field_user_two"].name_zh,
        "company_name": company.name,
        "department": world["field_user_two"].department,
        "is_external_collaborator": False,
    }
    assert row.filled_by_snapshot["name_zh"] != (world["field_user"].name_zh)
    assert task.assignee_id != row.updated_by
    assert changed.json()["revision"] == 2
    answer = world["field"].get(
        f"/api/v1/field/inspection-tasks/{task.id}/results"
    )
    assert answer.status_code == 200, answer.text
    result = answer.json()["items"][0]["points"][0]["result"]
    assert result["filled_by"]["name_zh"] == world["field_user_two"].name_zh
    assert result["filled_by_me"] is False
