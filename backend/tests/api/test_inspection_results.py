"""SHT T10：真路由暫存、結果、時間與完整度驗收。"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import (
    AuditLog,
    InspectionResult,
    InspectionTask,
    ProjectInspectionPoint,
    ResultDraft,
    ResultMeasurement,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
)
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import min_role_for


@pytest.fixture(scope="session")
def sqlite_head_template(tmp_path_factory):
    """完整升級一次空庫；每案從同一 head 建隔離副本，免重跑歷史鏈。"""
    import os
    from pathlib import Path

    from alembic.config import Config

    from alembic import command
    from app.db.engine import dispose_engine
    from app.db.settings import DATABASE_URL_ENV_VAR

    path = tmp_path_factory.mktemp("t10-head") / "head.db"
    prior = os.environ.get(DATABASE_URL_ENV_VAR)
    dispose_engine()
    os.environ[DATABASE_URL_ENV_VAR] = f"sqlite:///{path}"
    try:
        command.upgrade(
            Config(str(Path(__file__).parents[2] / "alembic.ini")), "head"
        )
    finally:
        dispose_engine()
        if prior is None:
            os.environ.pop(DATABASE_URL_ENV_VAR, None)
        else:
            os.environ[DATABASE_URL_ENV_VAR] = prior
    return path


@pytest.fixture
def migrated_url(request, tmp_path, monkeypatch):
    """SQLite 複製真實 migration 的空庫；PG 保留原本的逐案完整升級。"""
    import os
    import sqlite3
    from pathlib import Path

    from alembic.config import Config

    from alembic import command
    from app.db.engine import dispose_engine
    from app.db.settings import DATABASE_URL_ENV_VAR
    from tests.db.reset_postgres_schema import reset_public_schema

    postgres = os.environ.get("INSPECTFLOW_API_TEST_POSTGRES") == "1"
    if postgres:
        url = os.environ["INSPECTFLOW_TEST_POSTGRES_URL"]
        reset_public_schema(url)
        monkeypatch.setenv(DATABASE_URL_ENV_VAR, url)
        command.upgrade(
            Config(str(Path(__file__).parents[2] / "alembic.ini")), "head"
        )
    else:
        template = request.getfixturevalue("sqlite_head_template")
        target = tmp_path / "test.db"
        source = sqlite3.connect(f"file:{template}?mode=ro", uri=True)
        destination = sqlite3.connect(target)
        try:
            source.backup(destination)
        finally:
            destination.close()
            source.close()
        url = f"sqlite:///{target}"
        monkeypatch.setenv(DATABASE_URL_ENV_VAR, url)
    try:
        yield url
    finally:
        dispose_engine()
        if postgres:
            reset_public_schema(url)


def _fill_world(db, make_client):
    """填寫測試只用現行權限，不依賴已撤回的計畫測試夾具。"""
    from app.models import Project, ProjectInspectionItem, ProjectMember

    users = {
        key: create_root_user_with_company(db, f"DEMO-{key}")
        for key in ("admin", "field", "field_two", "reader", "outsider")
    }
    admin = users["admin"]
    admin.is_admin = True
    project = Project(
        project_code="DEMO",
        name="示範專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add(project)
    db.flush()
    for key, code in (
        ("field", "inspection_task.inspect"),
        ("field_two", "inspection_task.inspect"),
        ("reader", "inspection_task.read"),
    ):
        db.add(
            ProjectMember(
                project_id=project.id,
                user_id=users[key].id,
                role=min_role_for({code}),
                created_by=admin.id,
                updated_by=admin.id,
            )
        )
    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="示範檢查表",
        instruction="示範檢查",
        source_template_name="DEMO",
        applied_at=admin.created_at,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db.add(item)
    db.flush()
    db.add(
        ProjectInspectionPoint(
            project_inspection_item_id=item.id,
            sequence=1,
            title="示範項目",
            instruction="示範檢查",
            created_by=admin.id,
            updated_by=admin.id,
        )
    )
    db.commit()
    clients = {}
    for key, user in users.items():
        token = create_session(db, user)[1]
        client = make_client()
        client.cookies.set(SESSION_COOKIE_NAME, token)
        clients[key] = client
    db.commit()
    return {
        **clients,
        "admin_user": admin,
        "project": project,
        "item": item,
        "field_user": users["field"],
        "field_user_two": users["field_two"],
        "reader_user": users["reader"],
    }


def result_world(db, make_client, *, count=5):
    """走 M2 核心開單，保留正式登入與固定角色授權。"""
    world = _fill_world(db, make_client)
    for i in range(2, count + 1):
        db.add(
            ProjectInspectionPoint(
                project_inspection_item_id=world["item"].id,
                sequence=i,
                title=f"DEMO {i}",
                instruction="示範檢查",
                created_by=world["admin_user"].id,
                updated_by=world["admin_user"].id,
            )
        )
    db.commit()
    opened = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch",
        json={
            "mode": "DISPATCH",
            "rows": [
                {
                    "name": "DEMO",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(world["item"].id),
                    "assignee_id": str(world["field_user"].id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert opened.status_code == 201, opened.text
    task_id = opened.json()["items"][0]["sheet"]["id"]
    base = f"/api/v1/inspection-tasks/{task_id}"
    started = world["field"].post(base + ":start")
    assert started.status_code == 200, started.text
    read = world["field"].get(base + "/results")
    assert read.status_code == 200, read.text
    world.update(
        task_id=UUID(task_id),
        base=base,
        points=[p["point_id"] for p in read.json()["items"][0]["points"]],
    )
    return world


def put(world, index=0, **body):
    """正式寫入同形結果。"""
    return world["field"].put(
        world["base"] + f"/results/{world['points'][index]}", json=body
    )


def draft(world, index=0, **body):
    """新建與更新共用同形草稿端點。"""
    return world["field"].put(
        world["base"] + f"/result-drafts/{world['points'][index]}", json=body
    )


def add_field(db, world, index, *, kind="number", required=True, role=None):
    """實測欄屬於單的快照，驗證不讀目前範本。"""
    point = db.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.source_point_id == UUID(world["points"][index])
        )
    )
    field = TaskSnapshotMeasurementField(
        point_id=point.id,
        source_field_id=uuid4(),
        sort_order=1,
        name="DEMO",
        field_type="text" if kind == "datetime" else kind,
        required=required,
        time_role=role,
        value_format="DATETIME" if kind == "datetime" else "PLAIN",
        unit="DEMO" if kind == "number" else None,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db.add(field)
    db.flush()
    if kind == "number":
        from app.models import TaskSnapshotNumericStandard

        db.add(
            TaskSnapshotNumericStandard(
                point_id=point.id,
                source_measurement_field_id=field.source_field_id,
                value="200",
                condition="<=",
                unit="DEMO",
                measurement_field_type="number",
                measurement_field_unit="DEMO",
                created_by=world["admin_user"].id,
                updated_by=world["admin_user"].id,
            )
        )
    db.commit()
    return str(field.source_field_id)


def test_draft_cas_roundtrip_and_result_replacement(db_session, make_client):
    world = result_world(db_session, make_client)
    assert put(world, outcome="PASS").status_code == 201
    response = draft(
        world, expected_version=None, outcome="FAIL", comment="待補"
    )
    assert response.status_code == 201, response.text
    first_version = response.json()["version"]
    assert first_version > 0
    assert response.json()["severity"] is None
    assert response.json()["saved_by"]["id"] == str(world["field_user"].id)
    assert (
        draft(world, expected_version=None, comment="撞版").status_code == 409
    )
    changed = draft(world, expected_version=first_version, outcome="FAIL")
    assert changed.status_code == 200
    assert changed.json()["version"] == first_version + 1
    conflict = draft(world, expected_version=first_version, comment="舊版")
    assert conflict.status_code == 409
    assert conflict.json()["current"] == changed.json()
    listed = world["field"].get(world["base"] + "/result-drafts")
    assert listed.json()["items"] == [changed.json()]
    old = world["field"].get(world["base"] + "/results").json()
    assert old["items"][0]["points"][0]["result"]["outcome"] == "PASS"
    saved = put(
        world,
        outcome="FAIL",
        severity="MINOR",
        comment="示範缺失",
        expected_revision=1,
    )
    assert saved.status_code == 200, saved.text
    assert world["field"].get(world["base"] + "/result-drafts").json() == {
        "items": []
    }
    assert db_session.scalar(select(ResultDraft)) is None
    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_result.overwritten"
        )
    ).all()
    assert len(events) == 1
    assert events[0].before["result"]["outcome"] == "PASS"
    assert events[0].task_id == world["task_id"]
    assert events[0].after["result"]["severity"] == "MINOR"


@pytest.mark.parametrize(
    "body,path",
    [
        ({}, "/expected_version"),
        ({"expected_version": None, "severity": "MINOR"}, "/severity"),
        (
            {"expected_version": None, "outcome": "PASS", "na_kind": "NONE"},
            "/na_kind",
        ),
        # API-R11：未知鍵不是已宣告欄位，安全路徑停在本文根節點。
        ({"expected_version": None, "outcome": "FAIL", "extra": 1}, ""),
    ],
)
def test_draft_structure_and_compatibility(
    db_session, make_client, body, path
):
    world = result_world(db_session, make_client)
    response = draft(world, **body)
    assert response.status_code == 422, response.text
    assert path in {e["path"] for e in response.json()["error"]["fields"]}
    assert db_session.scalar(select(ResultDraft)) is None


def test_draft_empty_optional_fields_and_formats(db_session, make_client):
    world = result_world(db_session, make_client)
    number = add_field(db_session, world, 0)
    timestamp = add_field(db_session, world, 1, kind="datetime", role="START")
    empty = draft(world, expected_version=None, comment="  ")
    assert empty.status_code == 422
    assert empty.json()["error"]["code"] == "result_draft.empty"
    assert (
        draft(world, expected_version=None, outcome="FAIL").status_code == 201
    )
    for index, field, value in [
        (0, str(uuid4()), "3"),
        (0, number, "NaN"),
        (0, number, "1e99"),
        (0, number, "1" * 33),
        (1, timestamp, "2026-02-30T12:00"),
        (1, timestamp, "2026-12-26T12:00Z"),
        (1, timestamp, "2026-12-26T12:00:00"),
        (0, timestamp, "2026-12-26T12:00"),
    ]:
        response = draft(
            world,
            index,
            expected_version=(
                db_session.scalar(select(ResultDraft.version))
                if index == 0
                else None
            ),
            measurements=[{"field_id": field, "value": value}],
        )
        assert response.status_code == 422, response.text
    valid = draft(
        world,
        1,
        expected_version=None,
        measurements=[{"field_id": timestamp, "value": "2026-12-26T12:00"}],
    )
    assert valid.status_code == 201, valid.text
    assert valid.json()["measurements"][0]["value"] == "2026-12-26T12:00"


@pytest.mark.parametrize(
    "body,path",
    [
        ({"outcome": "FAIL", "comment": "DEMO"}, "/severity"),
        ({"outcome": "FAIL", "severity": "MINOR"}, "/comment"),
        ({"outcome": "NA"}, "/na_kind"),
        ({"outcome": "NA", "na_kind": "CANNOT_MEASURE"}, "/na_reason"),
        ({"outcome": "PASS", "na_kind": "NONE"}, "/na_kind"),
    ],
)
def test_result_invalid_matrix(db_session, make_client, body, path):
    world = result_world(db_session, make_client)
    response = put(world, **body)
    assert response.status_code == 422, response.text
    assert path in {e["path"] for e in response.json()["error"]["fields"]}
    assert db_session.scalar(select(InspectionResult)) is None


def test_required_optional_and_na_values(db_session, make_client):
    world = result_world(db_session, make_client)
    required = add_field(db_session, world, 0)
    optional = add_field(db_session, world, 1, required=False)
    assert put(world, outcome="PASS").status_code == 422
    assert put(world, 1, outcome="PASS").status_code == 201
    assert (
        put(
            world,
            1,
            outcome="PASS",
            expected_revision=1,
            measurements=[{"field_id": optional, "value": " "}],
        ).status_code
        == 200
    )
    assert (
        put(
            world,
            outcome="NA",
            na_kind="NONE",
            measurements=[{"field_id": required, "value": "3"}],
        ).status_code
        == 422
    )
    saved = put(
        world,
        outcome="PASS",
        measurements=[{"field_id": required, "value": "99999"}],
    )
    assert saved.status_code == 201, saved.text
    assert "warnings" not in saved.json()
    changed = put(
        world,
        outcome="PASS",
        expected_revision=1,
        measurements=[{"field_id": required, "value": "88888"}],
    )
    assert changed.status_code == 200, changed.text
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_result.overwritten"
        )
    )
    assert event.before["result"]["measurements"][0]["value"] == "99999"
    assert event.after["result"]["measurements"][0]["value"] == "88888"
    conflict = put(world, outcome="NA", na_kind="NONE")
    assert (
        conflict.status_code == 409
        and conflict.json()["current"] == changed.json()
    )
    assert (
        put(
            world, outcome="NA", na_kind="NONE", expected_revision=2
        ).status_code
        == 200
    )
    assert db_session.scalar(select(ResultMeasurement)) is None


def test_bulk_na_atomic_and_clears_drafts(db_session, make_client):
    world = result_world(db_session, make_client)
    assert (
        draft(world, expected_version=None, outcome="FAIL").status_code == 201
    )
    assert put(world, 1, outcome="PASS").status_code == 201
    path = world["base"] + "/results:bulk-na"
    blocked = world["field"].post(path, json={"point_ids": world["points"]})
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["details"]["point_ids"] == [
        world["points"][1]
    ]
    bad = world["field"].post(
        path, json={"point_ids": [world["points"][0], str(uuid4())]}
    )
    assert bad.status_code == 404
    assert db_session.scalar(select(ResultDraft)) is not None
    selected = [world["points"][0], *world["points"][2:]]
    accepted = world["field"].post(path, json={"point_ids": selected})
    assert accepted.status_code == 200, accepted.text
    assert len(accepted.json()["items"]) == 4
    assert accepted.json()["discarded_draft_count"] == 1
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "inspection_task.bulk_na"
        )
    )
    assert event.after["discarded_draft_count"] == 1
    assert all(r["na_kind"] == "NONE" for r in accepted.json()["items"])
    assert db_session.scalar(select(ResultDraft)) is None
    for ids in ([], [str(uuid4())] * 201):
        assert (
            world["field"].post(path, json={"point_ids": ids}).status_code
            == 422
        )


def test_ac98_progress_and_completion_agree(db_session, make_client):
    world = result_world(db_session, make_client)
    assert put(world, 0, outcome="NA", na_kind="NONE").status_code == 201
    for index in (1, 3):
        assert put(world, index, outcome="PASS").status_code == 201
    for index in (2, 3):
        assert (
            draft(
                world, index, expected_version=None, outcome="FAIL"
            ).status_code
            == 201
        )
    check = world["field"].get(
        f"/api/v1/field/inspection-tasks/{world['task_id']}/completion-check"
    )
    assert check.status_code == 200, check.text
    result = check.json()
    assert result["summary"]["answered_count"] == 3
    assert [p["kind"] for p in result["problems"]] == [
        "photos_insufficient",
        "draft_pending",
        "draft_pending",
        "result_missing",
    ]
    detail = world["field"].get(world["base"]).json()
    assert detail["progress"] == {
        "point_count": 5,
        "judged_count": 3,
        "complete_count": 1,
        "draft_count": 2,
        "fail_count": 0,
        "na_count": 1,
    }
    from app.schemas.inspection_sheet import Progress

    Progress.model_validate(detail["progress"])
    viewer = world["reader"].get(world["base"])
    assert viewer.status_code == 200, viewer.text
    visible = viewer.json()
    assert visible["progress"]["draft_count"] is None
    assert visible["last_photo"] is None
    assert visible["progress"]["complete_count"] == 1
    Progress.model_validate(visible["progress"])
    blocked = world["field"].post(world["base"] + ":complete")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"]["problems"] == result["problems"]


@pytest.mark.parametrize("reverse", [False, True])
def test_datetime_cross_point_order(db_session, make_client, reverse):
    world = result_world(db_session, make_client)
    start = add_field(db_session, world, 0, kind="datetime", role="START")
    end = add_field(db_session, world, 1, kind="datetime", role="END")
    first, second = (
        ((1, end), (0, start)) if reverse else ((0, start), (1, end))
    )
    assert (
        put(
            world,
            first[0],
            outcome="PASS",
            measurements=[{"field_id": first[1], "value": "2026-12-26T12:00"}],
        ).status_code
        == 201
    )
    invalid = "2026-12-26T13:00" if reverse else "2026-12-26T11:00"
    rejected = put(
        world,
        second[0],
        outcome="PASS",
        measurements=[{"field_id": second[1], "value": invalid}],
    )
    assert rejected.status_code == 422, rejected.text
    assert (
        rejected.json()["error"]["code"]
        == "inspection_result.end_before_start"
    )
    assert (
        rejected.json()["error"]["fields"][0]["path"]
        == "/measurements/0/value"
    )
    assert (
        put(
            world,
            second[0],
            outcome="PASS",
            measurements=[
                {"field_id": second[1], "value": "2026-12-26T12:00"}
            ],
        ).status_code
        == 201
    )
    stored = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.source_field_id == UUID(end)
        )
    )
    stored.value = "2026-12-26T11:59"
    db_session.commit()
    check = (
        world["field"]
        .get(
            f"/api/v1/field/inspection-tasks/{world['task_id']}/completion-check"
        )
        .json()
    )
    assert sum(p["kind"] == "end_before_start" for p in check["problems"]) == 2


def test_complete_taipei_date_proxy_and_future_rejected(
    db_session, make_client, monkeypatch
):
    from app.services import completion_validation

    world = result_world(db_session, make_client)
    for i in range(5):
        assert put(world, i, outcome="NA", na_kind="NONE").status_code == 201
    before_version = db_session.get(
        InspectionTask, world["task_id"]
    ).row_version
    instant = datetime(2026, 12, 25, 16, 0, tzinfo=UTC)
    monkeypatch.setattr(completion_validation, "utc_now", lambda: instant)
    future = world["field"].post(
        world["base"] + ":complete", json={"inspection_date": "2026-12-27"}
    )
    assert future.status_code == 422
    assert future.json()["error"]["fields"][0]["path"] == "/inspection_date"
    saved = world["field"].post(
        world["base"] + ":complete",
        json={
            "proxy_entry": True,
            "actual_inspector": "DEMO",
            "actual_inspector_identity_type": "EXTERNAL",
        },
    )
    assert saved.status_code == 200, saved.text
    db_session.expire_all()
    task = db_session.get(InspectionTask, world["task_id"])
    assert task.status == "COMPLETED"
    assert task.row_version == before_version + 1
    assert saved.json()["row_version"] == task.row_version
    assert task.inspection_date.isoformat() == "2026-12-26"
    assert task.completed_at == instant
    assert task.actual_inspector == "DEMO" and task.proxy_entry


def test_history_only_core_changes_and_reason_required(
    db_session, make_client
):
    world = result_world(db_session, make_client)
    assert put(world, outcome="PASS").status_code == 201
    for revision, comment in [(1, None), (2, "備註")]:
        assert (
            put(
                world,
                outcome="PASS",
                expected_revision=revision,
                comment=comment,
            ).status_code
            == 200
        )
    assert (
        db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "inspection_result.overwritten"
            )
        )
        is None
    )
    assert (
        put(
            world,
            outcome="FAIL",
            severity="MINOR",
            comment="DEMO",
            expected_revision=3,
        ).status_code
        == 200
    )
    assert (
        put(
            world,
            outcome="FAIL",
            severity="SEVERE",
            comment="DEMO",
            expected_revision=4,
        ).status_code
        == 200
    )
    # 完成後更正沿用入口；本案例只驗原因先於持久化，完整更正測試另列。
    task = db_session.get(InspectionTask, world["task_id"])
    task.status = "COMPLETED"
    task.completed_by = world["field_user"].id
    task.completed_at = datetime.now(UTC)
    task.inspection_date = task.completed_at.date()
    db_session.commit()
    response = world["field"].patch(
        world["base"] + f"/results/{world['points'][0]}",
        json={
            "expected_revision": 5,
            "comment": "更正",
        },
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["fields"][0]["path"] == "/reason"


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_writes_respect_project_readonly(db_session, make_client, state):
    world = result_world(db_session, make_client)
    project = world["project"]
    project.lifecycle_state = state
    db_session.commit()
    for method, suffix, body in [
        ("put", f"/results/{world['points'][0]}", {"outcome": "PASS"}),
        (
            "put",
            f"/result-drafts/{world['points'][0]}",
            {"expected_version": None, "comment": "DEMO"},
        ),
        (
            "delete",
            f"/result-drafts/{world['points'][0]}",
            {"expected_version": None},
        ),
        ("post", "/results:bulk-na", {"point_ids": world["points"]}),
        ("post", ":complete", {}),
    ]:
        response = world["field"].request(
            method, world["base"] + suffix, json=body
        )
        assert response.status_code == 409, response.text
    assert db_session.scalar(select(ResultDraft)) is None
    assert db_session.scalar(select(InspectionResult)) is None


def test_resource_scope_auth_and_draft_deletion(db_session, make_client):
    world = result_world(db_session, make_client)
    path = world["base"] + f"/result-drafts/{world['points'][0]}"
    for client, status in [
        (make_client(), 401),
        (world["reader"], 404),
        (world["outsider"], 404),
    ]:
        result = client.put(
            path, json={"expected_version": None, "comment": "DEMO"}
        )
        assert result.status_code == status, result.text
        assert (
            client.get(world["base"] + "/result-drafts").status_code == status
        )
        assert (
            client.request(
                "DELETE", path, json={"expected_version": None}
            ).status_code
            == status
        )
    assert (
        draft(world, expected_version=None, comment="DEMO").status_code == 201
    )
    assert put(world, outcome="NA", na_kind="NONE").status_code == 201
    assert (
        draft(world, expected_version=None, outcome="FAIL").status_code == 201
    )
    version = (
        world["field"]
        .get(world["base"] + "/result-drafts")
        .json()["items"][0]["version"]
    )
    for expected in (version, None):
        assert (
            world["field"]
            .request("DELETE", path, json={"expected_version": expected})
            .status_code
            == 204
        )
    assert (
        world["field"]
        .request(
            "DELETE",
            world["base"] + f"/result-drafts/{uuid4()}",
            json={"expected_version": None},
        )
        .status_code
        == 404
    )
    assert db_session.scalar(select(InspectionResult)) is not None
    assert db_session.scalar(select(ResultDraft)) is None
    task = db_session.get(InspectionTask, world["task_id"])
    task.status = "PENDING"
    task.started_by = None
    task.started_at = None
    task.started_by_snapshot = None
    db_session.commit()
    assert (
        world["field"]
        .request("DELETE", path, json={"expected_version": None})
        .status_code
        == 409
    )
    assert (
        draft(world, expected_version=None, outcome="FAIL").status_code == 409
    )
    assert (
        put(
            world, outcome="NA", na_kind="NONE", expected_revision=1
        ).status_code
        == 409
    )


def test_photo_reuse_real_upload_and_coverage(
    db_session, make_client, tmp_path, monkeypatch
):
    import hashlib
    from io import BytesIO

    from PIL import Image

    from app.models import TaskInspectionItem

    buffer = BytesIO()
    Image.new("RGB", (120, 80), (40, 90, 130)).save(buffer, "JPEG")
    image = buffer.getvalue()

    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "photos")
    )
    world = result_world(db_session, make_client)
    item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == world["task_id"]
        )
    )
    photo = world["field"].post(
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
    assert photo.status_code == 201, photo.text
    photo_id = photo.json()["id"]
    for index in range(3):
        assert put(world, index, outcome="PASS").status_code == 201
    for index in (3, 4):
        assert (
            put(world, index, outcome="NA", na_kind="NONE").status_code == 201
        )
    photo_path = world["base"] + f"/photos/{photo_id}"
    reuse = world["field"].patch(
        photo_path, json={"point_ids": world["points"][:3]}
    )
    assert reuse.status_code == 200, reuse.text
    detail = world["field"].get(world["base"]).json()
    assert detail["last_photo"]["id"] == photo_id
    assert set(detail["last_photo"]["point_ids"]) == set(world["points"][:3])
    assert detail["progress"]["complete_count"] == 5
    removed = world["field"].patch(
        photo_path, json={"point_ids": [world["points"][0]]}
    )
    assert removed.status_code == 200, removed.text
    assert (
        world["field"].get(world["base"]).json()["progress"]["complete_count"]
        == 3
    )
    deleted = world["field"].delete(photo_path)
    assert deleted.status_code == 204, deleted.text
    assert (
        world["field"]
        .patch(photo_path, json={"point_ids": world["points"][:2]})
        .status_code
        == 404
    )
    assert world["field"].get(world["base"]).json()["last_photo"] is None
    # 已作廢照片也不可重新綁定，且不會被當成上一張有效照片。
    from app.models import Evidence

    unavailable = db_session.get(Evidence, UUID(photo_id))
    unavailable.deleted_at = None
    unavailable.deleted_by = None
    unavailable.voided_at = datetime.now(UTC)
    unavailable.void_reason = "STANDARD_CHANGED"
    db_session.commit()
    voided = world["field"].patch(
        photo_path, json={"point_ids": world["points"][:2]}
    )
    assert voided.status_code == 404, voided.text
    assert voided.json()["error"]["code"] == "resource.not_found"
    assert world["field"].get(world["base"]).json()["last_photo"] is None

    # 真照片補回後完成 FAIL，同交易建立一筆 AUTO，重送不得重複。
    from app.models import ResultDeficiency

    restored = world["field"].post(
        world["base"] + "/photos",
        headers={"Idempotency-Key": str(uuid4())},
        data={
            "sha256": hashlib.sha256(image).hexdigest(),
            "item_id": str(item.id),
            "is_overview": "false",
            "point_ids": world["points"][:3],
            "capture_source": "camera",
        },
        files={"file": ("DEMO.jpg", image, "image/jpeg")},
    )
    assert restored.status_code == 201, restored.text
    assert (
        put(
            world,
            2,
            outcome="FAIL",
            severity="MODERATE",
            comment="DEMO",
            expected_revision=1,
        ).status_code
        == 200
    )
    completed = world["field"].post(world["base"] + ":complete")
    assert completed.status_code == 200, completed.text
    rows = db_session.scalars(select(ResultDeficiency)).all()
    assert len(rows) == 1 and rows[0].origin == "AUTO"
    assert rows[0].severity == "MODERATE" and rows[0].description == "DEMO"
    assert world["field"].post(world["base"] + ":complete").status_code == 409
    assert len(db_session.scalars(select(ResultDeficiency)).all()) == 1
    locked = world["field"].patch(
        world["base"] + f"/photos/{restored.json()['id']}",
        json={"point_ids": world["points"][:2]},
    )
    assert locked.status_code == 409, locked.text
    assert locked.json()["error"]["code"] == "inspection_result.task_locked"


@pytest.mark.parametrize(
    "value", ["2026-12-25", "2026-12-26", "2026-12-26T00:00", "2026-02-30"]
)
def test_inspection_date_wire_and_past_day(
    db_session, make_client, monkeypatch, value
):
    from app.services import completion_validation

    world = result_world(db_session, make_client, count=1)
    assert put(world, outcome="NA", na_kind="NONE").status_code == 201
    instant = datetime(2026, 12, 26, 1, tzinfo=UTC)
    monkeypatch.setattr(completion_validation, "utc_now", lambda: instant)
    response = world["field"].post(
        world["base"] + ":complete", json={"inspection_date": value}
    )
    valid = value in {"2026-12-25", "2026-12-26"}
    assert response.status_code == (200 if valid else 422), response.text
    db_session.expire_all()
    task = db_session.get(InspectionTask, world["task_id"])
    if valid:
        assert task.inspection_date.isoformat() == value
        assert task.completed_at == instant
    else:
        assert task.status == "IN_PROGRESS" and task.completed_at is None


@pytest.mark.parametrize("status", ["PENDING", "COMPLETED", "CANCELLED"])
def test_fill_locked_statuses(db_session, make_client, status):
    world = result_world(db_session, make_client, count=1)
    # 先讀取操作者，避免已過期 ORM 屬性觸發半組作廢欄位的 autoflush。
    admin_id = world["admin_user"].id
    task = db_session.get(InspectionTask, world["task_id"])
    task.status = status
    if status == "CANCELLED":
        task.cancelled_from_status = "IN_PROGRESS"
        task.cancellation_reason = "DEMO"
        task.cancelled_at = datetime.now(UTC)
        task.cancelled_by = admin_id
    db_session.commit()
    for response in [
        put(world, outcome="PASS"),
        draft(world, expected_version=None, outcome="FAIL"),
        world["field"].request(
            "DELETE",
            world["base"] + f"/result-drafts/{world['points'][0]}",
            json={"expected_version": None},
        ),
        world["field"].post(
            world["base"] + "/results:bulk-na",
            json={"point_ids": world["points"]},
        ),
    ]:
        assert response.status_code == 409, response.text
        assert (
            response.json()["error"]["code"] == "inspection_result.task_locked"
        )
    assert db_session.scalar(select(ResultDraft)) is None
    assert db_session.scalar(select(InspectionResult)) is None


def test_bulk_na_accepts_200_points(db_session, make_client):
    world = result_world(db_session, make_client, count=200)
    response = world["field"].post(
        world["base"] + "/results:bulk-na", json={"point_ids": world["points"]}
    )
    assert response.status_code == 200, response.text
    assert len(response.json()["items"]) == 200
    assert {row["point_id"] for row in response.json()["items"]} == set(
        world["points"]
    )


def test_reconnected_draft_retry_preserves_newer_version(
    db_session, make_client
):
    """SHT-R62：斷線前的更新在另一裝置存新版後重送，只回衝突與現值。"""
    world = result_world(db_session, make_client, count=1)
    path = world["base"] + f"/result-drafts/{world['points'][0]}"
    first = draft(world, expected_version=None, comment="DEMO")
    assert first.status_code == 201, first.text
    stale = {
        "expected_version": first.json()["version"],
        "outcome": "FAIL",
        "comment": "舊輸入",
    }
    newer = world["field_two"].put(
        path,
        json={
            "expected_version": first.json()["version"],
            "outcome": "NA",
            "na_kind": "NONE",
        },
    )
    assert newer.status_code == 200, newer.text
    assert newer.json()["version"] == first.json()["version"] + 1
    for _ in range(2):
        replay = world["field"].put(path, json=stale)
        assert replay.status_code == 409, replay.text
        assert replay.json()["error"]["code"] == (
            "result_draft.version_conflict"
        )
        assert replay.json()["current"] == newer.json()
    current = world["field"].get(world["base"] + "/result-drafts")
    assert current.json()["items"] == [newer.json()]
    db_session.expire_all()
    stored = db_session.scalar(select(ResultDraft))
    assert stored.version == newer.json()["version"]
    assert stored.outcome == "NA"
    assert stored.saved_by == world["field_user_two"].id
    assert db_session.scalar(select(InspectionResult)) is None


def test_fill_routes_return_shared_frontend_contract(db_session, make_client):
    """真路由回應必須能用前端產生型別的同源 schema 驗證。"""
    from app.schemas import inspection_sheet as wire

    world = result_world(db_session, make_client, count=2)
    draft_response = draft(world, expected_version=None, outcome="FAIL")
    assert draft_response.status_code == 201, draft_response.text
    wire.DraftOut.model_validate(draft_response.json())
    listed = world["field"].get(world["base"] + "/result-drafts")
    assert listed.status_code == 200, listed.text
    wire.DraftList.model_validate(listed.json())
    conflict = draft(world, expected_version=None, comment="DEMO")
    assert conflict.status_code == 409, conflict.text
    wire.DraftConflict.model_validate(conflict.json())
    result = put(world, outcome="NA", na_kind="NONE")
    assert result.status_code == 201, result.text
    wire.ResultOut.model_validate(result.json())
    conflict = put(world, outcome="PASS", expected_revision=0)
    assert conflict.status_code == 409, conflict.text
    wire.ResultConflict.model_validate(conflict.json())
    listed = world["field"].get(world["base"] + "/results")
    assert listed.status_code == 200, listed.text
    wire.ResultSheetOut.model_validate(listed.json())
    bulk = world["field"].post(
        world["base"] + "/results:bulk-na",
        json={"point_ids": [world["points"][1]]},
    )
    assert bulk.status_code == 200, bulk.text
    wire.BulkNaResult.model_validate(bulk.json())
    check = world["field"].get(
        f"/api/v1/field/inspection-tasks/{world['task_id']}/completion-check"
    )
    assert check.status_code == 200, check.text
    wire.CompletionCheck.model_validate(check.json())


def test_draft_sheet_hidden_but_visible_locked_draft_returns_conflict(
    db_session, make_client
):
    """草稿單對查核人員隱藏；可見單的管理者仍收到正確狀態衝突。"""
    world = result_world(db_session, make_client, count=1)
    task = db_session.get(InspectionTask, world["task_id"])
    task.status = "DRAFT"
    db_session.commit()
    path = world["base"] + f"/result-drafts/{world['points'][0]}"
    for key in ("field", "reader", "outsider"):
        assert world[key].get(
            world["base"] + "/result-drafts"
        ).status_code == (404)
        assert (
            world[key]
            .put(path, json={"expected_version": None, "outcome": "FAIL"})
            .status_code
            == 404
        )
        assert (
            world[key]
            .request("DELETE", path, json={"expected_version": None})
            .status_code
            == 404
        )
    assert (
        world["admin"].get(world["base"] + "/result-drafts").status_code == 200
    )
    for response in (
        world["admin"].put(
            path, json={"expected_version": None, "outcome": "FAIL"}
        ),
        world["admin"].request(
            "DELETE", path, json={"expected_version": None}
        ),
    ):
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == (
            "inspection_result.task_locked"
        )


def test_old_device_cannot_replace_or_delete_a_recreated_draft(
    db_session, make_client
):
    """草稿轉正式或刪除後重建，舊裝置的 CAS 版本不可再次有效。"""
    world = result_world(db_session, make_client, count=1)
    path = world["base"] + f"/result-drafts/{world['points'][0]}"
    first = draft(world, expected_version=None, comment="DEMO A1")
    assert first.status_code == 201, first.text
    asleep = draft(
        world, expected_version=first.json()["version"], comment="DEMO A2"
    )
    assert asleep.status_code == 200, asleep.text
    old_version = asleep.json()["version"]
    assert put(world, outcome="NA", na_kind="NONE").status_code == 201
    fresh = draft(world, expected_version=None, comment="DEMO B1")
    assert fresh.status_code == 201, fresh.text
    newer = world["field_two"].put(
        path,
        json={
            "expected_version": fresh.json()["version"],
            "comment": "DEMO B2",
        },
    )
    assert newer.status_code == 200, newer.text
    for method, body in (
        ("PUT", {"expected_version": old_version, "comment": "DEMO stale"}),
        ("DELETE", {"expected_version": old_version}),
    ):
        response = world["field"].request(method, path, json=body)
        assert response.status_code == 409, response.text
        assert response.json()["current"] == newer.json()
    removed = world["field_two"].request(
        "DELETE", path, json={"expected_version": newer.json()["version"]}
    )
    assert removed.status_code == 204, removed.text
    recreated = draft(world, expected_version=None, comment="DEMO B3")
    assert recreated.status_code == 201, recreated.text
    assert recreated.json()["version"] > newer.json()["version"]
    stale = world["field"].request(
        "DELETE", path, json={"expected_version": newer.json()["version"]}
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["current"] == recreated.json()
    assert world["field"].get(world["base"] + "/result-drafts").json()[
        "items"
    ] == [recreated.json()]
