"""List endpoints batch-load children instead of querying per row (#462)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.clock import utc_now
from app.db.engine import get_engine
from app.models import (
    InspectionResult,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectMember,
    TaskSnapshotPoint,
    User,
)
from app.services.completion_batch import load_completion_data
from app.services.completion_validation import (
    check_completion,
    evaluate_completion,
)
from tests.api.query_count import select_count
from tests.api.test_inspection_planning_api import _planning_world
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import highest_role

# Generous ceiling for the fixed number of statements one list request may
# issue (auth, permission and batched child loads). A per-row query on any
# of the seeded rows would exceed it. The sheet list loads progress, photos,
# deficiencies, report links and record flags in fixed batches, so it needs
# 35 statements at any page size; the ceiling leaves a margin of 1.
_MAX_SELECTS = 36
_TASKS = 6


def _point(sequence: int, kind: str) -> dict:
    field_id = str(uuid4())
    point: dict = {
        "sequence": sequence,
        "title": f"point {sequence}",
        "instruction": "check",
        "evidence_requirements": [{"min_count": 1}],
    }
    if kind == "numeric":
        point["numeric_standard"] = {
            "value": "5",
            "condition": "=",
            "unit": "mm",
            "measurement_field_client_id": field_id,
        }
        point["measurement_fields"] = [
            {
                "client_id": field_id,
                "name": "thickness",
                "field_type": "number",
                "unit": None,
            },
            {
                "client_id": str(uuid4()),
                "name": "note",
                "field_type": "text",
            },
        ]
    elif kind == "text":
        point["text_standard"] = {"text": "no cracks"}
    return point


def _prepare_item_patch(admin, item_url: str, changes: dict) -> dict:
    """以清單版本預覽修改，讓查詢計數沿用真實表單契約。"""
    listed = admin.get(
        item_url.rsplit("/", 1)[0],
        params={"limit": 100, "include": "points"},
    )
    assert listed.status_code == 200, listed.text
    item_id = item_url.rsplit("/", 1)[1]
    item = next(row for row in listed.json()["items"] if row["id"] == item_id)
    body = {**changes, "content_version": item["content_version"]}
    preview = admin.post(item_url + ":preview-change", json=body)
    assert preview.status_code == 200, preview.text
    return {**body, "preview_token": preview.json()["preview_token"]}


@pytest.fixture
def world(db_session, make_client):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    base = f"/api/v1/projects/{project_id}"
    zone = admin.post(f"{base}/zones", json={"name": "North"}).json()
    for key in ("item", "item_two"):
        item_url = f"{base}/inspection-items/{world[key].id}"
        body = _prepare_item_patch(
            admin,
            item_url,
            {
                "inspection_points": [
                    _point(1, "numeric"),
                    _point(2, "text"),
                    _point(3, "plain"),
                ]
            },
        )
        response = admin.patch(item_url, json=body)
        assert response.status_code == 200, response.text
    admin_user = world["admin_user"]
    for sequence in (3, 4, 5):
        extra = ProjectInspectionItem(
            project_id=project_id,
            sequence=sequence,
            title=f"extra {sequence}",
            instruction="check",
            source_template_name="template",
            applied_at=admin_user.created_at,
            created_by=admin_user.id,
            updated_by=admin_user.id,
        )
        db_session.add(extra)
        db_session.commit()
        item_url = f"{base}/inspection-items/{extra.id}"
        body = _prepare_item_patch(
            admin,
            item_url,
            {"inspection_points": [_point(1, "text"), _point(2, "plain")]},
        )
        response = admin.patch(item_url, json=body)
        assert response.status_code == 200, response.text
    world["task_ids"] = []
    for item in (world["item"], world["item_two"]):
        for index in range(_TASKS):
            response = admin.post(
                f"{base}/inspection-tasks:create-batch",
                headers={"Idempotency-Key": str(uuid4())},
                json={
                    "mode": "DRAFT",
                    "rows": [
                        {
                            "name": f"查詢計數任務 {item.id} {index}",
                            "checklist_id": str(item.id),
                            "inspection_type": "TEST",
                            "system": {"name": "DEMO"},
                            "assignee_id": str(world["field_user"].id),
                            "locations": [{"zone_id": zone["id"]}],
                        }
                    ],
                },
            )
            assert response.status_code == 201, response.text
            world["task_ids"].append(
                response.json()["items"][0]["sheet"]["id"]
            )
    world["base"] = base
    return world


def _urls(world) -> dict[str, str]:
    base = world["base"]
    return {
        "project tasks": f"{base}/inspection-tasks",
        "item tasks": (f"{base}/inspection-items/{world['item'].id}/tasks"),
        "project items": f"{base}/inspection-items",
    }


@pytest.mark.parametrize(
    "name", ["project tasks", "item tasks", "project items"]
)
def test_list_select_count_does_not_grow_with_page_size(world, name):
    url = _urls(world)[name]
    admin = world["admin"]
    small, small_items = select_count(admin, url, limit=1)
    middle, middle_items = select_count(admin, url, limit=2)
    large, large_items = select_count(admin, url, limit=100)
    assert small_items == 1
    assert middle_items == 2
    assert large_items > middle_items
    assert small == middle == large
    assert large <= _MAX_SELECTS


def test_project_item_list_includes_batched_distinct_task_counts(
    world, db_session
):
    """驗證 TPL-R27 列表涵蓋 IP-R21 刪除 guard 的各種任務狀態。"""
    tasks = db_session.scalars(
        select(InspectionTask)
        .where(InspectionTask.project_id == world["project"].id)
        .order_by(InspectionTask.id)
    ).all()
    statuses = [
        "CANCELLED",
        "COMPLETED",
        "DRAFT",
        "IN_PROGRESS",
        "PENDING",
        "COMPLETED",
    ]
    cancelled_by_id = world["admin_user"].id
    cancelled_at = datetime.now(UTC)
    for index, task in enumerate(tasks):
        task.status = statuses[index % len(statuses)]
        if task.status == "CANCELLED":
            task.cancelled_from_status = "PENDING"
            task.cancellation_reason = "測試取消"
            task.cancelled_by = cancelled_by_id
            task.cancelled_at = cancelled_at
    db_session.commit()

    admin = world["admin"]
    url = _urls(world)["project items"]
    small_count, small_rows = select_count(admin, url, limit=1)
    large_count, large_rows = select_count(admin, url, limit=100)
    assert small_rows == 1
    assert large_rows >= 5
    assert small_count > 0
    assert small_count == large_count
    items = admin.get(url, params={"limit": 100}).json()["items"]
    counts = {row["id"]: row["used_sheet_count"] for row in items}
    assert counts[str(world["item"].id)] == _TASKS
    assert counts[str(world["item_two"].id)] == _TASKS
    unused = db_session.scalar(
        select(ProjectInspectionItem).where(
            ProjectInspectionItem.project_id == world["project"].id,
            ProjectInspectionItem.sequence == 5,
        )
    )
    assert unused is not None
    assert counts[str(unused.id)] == 0


def test_retired_plan_detail_route_is_not_found(world):
    admin = world["admin"]
    response = admin.get(
        "/api/v1/inspection-plans/00000000-0000-7000-8000-000000000000"
    )
    assert response.status_code == 404, response.text


def test_project_item_patch_batches_associated_task_loads(world, db_session):
    admin = world["admin"]
    item = db_session.scalar(
        select(ProjectInspectionItem).where(
            ProjectInspectionItem.project_id == world["project"].id,
            ProjectInspectionItem.sequence == 5,
        )
    )
    assert item is not None
    zones = admin.get(f"{world['base']}/zones")
    assert zones.status_code == 200, zones.text
    zone_id = zones.json()["items"][0]["id"]
    created = admin.post(
        f"{world['base']}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "單一關聯",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(item.id),
                    "locations": [{"zone_id": zone_id}],
                }
            ],
        },
    )
    assert created.status_code == 201, created.text

    engine = get_engine()

    def count_patch_selects(title: str, expected_tasks: int) -> int:
        count = 0
        item_url = f"{world['base']}/inspection-items/{item.id}"
        body = _prepare_item_patch(
            admin,
            item_url,
            {
                "title": title,
                "reinspect": False,
                "apply_to_open_sheets": False,
            },
        )

        def record_select(_conn, _cursor, statement, _params, _context, _many):
            nonlocal count
            if statement.lstrip().lower().startswith("select"):
                count += 1

        event.listen(engine, "before_cursor_execute", record_select)
        db_session.expire_all()
        try:
            response = admin.patch(item_url, json=body)
        finally:
            event.remove(engine, "before_cursor_execute", record_select)
        assert response.status_code == 200, response.text
        assert response.json()["open_sheet_count"] == expected_tasks
        return count

    one_task_selects = count_patch_selects("單筆更新", 1)
    for index in range(19):
        created = admin.post(
            f"{world['base']}/inspection-tasks:create-batch",
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": f"多筆關聯 {index}",
                        "inspection_type": "TEST",
                        "system": {"name": "DEMO"},
                        "checklist_id": str(item.id),
                        "locations": [{"zone_id": zone_id}],
                    }
                ],
            },
        )
        assert created.status_code == 201, created.text
    twenty_task_selects = count_patch_selects("多筆更新", 20)

    # 計入 PATCH 的全部 SELECT（不只 inspection_tasks）。目前 1 與 20 個
    # 關聯皆為 24 次；容許差距上限 2 次，以免無關的固定查詢造成誤報，
    # 但 Plan 狀態重算與快照載入不得再逐 Task 重複查詢。
    assert abs(twenty_task_selects - one_task_selects) <= 2


def test_field_task_permission_select_count_does_not_grow_with_projects(
    world, db_session
):
    admin = world["admin"]
    tasks = admin.get(_urls(world)["project tasks"], params={"limit": 1})
    assert tasks.status_code == 200, tasks.text
    task_id = tasks.json()["items"][0]["id"]
    dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
    assert dispatched.status_code == 200, dispatched.text

    # 專案 A 的成員是查核人員；專案 B 雖有已派出任務，但成員只有查閱角色，
    # 沒有 inspect，所以 B 的任務不出現在現場清單。
    project_b = _create_permission_test_project(
        world,
        db_session,
        project_code="PERMISSION-COUNT-NEGATIVE",
        role_id="viewer",
    )
    task_b_id = project_b["task_id"]

    url = "/api/v1/field/inspection-tasks"
    params = {"assigned_to_me": "false", "limit": 10}
    small, small_items = select_count(world["field"], url, **params)
    assert small_items == 1

    visible = world["field"].get(url, params=params)
    assert visible.status_code == 200, visible.text
    assert task_id in {item["id"] for item in visible.json()["items"]}
    assert task_b_id not in {item["id"] for item in visible.json()["items"]}
    denied = world["field"].get(
        url, params={**params, "project_id": project_b["project_id"]}
    )
    assert denied.status_code == 403, denied.text

    counts = [(small, small_items)]
    for target_projects in (5, 9):
        current_projects = counts[-1][1]
        for index in range(current_projects, target_projects):
            _create_permission_test_project(
                world,
                db_session,
                project_code=f"PERMISSION-COUNT-{index}",
                role_id="inspector",
            )
        count, visible_tasks = select_count(world["field"], url, **params)
        assert visible_tasks == target_projects
        counts.append((count, visible_tasks))
    assert [items for _, items in counts] == [1, 5, 9]
    assert len({count for count, _ in counts}) == 1


def test_batch_completion_matches_single_for_mixed_result_states(
    db_session, make_client, monkeypatch, tmp_path
):
    """批次 evaluator 保留 NA、草稿、重填與照片覆蓋規則。"""
    from app.db.clock import utc_now
    from app.models import (
        EvidencePointLink,
        ResultMeasurement,
        TaskInspectionItem,
        TaskRequirementSnapshot,
        TaskSnapshotMeasurementField,
    )
    from app.services.inspection_results_drafts import progress_from_completion
    from tests.api.test_evidence_upload import _jpeg, _upload
    from tests.api.test_results_write import _put, _result_world

    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world = _result_world(db_session, make_client, multiple_items=True)
    task_id = UUID(world["task_id"])
    rows = db_session.execute(
        select(TaskInspectionItem, TaskRequirementSnapshot)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(TaskInspectionItem.task_id == task_id)
        .order_by(TaskInspectionItem.created_at, TaskInspectionItem.id)
    ).all()
    points = []
    for _item, snapshot in rows:
        points.extend(
            db_session.scalars(
                select(TaskSnapshotPoint)
                .where(TaskSnapshotPoint.snapshot_id == snapshot.id)
                .order_by(TaskSnapshotPoint.sequence)
            ).all()
        )
    extra_points = [
        TaskSnapshotPoint(
            snapshot_id=rows[-1][1].id,
            source_point_id=uuid4(),
            sequence=sequence,
            title=f"補充項次 {sequence}",
            instruction="確認項目狀況",
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        for sequence in range(2, 6)
    ]
    db_session.add_all(extra_points)
    db_session.flush()
    time_fields = [
        TaskSnapshotMeasurementField(
            point_id=extra_points[index].id,
            source_field_id=uuid4(),
            name=f"時間 {role}",
            field_type="text",
            required=True,
            value_format="DATETIME",
            time_role=role,
            sort_order=1,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        for index, role in enumerate(("START", "END"))
    ]
    required_field = TaskSnapshotMeasurementField(
        point_id=extra_points[2].id,
        source_field_id=uuid4(),
        name="必填文字",
        field_type="text",
        required=True,
        value_format="PLAIN",
        sort_order=1,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add_all([*time_fields, required_field])
    db_session.commit()
    points.extend(extra_points)
    assert len(points) == 8

    # 第一點留下作廢歷史；第二點保留有效 NA 並有草稿；第三點需照片；
    # 第四點是無照片需求的有效 NA；最後一點刻意未填。
    for point, body in (
        (
            points[0],
            {
                "outcome": "NA",
                "na_kind": "CANNOT_MEASURE",
                "na_reason": "設備無法量測",
            },
        ),
        (points[1], {"outcome": "NA", "na_kind": "NONE"}),
        (points[2], {"outcome": "PASS"}),
        (points[3], {"outcome": "NA", "na_kind": "NONE"}),
    ):
        response = _put(world, body, point_id=point.source_point_id)
        assert response.status_code == 201, response.text

    for point, field, value in (
        (
            points[4],
            time_fields[0],
            "2026-12-26T12:00",
        ),
        (
            points[5],
            time_fields[1],
            "2026-12-26T13:00",
        ),
        (points[6], required_field, "已填"),
    ):
        response = _put(
            world,
            {
                "outcome": "PASS",
                "measurements": [
                    {"field_id": str(field.source_field_id), "value": value}
                ],
            },
            point_id=point.source_point_id,
        )
        assert response.status_code == 201, response.text

    end_result = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.task_id == task_id,
            InspectionResult.source_point_id == points[5].source_point_id,
        )
    )
    assert end_result is not None
    end_value = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.result_id == end_result.id,
            ResultMeasurement.source_field_id
            == time_fields[1].source_field_id,
        )
    )
    assert end_value is not None
    end_value.value = "2026-12-26T11:00"
    missing_value = db_session.scalar(
        select(ResultMeasurement).where(
            ResultMeasurement.source_field_id == required_field.source_field_id
        )
    )
    assert missing_value is not None
    db_session.delete(missing_value)
    db_session.commit()

    uploaded = _upload(
        world,
        task_id,
        world["task_item"].id,
        points[2].source_point_id,
        _jpeg(),
        uuid4(),
    )
    assert uploaded.status_code == 201, uploaded.text
    link = db_session.scalar(
        select(EvidencePointLink).where(
            EvidencePointLink.source_point_id == points[2].source_point_id
        )
    )
    assert link is not None
    link.voided_at = utc_now()
    link.void_reason = "STANDARD_CHANGED"
    db_session.commit()

    draft = world["field"].put(
        f"/api/v1/inspection-tasks/{task_id}/result-drafts/"
        f"{points[1].source_point_id}",
        json={"expected_version": None, "outcome": "PASS"},
    )
    assert draft.status_code == 201, draft.text

    historical = db_session.scalar(
        select(InspectionResult).where(
            InspectionResult.task_id == task_id,
            InspectionResult.source_point_id == points[0].source_point_id,
        )
    )
    assert historical is not None
    historical.voided_at = utc_now()
    historical.void_reason = "STANDARD_CHANGED"
    db_session.commit()

    task = db_session.get(InspectionTask, task_id)
    assert task is not None
    single = check_completion(db_session, task)
    batch_data = load_completion_data(db_session, [task])[task_id]
    batched = evaluate_completion(task, batch_data)
    assert batched == single
    progress = progress_from_completion(batched, len(batch_data["drafts"]))
    assert progress["point_count"] == len(points)
    assert progress["complete_count"] == 1
    assert progress["draft_count"] == 1
    assert progress["na_count"] == 2
    assert {problem["kind"] for problem in batched["problems"]} == {
        "needs_refill",
        "draft_pending",
        "photos_insufficient",
        "end_before_start",
        "result_incomplete",
        "result_missing",
    }
    assert not any(
        problem.get("point_id") == str(points[3].source_point_id)
        for problem in batched["problems"]
    )


def _create_permission_test_project(
    world, db_session, *, project_code, role_id
):
    admin = world["admin"]
    creator = world["admin_user"]
    project = Project(
        project_code=project_code,
        name=f"{project_code} project",
        client_name="示範業主",
        site_location="示範工地",
        created_by=creator.id,
        updated_by=creator.id,
    )
    db_session.add(project)
    db_session.flush()
    member = ProjectMember(
        project_id=project.id,
        user_id=world["field_user"].id,
        created_by=creator.id,
        updated_by=creator.id,
        role=highest_role([role_id]),
    )
    item = ProjectInspectionItem(
        id=uuid4(),
        project_id=project.id,
        sequence=1,
        title="查核項目",
        instruction="確認項目",
        source_template_name="測試範本",
        applied_at=creator.created_at,
        created_by=creator.id,
        updated_by=creator.id,
    )
    # IP-R14：此測試需要有效 Task 才能量測列表權限查詢數。
    point = ProjectInspectionPoint(
        project_inspection_item_id=item.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=creator.id,
        updated_by=creator.id,
    )
    db_session.add_all([member, item, point])
    db_session.commit()

    base = f"/api/v1/projects/{project.id}"
    task_id = str(uuid4())
    opened = admin.post(
        f"{base}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "權限查詢計數任務",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(item.id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert opened.status_code == 201, opened.text
    task_id = opened.json()["items"][0]["sheet"]["id"]
    # 這個專案的成員可能只有查閱角色，不能當指派人；直接把單改成已派出，
    # 只為了量現場清單的權限查詢（派出規則另有測試）。
    task = db_session.get(InspectionTask, UUID(task_id))
    task.status = "PENDING"
    task.dispatched_at = utc_now()
    db_session.commit()
    return {"project_id": str(project.id), "task_id": task_id}


def test_assignee_query_count_and_cursor_page_do_not_grow_with_members(
    world, db_session
):
    url = f"{world['base']}/inspection-task-assignees"
    small, small_items = select_count(world["admin"], url, limit=2)
    assert small_items == 2

    added_users = []
    for sequence in range(8):
        person = create_root_user_with_company(db_session, f"PQ{sequence:02}")
        member = ProjectMember(
            project_id=world["project"].id,
            user_id=person.id,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
        if sequence % 2 == 0:
            member.role = "inspector"
        db_session.add(member)
        added_users.append(person)

    # Interleave eligible and ineligible users in database ordering.
    timestamp = datetime(2026, 1, 1, tzinfo=UTC)
    eligible = [
        world["field_user"],
        added_users[0],
        world["field_user_two"],
        added_users[2],
        world["field_reader_user"],
        added_users[4],
        added_users[6],
    ]
    ineligible = [
        added_users[1],
        added_users[3],
        added_users[5],
        added_users[7],
    ]
    for index, person in enumerate(eligible):
        person.created_at = timestamp + timedelta(minutes=index * 2)
    for index, person in enumerate(ineligible):
        person.created_at = timestamp + timedelta(minutes=index * 2 + 1)
    db_session.commit()

    large, large_items = select_count(world["admin"], url, limit=2)
    assert large_items == 2
    assert large == small

    pages = []
    cursor = None
    while True:
        params = {"limit": 2}
        if cursor is not None:
            params["cursor"] = cursor
        response = world["admin"].get(url, params=params)
        assert response.status_code == 200, response.text
        pages.extend(response.json()["items"])
        cursor = response.json()["next_cursor"]
        if cursor is None:
            break
    candidate_ids = {person["id"] for person in pages}
    expected_ids = {
        str(world[key].id)
        for key in ("field_user", "field_user_two", "field_reader_user")
    }
    expected_ids.update(str(person.id) for person in added_users[::2])
    assert len(pages) == len(expected_ids) == 7
    assert candidate_ids == expected_ids
    assert len(candidate_ids) == len(pages)
    expected_order = [
        str(person.id)
        for person in db_session.scalars(
            select(User)
            .where(User.id.in_([UUID(value) for value in candidate_ids]))
            .order_by(User.created_at, User.id)
        ).all()
    ]
    assert [person["id"] for person in pages] == expected_order
    assert str(world["field_user"].id) in candidate_ids
    assert str(world["field_user_two"].id) in candidate_ids
    assert str(world["plain_user"].id) not in candidate_ids
    assert str(world["admin_user"].id) not in candidate_ids


def _locked_item_patch_selects(
    client, project_id, item_id, points
) -> tuple[int, int]:
    """回傳鎖結構 PATCH（`reinspect=false`）的照片需求查詢次數。

    回傳 ``(依 inspection_point_id 逐點查詢, 依項目整批查詢)``。逐點
    查詢是修正前的 N+1 形狀；回應序列化的 relationship 延遲載入不在此計數內。
    """
    per_point = 0
    per_item = 0

    def record(conn, cursor, statement, parameters, context, many):
        nonlocal per_point, per_item
        if not statement.lstrip().upper().startswith("SELECT"):
            return
        if "FROM project_evidence_requirements" not in statement:
            return
        # 帶 ORDER BY 的是回應序列化時 relationship 的延遲載入，另案處理；
        # 這裡只計修正前逐點取 min_count 的查詢。
        if (
            "evidence_requirements.inspection_point_id = " in statement
            and "ORDER BY" not in statement
        ):
            per_point += 1
        elif (
            "evidence_requirements.project_inspection_item_id = " in statement
        ):
            per_item += 1

    item_url = f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
    body = _prepare_item_patch(
        client,
        item_url,
        {
            "inspection_points": [
                {
                    "id": point["id"],
                    "sequence": point["sequence"],
                    "title": point["title"],
                    "instruction": point["instruction"],
                    "evidence_requirements": [{"min_count": 1}],
                }
                for point in points
            ],
            "reinspect": False,
        },
    )
    engine = get_engine()
    event.listen(engine, "before_cursor_execute", record)
    try:
        response = client.patch(item_url, json=body)
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert response.status_code == 200, response.text
    return per_point, per_item


def test_locked_item_patch_batches_evidence_lookup(db_session, make_client):
    """#643：點數增加時，照片需求的查詢次數不得跟著增加。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    base = f"/api/v1/projects/{project_id}"
    counts = []
    for key, size in (("item", 2), ("item_two", 8)):
        item_id = world[key].id
        item_url = f"{base}/inspection-items/{item_id}"
        body = _prepare_item_patch(
            admin,
            item_url,
            {
                "inspection_points": [
                    {
                        "sequence": sequence,
                        "title": f"point {sequence}",
                        "instruction": "check",
                        "evidence_requirements": [{"min_count": 1}],
                    }
                    for sequence in range(1, size + 1)
                ]
            },
        )
        saved = admin.patch(item_url, json=body)
        assert saved.status_code == 200, saved.text
        task = admin.post(
            f"{base}/inspection-tasks:create-batch",
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": f"Task {key}",
                        "inspection_type": "TEST",
                        "system": {"name": "DEMO"},
                        "checklist_id": str(item_id),
                        "locations": [{"zone_id": None}],
                    }
                ],
            },
        )
        assert task.status_code == 201, task.text
        points = saved.json()["inspection_points"]
        assert len(points) == size
        counts.append(
            _locked_item_patch_selects(admin, project_id, item_id, points)
        )
    # 兩種點數下都不得逐點查詢，依項目整批的查詢次數也不隨點數增加。
    assert counts[0][0] == counts[1][0] == 0
    assert counts[0][1] == counts[1][1]


def test_project_item_task_counts_are_only_computed_for_editors(
    world, db_session, make_client
):
    """TPL-R27：唯讀項目清單不計算編輯專用的引用數。"""
    project_id = world["project"].id
    url = f"/api/v1/projects/{project_id}/inspection-items"
    editor = create_root_user_with_company(db_session, "COUNT-EDITOR")
    # 編輯項目（project_inspection_item.edit）是專案工程師以上。
    db_session.add(
        ProjectMember(
            project_id=project_id,
            user_id=editor.id,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
            role="engineer",
        )
    )
    viewer = create_root_user_with_company(db_session, "COUNT-VIEWER")
    db_session.add(
        ProjectMember(
            project_id=project_id,
            user_id=viewer.id,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
            role="viewer",
        )
    )
    db_session.commit()

    editor_client = make_client()
    editor_client.cookies.set(
        SESSION_COOKIE_NAME, create_session(db_session, editor)[1]
    )
    viewer_client = make_client()
    viewer_client.cookies.set(
        SESSION_COOKIE_NAME, create_session(db_session, viewer)[1]
    )
    db_session.commit()

    def get_with_sql(client):
        statements: list[str] = []

        def record(conn, cursor, statement, parameters, context, many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        engine = get_engine()
        event.listen(engine, "before_cursor_execute", record)
        try:
            response = client.get(url)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return response, statements

    editors = [world["admin"], editor_client]
    readers = [world["field"], viewer_client]
    for client in editors:
        response, statements = get_with_sql(client)
        assert response.status_code == 200, response.text
        counts = {
            row["id"]: row["used_sheet_count"]
            for row in response.json()["items"]
        }
        assert counts[str(world["item"].id)] == _TASKS
        assert counts[str(world["item_two"].id)] == _TASKS
        assert statements
        # 使用張數改由一次 JOIN 讀回（不再 GROUP BY）；仍只有編輯者會查。
        assert any(
            "task_inspection_items" in statement.lower()
            and "join" in statement.lower()
            for statement in statements
        )

    for client in readers:
        response, statements = get_with_sql(client)
        assert response.status_code == 200, response.text
        assert statements
        assert all(
            row["used_sheet_count"] is None for row in response.json()["items"]
        )
        assert not any(
            "task_inspection_items" in statement.lower()
            for statement in statements
        )


def test_fev_impact_select_count_does_not_grow_with_photos(
    world, db_session, monkeypatch, tmp_path
):
    """FEV-R20：有效照片判斷採批次查詢，不隨照片數增長。"""
    from app.models import (
        TaskInspectionItem,
        TaskRequirementSnapshot,
        TaskSnapshotPoint,
    )
    from tests.api.test_evidence_read import _clone_photos
    from tests.api.test_evidence_upload import _jpeg, _upload

    w = world
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    task = db_session.get(InspectionTask, UUID(w["task_ids"][0]))
    task.status = "IN_PROGRESS"
    db_session.commit()
    item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == task.id,
            TaskInspectionItem.project_inspection_item_id == w["item"].id,
        )
    )
    point = db_session.scalar(
        select(TaskSnapshotPoint.source_point_id)
        .join(TaskRequirementSnapshot)
        .where(TaskRequirementSnapshot.task_inspection_item_id == item.id)
        .limit(1)
    )
    response = _upload(
        w, task.id, item.id, point, _jpeg(), uuid4(), client=w["admin"]
    )
    assert response.status_code == 201, response.text
    url = f"{w['base']}/inspection-items/{w['item'].id}/tasks"
    small, count = select_count(w["admin"], url, limit=100)
    assert count > 0 and small > 0
    _clone_photos({"db": db_session, "point_id": point}, 99)
    large, _ = select_count(w["admin"], url, limit=100)
    assert large == small


def test_completion_select_counts_ignore_points_results_and_tasks(
    db_session,
    make_client,
):
    """CMV T3：同時擴大目前項次、結果與任務，查詢數仍固定。"""
    from app.models import InspectionResult, TaskSnapshotPoint
    from tests.api.test_results_write import _put, _result_world

    data = _result_world(db_session, make_client)
    response = _put(
        data,
        {
            "outcome": "FAIL",
            "severity": "MINOR",
            "comment": "缺失",
        },
    )
    assert response.status_code == 201, response.text
    paths = [
        (
            data["field"],
            f"/api/v1/field/inspection-tasks/"
            f"{data['task_id']}/completion-check",
        ),
        (
            data["admin"],
            f"/api/v1/projects/{data['project'].id}/inspection-items",
        ),
        (
            data["admin"],
            f"/api/v1/projects/{data['project'].id}/inspection-tasks",
        ),
    ]
    small = [select_count(client, path)[0] for client, path in paths]
    assert all(count > 0 for count in small)
    result = db_session.scalar(select(InspectionResult))
    for sequence in range(4, 104):
        point_id = uuid4()
        db_session.add(
            TaskSnapshotPoint(
                snapshot_id=data["snapshot"].id,
                source_point_id=point_id,
                sequence=sequence,
                title="擴大驗證",
                instruction="檢查",
                created_by=result.created_by,
                updated_by=result.updated_by,
            )
        )
        db_session.add(
            InspectionResult(
                project_id=result.project_id,
                task_id=result.task_id,
                task_inspection_item_id=result.task_inspection_item_id,
                source_point_id=point_id,
                snapshot_revision=result.snapshot_revision,
                outcome="FAIL",
                severity="MINOR",
                comment="缺失",
                filled_by_snapshot=result.filled_by_snapshot,
                judged_by_snapshot=result.filled_by_snapshot,
                created_by=result.created_by,
                updated_by=result.updated_by,
            )
        )
    db_session.commit()
    for index in range(5):
        created = data["admin"].post(
            f"/api/v1/projects/{data['project'].id}/inspection-tasks:create-batch",
            headers={"Idempotency-Key": str(uuid4())},
            json={
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": f"擴大任務 {index}",
                        "inspection_type": "TEST",
                        "system": {"name": "DEMO"},
                        "checklist_id": str(data["item"].id),
                        "locations": [{"zone_id": None}],
                    }
                ],
            },
        )
        assert created.status_code == 201, created.text
    large = [select_count(client, path)[0] for client, path in paths]
    assert large == small
    detail = (
        data["admin"].get(f"/api/v1/inspection-tasks/{data['task_id']}").json()
    )
    # 缺失在完成時才登記；進行中的單即使有 101 筆不符合，缺失數仍是 0。
    assert detail["deficiency"] == {"total": 0, "open": 0}
    assert (
        data["field"].get(paths[0][1]).json()["summary"]["fail_count"] == 101
    )
    print(f"CMV T3 SELECT 3→103 points, 1→6 tasks: {small} → {large}")
