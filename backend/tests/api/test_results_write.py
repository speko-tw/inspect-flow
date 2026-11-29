"""CMV-AC01～AC06：逐項作答、矩陣與樂觀鎖的 HTTP 驗收。"""

from uuid import UUID

import pytest
from sqlalchemy import select

from app.models import InspectionResult, TaskInspectionItem, TaskSnapshotPoint
from tests.api.test_inspection_planning_api import (
    _dispatched_field_task,
    _planning_world,
)


def _result_world(db, make_client):
    """建立已開始的三項次任務，避免以預設結果掩蓋缺項。"""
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
    plan_id, task_id = _dispatched_field_task(world, "逐項作答")
    response = world["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert response.status_code == 200, response.text
    from app.models import TaskRequirementSnapshot

    item, snapshot = db.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(TaskInspectionItem.task_id == UUID(task_id))
    ).one()
    points = db.scalars(
        select(TaskSnapshotPoint)
        .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
        .order_by(TaskSnapshotPoint.sequence)
    ).all()
    world.update(
        task_id=task_id,
        plan_id=plan_id,
        task_item=item,
        snapshot=snapshot,
        points=points,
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
    assert result.recorded_by_snapshot["name_zh"] == (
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
        ({"outcome": "NA", "na_reason": "\t\n"}, "/na_reason", "required"),
        (
            {"outcome": "PASS", "na_reason": ""},
            "/na_reason",
            "invalid",
        ),
        ({"outcome": "PASS", "comment": "x" * 1001}, "/comment", "too_long"),
        ({"outcome": "PASS", "comment": "x\x00y"}, "/comment", "invalid"),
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
        body: dict = {"outcome": "NA", "na_reason": "不適用"}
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
            "outcome": "NA",
            "na_reason": "不適用",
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
    ]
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
            "outcome": "NA",
            "na_reason": "量不到",
            "expected_revision": 3,
            "measurements": [dict(entries[0], value="\t\n"), entries[1]],
        },
    )
    assert partial.status_code == 200, partial.text
    assert [row["value"] for row in partial.json()["measurements"]] == ["說明"]
    assert (
        _put(
            world,
            {
                "outcome": "NA",
                "na_reason": "量不到",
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
    from app.models import InspectionTask

    world = _result_world(db_session, make_client)
    task = db_session.get(InspectionTask, UUID(world["task_id"]))
    task.status = status
    if status == "CANCELLED":
        task.cancelled_from_status = "IN_PROGRESS"
        task.cancellation_reason = "測試取消"
    db_session.commit()
    response = _put(world, {"outcome": "PASS"})
    assert response.status_code == (404 if status == "DRAFT" else 409)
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
    from app.models import InspectionPlan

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
    plan = db_session.get(InspectionPlan, UUID(world["plan_id"]))
    before = plan.updated_at
    world["task_item"].needs_reinspection = True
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
    db_session.refresh(plan)
    assert plan.updated_at == before
    plan.is_archived = True
    db_session.commit()
    response = _put(world, {"outcome": "PASS", "expected_revision": 1})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "inspection_plan.archived"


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
    assert (
        _put(world, {"outcome": "PASS"}, point_id=uuid4()).status_code == 404
    )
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
    assert db_session.scalar(select(InspectionResult)) is None
    assert (
        _put(
            world, {"outcome": "PASS"}, point_id=new_point.source_point_id
        ).status_code
        == 201
    )


@pytest.mark.parametrize("first", ["result", "standard"])
def test_standard_edit_and_result_write_serialize_in_both_orders(
    db_session, make_client, first
):
    """CMV-AC34 寫入端：真 HTTP 重疊交易，後到的舊點位不再接受。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from sqlalchemy import event

    from app.db.engine import get_engine

    world = _result_world(db_session, make_client)
    held, competing, release = Event(), Event(), Event()
    holder = []

    def before(conn, _cursor, statement, _params, _context, _many):
        if (
            holder
            and conn is not holder[0]
            and (
                statement.lstrip().upper().startswith("UPDATE")
                or "FOR UPDATE" in statement
            )
        ):
            competing.set()

    def after(conn, _cursor, statement, _params, _context, _many):
        target = (
            "UPDATE inspection_plans SET id="
            if first == "result"
            else "UPDATE project_inspection_items SET"
        )
        # PG 必須等實際取得 Plan／Task 鎖，不能以較早的來源 UPDATE
        # 冒充已取得序列化鎖；SQLite 則以第一個寫入持有全庫寫鎖。
        pg_target = (
            "SELECT inspection_plans."
            if first == "result"
            else "SELECT inspection_tasks."
        )
        locked = (
            statement.startswith(target)
            if conn.dialect.name == "sqlite"
            else statement.startswith(pg_target) and "FOR UPDATE" in statement
        )
        if not holder and locked:
            holder.append(conn)
            held.set()
            assert release.wait(timeout=10), "competing request never started"

    def write():
        return _put(world, {"outcome": "PASS"})

    def edit():
        return world["admin"].patch(
            f"/api/v1/projects/{world['project'].id}/inspection-items/"
            f"{world['item'].id}",
            json={
                "reinspect": True,
                "inspection_points": [
                    {
                        "sequence": 1,
                        "title": "換發點位",
                        "instruction": "新標準",
                        "text_standard": {"text": "新標準"},
                        "evidence_requirements": [{"min_count": 1}],
                    }
                ],
            },
        )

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
            finally:
                release.set()
            lead, trail = (
                leading.result(timeout=15),
                trailing.result(timeout=15),
            )
        assert lead.status_code == (201 if first == "result" else 200), (
            lead.text
        )
        assert trail.status_code == (200 if first == "result" else 409), (
            trail.text
        )
        if first == "standard":
            assert trail.json()["error"]["code"] == (
                "inspection_result.standard_changed"
            )
            assert db_session.scalar(select(InspectionResult)) is None
        else:
            # T4 才負責舊結果作廢；T2 只驗證修改後不再接受舊點位寫入。
            rejected = _put(world, {"outcome": "PASS", "expected_revision": 1})
            assert rejected.status_code == 409, rejected.text
            assert rejected.json()["error"]["code"] == (
                "inspection_result.standard_changed"
            )
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "after_cursor_execute", after)
