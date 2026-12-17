"""PostgreSQL-backed API acceptance for Field planning endpoints (#552).

Run these tests with ``make check-postgres``. It uses
``INSPECTFLOW_TEST_POSTGRES_URL`` and clears that database's ``public``
schema. Set it only to a disposable test database. To run this file alone
with the variable set, use::

    cd backend && uv run --locked pytest \
        tests/db/test_planning_api_postgresql.py --db-backend=postgresql

Pytest refuses to fall back to SQLite when the PostgreSQL backend is
requested without the URL.
"""

from collections.abc import Generator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from alembic import command
from app.db.base import uuid7
from app.db.engine import create_engine_from_settings, dispose_engine
from app.main import create_app
from app.models import (
    Company,
    InspectionTask,
    ProjectMeasurementField,
    ProjectMember,
    ProjectMemberRole,
    ProjectNumericStandard,
    Role,
    RolePermission,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    User,
    UserModulePermission,
)
from tests.api.query_count import select_count
from tests.api.test_inspection_planning_api import _planning_world
from tests.api.test_planning_query_counts import (
    _create_permission_test_project,
)
from tests.api.test_task_inspection_level import (
    assert_inspection_level_flow,
)
from tests.db.conftest import build_root_user

_BACKEND_DIR = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _dispose_shared_engine() -> Generator[None, None, None]:
    dispose_engine()
    try:
        yield
    finally:
        dispose_engine()


@pytest.fixture
def migrated_url(db_url: str) -> str:
    command.upgrade(Config(str(_BACKEND_DIR / "alembic.ini")), "head")
    return db_url


@pytest.fixture
def engine(
    request: pytest.FixtureRequest, migrated_url: str
) -> Generator[Engine, None, None]:
    test_engine = create_engine_from_settings(migrated_url)
    expected_dialect = request.config.getoption("--db-backend")
    assert test_engine.dialect.name == expected_dialect
    try:
        yield test_engine
    finally:
        test_engine.dispose()


@pytest.fixture
def db_session(engine: Engine) -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session


@pytest.fixture
def make_client(engine: Engine):
    def create_client() -> TestClient:
        return TestClient(create_app(), base_url="https://testserver")

    return create_client


def test_field_task_list_permissions_cursor_and_response_on_database(
    db_session: Session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    field = world["field"]
    project_id = world["project"].id
    prefix = "/api/v1/field/inspection-tasks"

    denied = world["reader"].get(prefix)
    assert denied.status_code == 403, denied.text

    plan = admin.post(
        f"/api/v1/projects/{project_id}/inspection-plans",
        json={"name": "PostgreSQL Field list"},
    )
    assert plan.status_code == 201, plan.text
    task_ids = []
    for _ in range(5):
        created = admin.post(
            f"/api/v1/inspection-plans/{plan.json()['id']}/tasks",
            json={
                "name": "資料庫任務清單",
                "item_ids": [str(world["item"].id)],
            },
        )
        assert created.status_code == 201, created.text
        task_id = created.json()["id"]
        dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
        assert dispatched.status_code == 200, dispatched.text
        task_ids.append(UUID(task_id))

    # The first cursor boundary falls within the three-row newer group;
    # the second boundary crosses from that group to the older two rows.
    newer_time = datetime(2026, 10, 1, 0, 0, 0, 123456, tzinfo=UTC)
    older_time = datetime(2026, 9, 30, 23, 59, 59, 654321, tzinfo=UTC)
    task_times = {
        task_id: newer_time if index < 3 else older_time
        for index, task_id in enumerate(task_ids)
    }
    for task in db_session.scalars(
        select(InspectionTask).where(InspectionTask.id.in_(task_ids))
    ):
        task.dispatched_at = task_times[task.id]
    db_session.commit()
    expected = [
        str(task_id)
        for task_id in db_session.scalars(
            select(InspectionTask.id)
            .where(InspectionTask.id.in_(task_ids))
            .order_by(
                InspectionTask.dispatched_at.desc(), InspectionTask.id.desc()
            )
        )
    ]

    # The member has inspect access in the current project. Adding a role
    # without inspect access must preserve the union of its project roles.
    url = "/api/v1/field/inspection-tasks"
    params = {"assigned_to_me": "false", "limit": 2}
    small_selects, small_items = select_count(field, url, **params)
    assert small_items == 2
    visible_before_role = _field_task_ids(field, prefix, params)
    assert visible_before_role == expected

    no_inspect_role = Role(
        name="PostgreSQL planning-only role",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
        permission_codes=[RolePermission(code="inspection_plan.read")],
    )
    db_session.add(no_inspect_role)
    db_session.flush()
    member = db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    assert member is not None
    member.role_assignments.append(
        ProjectMemberRole(role_id=no_inspect_role.id)
    )
    db_session.commit()

    visible_after_role = _field_task_ids(field, prefix, params)
    assert len(visible_after_role) == 5
    assert visible_after_role == visible_before_role

    hidden_project = _create_permission_test_project(
        world,
        db_session,
        project_code="PG-FIELD-NO-INSPECT",
        role_id=no_inspect_role.id,
    )
    large_selects, large_items = select_count(field, url, **params)
    assert (large_selects, large_items) == (small_selects, small_items)

    seen = []
    cursor = None
    while True:
        params = {"assigned_to_me": "false", "limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        response = field.get(prefix, params=params)
        assert response.status_code == 200, response.text
        page = response.json()
        for row in page["items"]:
            assert set(row) == {
                "id",
                "project_id",
                "project_name",
                "name",
                "status",
                "plan_archived",
                "dispatched_at",
                "location",
                "suggested_assignee",
                "item_summary",
                "has_defects",
                "defect_count",
                "improved_count",
            }
            assert row["plan_archived"] is False
            assert row["improved_count"] == 0
        seen.extend(row["id"] for row in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert seen == visible_after_role == expected
    assert len(seen) == 5
    assert hidden_project["task_id"] not in seen


def test_project_progress_sort_filters_and_cursors_on_postgresql(
    db_session: Session, make_client
):
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    prefix = f"/api/v1/projects/{project_id}/inspection-tasks"
    plan = world["admin"].post(
        f"/api/v1/projects/{project_id}/inspection-plans",
        json={"name": "PostgreSQL progress"},
    )
    assert plan.status_code == 201, plan.text

    statuses = (
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
        "COMPLETED",
        "CANCELLED",
        "PENDING",
        "PENDING",
    )
    task_ids: list[UUID] = []
    for _ in statuses:
        created = world["admin"].post(
            f"/api/v1/inspection-plans/{plan.json()['id']}/tasks",
            json={
                "name": "PostgreSQL 進度任務",
                "item_ids": [str(world["item"].id)],
            },
        )
        assert created.status_code == 201, created.text
        task_ids.append(UUID(created.json()["id"]))

    base = datetime(2026, 10, 1, tzinfo=UTC)
    created_minutes = (40, 1, 180, 240, 300, 400, 120)
    dispatched_minutes = (None, 60, 30, 30, 10, 5, 15)
    for index, task_id in enumerate(task_ids):
        task = db_session.get(InspectionTask, task_id)
        assert task is not None
        task.status = statuses[index]
        task.created_at = base + timedelta(minutes=created_minutes[index])
        dispatched = dispatched_minutes[index]
        task.dispatched_at = (
            None
            if dispatched is None
            else base + timedelta(minutes=dispatched)
        )
        if index == 4:
            task.cancelled_from_status = "PENDING"
            task.cancellation_reason = "PostgreSQL 測試取消"
        if index in (1, 2, 6):
            item = db_session.scalar(
                select(TaskInspectionItem).where(
                    TaskInspectionItem.task_id == task_id
                )
            )
            assert item is not None
            item.needs_reinspection = True
    db_session.commit()

    expected = [
        task_ids[1],
        task_ids[0],
        task_ids[3],
        task_ids[2],
        task_ids[6],
        task_ids[4],
        task_ids[5],
    ]
    # IP-R18：草稿以 created_at 排序，剛好位於頁尾時 cursor 仍須續頁。
    draft_tail = world["admin"].get(prefix, params={"limit": 2})
    assert draft_tail.status_code == 200, draft_tail.text
    assert [UUID(row["id"]) for row in draft_tail.json()["items"]] == [
        task_ids[1],
        task_ids[0],
    ]
    assert draft_tail.json()["items"][-1]["dispatched_at"] is None
    after_draft = world["admin"].get(
        prefix, params={"limit": 2, "cursor": draft_tail.json()["next_cursor"]}
    )
    assert after_draft.status_code == 200, after_draft.text
    assert [UUID(row["id"]) for row in after_draft.json()["items"]] == [
        task_ids[3],
        task_ids[2],
    ]

    seen: list[UUID] = []
    cursor = None
    while True:
        params: dict[str, str | int] = {"limit": 3}
        if cursor is not None:
            params["cursor"] = cursor
        response = world["admin"].get(prefix, params=params)
        assert response.status_code == 200, response.text
        seen.extend(UUID(row["id"]) for row in response.json()["items"])
        cursor = response.json()["next_cursor"]
        if cursor is None:
            break
    assert seen == expected

    for filters, matching in (
        ({"status": "PENDING"}, [task_ids[1], task_ids[6], task_ids[5]]),
        (
            {"needs_reinspection": "true"},
            [task_ids[1], task_ids[2], task_ids[6]],
        ),
        (
            {"status": "PENDING", "needs_reinspection": "true"},
            [task_ids[1], task_ids[6]],
        ),
    ):
        actual: list[UUID] = []
        filtered_cursor = None
        while True:
            params = {**filters, "limit": 1}
            if filtered_cursor is not None:
                params["cursor"] = filtered_cursor
            response = world["admin"].get(prefix, params=params)
            assert response.status_code == 200, response.text
            actual.extend(UUID(row["id"]) for row in response.json()["items"])
            filtered_cursor = response.json()["next_cursor"]
            if filtered_cursor is None:
                break
        assert actual == matching

    all_cursor = (
        world["admin"].get(prefix, params={"limit": 1}).json()["next_cursor"]
    )
    for filters in (
        {"status": "PENDING"},
        {"needs_reinspection": "true"},
        {"status": "PENDING", "needs_reinspection": "true"},
    ):
        invalid = world["admin"].get(
            prefix, params={**filters, "cursor": all_cursor}
        )
        assert invalid.status_code == 422, invalid.text


def test_assignee_candidates_union_and_created_at_id_cursor(
    db_session: Session, make_client
):
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    inspect_role = db_session.scalar(
        select(Role).where(Role.name == "API field inspector")
    )
    assert inspect_role is not None
    url = f"/api/v1/projects/{project_id}/inspection-task-assignees"
    assign_role = Role(
        name="PostgreSQL task assigner",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
        permission_codes=[
            RolePermission(code="inspection_task.assign"),
        ],
    )
    db_session.add(assign_role)
    db_session.flush()
    member = db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == world["field_user"].id,
        )
    )
    assert member is not None
    member.role_assignments.append(ProjectMemberRole(role_id=assign_role.id))
    db_session.commit()
    small_selects, small_items = select_count(world["field"], url, limit=2)
    assert small_items == 2

    timestamp = datetime(2026, 10, 2, tzinfo=UTC)
    expected_ids = {
        world["field_user"].id,
        world["field_user_two"].id,
        world["field_reader_user"].id,
    }
    for index in range(6):
        user = create_candidate(
            db_session,
            world,
            index,
            user_id=UUID(f"00000000-0000-7000-8000-{(6 - index) * 16:012x}"),
        )
        user.created_at = timestamp
        candidate_member = ProjectMember(
            project_id=project_id,
            user_id=user.id,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
            role_assignments=[ProjectMemberRole(role_id=inspect_role.id)],
        )
        db_session.add(candidate_member)
        expected_ids.add(user.id)
    db_session.commit()

    large_selects, large_items = select_count(world["field"], url, limit=2)
    assert (large_selects, large_items) == (small_selects, small_items)
    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        response = world["field"].get(url, params=params)
        assert response.status_code == 200, response.text
        page = response.json()
        for row in page["items"]:
            assert set(row) == {"id", "username", "name_zh"}
        seen.extend(row["id"] for row in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break

    expected_order = [
        str(user_id)
        for user_id in db_session.scalars(
            select(User.id)
            .where(User.id.in_(expected_ids))
            .order_by(User.created_at, User.id)
        )
    ]
    assert seen == expected_order
    assert set(seen) == {str(user_id) for user_id in expected_ids}
    assert len(seen) == len(set(seen))
    assert str(world["plain_user"].id) not in seen
    assert str(world["admin_user"].id) not in seen


def create_candidate(
    db_session: Session,
    world: dict,
    index: int,
    *,
    user_id: UUID,
) -> User:
    company_id = uuid7()
    user = build_root_user(
        f"PG-CANDIDATE-{index:02}", company_id, self_id=user_id
    )
    db_session.add(user)
    db_session.flush()
    db_session.add(
        UserModulePermission(
            user_id=user.id,
            permission_code="inspection.use",
            source="manual",
        )
    )
    db_session.add(
        Company(
            id=company_id,
            name=f"Company for PG-CANDIDATE-{index:02}",
            created_by=user_id,
            updated_by=user_id,
        )
    )
    user.created_at = datetime(2026, 10, 2, tzinfo=UTC)
    user.name_zh = f"候選人 {index}"
    db_session.flush()
    return user


def _field_task_ids(client, prefix: str, params: dict[str, str]) -> list[str]:
    seen = []
    cursor = None
    while True:
        page_params = dict(params)
        if cursor is not None:
            page_params["cursor"] = cursor
        response = client.get(prefix, params=page_params)
        assert response.status_code == 200, response.text
        page = response.json()
        seen.extend(row["id"] for row in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            return seen


def test_patch_bound_field_unit_update_preserves_fk_and_snapshot(
    db_session: Session, make_client, request: pytest.FixtureRequest
):
    if request.config.getoption("--db-backend") != "postgresql":
        pytest.skip("requires PostgreSQL immediate composite foreign keys")

    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    item = world["item"]
    url = f"/api/v1/projects/{world['project'].id}/inspection-items/{item.id}"
    created = admin.patch(
        url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "單位更新點位",
                    "instruction": "檢查量測欄位單位",
                    "numeric_standard": {
                        "value": "10",
                        "condition": "=",
                        "unit": "mm",
                        "measurement_field_client_id": (
                            "00000000-0000-4000-8000-000000000011"
                        ),
                    },
                    "measurement_fields": [
                        {
                            "client_id": (
                                "00000000-0000-4000-8000-000000000011"
                            ),
                            "name": "厚度",
                            "field_type": "number",
                            "unit": None,
                        }
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert created.status_code == 200, created.text
    point = created.json()["inspection_points"][0]
    field = point["measurement_fields"][0]
    point_id = UUID(point["id"])
    field_id = UUID(field["id"])
    assert field["unit"] == "mm"

    # 先建立 Task，驗證 reinspect 更新會重拍且保留欄位來源 ID。
    plan = admin.post(
        f"/api/v1/projects/{world['project'].id}/inspection-plans",
        json={"name": "既有任務單位快照"},
    )
    assert plan.status_code == 201, plan.text
    task = admin.post(
        f"/api/v1/inspection-plans/{plan.json()['id']}/tasks",
        json={"name": "資料庫任務快照", "item_ids": [str(item.id)]},
    )
    assert task.status_code == 201, task.text

    updated = admin.patch(
        url,
        json={
            "reinspect": True,
            "inspection_points": [
                {
                    "id": str(point_id),
                    "sequence": 1,
                    "title": "單位更新點位",
                    "instruction": "檢查量測欄位單位",
                    "numeric_standard": {
                        "value": "10",
                        "condition": "=",
                        "unit": "cm",
                        "measurement_field_client_id": str(field_id),
                    },
                    "measurement_fields": [
                        {
                            "id": str(field_id),
                            "client_id": str(field_id),
                            "name": "厚度",
                            "field_type": "number",
                            "unit": None,
                        }
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ],
        },
    )
    assert updated.status_code == 200, updated.text
    updated_point = updated.json()["inspection_points"][0]
    assert UUID(updated_point["id"]) == point_id
    assert UUID(updated_point["measurement_fields"][0]["id"]) == field_id
    assert updated_point["measurement_fields"][0]["unit"] == "cm"
    assert updated_point["numeric_standard"]["unit"] == "cm"

    db_session.expire_all()
    persisted_field = db_session.get(ProjectMeasurementField, field_id)
    persisted_standard = db_session.scalar(
        select(ProjectNumericStandard).where(
            ProjectNumericStandard.inspection_point_id == point_id
        )
    )
    assert persisted_field is not None
    assert persisted_field.unit == "cm"
    assert persisted_standard is not None
    assert persisted_standard.measurement_field_id == field_id
    assert persisted_standard.measurement_field_unit == "cm"

    task_detail = admin.get(f"/api/v1/inspection-tasks/{task.json()['id']}")
    assert task_detail.status_code == 200, task_detail.text
    snapshot_point = task_detail.json()["items"][0]["current_snapshot"][
        "inspection_points"
    ][0]
    assert snapshot_point["measurement_fields"][0]["id"] == str(field_id)
    assert snapshot_point["measurement_fields"][0]["unit"] == "cm"
    assert snapshot_point["numeric_standard"]["unit"] == "cm"
    snapshot_point_row = db_session.scalar(
        select(TaskSnapshotPoint)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.id == TaskSnapshotPoint.snapshot_id,
        )
        .join(
            TaskInspectionItem,
            TaskInspectionItem.id
            == TaskRequirementSnapshot.task_inspection_item_id,
        )
        .where(
            TaskInspectionItem.task_id == UUID(task.json()["id"]),
            TaskSnapshotPoint.source_point_id == point_id,
        )
    )
    assert snapshot_point_row is not None
    snapshot_standard = db_session.scalar(
        select(TaskSnapshotNumericStandard).where(
            TaskSnapshotNumericStandard.point_id == snapshot_point_row.id
        )
    )
    assert snapshot_standard is not None
    assert snapshot_standard.source_measurement_field_id == field_id
    assert snapshot_standard.measurement_field_unit == "cm"


def test_task_inspection_level_flow_on_database(
    db_session: Session, make_client
):
    # IP-AC16：建立時帶入、改專案角色不回改既有任務，在 PostgreSQL 上
    # 也要成立（含建立時對專案列的共享鎖）。
    assert_inspection_level_flow(db_session, make_client)


def test_dashboard_workload_union_all_on_database(db_session, make_client):
    """ADM-AC05、#712：在實際資料庫驗證工作量 UNION ALL 的各種計數。"""
    from sqlalchemy import event

    from tests.api.test_admin_dashboard import _dashboard_fixture

    world = _dashboard_fixture(db_session, make_client)
    statements = []

    def capture(_conn, _cursor, statement, _params, _ctx, _many):
        statements.append(statement)

    event.listen(Engine, "before_cursor_execute", capture)
    try:
        response = world["admin"].get(
            "/api/v1/admin/dashboard/engineers",
            params={"project_id": str(world["project"].id)},
        )
    finally:
        event.remove(Engine, "before_cursor_execute", capture)
    assert response.status_code == 200, response.text
    assert any("UNION ALL" in sql.upper() for sql in statements)
    rows = {row["user_id"]: row for row in response.json()["items"]}
    field = rows[str(world["field_user"].id)]
    assert field["assigned_pending_count"] == 1
    assert field["assigned_in_progress_count"] == 1
    second = rows[str(world["field_user_two"].id)]
    assert second["started_in_progress_count"] == 1
    assert second["completed_by_count"] == 1
    assert rows[str(world["field_reader_user"].id)]["completed_by_count"] == 1


def _company_prelock_seen(
    company_id: str, writes: list[tuple[str, dict[str, object]]]
) -> bool:
    """只接受指定公司的唯一中性 PK 寫入作為首個 row lock。"""
    expected = (
        "update companies set updated_by=companies.updated_by, "
        "updated_at=companies.updated_at "
        "where companies.id = %(id_1)s::uuid"
    )
    for statement, params in writes:
        key = params.get("id_1", params.get("companies_id"))
        if key is None:
            return False
        if str(key) != company_id:
            continue
        return " ".join(statement.split()) == expected and set(params) == {
            "id_1"
        }
    return False


def test_batch_status_and_role_lock_paths_on_database(db_session, make_client):
    """ADM-R13、#712：三個批次入口在 PostgreSQL 實際鎖列且提交整批。"""
    from sqlalchemy import event

    from tests.db.conftest import create_root_user_with_company

    world = _planning_world(db_session, make_client)
    admin = world["admin_user"]
    project = world["project"]
    users = [
        create_root_user_with_company(db_session, f"BATCHPG{index}")
        for index in range(2)
    ]
    role = Role(
        name="資料庫批次角色",
        created_by=admin.id,
        updated_by=admin.id,
        permission_codes=[RolePermission(code="project.read")],
    )
    db_session.add(role)
    db_session.flush()
    db_session.add_all(
        [
            ProjectMember(
                project_id=project.id,
                user_id=user.id,
                created_by=admin.id,
                updated_by=admin.id,
                role_assignments=[ProjectMemberRole(role_id=role.id)],
            )
            for user in users
        ]
    )
    db_session.commit()
    user_ids = [str(user.id) for user in users]
    company_ids = [str(user.company_id) for user in users]
    project_id, role_id = str(project.id), str(role.id)
    statements = []
    company_writes = []

    def capture(_conn, _cursor, statement, _params, _ctx, _many):
        statements.append(statement.lower())
        if _conn.dialect.name == "postgresql" and statement.lower().startswith(
            "update companies"
        ):
            company_writes.append((statement.lower(), dict(_params)))

    engine = db_session.get_bind()
    event.listen(Engine, "before_cursor_execute", capture)
    try:
        roles = world["admin"].post(
            f"/api/v1/projects/{project_id}/members:batch-roles",
            json={
                "items": [
                    {"user_id": user_id, "role_ids": [role_id]}
                    for user_id in user_ids
                ]
            },
        )
        assert roles.status_code == 200, roles.text
        accounts = world["admin"].post(
            "/api/v1/users:batch-active-status",
            json={"user_ids": user_ids, "is_active": False},
        )
        assert accounts.status_code == 200, accounts.text
        companies = world["admin"].post(
            "/api/v1/companies:batch-status",
            json={
                "items": [
                    {"company_id": company_id, "is_active": False}
                    for company_id in company_ids
                ]
            },
        )
        assert companies.status_code == 200, companies.text
    finally:
        event.remove(Engine, "before_cursor_execute", capture)
    assert len(roles.json()["items"]) == 2
    assert all(not row["is_active"] for row in accounts.json()["items"])
    assert all(not row["is_active"] for row in companies.json()["items"])
    if engine.dialect.name == "postgresql":
        for table in ("users", "project_members"):
            assert any(
                f"from {table}" in sql and "for update" in sql
                for sql in statements
            ), table
        for company_id in company_ids:
            assert _company_prelock_seen(company_id, company_writes), (
                company_id
            )
    db_session.expire_all()
    assert all(not user.is_active for user in users)


def test_company_mutation_lock_blocks_competing_writer(
    db_session: Session,
    engine: Engine,
    request: pytest.FixtureRequest,
):
    """用 PostgreSQL 真實阻塞確認公司 mutation lock 有效。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from time import monotonic, sleep

    from sqlalchemy import text

    if request.config.getoption("--db-backend") != "postgresql":
        pytest.skip("requires PostgreSQL row-lock observation")

    from app.services.companies import lock_company_for_mutation
    from tests.db.conftest import create_root_user_with_company

    actor = create_root_user_with_company(db_session, "PGLOCKPROBE")
    company_id = actor.company_id
    db_session.commit()
    ready = Event()
    worker_pid: list[int] = []

    def competing_writer() -> None:
        with Session(engine) as other:
            other.execute(text("set local lock_timeout='5s'"))
            other.execute(text("set local statement_timeout='8s'"))
            company = other.get(Company, company_id)
            assert company is not None
            worker_pid.append(other.scalar(text("select pg_backend_pid()")))
            ready.set()
            lock_company_for_mutation(other, company)
            other.rollback()

    with ThreadPoolExecutor(max_workers=1) as pool:
        with Session(engine) as first:
            company = first.get(Company, company_id)
            assert company is not None
            pid = first.scalar(text("select pg_backend_pid()"))
            lock_company_for_mutation(first, company)
            future = pool.submit(competing_writer)
            try:
                assert ready.wait(3)
                deadline = monotonic() + 2
                blocked = False
                while monotonic() < deadline:
                    with engine.connect() as observer:
                        blockers = observer.execute(
                            text("select pg_blocking_pids(:pid)"),
                            {"pid": worker_pid[0]},
                        ).scalar_one()
                    if pid in blockers:
                        blocked = True
                        break
                    if future.done():
                        break
                    sleep(0.02)
                assert blocked
                assert not future.done()
            finally:
                first.rollback()
            future.result(timeout=3)
