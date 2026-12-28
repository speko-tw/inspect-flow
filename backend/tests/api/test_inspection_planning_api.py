"""Inspection planning HTTP contracts (IP-AC01 through IP-AC11)."""

import re
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, event, func, select, update

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db import base as db_base
from app.db.base import uuid7
from app.db.clock import reset_clock, set_clock, utc_now
from app.db.engine import get_engine
from app.models import (
    AuditLog,
    InspectionTask,
    Project,
    ProjectEvidenceRequirement,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ProjectInspectionPoint,
    ProjectMeasurementField,
    ProjectMember,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
)
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import create_role, highest_role, set_member_role
from tests.sheet_fixtures import make_sheet_task

_API_TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


def _patch_item_from_open_version(
    client: Any, item_url: str, *, json: dict[str, Any]
):
    """舊 API 案例用清單開啟版預覽同一份內容再送 PATCH。"""
    if "/inspection-items/" not in item_url:
        body = dict(json)
        if "/inspection-tasks/" in item_url:
            opened = client.get(item_url)
            if opened.status_code == 200:
                body.setdefault(
                    "expected_row_version", opened.json()["row_version"]
                )
        return client.patch(item_url, json=body)
    list_url = item_url.split("/inspection-items/", 1)[0]
    list_url += "/inspection-items"
    listed = client.get(list_url, params={"limit": 100, "include": "points"})
    item_id = item_url.rsplit("/", 1)[1]
    item = next(
        (
            row
            for row in listed.json().get("items", [])
            if row["id"] == item_id
        ),
        None,
    )
    body = dict(json)
    body.setdefault(
        "content_version",
        item["content_version"] if item else "missing-item-test-version",
    )
    preview_body = {
        key: value
        for key, value in body.items()
        if key not in {"preview_token", "apply_to_open_sheets", "reinspect"}
    }
    preview = client.post(item_url + ":preview-change", json=preview_body)
    if preview.status_code == 200:
        body.setdefault("preview_token", preview.json()["preview_token"])
    return client.patch(item_url, json=body)


def _snapshot_state(db, payload):
    """單頁不公開內部快照欄位，改以原始列保留身分與歷程的完整比對。

    API 的 points 同時帶結果、照片張數，不能把上傳後張數改變誤算為快照
    改變；靜態欄仍從真 HTTP 回應驗證，快照原始列另從資料庫完整取回。
    """
    record = (
        db.execute(
            select(*TaskRequirementSnapshot.__table__.columns)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id
                == TaskRequirementSnapshot.task_inspection_item_id,
            )
            .where(
                TaskInspectionItem.task_id == UUID(payload["id"]),
                TaskRequirementSnapshot.is_current.is_(True),
            )
        )
        .mappings()
        .one()
    )
    static_fields = (
        "point_id",
        "sequence",
        "title",
        "instruction",
        "text_standard",
        "numeric_standard",
        "measurement_fields",
        "min_photos",
    )
    return {
        "record": dict(record),
        "checklist": payload["checklist"],
        "points": [
            {key: point[key] for key in static_fields}
            for point in payload["points"]
        ],
    }


def _assert_api_timestamp(value: str) -> None:
    assert _API_TIMESTAMP.fullmatch(value) is not None
    parsed = datetime.fromisoformat(value)
    assert parsed.utcoffset() == timedelta(0)
    assert parsed.microsecond == 0


def _client(make_client, token):
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _planning_world(db_session, make_client):
    admin = create_root_user_with_company(db_session, "PLAN-API-ADMIN")
    admin.is_admin = True
    field_user = create_root_user_with_company(db_session, "PLAN-API-FIELD")
    field_reader = create_root_user_with_company(db_session, "PLAN-API-F-READ")
    field_user_two = create_root_user_with_company(
        db_session, "PLAN-API-FIELD-2"
    )
    reader = create_root_user_with_company(db_session, "PLAN-API-READER")
    plain_member = create_root_user_with_company(db_session, "PLAN-API-PLAIN")
    outsider = create_root_user_with_company(db_session, "PLAN-API-OUT")
    project = Project(
        project_code="PLAN-API-1",
        name="示範專案",
        client_name="示範業主",
        site_location="示範工地",
        created_by=admin.id,
        updated_by=admin.id,
    )
    role = create_role(
        None,
        name="API field inspector",
        permission_codes=["inspection_task.inspect"],
    )
    # SHT-R44：以現行讀取碼描述角色，保留原本的查閱與查核層級。
    field_reader_role = create_role(
        None,
        name="API field planning reader",
        permission_codes=["inspection_task.read", "inspection_task.inspect"],
    )
    reader_role = create_role(
        None,
        name="API planning reader",
        permission_codes=["inspection_task.read"],
    )
    manager_role = create_role(
        None,
        name="API planning manager",
        permission_codes=[
            "inspection_task.assign",
            "inspection_task.cancel",
            "inspection_task.create",
            "inspection_task.delete",
            "inspection_task.dispatch",
            "inspection_task.inspect",
            "inspection_task.manage",
            "inspection_task.read",
            "project_inspection_item.edit",
            "project_zone.manage",
            "project_zone.read",
        ],
    )
    db_session.add_all(
        [
            project,
        ]
    )
    db_session.flush()
    member = ProjectMember(
        project_id=project.id,
        user_id=field_user.id,
        created_by=admin.id,
        updated_by=admin.id,
        role=highest_role([role.id]),
    )
    field_member_two = ProjectMember(
        project_id=project.id,
        user_id=field_user_two.id,
        created_by=admin.id,
        updated_by=admin.id,
        role=highest_role([role.id]),
    )
    field_reader_member = ProjectMember(
        project_id=project.id,
        user_id=field_reader.id,
        created_by=admin.id,
        updated_by=admin.id,
        role=highest_role([field_reader_role.id]),
    )
    reader_member = ProjectMember(
        project_id=project.id,
        user_id=reader.id,
        created_by=admin.id,
        updated_by=admin.id,
        role=highest_role([reader_role.id]),
    )
    plain_member_row = ProjectMember(
        project_id=project.id,
        user_id=plain_member.id,
        created_by=admin.id,
        updated_by=admin.id,
    )
    manager_member = ProjectMember(
        project_id=project.id,
        user_id=admin.id,
        created_by=admin.id,
        updated_by=admin.id,
        role=highest_role([manager_role.id]),
    )
    item = ProjectInspectionItem(
        id=uuid7(),
        project_id=project.id,
        sequence=1,
        title="表面檢查",
        instruction="確認表面狀況",
        source_template_name="示範範本",
        applied_at=admin.created_at,
        created_by=admin.id,
        updated_by=admin.id,
    )
    item_two = ProjectInspectionItem(
        id=uuid7(),
        project_id=project.id,
        sequence=2,
        title="鋼筋檢查",
        instruction="確認鋼筋間距",
        source_template_name="示範範本",
        applied_at=admin.created_at,
        created_by=admin.id,
        updated_by=admin.id,
    )
    # IP-R14：一般規劃案例使用可建立 Task 的有效來源項目。
    item_point = ProjectInspectionPoint(
        project_inspection_item_id=item.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=admin.id,
        updated_by=admin.id,
    )
    item_two_point = ProjectInspectionPoint(
        project_inspection_item_id=item_two.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add_all(
        [
            member,
            field_member_two,
            field_reader_member,
            reader_member,
            plain_member_row,
            manager_member,
            item,
            item_two,
            item_point,
            item_two_point,
        ]
    )
    pass
    db_session.commit()
    tokens = {
        "admin": create_session(db_session, admin)[1],
        "field": create_session(db_session, field_user)[1],
        "field_two": create_session(db_session, field_user_two)[1],
        "field_reader": create_session(db_session, field_reader)[1],
        "reader": create_session(db_session, reader)[1],
        "plain": create_session(db_session, plain_member)[1],
        "outsider": create_session(db_session, outsider)[1],
    }
    db_session.commit()
    return {
        "admin": _client(make_client, tokens["admin"]),
        "field": _client(make_client, tokens["field"]),
        "field_two": _client(make_client, tokens["field_two"]),
        "field_reader": _client(make_client, tokens["field_reader"]),
        "reader": _client(make_client, tokens["reader"]),
        "plain": _client(make_client, tokens["plain"]),
        "outsider": _client(make_client, tokens["outsider"]),
        "field_user": field_user,
        "field_user_two": field_user_two,
        "field_reader_user": field_reader,
        "reader_user": reader,
        "plain_user": plain_member,
        "admin_user": admin,
        "project": project,
        "item": item,
        "item_two": item_two,
    }


def _bind_boundary_fixture(value: Any, ids: dict[str, str]) -> Any:
    """將前端契約 fixture 的識別代碼換成 API 測試建立的真實 ID。"""
    if isinstance(value, str):
        for token, identifier in ids.items():
            value = value.replace(token, identifier)
        return value
    if isinstance(value, list):
        return [_bind_boundary_fixture(item, ids) for item in value]
    if isinstance(value, dict):
        return {
            key: _bind_boundary_fixture(item, ids)
            for key, item in value.items()
        }
    return value


def test_single_project_read_is_limited_for_planning_members(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    path = f"/api/v1/projects/{project_id}"

    # 非成員、尚未轉換（沒有固定角色）的成員都不能讀。
    assert world["outsider"].get(path).status_code == 403
    assert world["plain"].get(path).status_code == 403
    basic_keys = {
        "id",
        "project_code",
        "name",
        "company_role",
        "planned_start_date",
        "planned_completion_date",
        "lifecycle_state",
    }
    # 查閱人員與查核人員只看基本欄位；工程師以上才有完整欄位。
    for key in ("reader", "field"):
        basic = world[key].get(path)
        assert basic.status_code == 200, basic.text
        assert set(basic.json()) == basic_keys
    assert basic.json()["project_code"] == "PLAN-API-1"

    set_member_role(
        db_session,
        project_id=project_id,
        user_id=world["plain_user"].id,
        role="viewer",
    )
    db_session.commit()
    assert world["plain"].get(path).status_code == 200
    set_member_role(
        db_session,
        project_id=project_id,
        user_id=world["plain_user"].id,
        role=None,
    )
    db_session.commit()
    assert world["plain"].get(path).status_code == 403

    world["admin"].post(
        f"/api/v1/projects/{project_id}/zones", json={"name": "讀取區"}
    )
    zones = world["reader"].get(f"/api/v1/projects/{project_id}/zones")
    assert zones.status_code == 200, zones.text
    assert zones.json()["items"][0]["name"] == "讀取區"

    full = world["admin"].get(path)
    assert full.status_code == 200, full.text
    assert {"client_name", "site_location", "warnings"} <= set(full.json())


def test_assignee_candidates_require_active_member_and_inspection_use(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    inactive = world["field_user_two"]
    inactive.is_active = False
    db_session.commit()

    response = world["admin"].get(
        f"/api/v1/projects/{world['project'].id}/inspection-task-assignees"
    )

    assert response.status_code == 200, response.text
    candidate_ids = {UUID(row["id"]) for row in response.json()["items"]}
    assert world["field_user"].id in candidate_ids
    assert inactive.id not in candidate_ids


def test_assignee_candidates_exclude_members_without_inspection_role(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    user = world["field_user_two"]
    # 降為查閱人員後沒有「查核」權限，不再是可指派人選。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=user.id,
        role="viewer",
    )
    db_session.commit()

    response = world["admin"].get(
        f"/api/v1/projects/{world['project'].id}/inspection-task-assignees"
    )

    assert response.status_code == 200, response.text
    candidate_ids = {UUID(row["id"]) for row in response.json()["items"]}
    assert world["field_user"].id in candidate_ids
    assert user.id not in candidate_ids
    missing_project_assignees = world["admin"].get(
        "/api/v1/projects/00000000-0000-7000-8000-000000000000"
        "/inspection-task-assignees"
    )
    assert missing_project_assignees.status_code == 404
    assert missing_project_assignees.json() == {
        "error": {"code": "resource.not_found"}
    }


def test_assignee_candidates_require_caller_inspection_use(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    caller = world["plain_user"]
    path = f"/api/v1/projects/{world['project'].id}/inspection-task-assignees"
    # 指派人選清單限專案工程師以上（inspection_task.assign）。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=caller.id,
        role="engineer",
    )
    db_session.commit()
    allowed = world["plain"].get(path)
    assert allowed.status_code == 200, allowed.text

    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=caller.id,
        role="inspector",
    )
    db_session.commit()
    denied = world["plain"].get(path)
    assert denied.status_code == 403

    admin_response = world["admin"].get(path)
    assert admin_response.status_code == 200, admin_response.text


def test_plan_task_authorization_cursor_and_draft_visibility(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin"]
    field = world["field"]
    assert (
        world["outsider"]
        .post(
            f"/api/v1/projects/{project.id}/inspection-tasks:create-batch",
            json={},
            headers={"Idempotency-Key": str(uuid4())},
        )
        .status_code
        == 403
    )
    denied_assignees = world["plain"].get(
        f"/api/v1/projects/{project.id}/inspection-task-assignees"
    )
    assert denied_assignees.status_code == 403
    missing_project_assignees = world["plain"].get(
        "/api/v1/projects/00000000-0000-7000-8000-000000000000"
        "/inspection-task-assignees"
    )
    assert missing_project_assignees.status_code == 403

    zone_response = admin.post(
        f"/api/v1/projects/{project.id}/zones", json={"name": "北區"}
    )
    assert zone_response.status_code == 201, zone_response.text
    zone = zone_response.json()
    duplicate_zone = admin.post(
        f"/api/v1/projects/{project.id}/zones", json={"name": " 北區 "}
    )
    assert duplicate_zone.status_code == 409
    assert (
        duplicate_zone.json()["error"]["code"] == "project_zone.name_conflict"
    )
    blank_zone = admin.post(
        f"/api/v1/projects/{project.id}/zones", json={"name": "   "}
    )
    assert blank_zone.status_code == 422
    task = _create_sheet(
        world,
        "示範任務",
        assignee_id=world["field_user"].id,
        zone_id=zone["id"],
    )
    task_id = task["id"]
    assert task["status"] == "DRAFT"
    assert task["zone"] == {
        "id": zone["id"],
        "name": "北區",
        "floor": None,
        "is_active": True,
        "kind": "ZONE",
    }
    detail = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["checklist"]["title"] == "表面檢查"
    assert detail.json()["points"]

    detail_url = f"/api/v1/inspection-tasks/{task_id}"
    hidden = field.get(detail_url)
    assert hidden.status_code == 404
    assert hidden.json() == {"error": {"code": "resource.not_found"}}
    listing = field.get(f"/api/v1/projects/{project.id}/inspection-tasks")
    assert listing.status_code == 200, listing.text
    assert listing.json()["items"] == []
    foreign_project = Project(
        project_code="PLAN-API-FOREIGN",
        name="其他專案",
        client_name="其他業主",
        site_location="其他工地",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(foreign_project)
    db_session.flush()
    foreign_item = ProjectInspectionItem(
        project_id=foreign_project.id,
        sequence=1,
        title="其他專案項目",
        instruction="其他專案說明",
        source_template_name="其他範本",
        applied_at=world["admin_user"].created_at,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(foreign_item)
    db_session.commit()
    cross_project = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items/"
        f"{foreign_item.id}/tasks"
    )
    assert cross_project.status_code == 404
    assert cross_project.json() == {"error": {"code": "resource.not_found"}}
    impact = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items/"
        f"{world['item'].id}/tasks"
    )
    assert impact.status_code == 200, impact.text
    assert impact.json()["items"][0]["id"] == task_id
    assert impact.json()["items"][0]["status"] == "DRAFT"
    missing_item_tasks = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items/"
        "00000000-0000-7000-8000-000000000000/tasks"
    )
    assert missing_item_tasks.status_code == 404
    candidates = admin.get(
        f"/api/v1/projects/{project.id}/inspection-task-assignees"
    )
    assert candidates.status_code == 200, candidates.text
    assert world["field_user"].id in [
        UUID(person["id"]) for person in candidates.json()["items"]
    ]

    dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    assert field.get(detail_url).status_code == 200
    visible = admin.get(detail_url)
    assert visible.status_code == 200, visible.text
    assert visible.json()["status"] == "PENDING"
    assert visible.json()["zone"]["name"] == "北區"
    listed = field.get(f"/api/v1/projects/{project.id}/inspection-tasks")
    assert listed.status_code == 200, listed.text
    assert [row["id"] for row in listed.json()["items"]] == [task_id]

    changed_location = _patch_item_from_open_version(
        admin,
        detail_url,
        json={"zone_id": zone["id"], "location_text": "一樓"},
    )
    assert changed_location.status_code == 200, changed_location.text
    assert changed_location.json()["location_text"] == "一樓"
    assert (
        admin.get(f"/api/v1/inspection-tasks/{task_id}").json()["status"]
        == "PENDING"
    )
    assert (
        admin.delete(
            f"/api/v1/projects/{project.id}/zones/{zone['id']}"
        ).json()["error"]["code"]
        == "project_zone.in_use"
    )


def test_field_task_api_filters_safely_and_pages_by_dispatch_time(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin"]
    field = world["field"]
    prefix = "/api/v1/field/inspection-tasks"
    assert make_client().get(prefix).status_code == 401
    assert world["outsider"].get(prefix).status_code == 403
    assert world["reader"].get(prefix).status_code == 403
    empty = field.get(prefix)
    assert empty.status_code == 200, empty.text
    assert empty.json()["items"] == []
    assert empty.json()["next_cursor"] is None
    assert empty.json()["header"]["counts"] == {
        "WAITING": 0,
        "INCOMPLETE": 0,
        "DONE": 0,
    }
    admin_empty = admin.get(prefix, params={"project_id": str(uuid4())})
    assert admin_empty.status_code == 200, admin_empty.text
    assert admin_empty.json()["items"] == []
    assert admin_empty.json()["next_cursor"] is None

    _create_sheet(world, "Field task contract")
    second_item = ProjectInspectionItem(
        id=uuid7(),
        project_id=project.id,
        sequence=2,
        title="第二查核項目",
        instruction="示範指示",
        source_template_name="示範範本",
        applied_at=world["admin_user"].created_at,
        created_at=world["item"].created_at + timedelta(seconds=1),
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    # IP-R14：此列表案例要涵蓋有效的第二項目與外部任務。
    second_item_point = ProjectInspectionPoint(
        project_inspection_item_id=second_item.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add_all([second_item, second_item_point])
    db_session.commit()

    foreign_project = Project(
        project_code="FIELD-API-FOREIGN",
        name="未授權專案",
        client_name="示範業主",
        site_location="示範地點",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(foreign_project)
    db_session.flush()
    foreign_item = ProjectInspectionItem(
        id=uuid7(),
        project_id=foreign_project.id,
        sequence=1,
        title="未授權查核項目",
        instruction="示範指示",
        source_template_name="示範範本",
        applied_at=world["admin_user"].created_at,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    # IP-R14：外部任務須有有效點位，才能測試專案邊界而非建立驗證。
    foreign_item_point = ProjectInspectionPoint(
        project_inspection_item_id=foreign_item.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add_all([foreign_item, foreign_item_point])
    db_session.commit()
    foreign_world = {
        "admin": admin,
        "project": foreign_project,
        "item": foreign_item,
    }
    foreign_task_id = _create_sheet(foreign_world, "示範任務")["id"]
    # 外專案沒有成員可指派，直接把這張單標成已派出。
    db_session.execute(
        update(InspectionTask)
        .where(InspectionTask.id == UUID(foreign_task_id))
        .values(
            status="PENDING",
            dispatched_at=utc_now(),
            dispatched_by=world["admin_user"].id,
        )
    )
    db_session.commit()
    assert (
        field.get(
            prefix, params={"project_id": str(foreign_project.id)}
        ).status_code
        == 403
    )
    assert field.get(f"{prefix}/{foreign_task_id}").status_code == 404
    draft_id = _create_sheet(
        world, "示範任務", assignee_id=world["field_user"].id
    )["id"]
    assert field.get(f"{prefix}/{draft_id}").status_code == 404

    timestamp = datetime.now(UTC).replace(microsecond=0)
    older_timestamp = timestamp - timedelta(days=1)
    set_clock(lambda: timestamp)
    dispatched_ids = []
    try:
        older_id = _create_sheet(
            world, "示範任務", assignee_id=world["field_user_two"].id
        )["id"]
        old_dispatch = admin.post(
            f"/api/v1/inspection-tasks/{older_id}:dispatch"
        )
        assert old_dispatch.status_code == 200, old_dispatch.text
        older_row = db_session.get(InspectionTask, UUID(older_id))
        assert older_row is not None
        older_row.dispatched_at = older_timestamp
        db_session.commit()
        for assignee_id in (
            world["field_user"].id,
            world["field_user_two"].id,
            world["field_user"].id,
        ):
            task_id = _create_sheet(
                world,
                "示範任務",
                assignee_id=assignee_id,
                checklist_id=second_item.id,
            )["id"]
            dispatched = admin.post(
                f"/api/v1/inspection-tasks/{task_id}:dispatch"
            )
            assert dispatched.status_code == 200, dispatched.text
            assert dispatched.json()["dispatched_at"] == timestamp.strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )
            dispatched_ids.append(task_id)

        own = field.get(prefix)
        assert own.status_code == 200, own.text
        assert {row["id"] for row in own.json()["items"]} == {
            dispatched_ids[0],
            dispatched_ids[2],
        }
        assert own.json()["items"][0]["deficiency"] == {
            "total": 0,
            "open": 0,
        }
        assert own.json()["header"]["counts"]["WAITING"] == 2
        all_tasks = field.get(prefix, params={"assigned_to_me": "false"})
        assert all_tasks.status_code == 200, all_tasks.text
        expected = sorted(dispatched_ids, reverse=True) + [older_id]
        assert [row["id"] for row in all_tasks.json()["items"]] == expected
        assert foreign_task_id not in {
            row["id"] for row in all_tasks.json()["items"]
        }

        def select_count(limit: int) -> int:
            statements: list[str] = []

            def record(conn, cursor, statement, parameters, context, many):
                if statement.lstrip().upper().startswith("SELECT"):
                    statements.append(statement)

            engine = get_engine()
            event.listen(engine, "before_cursor_execute", record)
            try:
                measured = field.get(
                    prefix,
                    params={"assigned_to_me": "false", "limit": limit},
                )
                assert measured.status_code == 200, measured.text
                assert len(measured.json()["items"]) == limit
            finally:
                event.remove(engine, "before_cursor_execute", record)
            assert statements
            return len(statements)

        assert select_count(2) == select_count(4)
        first_page = field.get(
            prefix, params={"assigned_to_me": "false", "limit": 2}
        )
        assert [row["id"] for row in first_page.json()["items"]] == expected[
            :2
        ]
        assert first_page.json()["next_cursor"]
        second_page = field.get(
            prefix,
            params={
                "assigned_to_me": "false",
                "limit": 2,
                "cursor": first_page.json()["next_cursor"],
            },
        )
        assert [row["id"] for row in second_page.json()["items"]] == expected[
            2:
        ]
        assert second_page.json()["next_cursor"] is None
        pending_first = field.get(
            prefix,
            params={
                "assigned_to_me": "false",
                "view": "WAITING",
                "limit": 2,
            },
        )
        assert [row["id"] for row in pending_first.json()["items"]] == (
            expected[:2]
        )
        pending_next = field.get(
            prefix,
            params={
                "assigned_to_me": "false",
                "view": "WAITING",
                "limit": 2,
                "cursor": pending_first.json()["next_cursor"],
            },
        )
        assert [row["id"] for row in pending_next.json()["items"]] == (
            expected[2:]
        )
        assert field.get(prefix, params={"view": "INVALID"}).status_code == 422
        assert field.get(prefix, params={"limit": 101}).status_code == 422
        assert (
            field.get(prefix, params={"cursor": "invalid"}).status_code == 422
        )

        detail = field.get(f"{prefix}/{dispatched_ids[0]}")
        assert detail.status_code == 200, detail.text
        assert detail.json()["project_name"] == project.name
        office = admin.get(f"/api/v1/inspection-tasks/{dispatched_ids[0]}")
        assert office.json()["checklist"]["title"] == "第二查核項目"
        assert "plan_id" not in detail.json()
        assert "assignee_id" not in detail.json()
        assert detail.json()["started_by"] is None
        assert "source_template_name" not in str(detail.json())
        assert (
            world["reader"].get(f"{prefix}/{dispatched_ids[0]}").status_code
            == 404
        )
        assert field.get(f"{prefix}/{uuid4()}").status_code == 404

        completed_cutoff = timestamp - timedelta(days=14)
        completed_ids = [uuid7() for _ in range(4)]
        completed_specs = [
            (
                completed_ids[0],
                timestamp - timedelta(days=1),
                world["field_user"].id,
            ),
            (
                completed_ids[1],
                timestamp - timedelta(days=1),
                world["field_user"].id,
            ),
            (completed_ids[2], completed_cutoff, world["field_user_two"].id),
            (
                completed_ids[3],
                completed_cutoff - timedelta(seconds=1),
                world["field_user"].id,
            ),
        ]
        db_session.add_all(
            [
                make_sheet_task(
                    id=task_id,
                    project_id=project.id,
                    status="COMPLETED",
                    dispatched_at=timestamp,
                    completed_at=completed_at,
                    assignee_id=assignee_id,
                    created_by=world["admin_user"].id,
                    updated_by=world["admin_user"].id,
                    name="示範已完成任務",
                )
                for task_id, completed_at, assignee_id in completed_specs
            ]
        )
        db_session.commit()
        # 已完成不再限制 14 天（SHT-R88），依完成時間新到舊分頁。
        recent = field.get(
            prefix,
            params={"assigned_to_me": "false", "view": "DONE", "limit": 2},
        )
        assert recent.status_code == 200, recent.text
        expected_recent = sorted(
            completed_ids,
            key=lambda task_id: (
                db_session.get(InspectionTask, task_id).completed_at,
                task_id,
            ),
            reverse=True,
        )
        assert [row["id"] for row in recent.json()["items"]] == [
            str(task_id) for task_id in expected_recent[:2]
        ]
        for row in recent.json()["items"]:
            _assert_api_timestamp(row["completed_at"])
        assert recent.json()["header"]["counts"]["DONE"] == 4
        assert recent.json()["next_cursor"]
        second_recent = field.get(
            prefix,
            params={
                "assigned_to_me": "false",
                "view": "DONE",
                "limit": 2,
                "cursor": recent.json()["next_cursor"],
            },
        )
        assert [row["id"] for row in second_recent.json()["items"]] == [
            str(task_id) for task_id in expected_recent[2:]
        ]
        assert second_recent.json()["next_cursor"] is None
        mine_recent = field.get(prefix, params={"view": "DONE"})
        assert mine_recent.json()["header"]["counts"]["DONE"] == 3
        _assert_api_timestamp(mine_recent.json()["items"][0]["completed_at"])
        assert (
            field.get(
                prefix,
                params={
                    "project_id": str(foreign_project.id),
                    "view": "DONE",
                },
            ).status_code
            == 403
        )
        waiting_only = field.get(
            prefix,
            params={"assigned_to_me": "false", "view": "WAITING"},
        )
        assert not set(map(str, completed_ids)) & {
            row["id"] for row in waiting_only.json()["items"]
        }

        started = field.post(
            f"/api/v1/inspection-tasks/{dispatched_ids[0]}:start"
        )
        assert started.status_code == 200, started.text
        progress = field.get(
            prefix,
            params={
                "assigned_to_me": "false",
                "view": "INCOMPLETE",
            },
        )
        assert [row["id"] for row in progress.json()["items"]] == [
            dispatched_ids[0]
        ]
        pending = field.get(prefix, params={"view": "WAITING"})
        assert dispatched_ids[0] not in {
            row["id"] for row in pending.json()["items"]
        }
        cancelled = admin.post(
            f"/api/v1/inspection-tasks/{dispatched_ids[0]}:cancel",
            json={"reason": "migration contract"},
        )
        assert cancelled.status_code == 200, cancelled.text
        after_cancelled = field.get(prefix, params={"assigned_to_me": "false"})
        assert dispatched_ids[0] not in {
            row["id"] for row in after_cancelled.json()["items"]
        }
        restored = admin.post(
            f"/api/v1/inspection-tasks/{dispatched_ids[0]}:restore"
        )
        assert restored.status_code == 200, restored.text
        row = db_session.get(InspectionTask, UUID(dispatched_ids[0]))
        assert row is not None and row.dispatched_at == timestamp

        db_session.add_all(
            [
                make_sheet_task(
                    id=uuid7(),
                    project_id=project.id,
                    status="PENDING",
                    dispatched_at=timestamp,
                    assignee_id=world["field_user_two"].id,
                    created_by=world["admin_user"].id,
                    updated_by=world["admin_user"].id,
                    name="示範任務",
                )
                for _ in range(51)
            ]
        )
        db_session.commit()
        first_default_page = field.get(
            prefix, params={"assigned_to_me": "false"}
        )
        assert len(first_default_page.json()["items"]) == 50
        assert first_default_page.json()["next_cursor"]
    finally:
        reset_clock()


def test_field_task_items_keep_request_order_within_one_millisecond(
    db_session, make_client, monkeypatch
):
    # #475: a task's items share created_at under a frozen clock, so the
    # list summary and the detail fall back to the id tie-break. Pin
    # every id to one millisecond to cover a fast database.
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    field = world["field"]
    item, item_two = world["item"], world["item_two"]
    now_ns = time.time_ns()
    monkeypatch.setattr(
        db_base, "time", SimpleNamespace(time_ns=lambda: now_ns)
    )
    frozen = datetime.now(UTC).replace(microsecond=0)
    set_clock(lambda: frozen)
    try:
        expected = {}
        for order in [(item, item_two), (item_two, item)] * 3:
            sheet = _create_sheet(
                world,
                "示範任務",
                assignee_id=world["field_user"].id,
                checklist_id=order[0].id,
            )
            task_id = sheet["id"]
            # SHT-R01 正式開單是一單一表；這個資料層防禦探針
            # 額外複製第二表快照，驗同毫秒的 created_at/id 排序。
            from app.services.inspection_planning_snapshots import (
                create_task_items,
            )

            task = db_session.get(InspectionTask, UUID(task_id))
            assert task is not None
            create_task_items(
                db_session,
                task=task,
                project_inspection_item_ids=[order[1].id],
                operator_id=world["admin_user"].id,
            )
            db_session.commit()
            dispatched = admin.post(
                f"/api/v1/inspection-tasks/{task_id}:dispatch"
            )
            assert dispatched.status_code == 200, dispatched.text
            expected[task_id] = [row.title for row in order]

        listed = field.get("/api/v1/field/inspection-tasks")
        assert listed.status_code == 200, listed.text
        assert {row["id"] for row in listed.json()["items"]} == set(expected)
        for task_id, titles in expected.items():
            detail = admin.get(f"/api/v1/inspection-tasks/{task_id}")
            assert detail.status_code == 200, detail.text
            # 契約一單一表：單頁取最早建立的那一份（現場單頁不帶檢查表名）。
            assert detail.json()["checklist"]["title"] == titles[0]
    finally:
        reset_clock()


def test_field_task_detail_keeps_numeric_measurement_mapping_and_order(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    field = world["field"]
    project = world["project"]
    first_client_id = uuid4()
    second_client_id = uuid4()
    item_url = (
        f"/api/v1/projects/{project.id}/inspection-items/{world['item'].id}"
    )
    updated = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "量測項次",
                    "instruction": "量測說明",
                    "numeric_standard": {
                        "value": "5",
                        "condition": "=",
                        "unit": "mm",
                        "measurement_field_client_id": str(second_client_id),
                    },
                    "measurement_fields": [
                        {
                            "client_id": str(first_client_id),
                            "name": "第一量測欄位",
                            "field_type": "number",
                            "unit": "mm",
                        },
                        {
                            "client_id": str(second_client_id),
                            "name": "第二量測欄位",
                            "field_type": "number",
                            "unit": None,
                        },
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ],
        },
    )
    assert updated.status_code == 200, updated.text
    updated_point = updated.json()["inspection_points"][0]
    assert updated_point["numeric_standard"]["unit"] == "mm"
    assert updated_point["measurement_fields"][1]["unit"] == "mm"

    listed = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items",
        params={"include": "points"},
    )
    assert listed.status_code == 200, listed.text
    listed_item = next(
        item
        for item in listed.json()["items"]
        if item["id"] == str(world["item"].id)
    )
    persisted_point = listed_item["inspection_points"][0]
    assert persisted_point["measurement_fields"][1]["unit"] == "mm"
    assert persisted_point["numeric_standard"]["unit"] == "mm"

    client_ids = {
        field["id"]: str(uuid4())
        for field in persisted_point["measurement_fields"]
    }
    numeric = persisted_point["numeric_standard"]
    patch_numeric = {
        key: numeric[key]
        for key in (
            "value",
            "condition",
            "unit",
            "tolerance",
            "range_form",
            "lower_bound",
            "upper_bound",
        )
    }
    patch_numeric["measurement_field_client_id"] = client_ids[
        str(numeric["measurement_field_id"])
    ]
    roundtrip_point = {
        key: persisted_point[key]
        for key in ("sequence", "title", "instruction", "text_standard")
    }
    roundtrip_point["numeric_standard"] = patch_numeric
    roundtrip_point["measurement_fields"] = [
        {
            "client_id": client_ids[str(field["id"])],
            "name": field["name"],
            "field_type": field["field_type"],
            "unit": (
                None
                if field["id"] == numeric["measurement_field_id"]
                else field["unit"]
            ),
        }
        for field in persisted_point["measurement_fields"]
    ]
    roundtrip_point["evidence_requirements"] = [
        {"min_count": requirement["min_count"]}
        for requirement in persisted_point["evidence_requirements"]
    ]
    roundtrip = _patch_item_from_open_version(
        admin, item_url, json={"inspection_points": [roundtrip_point]}
    )
    assert roundtrip.status_code == 200, roundtrip.text
    roundtrip_result = roundtrip.json()["inspection_points"][0]
    assert roundtrip_result["measurement_fields"][1]["unit"] == "mm"
    assert roundtrip_result["numeric_standard"]["unit"] == "mm"

    sheet = _create_sheet(world, "量測欄位排序", checklist_id=world["item"].id)
    task_id = sheet["id"]
    task_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(task_id)
        )
    )
    assert task_item is not None
    snapshot = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert snapshot is not None
    point = db_session.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == snapshot.id
        )
    )
    assert point is not None
    fields = db_session.scalars(
        select(TaskSnapshotMeasurementField).where(
            TaskSnapshotMeasurementField.point_id == point.id
        )
    ).all()
    assert {row.name for row in fields} == {
        "第一量測欄位",
        "第二量測欄位",
    }
    for row in fields:
        row.sort_order = 0 if row.name == "第二量測欄位" else 1
    db_session.commit()

    dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    detail = field.get(f"/api/v1/field/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    point_detail = detail.json()["points"][0]
    assert [row["name"] for row in point_detail["measurement_fields"]] == [
        "第二量測欄位",
        "第一量測欄位",
    ]
    assert (
        point_detail["numeric_standard"]["measurement_field_id"]
        == (point_detail["measurement_fields"][0]["field_id"])
    )


def test_project_item_patch_noop_preserves_revision_and_audit(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    item = world["item"]
    path = f"/api/v1/projects/{world['project'].id}/inspection-items/{item.id}"
    revision = item.standard_revision
    change_count = db_session.scalar(
        select(func.count()).select_from(ProjectInspectionItemChange)
    )
    audit_count = db_session.scalar(select(func.count()).select_from(AuditLog))

    response = _patch_item_from_open_version(world["admin"], path, json={})

    assert response.status_code == 200, response.text
    assert response.json()["id"] == str(item.id)
    same_response = _patch_item_from_open_version(
        world["admin"],
        path,
        json={"title": item.title, "instruction": item.instruction},
    )
    assert same_response.status_code == 200, same_response.text
    db_session.refresh(item)
    assert item.standard_revision == revision
    assert (
        db_session.scalar(
            select(func.count()).select_from(ProjectInspectionItemChange)
        )
        == change_count
    )
    assert (
        db_session.scalar(select(func.count()).select_from(AuditLog))
        == audit_count
    )


def test_project_item_patch_preserves_point_and_field_ids(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    item = world["item"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    kept_field_client_id = uuid4()
    removed_field_client_id = uuid4()
    initial = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "量測點",
                    "instruction": "初始量測說明",
                    "numeric_standard": {
                        "value": "10",
                        "condition": "=",
                        "unit": "mm",
                        "measurement_field_client_id": str(
                            kept_field_client_id
                        ),
                    },
                    "measurement_fields": [
                        {
                            "client_id": str(kept_field_client_id),
                            "name": "保留欄位",
                            "field_type": "number",
                            "unit": None,
                        },
                        {
                            "client_id": str(removed_field_client_id),
                            "name": "移除欄位",
                            "field_type": "text",
                            "unit": None,
                        },
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                },
                {
                    "sequence": 2,
                    "title": "移除點",
                    "instruction": "移除的說明",
                    "text_standard": {"text": "舊標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
            ]
        },
    )
    assert initial.status_code == 200, initial.text
    initial_points = initial.json()["inspection_points"]
    first_point = initial_points[0]
    removed_point = initial_points[1]
    kept_field_id = first_point["measurement_fields"][0]["id"]
    removed_field_id = first_point["measurement_fields"][1]["id"]

    new_field_client_id = uuid4()
    updated = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "id": first_point["id"],
                    "sequence": 2,
                    "title": "量測點更新",
                    "instruction": "更新量測說明",
                    "numeric_standard": {
                        "value": "12",
                        "condition": "=",
                        "unit": "cm",
                        "measurement_field_client_id": kept_field_id,
                    },
                    "measurement_fields": [
                        {
                            "id": kept_field_id,
                            "client_id": kept_field_id,
                            "name": "保留欄位更新",
                            "field_type": "number",
                            "unit": None,
                        },
                        {
                            "client_id": str(new_field_client_id),
                            "name": "新增欄位",
                            "field_type": "text",
                            "unit": None,
                        },
                    ],
                    "evidence_requirements": [{"min_count": 2}],
                },
                {
                    "sequence": 1,
                    "title": "新增點",
                    "instruction": "新增的說明",
                    "text_standard": {"text": "新標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
            ]
        },
    )
    assert updated.status_code == 200, updated.text
    points = updated.json()["inspection_points"]
    point_ids = {point["id"] for point in points}
    assert len(points) == 2
    assert first_point["id"] in point_ids
    assert removed_point["id"] not in point_ids
    preserved = next(
        point for point in points if point["id"] == first_point["id"]
    )
    assert preserved["sequence"] == 2
    assert preserved["title"] == "量測點更新"
    fields = preserved["measurement_fields"]
    kept_field = next(
        field for field in fields if field["name"] == "保留欄位更新"
    )
    new_field = next(field for field in fields if field["name"] == "新增欄位")
    assert kept_field["id"] == kept_field_id
    assert removed_field_id not in {field["id"] for field in fields}
    assert new_field["id"] != removed_field_id
    assert new_field["id"] != kept_field_id
    assert preserved["numeric_standard"]["measurement_field_id"] == (
        kept_field_id
    )
    assert len(point_ids) == 2

    legacy = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "舊契約點一",
                    "instruction": "仍接受未提供 client_id 的舊請求",
                    "text_standard": {"text": "舊契約標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
                {
                    "sequence": 2,
                    "title": "舊契約點二",
                    "instruction": "以整組替換維持舊契約",
                    "text_standard": {"text": "舊契約標準二"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
            ]
        },
    )
    assert legacy.status_code == 200, legacy.text
    legacy_ids = {point["id"] for point in legacy.json()["inspection_points"]}
    assert legacy_ids.isdisjoint(point_ids)


def test_project_item_patch_rechecks_structure_and_rejects_foreign_identity(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    item = world["item"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    initial = []
    for sequence in (1, 2):
        initial.append(
            {
                "sequence": sequence,
                "title": f"項次 {sequence}",
                "instruction": "初始說明",
                "text_standard": {"text": "初始標準"},
                "measurement_fields": [
                    {
                        "client_id": str(uuid4()),
                        "name": f"欄位 {sequence}",
                        "field_type": "text",
                        "unit": None,
                    }
                ],
                "evidence_requirements": [{"min_count": 1}],
            }
        )
    created = _patch_item_from_open_version(
        admin, item_url, json={"inspection_points": initial}
    )
    assert created.status_code == 200, created.text
    points = created.json()["inspection_points"]
    foreign_point_response = _patch_item_from_open_version(
        admin,
        f"/api/v1/projects/{project.id}/inspection-items/{world['item_two'].id}",
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "同專案外項目點位",
                    "instruction": "外項目",
                    "text_standard": {"text": "不可修改"},
                    "measurement_fields": [
                        {
                            "client_id": str(uuid4()),
                            "name": "外項目欄位",
                            "field_type": "text",
                            "unit": None,
                        }
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert foreign_point_response.status_code == 200
    same_project_foreign = foreign_point_response.json()["inspection_points"][
        0
    ]

    other_project = Project(
        project_code="PLAN-API-FOREIGN",
        name="其他專案",
        client_name="其他業主",
        site_location="其他工地",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(other_project)
    db_session.flush()
    other_project_item = ProjectInspectionItem(
        project_id=other_project.id,
        sequence=1,
        title="其他專案項目",
        instruction="其他專案說明",
        source_template_name="示範範本",
        applied_at=world["admin_user"].created_at,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(other_project_item)
    db_session.commit()
    other_project_response = _patch_item_from_open_version(
        admin,
        f"/api/v1/projects/{other_project.id}/inspection-items/"
        f"{other_project_item.id}",
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "其他專案點位",
                    "instruction": "其他專案",
                    "text_standard": {"text": "不可修改"},
                    "measurement_fields": [
                        {
                            "client_id": str(uuid4()),
                            "name": "其他專案欄位",
                            "field_type": "text",
                            "unit": None,
                        }
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert other_project_response.status_code == 200
    other_project_foreign = other_project_response.json()["inspection_points"][
        0
    ]

    task = _create_sheet(world, "結構鎖定", checklist_id=item.id)
    dispatched = admin.post(f"/api/v1/inspection-tasks/{task['id']}:dispatch")
    assert dispatched.status_code == 200, dispatched.text

    def point_payload(point, *, title=None, field_type="text", fields=None):
        field = point["measurement_fields"][0]
        return {
            "id": point["id"],
            "sequence": point["sequence"],
            "title": title or point["title"],
            "instruction": "更新說明",
            "text_standard": {"text": "更新標準"},
            "measurement_fields": fields
            if fields is not None
            else [
                {
                    "id": field["id"],
                    "client_id": field["id"],
                    "name": "更新欄位",
                    "field_type": field_type,
                    "unit": None,
                }
            ],
            "evidence_requirements": [{"min_count": 1}],
        }

    updated_points = [
        point_payload(point, title="內容可更正") for point in points
    ]
    original_field_ids = {
        field["id"]
        for point in points
        for field in point["measurement_fields"]
    }
    updated_points[0]["sequence"] = 2
    updated_points[1]["sequence"] = 1
    allowed = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": updated_points,
            "apply_to_open_sheets": False,
            "reinspect": False,
        },
    )
    assert allowed.status_code == 200, allowed.text
    allowed_ids = {
        point["id"]: {field["id"] for field in point["measurement_fields"]}
        for point in allowed.json()["inspection_points"]
    }
    assert set(allowed_ids) == {point["id"] for point in points}
    assert {
        field_id
        for field_ids in allowed_ids.values()
        for field_id in field_ids
    } == original_field_ids
    task_id = task["id"]
    snapshot_before_rejections = _snapshot_state(
        db_session, admin.get(f"/api/v1/inspection-tasks/{task_id}").json()
    )
    snapshot_points_before = db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id
            == db_session.scalar(
                select(TaskRequirementSnapshot.id).where(
                    TaskRequirementSnapshot.task_inspection_item_id
                    == db_session.scalar(
                        select(TaskInspectionItem.id).where(
                            TaskInspectionItem.task_id == UUID(task_id),
                            TaskInspectionItem.project_inspection_item_id
                            == item.id,
                        )
                    ),
                    TaskRequirementSnapshot.is_current.is_(True),
                )
            )
        )
    ).all()
    assert {row.source_point_id for row in snapshot_points_before} == {
        UUID(point_id) for point_id in allowed_ids
    }
    snapshot_field_ids_before = set(
        db_session.scalars(
            select(TaskSnapshotMeasurementField.source_field_id).where(
                TaskSnapshotMeasurementField.point_id.in_(
                    [row.id for row in snapshot_points_before]
                )
            )
        ).all()
    )
    assert snapshot_field_ids_before == {
        UUID(field_id) for field_id in original_field_ids
    }
    assert {
        point_row["title"]
        for point_row in snapshot_before_rejections["points"]
    } == {"項次 1", "項次 2"}

    content_version = allowed.json()["content_version"]
    standard_revision = allowed.json()["standard_revision"]
    task_model = db_session.get(InspectionTask, UUID(task_id))
    assert task_model is not None
    task_row_version = task_model.row_version
    task_item_id = db_session.scalar(
        select(TaskInspectionItem.id).where(
            TaskInspectionItem.task_id == UUID(task_id),
            TaskInspectionItem.project_inspection_item_id == item.id,
        )
    )
    assert task_item_id is not None
    snapshot_row = db_session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).one()
    snapshot_row_id = snapshot_row.id
    snapshot_revision = snapshot_row.revision
    audit_count_before_rejections = db_session.scalar(
        select(func.count(AuditLog.id)).where(
            AuditLog.project_id == project.id
        )
    )

    def assert_invalid_identity(payload, expected_fields):
        preview_body = {"content_version": content_version, **payload}
        patch_body = {
            **preview_body,
            "preview_token": "identity-validation-probe",
            "apply_to_open_sheets": True,
            "reinspect": False,
        }
        preview_response = admin.post(
            item_url + ":preview-change", json=preview_body
        )
        patch_response = admin.patch(item_url, json=patch_body)
        expected = {
            "code": "request.validation_failed",
            "fields": expected_fields,
        }
        for response in (preview_response, patch_response):
            assert response.status_code == 422, response.text
            assert response.json()["error"] == expected, response.text

    point = points[0]
    missing_point_identity = [
        {key: value for key, value in row.items() if key != "id"}
        for row in updated_points
    ]
    assert_invalid_identity(
        {"inspection_points": missing_point_identity},
        [
            {
                "path": "/inspection_points/0/measurement_fields/0/id",
                "code": "field.invalid",
            }
        ],
    )

    same_project_foreign_point = point_payload(point)
    same_project_foreign_point["id"] = same_project_foreign["id"]
    assert_invalid_identity(
        {
            "inspection_points": [
                same_project_foreign_point,
                point_payload(points[1]),
            ]
        },
        [{"path": "/inspection_points/0/id", "code": "field.invalid"}],
    )

    other_project_foreign_point = point_payload(point)
    other_project_foreign_point["id"] = other_project_foreign["id"]
    assert_invalid_identity(
        {
            "inspection_points": [
                other_project_foreign_point,
                point_payload(points[1]),
            ]
        },
        [{"path": "/inspection_points/0/id", "code": "field.invalid"}],
    )

    same_project_foreign_field = point_payload(point)
    same_project_foreign_field["measurement_fields"][0]["id"] = (
        same_project_foreign["measurement_fields"][0]["id"]
    )
    assert_invalid_identity(
        {
            "inspection_points": [
                same_project_foreign_field,
                point_payload(points[1]),
            ]
        },
        [
            {
                "path": "/inspection_points/0/measurement_fields/0/id",
                "code": "field.invalid",
            }
        ],
    )

    other_project_foreign_field = point_payload(point)
    other_project_foreign_field["measurement_fields"][0]["id"] = (
        other_project_foreign["measurement_fields"][0]["id"]
    )
    assert_invalid_identity(
        {
            "inspection_points": [
                other_project_foreign_field,
                point_payload(points[1]),
            ]
        },
        [
            {
                "path": "/inspection_points/0/measurement_fields/0/id",
                "code": "field.invalid",
            }
        ],
    )

    duplicate_point = point_payload(points[1])
    duplicate_point["id"] = point["id"]
    assert_invalid_identity(
        {"inspection_points": [point_payload(point), duplicate_point]},
        [{"path": "/inspection_points/1/id", "code": "field.invalid"}],
    )

    duplicate_server_field_point = point_payload(point)
    duplicate_server_field = dict(
        duplicate_server_field_point["measurement_fields"][0]
    )
    duplicate_server_field["client_id"] = str(uuid4())
    duplicate_server_field_point["measurement_fields"].append(
        duplicate_server_field
    )
    assert_invalid_identity(
        {
            "inspection_points": [
                duplicate_server_field_point,
                point_payload(points[1]),
            ]
        },
        [
            {
                "path": "/inspection_points/0/measurement_fields/1/id",
                "code": "field.invalid",
            }
        ],
    )

    duplicate_client_field_point = point_payload(point)
    duplicate_client_field = dict(
        duplicate_client_field_point["measurement_fields"][0]
    )
    duplicate_client_field.pop("id")
    duplicate_client_field_point["measurement_fields"].append(
        duplicate_client_field
    )
    assert_invalid_identity(
        {
            "inspection_points": [
                duplicate_client_field_point,
                point_payload(points[1]),
            ]
        },
        [
            {
                "path": "/inspection_points/0/measurement_fields/0/client_id",
                "code": "template.client_id_duplicate",
            },
            {
                "path": "/inspection_points/0/measurement_fields/1/client_id",
                "code": "template.client_id_duplicate",
            },
        ],
    )

    point_client_alias = point_payload(point)
    point_client_alias["client_id"] = point["id"]
    assert_invalid_identity(
        {"inspection_points": [point_client_alias]},
        [{"path": "/inspection_points/0", "code": "field.invalid"}],
    )

    numeric_field_alias = point_payload(point, field_type="number")
    numeric_field_alias["text_standard"] = None
    numeric_field_alias["numeric_standard"] = {
        "value": "12",
        "condition": "=",
        "unit": "mm",
        "measurement_field_id": point["measurement_fields"][0]["id"],
        "measurement_field_client_id": point["measurement_fields"][0]["id"],
    }
    assert_invalid_identity(
        {"inspection_points": [numeric_field_alias]},
        [
            {
                "path": "/inspection_points/0/numeric_standard",
                "code": "field.invalid",
            }
        ],
    )

    assert_invalid_identity(
        {"inspection_points": []},
        [{"path": "/inspection_points", "code": "field.too_short"}],
    )

    db_session.expire_all()
    stored_point_ids = set(
        db_session.scalars(
            select(ProjectInspectionPoint.id).where(
                ProjectInspectionPoint.project_inspection_item_id == item.id
            )
        ).all()
    )
    assert stored_point_ids == {UUID(point_id) for point_id in allowed_ids}
    for point_id, field_ids in allowed_ids.items():
        stored_field_ids = set(
            db_session.scalars(
                select(ProjectMeasurementField.id).where(
                    ProjectMeasurementField.inspection_point_id
                    == UUID(point_id)
                )
            ).all()
        )
        assert stored_field_ids == {UUID(field_id) for field_id in field_ids}
    listed_after_rejections = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items",
        params={"include": "points"},
    )
    assert listed_after_rejections.status_code == 200
    current_item = next(
        row
        for row in listed_after_rejections.json()["items"]
        if row["id"] == str(item.id)
    )
    assert current_item["content_version"] == content_version
    assert current_item["standard_revision"] == standard_revision
    task_after_rejections = db_session.get(InspectionTask, UUID(task_id))
    assert task_after_rejections is not None
    assert task_after_rejections.row_version == task_row_version
    current_snapshot = db_session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item_id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).one()
    assert current_snapshot.id == snapshot_row_id
    assert current_snapshot.revision == snapshot_revision
    snapshot_after_rejections = _snapshot_state(
        db_session, admin.get(f"/api/v1/inspection-tasks/{task_id}").json()
    )
    assert snapshot_after_rejections == snapshot_before_rejections
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.project_id == project.id
            )
        )
        == audit_count_before_rejections
    )

    photo_requirement_changes = [
        {**row, "evidence_requirements": [{"min_count": 2}]}
        for row in updated_points
    ]
    photo_change = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": photo_requirement_changes,
            "apply_to_open_sheets": True,
            "reinspect": False,
        },
    )
    assert photo_change.status_code == 200, photo_change.text
    current_snapshot = _snapshot_state(
        db_session, admin.get(f"/api/v1/inspection-tasks/{task_id}").json()
    )
    assert {
        point_row["min_photos"] for point_row in current_snapshot["points"]
    } == {2}
    assert current_snapshot != snapshot_after_rejections


def test_reinspect_point_deletion_refreshes_only_the_changed_task_snapshot(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]

    def patch_item(item, points, *, reinspect=None):
        payload = {"inspection_points": points}
        if reinspect is not None:
            payload["apply_to_open_sheets"] = True
            payload["reinspect"] = reinspect
        return _patch_item_from_open_version(
            admin,
            f"/api/v1/projects/{project.id}/inspection-items/{item.id}",
            json=payload,
        )

    def point(sequence, title):
        return {
            "sequence": sequence,
            "title": title,
            "instruction": f"{title} 說明",
            "text_standard": {"text": f"{title} 標準"},
            "measurement_fields": [],
            "evidence_requirements": [{"min_count": 1}],
        }

    created = patch_item(
        world["item"], [point(1, "保留點"), point(2, "刪除點")]
    )
    assert created.status_code == 200, created.text
    source_points = created.json()["inspection_points"]
    kept_point_id = UUID(source_points[0]["id"])
    sheet = _create_sheet(world, "刪除點位重查")
    unchanged_sheet = _create_sheet(
        world, "未變更檢查表", checklist_id=world["item_two"].id
    )
    task_id = UUID(sheet["id"])
    dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
    assert dispatched.status_code == 200, dispatched.text

    changed_task_item = db_session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task_id)
    )
    assert changed_task_item is not None
    unchanged_task_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(unchanged_sheet["id"])
        )
    )
    assert unchanged_task_item is not None
    unchanged_snapshot_before = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == unchanged_task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert unchanged_snapshot_before is not None

    patched = patch_item(
        world["item"],
        [
            {
                "id": str(kept_point_id),
                "sequence": 1,
                "title": "保留點更新",
                "instruction": "更新說明",
                "text_standard": {"text": "更新標準"},
                "measurement_fields": [],
                "evidence_requirements": [{"min_count": 1}],
            }
        ],
        reinspect=True,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["title"] == "表面檢查"
    assert isinstance(patched.json()["content_version"], str)

    task_readback = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert task_readback.status_code == 200, task_readback.text
    task_payload = task_readback.json()
    _assert_api_timestamp(task_payload["created_at"])
    assert "updated_at" not in task_payload
    task_row = db_session.get(InspectionTask, task_id)
    assert task_row.updated_at >= task_row.created_at
    assert len(task_payload["points"]) == 1

    db_session.expire_all()
    changed_snapshots = db_session.scalars(
        select(TaskRequirementSnapshot)
        .where(
            TaskRequirementSnapshot.task_inspection_item_id
            == changed_task_item.id
        )
        .order_by(TaskRequirementSnapshot.revision)
    ).all()
    assert len(changed_snapshots) == 2
    assert changed_snapshots[0].is_current is False
    assert changed_snapshots[0].superseded_at is not None
    assert changed_snapshots[0].superseded_at.utcoffset() == timedelta(0)
    assert changed_snapshots[1].superseded_at is None
    assert changed_snapshots[0].superseded_reason == "STANDARD_CHANGED"
    assert changed_snapshots[1].is_current is True
    old_snapshot_points = db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == changed_snapshots[0].id
        )
    ).all()
    assert {row.source_point_id for row in old_snapshot_points} == {
        kept_point_id,
        UUID(source_points[1]["id"]),
    }
    current_snapshot_points = db_session.scalars(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == changed_snapshots[1].id
        )
    ).all()
    assert {row.source_point_id for row in current_snapshot_points} == {
        kept_point_id
    }
    unchanged_snapshot_after = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == unchanged_task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert unchanged_snapshot_after is not None
    assert unchanged_snapshot_after.id == unchanged_snapshot_before.id
    assert (
        unchanged_snapshot_after.revision == unchanged_snapshot_before.revision
    )


def test_project_item_change_requires_choice_and_returns_task_actions(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin"]
    item_url = (
        f"/api/v1/projects/{project.id}/inspection-items/{world['item'].id}"
    )
    seeded = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "id": str(
                        db_session.scalar(
                            select(ProjectInspectionPoint.id).where(
                                ProjectInspectionPoint.project_inspection_item_id
                                == world["item"].id
                            )
                        )
                    ),
                    "sequence": 1,
                    "title": "檢查點",
                    "instruction": "確認項目狀況",
                    "text_standard": {"text": "初始標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert seeded.status_code == 200, seeded.text
    task = _create_sheet(world, "示範任務")
    task_path = f"/api/v1/inspection-tasks/{task['id']}"
    assert admin.post(f"{task_path}:dispatch").status_code == 200
    assert admin.post(f"{task_path}:start").status_code == 200
    _answer_task_na(db_session, task["id"], admin)
    listed = admin.get(
        f"/api/v1/projects/{project.id}/inspection-items",
        params={"include": "points"},
    )
    assert listed.status_code == 200, listed.text
    current_item = next(
        row
        for row in listed.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    source_point = current_item["inspection_points"][0]
    changed_point = {
        "id": source_point["id"],
        "sequence": source_point["sequence"],
        "title": source_point["title"],
        "instruction": source_point["instruction"],
        "text_standard": {"text": "變更後標準"},
        "numeric_standard": None,
        "measurement_fields": [],
        "evidence_requirements": [
            {"min_count": row["min_count"]}
            for row in source_point["evidence_requirements"]
        ],
    }
    proposal = {"inspection_points": [changed_point]}

    missing_choice = _patch_item_from_open_version(
        admin,
        item_url,
        json={**proposal, "apply_to_open_sheets": True},
    )
    assert missing_choice.status_code == 409
    assert missing_choice.json() == {
        "error": {
            "code": "project_inspection_item.reinspection_choice_required"
        }
    }
    updated = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            **proposal,
            "apply_to_open_sheets": True,
            "reinspect": True,
        },
    )
    assert updated.status_code == 200, updated.text
    assert isinstance(updated.json()["content_version"], str)
    db_session.expire_all()
    task_model = db_session.get(InspectionTask, UUID(task["id"]))
    assert task_model is not None
    assert task_model.status == "IN_PROGRESS"
    task_readback = admin.get(task_path)
    assert task_readback.status_code == 200, task_readback.text
    assert task_readback.json()["points"][0]["text_standard"] == {
        "text": "變更後標準"
    }


def test_draft_task_allows_project_item_structure_update_in_place(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    item = world["item"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    initial = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "保留項次",
                    "instruction": "原說明",
                    "text_standard": {"text": "原標準"},
                    "measurement_fields": [
                        {
                            "client_id": str(uuid4()),
                            "name": "保留欄位",
                            "field_type": "text",
                            "unit": None,
                        },
                        {
                            "client_id": str(uuid4()),
                            "name": "移除欄位",
                            "field_type": "text",
                            "unit": None,
                        },
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                },
                {
                    "sequence": 2,
                    "title": "移除項次",
                    "instruction": "原說明",
                    "text_standard": {"text": "原標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
            ]
        },
    )
    assert initial.status_code == 200, initial.text
    original_points = initial.json()["inspection_points"]
    retained = original_points[0]
    retained_field = retained["measurement_fields"][0]
    task = _create_sheet(world, "草稿結構更新", checklist_id=item.id)
    task_id = task["id"]

    updated = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "reinspect": True,
            "apply_to_open_sheets": True,
            "inspection_points": [
                {
                    "id": retained["id"],
                    "sequence": 1,
                    "title": "保留項次更新",
                    "instruction": "新說明",
                    "text_standard": {"text": "新標準"},
                    "measurement_fields": [
                        {
                            "id": retained_field["id"],
                            "client_id": retained_field["id"],
                            "name": "保留欄位更新",
                            "field_type": "text",
                            "unit": None,
                        },
                        {
                            "client_id": str(uuid4()),
                            "name": "新增欄位",
                            "field_type": "number",
                            "unit": "mm",
                        },
                    ],
                    "evidence_requirements": [{"min_count": 2}],
                },
                {
                    "sequence": 2,
                    "title": "新增項次",
                    "instruction": "新說明",
                    "text_standard": {"text": "新標準"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                },
            ],
        },
    )
    assert updated.status_code == 200, updated.text
    updated_points = updated.json()["inspection_points"]
    assert len(updated_points) == 2
    assert updated_points[0]["id"] == retained["id"]
    assert updated_points[0]["title"] == "保留項次更新"
    assert [
        field["name"] for field in updated_points[0]["measurement_fields"]
    ] == [
        "保留欄位更新",
        "新增欄位",
    ]
    assert updated_points[1]["title"] == "新增項次"
    assert updated_points[1]["id"] != original_points[1]["id"]
    assert isinstance(updated.json()["content_version"], str)
    current_task = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert current_task.status_code == 200
    assert current_task.json()["status"] == "DRAFT"
    snapshot = _snapshot_state(db_session, current_task.json())
    assert [point["title"] for point in snapshot["points"]] == [
        "保留項次更新",
        "新增項次",
    ]
    assert snapshot["points"][0]["text_standard"]["text"] == "新標準"


def test_dispatched_project_item_applies_structure_change_to_open_sheet(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    item = world["item"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    field_client_id = uuid4()
    second_field_client_id = uuid4()
    created = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "厚度",
                    "instruction": "測量厚度",
                    "text_standard": None,
                    "numeric_standard": {
                        "value": "10",
                        "condition": "=",
                        "unit": "mm",
                        "measurement_field_client_id": str(field_client_id),
                    },
                    "measurement_fields": [
                        {
                            "client_id": str(field_client_id),
                            "name": "厚度",
                            "field_type": "number",
                            "unit": None,
                        },
                        {
                            "client_id": str(second_field_client_id),
                            "name": "寬度",
                            "field_type": "number",
                            "unit": "mm",
                        },
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert created.status_code == 200, created.text
    point = created.json()["inspection_points"][0]
    fields = point["measurement_fields"]
    task = _create_sheet(world, "已派出結構鎖定", checklist_id=item.id)
    dispatched = admin.post(f"/api/v1/inspection-tasks/{task['id']}:dispatch")
    assert dispatched.status_code == 200, dispatched.text

    new_field_client_id = str(uuid4())
    point_body = {
        "id": point["id"],
        "sequence": point["sequence"],
        "title": point["title"],
        "instruction": point["instruction"],
        "text_standard": point["text_standard"],
        "numeric_standard": {
            "value": point["numeric_standard"]["value"],
            "condition": point["numeric_standard"]["condition"],
            "unit": point["numeric_standard"]["unit"],
            "measurement_field_client_id": fields[0]["id"],
        },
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
            for field in fields
        ]
        + [
            {
                "client_id": new_field_client_id,
                "name": "新增查核欄位",
                "field_type": "text",
                "unit": None,
            }
        ],
        "evidence_requirements": [
            {"min_count": row["min_count"]}
            for row in point["evidence_requirements"]
        ],
    }
    response = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [point_body],
            "apply_to_open_sheets": True,
            "reinspect": False,
        },
    )
    assert response.status_code == 200, response.text
    updated_point = response.json()["inspection_points"][0]
    assert len(updated_point["measurement_fields"]) == 3
    task_detail = admin.get(f"/api/v1/inspection-tasks/{task['id']}")
    assert task_detail.status_code == 200, task_detail.text
    current_fields = task_detail.json()["points"][0]["measurement_fields"]
    assert len(current_fields) == 3
    new_field = next(
        field
        for field in updated_point["measurement_fields"]
        if field["name"] == "新增查核欄位"
    )
    old_field_ids = {field["id"] for field in fields}
    response_field_ids = {
        field["id"] for field in updated_point["measurement_fields"]
    }
    snapshot_field_ids = {field["field_id"] for field in current_fields}
    assert old_field_ids <= response_field_ids
    assert len(response_field_ids) == 3
    assert new_field["id"] != new_field_client_id
    assert snapshot_field_ids == response_field_ids
    assert new_field["name"] == "新增查核欄位"


def test_project_item_invalid_structure_precedes_missing_reinspect_choice(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    _create_sheet(world, "結構錯誤優先序")

    item_url = (
        f"/api/v1/projects/{world['project'].id}"
        f"/inspection-items/{world['item'].id}"
    )
    # 驗證結構錯誤先回 fields，避免缺少 reinspect 遮蔽可修正原因。
    invalid = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [_item_point([])],
            "preview_token": "opaque-invalid-proposal",
        },
    )

    assert invalid.status_code == 422, invalid.text
    error = invalid.json()["error"]
    assert error["code"] == "request.validation_failed"
    assert error["fields"] == [
        {
            "path": "/inspection_points/0/evidence_requirements",
            "code": "field.too_short",
        }
    ]


def _create_sheet(
    world,
    name,
    *,
    mode="DRAFT",
    assignee_id=None,
    zone_id=None,
    checklist_id=None,
):
    """透過正式批次入口建立一張查驗單，供任務 API 測試重用。"""
    body: dict[str, Any] = {
        "name": name,
        "inspection_type": "TEST",
        "system": {"name": "DEMO"},
        "checklist_id": str(checklist_id or world["item"].id),
        "locations": [{"zone_id": str(zone_id) if zone_id else None}],
    }
    # 派出一定要有指派人；沒指定時用預設的查核人員（只有外專案沒有）。
    if assignee_id is None and "field_user" in world:
        assignee_id = world["field_user"].id
    if assignee_id is not None:
        body["assignee_id"] = str(assignee_id)
    response = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch",
        json={"mode": mode, "rows": [body]},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 201, response.text
    return response.json()["items"][0]["sheet"]


def _dispatched_field_task(world, plan_name, assignee_id=None):
    admin = world["admin"]
    body: dict[str, Any] = {
        "name": "示範任務",
        "inspection_type": "TEST",
        "system": {"name": "DEMO"},
        "checklist_id": str(world["item"].id),
        "locations": [{"zone_id": None}],
    }
    if assignee_id is not None:
        body["assignee_id"] = str(assignee_id)
    created = admin.post(
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch",
        json={"mode": "DRAFT", "rows": [body]},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    task_id = created.json()["items"][0]["sheet"]["id"]
    # 派出一定要有指派人（SHT 規格）；沒指定時帶預設的查核人員。
    dispatched = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:dispatch",
        json={"assignee_id": str(world["field_user"].id)}
        if assignee_id is None
        else None,
    )
    assert dispatched.status_code == 200, dispatched.text
    return None, task_id


def test_field_task_detail_shows_starter_name_and_cancel_reason_only(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    starter = world["field_user"]
    other = world["field_user_two"]
    starter.name_zh = "示範查核員甲"
    other.name_zh = "示範查核員乙"
    db_session.commit()
    _, task_id = _dispatched_field_task(world, "開始者顯示", other.id)
    url = f"/api/v1/field/inspection-tasks/{task_id}"

    before = world["field"].get(url).json()
    assert before["started_by"] is None
    assert before["cancelled"] is None
    assert before["suggested_assignee"] == {
        "name_zh": "示範查核員乙",
        "is_active": True,
        "is_me": False,
    }
    assert world["field_two"].get(url).json()["suggested_assignee"] == {
        "name_zh": "示範查核員乙",
        "is_active": True,
        "is_me": True,
    }

    started = world["field"].post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert started.status_code == 200, started.text
    mine = world["field"].get(url)
    assert mine.json()["started_by"] == {
        "name_zh": "示範查核員甲",
        "is_me": True,
    }
    theirs = world["field_two"].get(url)
    assert theirs.json()["started_by"] == {
        "name_zh": "示範查核員甲",
        "is_me": False,
    }
    # Names only: no account name, e-mail or user id leaks through.
    # 契約的 assignee 帶 id；開始者只能是姓名與是否本人。
    for leaked in (starter.username, str(starter.id)):
        assert leaked not in mine.text
        assert leaked not in theirs.text
    assert starter.email is None or starter.email not in mine.text

    cancelled = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "施工順序調整"},
    )
    assert cancelled.status_code == 200, cancelled.text
    after = world["field"].get(url).json()
    assert after["status"] == "CANCELLED"
    assert after["cancelled"]["reason"] == "施工順序調整"
    restored = admin.post(f"/api/v1/inspection-tasks/{task_id}:restore")
    assert restored.status_code == 200, restored.text
    assert world["field"].get(url).json()["cancelled"] is None


def test_field_task_detail_hides_starter_and_reason_for_drafts_and_readers(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    draft = _create_sheet(world, "草稿不洩漏")
    draft_url = f"/api/v1/field/inspection-tasks/{draft['id']}"
    assert world["field"].get(draft_url).status_code == 404
    _, task_id = _dispatched_field_task(world, "唯讀不可見")
    cancelled = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "內部原因"},
    )
    assert cancelled.status_code == 200, cancelled.text
    url = f"/api/v1/field/inspection-tasks/{task_id}"
    for client in (world["reader"], world["plain"], world["outsider"]):
        denied = client.get(url)
        assert denied.status_code == 404
        assert "內部原因" not in denied.text
    assert make_client().get(url).status_code == 401


def test_task_name_is_returned_by_every_task_read_surface(
    db_session, make_client
):
    """IP-R17：Task 詳情、Plan 詳情、Plan 任務清單與 Field 讀取都帶名稱。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    _, task_id = _dispatched_field_task(world, "名稱讀取面")

    detail = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["name"] == "示範任務"
    field_detail = world["field"].get(
        f"/api/v1/field/inspection-tasks/{task_id}"
    )
    assert field_detail.status_code == 200, field_detail.text
    assert field_detail.json()["name"] == "示範任務"
    field_list = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={"assigned_to_me": "false"},
    )
    assert field_list.status_code == 200, field_list.text
    assert [
        row["name"]
        for row in field_list.json()["items"]
        if row["id"] == task_id
    ] == ["示範任務"]


def test_field_access_revocation_blocks_reads_and_start_without_mutation(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    _, task_id = _dispatched_field_task(
        world, "收回查核角色", world["field_user"].id
    )
    # 固定角色模型：收回就是失去該專案的角色。
    set_member_role(
        db_session,
        project_id=world["project"].id,
        user_id=world["field_user"].id,
        role=None,
    )
    db_session.commit()

    list_response = world["field"].get(
        "/api/v1/field/inspection-tasks",
        params={"assigned_to_me": "false"},
    )
    detail_response = world["field"].get(
        f"/api/v1/field/inspection-tasks/{task_id}"
    )
    start_response = world["field"].post(
        f"/api/v1/inspection-tasks/{task_id}:start"
    )

    assert list_response.status_code == 403
    assert detail_response.status_code == 404
    assert start_response.status_code == 403
    db_session.expire_all()
    task = db_session.get(InspectionTask, UUID(task_id))
    assert task is not None
    assert task.status == "PENDING"
    assert task.started_at is None
    assert task.started_by is None

    outsider_detail = world["outsider"].get(
        f"/api/v1/field/inspection-tasks/{task_id}"
    )
    outsider_start = world["outsider"].post(
        f"/api/v1/inspection-tasks/{task_id}:start"
    )
    assert outsider_detail.status_code == 404
    assert outsider_start.status_code == 404


def test_field_start_rejections_map_to_distinct_error_codes(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    field = world["field"]

    def start(client, task_id):
        return client.post(f"/api/v1/inspection-tasks/{task_id}:start")

    _, cancelled_id = _dispatched_field_task(world, "取消後開始")
    assert (
        admin.post(
            f"/api/v1/inspection-tasks/{cancelled_id}:cancel",
            json={"reason": "改日重派"},
        ).status_code
        == 200
    )
    rejected = start(field, cancelled_id)
    assert rejected.status_code == 409
    assert rejected.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )

    _, started_id = _dispatched_field_task(world, "他人已開始")
    assert start(world["field_two"], started_id).status_code == 200
    again = start(field, started_id)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )

    _, readable_id = _dispatched_field_task(world, "權限不足")
    forbidden = start(world["reader"], readable_id)
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["code"] == "permission.denied"

    archived_id = _create_sheet(
        world, "封存後開始", assignee_id=world["field_user"].id
    )["id"]
    dispatched = admin.post(f"/api/v1/inspection-tasks/{archived_id}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    world["project"].lifecycle_state = "ARCHIVED"
    db_session.commit()
    archived = start(field, archived_id)
    assert archived.status_code == 409
    assert archived.json()["error"]["code"] == "project.archived"
    assert start(field, uuid4()).status_code == 404
    assert start(make_client(), readable_id).status_code == 401


def test_task_lifecycle_completion_archiving_and_assignment_are_api_gated(
    db_session, make_client
):
    """驗證 IP-AC06～IP-AC09 的真 API 任務生命週期。"""
    world = _planning_world(db_session, make_client)
    project = world["project"]
    admin = world["admin"]
    item_url = (
        f"/api/v1/projects/{project.id}/inspection-items/{world['item'].id}"
    )
    task = _create_sheet(world, "示範任務", assignee_id=world["field_user"].id)
    task_id = task["id"]
    assert (
        admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch").status_code
        == 200
    )
    # IP-R05：建議指派人不排他，實際操作者必須記在 Task 欄位。
    field_two = world["field_two"]
    started = field_two.post(f"/api/v1/inspection-tasks/{task_id}:start")
    assert started.status_code == 200, started.text
    assert started.json()["started_by_user"]["id"] == str(
        world["field_user_two"].id
    )
    _answer_task_na(db_session, task_id, field_two)
    completed = field_two.post(f"/api/v1/inspection-tasks/{task_id}:complete")
    assert completed.status_code == 200, completed.text
    done_row = db_session.get(InspectionTask, UUID(task_id))
    db_session.refresh(done_row)
    assert done_row.completed_by == world["field_user_two"].id
    assert completed.json()["assignee"]["id"] == str(world["field_user"].id)
    assert completed.json()["status"] == "COMPLETED"
    assert completed.json()["deficiency"] == {"total": 0, "open": 0}
    completed_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == UUID(task_id)
        )
    )
    assert completed_item is not None
    completed_snapshot = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == completed_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert completed_snapshot is not None
    completed_snapshot_identity = (
        completed_snapshot.id,
        completed_snapshot.revision,
    )
    completed_cancel = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "DEMO 完成單作廢"},
    )
    # SHT-R43：完成單也可作廢；恢復回完成，不重寫完成快照。
    assert completed_cancel.status_code == 200, completed_cancel.text
    assert completed_cancel.json()["status"] == "CANCELLED"
    assert completed_cancel.json()["cancelled"]["from_status"] == "COMPLETED"
    completed_restore = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:restore"
    )
    assert completed_restore.status_code == 200, completed_restore.text
    assert completed_restore.json()["status"] == "COMPLETED"

    reopened = _patch_item_from_open_version(
        admin, item_url, json={"title": "標準變更", "reinspect": True}
    )
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["title"] == "標準變更"
    assert isinstance(reopened.json()["content_version"], str)
    corrected = _patch_item_from_open_version(
        admin, item_url, json={"instruction": "只修正文案", "reinspect": False}
    )
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["instruction"] == "只修正文案"
    db_session.expire_all()
    db_session.refresh(completed_item)
    db_session.refresh(completed_snapshot)
    assert completed_item.needs_reinspection is False
    assert (completed_snapshot.id, completed_snapshot.revision) == (
        completed_snapshot_identity
    )

    cancel_task = _create_sheet(
        world,
        "取消流程",
        checklist_id=world["item_two"].id,
        assignee_id=world["field_user"].id,
    )
    cancel_task_id = cancel_task["id"]
    assert (
        admin.post(
            f"/api/v1/inspection-tasks/{cancel_task_id}:dispatch"
        ).status_code
        == 200
    )
    assert (
        field_two.post(
            f"/api/v1/inspection-tasks/{cancel_task_id}:start"
        ).status_code
        == 200
    )
    cancelled = admin.post(
        f"/api/v1/inspection-tasks/{cancel_task_id}:cancel",
        json={"reason": "工作區調整"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["cancelled"]["from_status"] == "IN_PROGRESS"
    locked_location = _patch_item_from_open_version(
        admin,
        f"/api/v1/inspection-tasks/{cancel_task_id}",
        json={"zone_id": None, "location_text": "取消後不可改"},
    )
    assert locked_location.status_code == 409
    assert locked_location.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )
    restored = admin.post(f"/api/v1/inspection-tasks/{cancel_task_id}:restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "IN_PROGRESS"

    draft = _create_sheet(world, "示範任務", checklist_id=world["item_two"].id)
    delete_draft = admin.delete(f"/api/v1/inspection-tasks/{draft['id']}")
    assert delete_draft.status_code == 204
    guarded = _create_sheet(world, "封存專案下不可派送")
    project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    blocked_dispatch = admin.post(
        f"/api/v1/inspection-tasks/{guarded['id']}:dispatch"
    )
    assert blocked_dispatch.status_code == 409, blocked_dispatch.text
    assert blocked_dispatch.json()["error"]["code"] == "project.archived"
    guarded_task = db_session.get(InspectionTask, UUID(guarded["id"]))
    assert guarded_task is not None and guarded_task.status == "DRAFT"
    project.lifecycle_state = "ACTIVE"
    db_session.commit()
    restored_dispatch = admin.post(
        f"/api/v1/inspection-tasks/{guarded['id']}:dispatch"
    )
    assert restored_dispatch.status_code == 200, restored_dispatch.text
    assert restored_dispatch.json()["status"] == "PENDING"
    missing_reason = admin.post(
        f"/api/v1/inspection-tasks/{cancel_task_id}:cancel", json={}
    )
    assert missing_reason.status_code == 422
    assert missing_reason.json()["error"] == {
        "code": "request.validation_failed",
        "fields": [{"path": "/reason", "code": "field.required"}],
    }


def test_sheet_task_and_zone_api_boundary(db_session, make_client):
    """T6 移除計畫後，以正式 API 保留位置、單與狀態流程斷言。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_path = f"/api/v1/projects/{world['project'].id}"
    zone = admin.post(f"{project_path}/zones", json={"name": "DEMO zone"})
    assert zone.status_code == 201, zone.text
    zone_id = zone.json()["id"]
    renamed = _patch_item_from_open_version(
        admin, f"{project_path}/zones/{zone_id}", json={"name": "DEMO renamed"}
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "DEMO renamed"
    opened = admin.post(
        f"{project_path}/inspection-tasks:create-batch",
        headers={"Idempotency-Key": str(uuid4())},
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "DEMO sheet",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(world["item"].id),
                    "locations": [{"zone_id": zone_id}],
                    "assignee_id": str(world["field_user"].id),
                }
            ],
        },
    )
    assert opened.status_code == 201, opened.text
    task_id = opened.json()["items"][0]["sheet"]["id"]
    task_path = f"/api/v1/inspection-tasks/{task_id}"
    dispatched = admin.post(f"{task_path}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    assert dispatched.json()["status"] == "PENDING"
    started = world["field"].post(f"{task_path}:start")
    assert started.status_code == 200, started.text
    assert started.json()["status"] == "IN_PROGRESS"
    detail = admin.get(task_path)
    assert detail.status_code == 200, detail.text
    assert detail.json()["checklist"]["id"] == str(world["item"].id)
    assert not any(row["needs_refill"] for row in detail.json()["points"])
    assert "plan" not in detail.json() and "plan_id" not in detail.json()
    cancelled = admin.post(
        f"{task_path}:cancel", json={"reason": "DEMO cancellation"}
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED"
    restored = admin.post(f"{task_path}:restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "IN_PROGRESS"
    used_zone = admin.delete(f"{project_path}/zones/{zone_id}")
    assert used_zone.status_code == 409, used_zone.text
    assert admin.get(f"{project_path}/inspection-plans").status_code == 404
    assert (
        admin.put(f"{task_path}/items", json={"item_ids": []}).status_code
        == 404
    )


def test_project_item_api_refreshes_snapshot_and_respects_archived_project(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    item_url = (
        f"/api/v1/projects/{project.id}/inspection-items/{world['item'].id}"
    )
    initial = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "表面",
                    "instruction": "檢視表面",
                    "text_standard": {"text": "無裂縫"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ]
        },
    )
    assert initial.status_code == 200, initial.text
    point_id = initial.json()["inspection_points"][0]["id"]
    task = _create_sheet(world, "快照查驗單")
    task_id = task["id"]
    world["item"].title = "來源資料更新"
    db_session.commit()
    unchanged_snapshot = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert unchanged_snapshot.status_code == 200
    assert unchanged_snapshot.json()["checklist"]["title"] == "表面檢查"
    corrected = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "title": "文字更正",
            "apply_to_open_sheets": True,
            "reinspect": False,
            "inspection_points": [
                {
                    "id": point_id,
                    "sequence": 1,
                    "title": "表面",
                    "instruction": "檢視表面",
                    "text_standard": {"text": "無裂縫"},
                    "measurement_fields": [],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ],
        },
    )
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["title"] == "文字更正"
    assert isinstance(corrected.json()["content_version"], str)
    refreshed = admin.get(f"/api/v1/inspection-tasks/{task_id}").json()
    assert refreshed["checklist"]["title"] == "文字更正"
    assert refreshed["points"][0]["text_standard"] == {"text": "無裂縫"}

    project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    rejected = _patch_item_from_open_version(
        admin, item_url, json={"title": "封存中修改", "reinspect": False}
    )
    assert rejected.status_code == 409
    assert rejected.json()["error"]["code"] == "project.archived"
    project.lifecycle_state = "ACTIVE"
    db_session.commit()
    resumed = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "title": "解除封存後修改",
            "apply_to_open_sheets": True,
            "reinspect": False,
        },
    )
    assert resumed.status_code == 200, resumed.text


def test_planning_denies_each_endpoint_before_body_validation(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    plain = world["plain"]
    project_id = world["project"].id
    zone = admin.post(
        f"/api/v1/projects/{project_id}/zones", json={"name": "權限區"}
    ).json()
    task = _create_sheet(world, "示範任務", zone_id=zone["id"])
    task_id = task["id"]
    base = f"/api/v1/projects/{project_id}"
    task_path = f"/api/v1/inspection-tasks/{task_id}"
    cases = [
        ("GET", f"{base}/zones", None),
        ("POST", f"{base}/zones", {}),
        ("PATCH", f"{base}/zones/{zone['id']}", {}),
        ("DELETE", f"{base}/zones/{zone['id']}", None),
        ("GET", f"{base}/inspection-tasks", None),
        (
            "GET",
            f"{base}/inspection-items/{world['item'].id}/tasks",
            None,
        ),
        ("GET", f"{base}/inspection-task-assignees", None),
        ("POST", f"{task_path}:dispatch", None),
        ("POST", f"{task_path}:assign", {}),
        ("POST", f"{task_path}:start", None),
        ("POST", f"{task_path}:complete", None),
        ("DELETE", task_path, None),
        ("POST", f"{task_path}:cancel", {}),
        ("POST", f"{task_path}:restore", None),
        ("PATCH", task_path, {}),
        ("GET", task_path, None),
        (
            "PATCH",
            f"{base}/inspection-items/{world['item'].id}",
            {},
        ),
    ]
    for method, url, body in cases:
        response = plain.request(method, url, json=body)
        if url.startswith(task_path):
            missing = plain.request(
                method, url.replace(task_id, str(uuid4())), json=body
            )
            assert response.status_code == missing.status_code == 404
            assert response.content == missing.content
            assert (
                response.headers["content-type"]
                == (missing.headers["content-type"])
            )
        else:
            assert response.status_code == 403, (method, url, response.text)
            assert response.json() == {"error": {"code": "permission.denied"}}
    dispatched = admin.post(f"{task_path}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    # SHT-R58 只隱藏草稿；已派出資源仍須先拒絕缺少權限的成員。
    for method, url, body in cases:
        if not url.startswith(task_path):
            continue
        denied = plain.request(method, url, json=body)
        assert denied.status_code == 403, (method, url, denied.text)
        assert denied.json() == {"error": {"code": "permission.denied"}}
    denied_batch = plain.post(
        f"{base}/inspection-tasks:create-batch",
        json={},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert denied_batch.status_code == 403
    assert denied_batch.json() == {"error": {"code": "permission.denied"}}
    for path in (
        f"{base}/inspection-plans",
        f"/api/v1/inspection-plans/{uuid4()}",
        f"/api/v1/inspection-plans/{uuid4()}/tasks",
    ):
        assert plain.get(path).status_code == 404


def test_every_planning_list_uses_cursor_pages(db_session, make_client):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    base = f"/api/v1/projects/{project_id}"
    zones = [
        admin.post(f"{base}/zones", json={"name": f"區域{i}"})
        for i in range(2)
    ]
    assert all(response.status_code == 201 for response in zones)
    for index in range(2):
        _create_sheet(
            world,
            f"示範任務 {index}",
            zone_id=zones[0].json()["id"],
        )

    zone_list = admin.get(f"{base}/zones")
    assert zone_list.status_code == 200, zone_list.text
    assert {item["name"] for item in zone_list.json()["items"]} == {
        "區域0",
        "區域1",
    }
    assert "next_cursor" not in zone_list.json()

    endpoints = [
        f"{base}/inspection-tasks",
        f"{base}/inspection-items/{world['item'].id}/tasks",
        f"{base}/inspection-task-assignees",
    ]
    for url in endpoints:
        first = admin.get(url, params={"limit": 1})
        assert first.status_code == 200, (url, first.text)
        assert len(first.json()["items"]) == 1
        cursor = first.json()["next_cursor"]
        assert cursor, url
        seen = list(first.json()["items"])
        while cursor is not None:
            page = admin.get(url, params={"limit": 1, "cursor": cursor})
            assert page.status_code == 200, (url, page.text)
            assert len(page.json()["items"]) == 1
            seen.extend(page.json()["items"])
            cursor = page.json()["next_cursor"]
            assert len(seen) <= 10
        assert len(seen) >= 2


def test_project_scoped_resources_hide_cross_project_rows_and_candidates(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    foreign = Project(
        project_code="PLAN-API-FOREIGN-2",
        name="外部專案",
        client_name="外部業主",
        site_location="外部工地",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add(foreign)
    db_session.flush()
    foreign_zone = ProjectZone(
        project_id=foreign.id,
        name="外區",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    foreign_item = ProjectInspectionItem(
        id=uuid7(),
        project_id=foreign.id,
        sequence=1,
        title="外部項目",
        instruction="外部說明",
        source_template_name="外部範本",
        applied_at=world["admin_user"].created_at,
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    # IP-R14：外部任務須有有效點位，才能測試專案邊界而非建立驗證。
    foreign_item_point = ProjectInspectionPoint(
        project_inspection_item_id=foreign_item.id,
        sequence=1,
        title="檢查點",
        instruction="確認項目狀況",
        created_by=world["admin_user"].id,
        updated_by=world["admin_user"].id,
    )
    db_session.add_all([foreign_zone, foreign_item, foreign_item_point])
    db_session.add(
        ProjectMember(
            project_id=foreign.id,
            user_id=world["plain_user"].id,
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
    )
    # 派出一定要有指派人：外專案另有一位查核人員承接。
    db_session.add(
        ProjectMember(
            project_id=foreign.id,
            user_id=world["field_user"].id,
            role="inspector",
            created_by=world["admin_user"].id,
            updated_by=world["admin_user"].id,
        )
    )
    db_session.commit()
    for method, path, body in (
        (
            "PATCH",
            f"/api/v1/projects/{project_id}/zones/{foreign_zone.id}",
            {"name": "不應更新"},
        ),
        (
            "DELETE",
            f"/api/v1/projects/{project_id}/zones/{foreign_zone.id}",
            None,
        ),
        (
            "GET",
            f"/api/v1/projects/{project_id}/inspection-items/"
            f"{foreign_item.id}/tasks",
            None,
        ),
    ):
        response = admin.request(method, path, json=body)
        assert response.status_code == 404, response.text
        assert response.json() == {"error": {"code": "resource.not_found"}}

    foreign_task = _create_sheet(
        {"admin": admin, "project": foreign, "item": foreign_item},
        "示範任務",
        zone_id=foreign_zone.id,
    )
    plain = world["plain"]
    outsider = world["outsider"]
    task_path = f"/api/v1/inspection-tasks/{foreign_task['id']}"
    denied = plain.get(task_path)
    missing = plain.get(task_path.replace(foreign_task["id"], str(uuid4())))
    assert denied.status_code == missing.status_code == 404
    assert denied.content == missing.content
    assert denied.headers["content-type"] == missing.headers["content-type"]
    dispatched = admin.post(
        f"{task_path}:dispatch",
        json={"assignee_id": str(world["field_user"].id)},
    )
    assert dispatched.status_code == 200, dispatched.text
    denied = plain.get(task_path)
    assert denied.status_code == 403, denied.text
    assert denied.json() == {"error": {"code": "permission.denied"}}
    hidden = outsider.get(task_path)
    assert hidden.status_code == 404, hidden.text
    assert hidden.json() == {"error": {"code": "resource.not_found"}}

    member_task = _create_sheet(world, "示範任務")
    dispatched_member_task = admin.post(
        f"/api/v1/inspection-tasks/{member_task['id']}:dispatch"
    )
    assert dispatched_member_task.status_code == 200
    member_task_path = f"/api/v1/inspection-tasks/{member_task['id']}"
    # 查閱人員以上都能讀任務（固定角色，AUT-R19）。
    assert world["reader"].get(member_task_path).status_code == 200
    assert world["field"].get(member_task_path).status_code == 200
    assert (
        world["field"]
        .get(f"/api/v1/field/inspection-tasks/{member_task['id']}")
        .status_code
        == 200
    )

    assert admin.get(task_path).status_code == 200
    missing_task = (
        "/api/v1/inspection-tasks/00000000-0000-7000-8000-000000000000"
    )
    for client in (admin, outsider):
        for path in (missing_task,):
            missing = client.get(path)
            assert missing.status_code == 404, missing.text
            assert missing.json() == {"error": {"code": "resource.not_found"}}

    # Project-scoped lists authorize before exposing project resources.
    scoped_paths = (
        f"/api/v1/projects/{foreign.id}/inspection-tasks",
        (
            f"/api/v1/projects/{foreign.id}/inspection-items/"
            f"{foreign_item.id}/tasks"
        ),
        (
            f"/api/v1/projects/{foreign.id}/inspection-items/"
            "00000000-0000-7000-8000-000000000000/tasks"
        ),
    )
    for path in scoped_paths:
        denied = outsider.get(path)
        assert denied.status_code == 403, denied.text
        assert denied.json() == {"error": {"code": "permission.denied"}}
    assert (
        outsider.get(
            f"/api/v1/projects/{foreign.id}/inspection-plans"
        ).status_code
        == 404
    )

    reader = world["reader"]
    for path in (task_path,):
        hidden = reader.get(path)
        assert hidden.status_code == 404, hidden.text
        assert hidden.json() == {"error": {"code": "resource.not_found"}}

    candidates = admin.get(
        f"/api/v1/projects/{project_id}/inspection-task-assignees"
    )
    assert candidates.status_code == 200, candidates.text
    candidate_rows = candidates.json()["items"]
    assert set(candidate_rows[0]) == {"id", "username", "name_zh"}
    candidate_ids = {person["id"] for person in candidate_rows}
    assert str(world["field_user"].id) in candidate_ids
    assert str(world["field_user_two"].id) in candidate_ids
    assert str(world["plain_user"].id) not in candidate_ids
    assert str(world["admin_user"].id) not in candidate_ids


def test_global_task_writes_hide_nonmember_resources(db_session, make_client):
    world = _planning_world(db_session, make_client)
    outsider = world["outsider"]
    task = _create_sheet(world, "非成員隱藏測試")
    task_id = task["id"]
    task_path = f"/api/v1/inspection-tasks/{task_id}"
    missing_id = "00000000-0000-7000-8000-000000000000"
    missing_task = f"/api/v1/inspection-tasks/{missing_id}"

    task_operations = (
        ("POST", f"{task_path}:dispatch", None),
        ("POST", f"{task_path}:assign", {"assignee_id": None}),
        ("POST", f"{task_path}:start", None),
        ("POST", f"{task_path}:complete", None),
        ("POST", f"{task_path}:cancel", {"reason": "不應取消"}),
        ("POST", f"{task_path}:restore", None),
        ("DELETE", task_path, None),
        (
            "PATCH",
            task_path,
            {"zone_id": None, "location_text": "不應修改"},
        ),
    )
    for method, path, body in task_operations:
        response = outsider.request(method, path, json=body)
        assert response.status_code == 404, (method, path, response.text)
        assert response.json() == {"error": {"code": "resource.not_found"}}

    missing_operations = (
        ("POST", f"{missing_task}:dispatch", None),
        ("POST", f"{missing_task}:assign", {"assignee_id": None}),
        ("POST", f"{missing_task}:start", None),
        ("POST", f"{missing_task}:complete", None),
        ("POST", f"{missing_task}:cancel", {"reason": "不存在"}),
        ("POST", f"{missing_task}:restore", None),
        ("DELETE", missing_task, None),
        (
            "PATCH",
            missing_task,
            {"zone_id": None, "location_text": "不存在"},
        ),
    )
    for method, path, body in missing_operations:
        response = outsider.request(method, path, json=body)
        assert response.status_code == 404, (method, path, response.text)
        assert response.json() == {"error": {"code": "resource.not_found"}}


def test_inspection_planning_malformed_ids_use_validation_error(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    outsider = world["outsider"]
    project_id = world["project"].id
    cases = (
        ("GET", "/api/v1/projects/not-a-uuid/zones", None),
        ("POST", "/api/v1/inspection-tasks/not-a-uuid:start", None),
        ("GET", "/api/v1/inspection-tasks/not-a-uuid", None),
        ("GET", "/api/v1/field/inspection-tasks/not-a-uuid", None),
        (
            "GET",
            f"/api/v1/projects/{project_id}/inspection-items/not-a-uuid/tasks",
            None,
        ),
        (
            "PATCH",
            f"/api/v1/projects/{project_id}/zones/not-a-uuid",
            {"name": "新名稱"},
        ),
    )
    for method, path, body in cases:
        # Both Admin and nonmember requests reject malformed input before
        # either role can reach a permission or resource lookup.
        for client in (admin, outsider):
            response = client.request(method, path, json=body)
            assert response.status_code == 422, (
                method,
                path,
                response.status_code,
                response.text,
            )
            assert response.json() == {
                "error": {"code": "request.validation_failed"}
            }
    for path in (
        "/api/v1/projects/not-a-uuid/inspection-plans",
        "/api/v1/inspection-plans/not-a-uuid",
        "/api/v1/inspection-plans/not-a-uuid/tasks",
    ):
        assert admin.get(path).status_code == 404
    malformed_key = admin.post(
        f"/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        json={},
        headers={"Idempotency-Key": "not-a-uuid"},
    )
    assert malformed_key.status_code == 422
    assert malformed_key.json()["error"]["code"] == "request.validation_failed"


def test_inspection_task_error_codes_and_project_archive_guard(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    base = f"/api/v1/projects/{project_id}"
    long_zone = admin.post(f"{base}/zones", json={"name": "x" * 129})
    assert long_zone.status_code == 422
    assert long_zone.json()["error"]["code"] == "project_zone.invalid_name"
    zone = admin.post(f"{base}/zones", json={"name": "初始分區"}).json()
    renamed = _patch_item_from_open_version(
        admin, f"{base}/zones/{zone['id']}", json={"name": "更新分區"}
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json() == {
        "id": zone["id"],
        "name": "更新分區",
        "floor": None,
        "kind": "ZONE",
        "is_active": True,
        "sheet_count": 0,
    }
    unused = admin.post(f"{base}/zones", json={"name": "待刪分區"})
    assert unused.status_code == 201
    deleted = admin.delete(f"{base}/zones/{unused.json()['id']}")
    assert deleted.status_code == 204

    create_url = f"{base}/inspection-tasks:create-batch"
    headers = {"Idempotency-Key": str(uuid4())}
    invalid_checklist = admin.post(
        create_url,
        headers=headers,
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "DEMO",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(uuid4()),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
    )
    assert invalid_checklist.status_code == 422
    assert invalid_checklist.json()["error"]["code"] == (
        "inspection_task.invalid_project_item"
    )

    seeded = _patch_item_from_open_version(
        admin,
        f"{base}/inspection-items/{world['item'].id}",
        json={"inspection_points": [_item_point([{"min_count": 1}])]},
    )
    assert seeded.status_code == 200, seeded.text
    task = _create_sheet(
        world,
        "示範任務",
        zone_id=zone["id"],
        assignee_id=world["field_user"].id,
    )
    task_id = task["id"]
    task_path = f"/api/v1/inspection-tasks/{task_id}"
    assert admin.post(f"{task_path}:dispatch").status_code == 200
    duplicate_dispatch = admin.post(f"{task_path}:dispatch")
    assert duplicate_dispatch.status_code == 409
    assert duplicate_dispatch.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )
    assert admin.post(f"{task_path}:start").status_code == 200
    locked_location = _patch_item_from_open_version(
        admin,
        task_path,
        json={"zone_id": zone["id"], "location_text": "新地點"},
    )
    assert locked_location.status_code == 200
    _answer_task_na(db_session, task_id, admin)
    item_path = f"{base}/inspection-items/{world['item'].id}"
    listed = admin.get(
        f"{base}/inspection-items", params={"include": "points"}
    )
    assert listed.status_code == 200, listed.text
    checklist = next(
        row
        for row in listed.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    point = checklist["inspection_points"][0]
    changed_point = {
        "id": point["id"],
        "sequence": point["sequence"],
        "title": point["title"],
        "instruction": point["instruction"],
        "text_standard": {"text": "待重查標準"},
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
            for field in point["measurement_fields"]
        ],
        "evidence_requirements": [
            {"min_count": row["min_count"]}
            for row in point["evidence_requirements"]
        ],
    }
    proposal = {
        "content_version": checklist["content_version"],
        "inspection_points": [changed_point],
    }
    preview = admin.post(item_path + ":preview-change", json=proposal)
    assert preview.status_code == 200, preview.text
    preview_sheet = next(
        row for row in preview.json()["open_sheets"] if row["id"] == task_id
    )
    preview_point = next(
        row
        for row in preview_sheet["points"]
        if row["point_id"] == point["id"]
    )
    assert preview_point["change"] == "STANDARD"
    assert preview_point["has_result"] is True
    changed = admin.patch(
        item_path,
        json={
            **proposal,
            "preview_token": preview.json()["preview_token"],
            "apply_to_open_sheets": True,
            "reinspect": True,
        },
    )
    assert changed.status_code == 200, changed.text
    incomplete = admin.post(f"{task_path}:complete")
    assert incomplete.status_code == 409
    assert (
        incomplete.json()["error"]["code"]
        == "inspection_task.items_incomplete"
    )

    cancelled_task_ids = []
    for _ in range(2):
        response = _create_sheet(
            world,
            "示範任務",
            checklist_id=world["item_two"].id,
            zone_id=zone["id"],
        )
        cancelled_task_ids.append(response["id"])
    for task_id in cancelled_task_ids:
        assert (
            admin.post(
                f"/api/v1/inspection-tasks/{task_id}:dispatch"
            ).status_code
            == 200
        )
        cancelled = admin.post(
            f"/api/v1/inspection-tasks/{task_id}:cancel",
            json={"reason": "測試取消"},
        )
        assert cancelled.status_code == 200, cancelled.text
    draft_task = _create_sheet(
        world,
        "封存不可變",
        checklist_id=world["item_two"].id,
        zone_id=zone["id"],
    )
    archived_task_path = f"/api/v1/inspection-tasks/{draft_task['id']}"
    world["project"].lifecycle_state = "ARCHIVED"
    db_session.commit()
    blocked = admin.post(f"{archived_task_path}:dispatch")
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "project.archived"
    stored_task = db_session.get(InspectionTask, UUID(draft_task["id"]))
    assert stored_task is not None and stored_task.status == "DRAFT"
    before_title = world["item_two"].title
    before_revision = world["item_two"].standard_revision
    before_snapshots = tuple(
        (
            snapshot.id,
            snapshot.revision,
            snapshot.title,
            snapshot.instruction,
            snapshot.source_template_name,
            snapshot.is_current,
        )
        for snapshot in db_session.scalars(
            select(TaskRequirementSnapshot)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id
                == TaskRequirementSnapshot.task_inspection_item_id,
            )
            .where(
                TaskInspectionItem.project_inspection_item_id
                == world["item_two"].id
            )
            .order_by(TaskRequirementSnapshot.id)
        )
    )
    before_project_audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.project_id == world["project"].id)
    )
    rejected = _patch_item_from_open_version(
        admin,
        f"{base}/inspection-items/{world['item_two'].id}",
        json={"title": "封存拒絕後不得變更", "reinspect": False},
    )
    assert rejected.status_code == 409
    assert rejected.json()["error"]["code"] == "project.archived"
    db_session.refresh(world["item_two"])
    db_session.refresh(world["project"])
    assert world["item_two"].title == before_title
    assert world["item_two"].standard_revision == before_revision
    after_snapshots = tuple(
        (
            snapshot.id,
            snapshot.revision,
            snapshot.title,
            snapshot.instruction,
            snapshot.source_template_name,
            snapshot.is_current,
        )
        for snapshot in db_session.scalars(
            select(TaskRequirementSnapshot)
            .join(
                TaskInspectionItem,
                TaskInspectionItem.id
                == TaskRequirementSnapshot.task_inspection_item_id,
            )
            .where(
                TaskInspectionItem.project_inspection_item_id
                == world["item_two"].id
            )
            .order_by(TaskRequirementSnapshot.id)
        )
    )
    after_project_audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.project_id == world["project"].id)
    )
    assert after_snapshots == before_snapshots
    assert after_project_audits == before_project_audits
    world["project"].lifecycle_state = "ACTIVE"
    db_session.commit()
    resumed = admin.post(f"{archived_task_path}:dispatch")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "PENDING"


def test_task_rename_validates_permissions_state_and_audit(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]

    def edit(client, path, **fields):
        """PATCH 要帶目前的 row_version（SHT-R54）。"""
        current = admin.get(path).json()["row_version"]
        return client.patch(
            path, json={"expected_row_version": current, **fields}
        )

    created = _create_sheet(
        world, "初始任務", assignee_id=world["field_user"].id
    )
    task_id = UUID(created["id"])
    task_path = f"/api/v1/inspection-tasks/{task_id}"

    for client in (world["plain"], world["reader"], world["field_reader"]):
        body = {"expected_row_version": 1, "name": "無權改名"}
        denied = client.patch(task_path, json=body)
        missing = client.patch(
            task_path.replace(str(task_id), str(uuid4())), json=body
        )
        assert denied.status_code == missing.status_code == 404
        assert denied.content == missing.content
        assert (
            denied.headers["content-type"] == missing.headers["content-type"]
        )

    task = db_session.get(InspectionTask, task_id)
    assert task is not None
    set_member_role(
        db_session,
        project_id=project.id,
        user_id=world["field_user_two"].id,
        role="engineer",
    )
    manager = world["field_two"]

    for invalid_name in ("   ", "x" * 129):
        invalid = edit(admin, task_path, name=invalid_name)
        assert invalid.status_code == 422
        assert invalid.json()["error"]["code"] == ("request.validation_failed")
    original_detail = admin.get(task_path).json()

    renamed = edit(manager, task_path, name="  更新任務  ")
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "更新任務"
    no_op = edit(manager, task_path, name="更新任務")
    assert no_op.status_code == 200
    assert no_op.json()["name"] == "更新任務"
    # IP-R17：改名不動項目與地點；反過來改地點也不動名稱與項目。
    for field in ("checklist", "zone", "location_text"):
        assert renamed.json()[field] == original_detail[field], field
    relocated = edit(manager, task_path, zone_id=None, location_text="新地點")
    assert relocated.status_code == 200, relocated.text
    assert relocated.json()["location_text"] == "新地點"
    assert relocated.json()["name"] == "更新任務"
    assert relocated.json()["checklist"] == original_detail["checklist"]
    events = list(
        db_session.scalars(
            select(AuditLog).where(
                AuditLog.entity_id == task_id,
                AuditLog.event_type == "inspection_task.updated",
            )
        )
    )
    # 改名一筆、改地點一筆（沒變動的重送不記）。
    assert len(events) == 2
    assert events[0].before == {"name": "初始任務"}
    assert events[0].after == {"name": "更新任務"}

    dispatched = admin.post(f"{task_path}:dispatch")
    assert dispatched.status_code == 200, dispatched.text
    for client in (world["plain"], world["reader"], world["field_reader"]):
        denied = edit(client, task_path, name="無權改名")
        assert denied.status_code == 403, denied.text
        assert denied.json() == {"error": {"code": "permission.denied"}}
    pending_rename = edit(manager, task_path, name="待開始已改名")
    assert pending_rename.status_code == 200, pending_rename.text
    assert pending_rename.json()["status"] == "PENDING"
    started = admin.post(f"{task_path}:start")
    assert started.status_code == 200, started.text
    in_progress_rename = edit(manager, task_path, name="進行中已改名")
    assert in_progress_rename.status_code == 200, in_progress_rename.text
    assert in_progress_rename.json()["status"] == "IN_PROGRESS"

    task = db_session.get(InspectionTask, task_id)
    assert task is not None
    task.status = "COMPLETED"
    db_session.commit()
    completed = edit(manager, task_path, name="完成後不可改")
    assert completed.status_code == 409
    assert completed.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )
    db_session.refresh(task)
    assert task.name == "進行中已改名"
    renamed_count = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(
            AuditLog.entity_id == task_id,
            AuditLog.event_type == "inspection_task.updated",
        )
    )
    assert renamed_count == 4

    cancelled_task = _create_sheet(
        world, "取消狀態任務", checklist_id=world["item_two"].id
    )
    cancelled_id = cancelled_task["id"]
    cancelled_path = f"/api/v1/inspection-tasks/{cancelled_id}"
    assert admin.post(f"{cancelled_path}:dispatch").status_code == 200
    assert (
        admin.post(
            f"{cancelled_path}:cancel", json={"reason": "驗證鎖定"}
        ).status_code
        == 200
    )
    before_cancelled_name = cancelled_task["name"]
    before_cancelled_audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.entity_id == UUID(cancelled_id))
    )
    cancelled_rename = edit(manager, cancelled_path, name="取消後不可改")
    assert cancelled_rename.status_code == 409
    assert cancelled_rename.json()["error"]["code"] == (
        "inspection_task.invalid_transition"
    )
    cancelled_row = db_session.get(InspectionTask, UUID(cancelled_id))
    assert cancelled_row is not None
    db_session.refresh(cancelled_row)
    assert cancelled_row.name == before_cancelled_name
    after_cancelled_audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.entity_id == UUID(cancelled_id))
    )
    assert after_cancelled_audits == before_cancelled_audits

    archived_task = _create_sheet(
        world, "封存前名稱", checklist_id=world["item_two"].id
    )
    project.lifecycle_state = "ARCHIVED"
    db_session.commit()
    archived_rename = _patch_item_from_open_version(
        admin,
        f"/api/v1/inspection-tasks/{archived_task['id']}",
        json={"expected_row_version": 1, "name": "封存後不可改"},
    )
    assert archived_rename.status_code == 409
    assert archived_rename.json()["error"]["code"] == ("project.archived")


def test_task_creation_rejects_items_without_points_atomically(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project = world["project"]
    empty_item = world["item_two"]
    # API 已禁止零點位；模擬舊版或損壞資料，保留開單端原子拒絕守門。
    db_session.execute(
        delete(ProjectInspectionPoint).where(
            ProjectInspectionPoint.project_inspection_item_id == empty_item.id
        )
    )
    db_session.commit()
    create_url = f"/api/v1/projects/{project.id}/inspection-tasks:create-batch"
    audit_count = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.project_id == project.id)
    )

    single_item = admin.post(
        create_url,
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "DEMO",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(empty_item.id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert single_item.status_code == 422, single_item.text
    assert single_item.json()["error"]["code"] == (
        "inspection_task.item_without_points"
    )

    mixed_items = admin.post(
        create_url,
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": "DEMO valid",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(world["item"].id),
                    "locations": [{"zone_id": None}],
                },
                {
                    "name": "DEMO invalid",
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(empty_item.id),
                    "locations": [{"zone_id": None}],
                },
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert mixed_items.status_code == 422, mixed_items.text
    assert mixed_items.json()["error"]["code"] == (
        "inspection_task.item_without_points"
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(InspectionTask)
            .where(InspectionTask.project_id == project.id)
        )
        == 0
    )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(AuditLog.project_id == project.id)
        )
        == audit_count
    )

    # IP-AC15：已被 Task 使用的項目不得改成零項次，且資料維持不變。
    used_item = world["item"]
    used_item_url = (
        f"/api/v1/projects/{project.id}/inspection-items/{used_item.id}"
    )
    list_url = f"/api/v1/projects/{project.id}/inspection-items"

    def read_points() -> list[dict]:
        listed = admin.get(list_url, params={"include": "points"})
        assert listed.status_code == 200, listed.text
        return next(
            item["inspection_points"]
            for item in listed.json()["items"]
            if item["id"] == str(used_item.id)
        )

    _create_sheet(world, "DEMO used")
    before = read_points()
    assert before
    emptied_used = _patch_item_from_open_version(
        admin, used_item_url, json={"inspection_points": []}
    )
    assert emptied_used.status_code == 422, emptied_used.text
    assert emptied_used.json()["error"]["code"] == "request.validation_failed"
    assert emptied_used.json()["error"]["fields"] == [
        {"path": "/inspection_points", "code": "field.too_short"}
    ]
    assert read_points() == before


def test_cancelled_task_restore_preserves_original_item_standard(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    task = _create_sheet(world, "還原標準")
    task_id = task["id"]
    task_path = f"/api/v1/inspection-tasks/{task_id}"
    assert admin.post(f"{task_path}:dispatch").status_code == 200
    assert admin.post(f"{task_path}:start").status_code == 200
    cancelled = admin.post(
        f"{task_path}:cancel", json={"reason": "標準更新期間"}
    )
    assert cancelled.status_code == 200
    item_path = (
        f"/api/v1/projects/{project_id}/inspection-items/{world['item'].id}"
    )
    changed = _patch_item_from_open_version(
        admin, item_path, json={"title": "目前採用標準", "reinspect": False}
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["title"] == "目前採用標準"
    assert isinstance(changed.json()["content_version"], str)
    restored = admin.post(f"{task_path}:restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "IN_PROGRESS"
    # SHT-R48：作廢期間來源即使變了，恢復仍保留原快照。
    assert restored.json()["checklist"]["title"] == "表面檢查"


def test_nonmember_admin_can_start_and_complete_tasks(db_session, make_client):
    """Admin 即使不是專案成員，仍可依 IP-AC10 操作任務。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    field = world["field"]
    project_id = world["project"].id

    task_paths = []
    for _ in range(2):
        task = _create_sheet(world, "示範任務")
        task_path = f"/api/v1/inspection-tasks/{task['id']}"
        assert admin.post(f"{task_path}:dispatch").status_code == 200
        task_paths.append(task_path)

    admin_member = db_session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == world["admin_user"].id,
        )
    )
    assert admin_member is not None
    db_session.delete(admin_member)
    db_session.commit()

    started = admin.post(f"{task_paths[0]}:start")
    assert started.status_code == 200, started.text
    assert started.json()["started_by_user"]["id"] == str(
        world["admin_user"].id
    )

    member_started = field.post(f"{task_paths[1]}:start")
    assert member_started.status_code == 200, member_started.text
    _answer_task_na(db_session, task_paths[1].split("/")[-1], admin)
    completed = admin.post(f"{task_paths[1]}:complete")
    assert completed.status_code == 200, completed.text
    completed_row = db_session.get(
        InspectionTask, UUID(task_paths[1].split("/")[-1])
    )
    db_session.refresh(completed_row)
    assert completed_row.completed_by == world["admin_user"].id


def _item_point(rows: list[dict], sequence: int = 1) -> dict:
    return {
        "sequence": sequence,
        "title": "外觀",
        "instruction": "拍照",
        "text_standard": {"text": "無破損"},
        "evidence_requirements": rows,
    }


def test_project_item_patch_rejects_invalid_point_structure(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    item_url = (
        f"/api/v1/projects/{world['project'].id}"
        f"/inspection-items/{world['item'].id}"
    )
    two_rows = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "preview_token": "opaque-invalid-proposal",
            "inspection_points": [
                _item_point([{"min_count": 1}, {"min_count": 2}])
            ],
        },
    )
    assert two_rows.status_code == 422, two_rows.text
    assert two_rows.json()["error"]["code"] == "request.validation_failed"
    assert two_rows.json()["error"]["fields"] == [
        {
            "path": "/inspection_points/0/evidence_requirements",
            "code": "field.too_long",
        }
    ]
    no_rows = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "inspection_points": [_item_point([])],
            "preview_token": "opaque-invalid-proposal",
        },
    )
    assert no_rows.status_code == 422, no_rows.text
    assert no_rows.json()["error"]["fields"] == [
        {
            "path": "/inspection_points/0/evidence_requirements",
            "code": "field.too_short",
        }
    ]
    repeated_sequence = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "preview_token": "opaque-invalid-proposal",
            "inspection_points": [
                _item_point([{"min_count": 1}]),
                _item_point([{"min_count": 1}]),
            ],
        },
    )
    assert repeated_sequence.status_code == 422, repeated_sequence.text
    assert repeated_sequence.json()["error"]["code"] == (
        "request.validation_failed"
    )
    assert repeated_sequence.json()["error"]["fields"] == [
        {
            "path": "/inspection_points/0/sequence",
            "code": "template.sequence_duplicate",
        },
        {
            "path": "/inspection_points/1/sequence",
            "code": "template.sequence_duplicate",
        },
    ]
    client_id = str(uuid4())
    opened = admin.get(
        f"/api/v1/projects/{world['project'].id}/inspection-items",
        params={"include": "points"},
    )
    opened_item = next(
        row
        for row in opened.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    bound_unit = admin.post(
        item_url + ":preview-change",
        json={
            "content_version": opened_item["content_version"],
            "inspection_points": [
                {
                    "sequence": 1,
                    "title": "量測項次",
                    "instruction": "量測說明",
                    "numeric_standard": {
                        "value": "5",
                        "condition": "=",
                        "unit": "mm",
                        "measurement_field_client_id": client_id,
                    },
                    "measurement_fields": [
                        {
                            "client_id": client_id,
                            "name": "綁定欄位",
                            "field_type": "number",
                            "unit": "cm",
                        }
                    ],
                    "evidence_requirements": [{"min_count": 1}],
                }
            ],
        },
    )
    assert bound_unit.status_code == 422, bound_unit.text
    assert bound_unit.json()["error"]["fields"] == [
        {
            "path": "/inspection_points/0/measurement_fields/0/unit",
            "code": "template.bound_field_unit_forbidden",
        }
    ]
    db_session.expire_all()
    assert (
        db_session.scalar(
            select(func.count()).select_from(ProjectEvidenceRequirement)
        )
        == 0
    )
    unchanged = db_session.get(ProjectInspectionItem, world["item"].id)
    assert unchanged is not None
    assert unchanged.standard_revision == 1


def test_project_item_patch_orders_mixed_errors_by_body_position(
    db_session, make_client
):
    """API-R10：同一請求的不同類錯誤依本文位置排序，不依偵測順序。"""
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    item_url = (
        f"/api/v1/projects/{world['project'].id}"
        f"/inspection-items/{world['item'].id}"
    )
    client_id = str(uuid4())
    opened = admin.get(
        f"/api/v1/projects/{world['project'].id}/inspection-items",
        params={"include": "points"},
    )
    opened_item = next(
        row
        for row in opened.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    bound_point = {
        "sequence": 1,
        "title": "量測項次",
        "instruction": "量測說明",
        "numeric_standard": {
            "value": "5",
            "condition": "=",
            "unit": "mm",
            "measurement_field_client_id": client_id,
        },
        "measurement_fields": [
            {
                "client_id": client_id,
                "name": "綁定欄位",
                "field_type": "number",
                "unit": "cm",
            }
        ],
        "evidence_requirements": [{"min_count": 1}],
    }

    # sequence 重複在彙整階段才偵測，晚於 unit 違規；但同一項次的
    # sequence 在模型中排在 measurement_fields 之前，須依本文位置排序。
    response = admin.post(
        item_url + ":preview-change",
        json={
            "content_version": opened_item["content_version"],
            "inspection_points": [
                bound_point,
                _item_point([{"min_count": 1}]),
            ],
        },
    )

    assert response.status_code == 422, response.text
    assert [
        (field["path"], field["code"])
        for field in response.json()["error"]["fields"]
    ] == [
        (
            "/inspection_points/0/sequence",
            "template.sequence_duplicate",
        ),
        (
            "/inspection_points/0/measurement_fields/0/unit",
            "template.bound_field_unit_forbidden",
        ),
        (
            "/inspection_points/1/sequence",
            "template.sequence_duplicate",
        ),
    ]


def test_one_photo_requirement_keeps_task_flows_working(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    item_url = (
        f"/api/v1/projects/{project_id}/inspection-items/{world['item'].id}"
    )
    patched = _patch_item_from_open_version(
        admin,
        item_url,
        json={"inspection_points": [_item_point([{"min_count": 3}])]},
    )
    assert patched.status_code == 200, patched.text
    point_id = patched.json()["inspection_points"][0]["id"]
    task = _create_sheet(world, "單一照片需求")

    used_by_draft = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "apply_to_open_sheets": True,
            "reinspect": True,
            "inspection_points": [
                {
                    **_item_point([{"min_count": 2}]),
                    "id": point_id,
                }
            ],
        },
    )
    assert used_by_draft.status_code == 200, used_by_draft.text
    assert used_by_draft.json()["content_version"]

    task_path = f"/api/v1/inspection-tasks/{task['id']}"
    assert admin.post(f"{task_path}:dispatch").status_code == 200
    assert admin.post(f"{task_path}:start").status_code == 200
    cancelled = admin.post(f"{task_path}:cancel", json={"reason": "暫停"})
    assert cancelled.status_code == 200, cancelled.text
    restored = admin.post(f"{task_path}:restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "IN_PROGRESS"


def test_cancelled_task_does_not_lock_source_structure(
    db_session, make_client
):
    world = _planning_world(db_session, make_client)
    admin = world["admin"]
    project_id = world["project"].id
    item_id = world["item"].id
    item_url = f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
    current_point = _item_point([{"min_count": 1}])
    created = _patch_item_from_open_version(
        admin,
        item_url,
        json={"inspection_points": [current_point]},
    )
    assert created.status_code == 200, created.text
    current_point["id"] = created.json()["inspection_points"][0]["id"]
    task = _create_sheet(world, "取消狀態結構鎖定", checklist_id=item_id)
    task_url = f"/api/v1/inspection-tasks/{task['id']}"
    assert admin.post(f"{task_url}:dispatch").status_code == 200
    cancelled = admin.post(f"{task_url}:cancel", json={"reason": "計畫調整"})
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "CANCELLED"
    before = admin.get(task_url)
    assert before.status_code == 200, before.text
    before_snapshot = _snapshot_state(db_session, before.json())

    added_point = {
        "sequence": 2,
        "title": "新增項次",
        "instruction": "新增說明",
        "text_standard": {"text": "新增標準"},
        "measurement_fields": [],
        "evidence_requirements": [{"min_count": 1}],
    }
    changed = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "reinspect": False,
            "inspection_points": [current_point, added_point],
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["title"] == "表面檢查"
    assert len(changed.json()["inspection_points"]) == 2
    after = admin.get(task_url)
    assert after.status_code == 200, after.text
    assert after.json()["status"] == "CANCELLED"
    assert _snapshot_state(db_session, after.json()) == before_snapshot


def _items_world(db_session, make_client, name):
    """建立單一草稿查驗單，供查驗單退場路由測試使用。"""
    world = _planning_world(db_session, make_client)
    task = _create_sheet(world, name)
    world["task_id"] = task["id"]
    world["items_url"] = f"/api/v1/inspection-tasks/{task['id']}/items"
    return world


def _task_state(db_session, task_id):
    """回傳任務的項目關聯 id 與稽核筆數，用來斷言失敗不留痕跡。"""
    db_session.expire_all()
    associations = db_session.scalars(
        select(TaskInspectionItem.id)
        .where(TaskInspectionItem.task_id == UUID(task_id))
        .order_by(TaskInspectionItem.id)
    ).all()
    audits = db_session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.event_type == "inspection_task.items_updated")
    )
    return list(associations), audits


@pytest.mark.parametrize(
    "status",
    ["DRAFT", "PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
)
def test_retired_task_items_route_is_not_found_for_every_state(
    db_session, make_client, status
):
    """四個 PUT /items 案例由404退場驗收承接；不可換表見 core API tests。"""
    world = _items_world(db_session, make_client, "retired items route")
    admin = world["admin"]
    task_id = world["task_id"]
    task = db_session.get(InspectionTask, UUID(task_id))
    assert task is not None
    cancelled_by_id = world["admin_user"].id
    cancelled_at = datetime.now(UTC)
    task.status = status
    if status == "CANCELLED":
        task.cancelled_from_status = "PENDING"
        task.cancellation_reason = "DEMO fixture"
        task.cancelled_at = cancelled_at
        task.cancelled_by = cancelled_by_id
        assert task.cancelled_by is not None
    if status == "COMPLETED":
        task.completed_at = datetime.now(UTC)
        task.completed_by = world["admin_user"].id
    db_session.commit()
    before = _task_state(db_session, task_id)
    audit_before = list(
        db_session.execute(
            select(
                AuditLog.id,
                AuditLog.event_type,
                AuditLog.before,
                AuditLog.after,
            ).where(AuditLog.project_id == world["project"].id)
        )
    )
    response = admin.put(world["items_url"], json={"item_ids": []})
    assert response.status_code == 404, response.text
    assert response.json() == {"error": {"code": "resource.not_found"}}
    assert _task_state(db_session, task_id) == before
    audit_after = list(
        db_session.execute(
            select(
                AuditLog.id,
                AuditLog.event_type,
                AuditLog.before,
                AuditLog.after,
            ).where(AuditLog.project_id == world["project"].id)
        )
    )
    assert audit_after == audit_before


def test_assignee_summary_keeps_inactive_status(db_session, make_client):
    """停用後保留建議人，API 提供明確狀態且事件保留任務名稱（#734）。"""
    world = _planning_world(db_session, make_client)
    person = world["field_user_two"]
    _, task_id = _dispatched_field_task(world, "停用改派", person.id)
    person.is_active = False
    db_session.commit()
    admin = world["admin"]
    response = admin.get(f"/api/v1/inspection-tasks/{task_id}")
    assert response.status_code == 200
    assert response.json()["assignee"]["id"] == str(person.id)
    field = world["field"].get(f"/api/v1/field/inspection-tasks/{task_id}")
    assert field.status_code == 200
    assert field.json()["suggested_assignee"]["is_active"] is False
    cancelled = admin.post(
        f"/api/v1/inspection-tasks/{task_id}:cancel",
        json={"reason": "停用後重新安排"},
    )
    assert cancelled.status_code == 200
    audit = db_session.scalar(
        select(AuditLog).where(
            AuditLog.entity_id == UUID(task_id),
            AuditLog.event_type == "inspection_task.cancelled",
        )
    )
    assert audit is not None
    assert audit.after["task_name"] == response.json()["name"]


def test_field_assignee_summary_exposes_project_archive_context(
    db_session, make_client
):
    """SHT-R01：由專案封存情境承接退役計畫的現場歷史狀態契約。"""
    from tests.api.test_sheets_open_core import _request

    world = _planning_world(db_session, make_client)
    body = _request(world)
    body["mode"] = "DISPATCH"
    body["rows"][0]["assignee_id"] = str(world["field_user_two"].id)
    opened = world["admin"].post(
        f"/api/v1/projects/{world['project'].id}"
        "/inspection-tasks:create-batch",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert opened.status_code == 201, opened.text
    task_id = opened.json()["items"][0]["sheet"]["id"]
    path = f"/api/v1/field/inspection-tasks/{task_id}"
    active = world["field"].get(path)
    assert active.status_code == 200, active.text
    assert active.json()["project_lifecycle_state"] == "ACTIVE"
    for revision, state in enumerate(("CLOSED", "ARCHIVED")):
        changed = world["admin"].post(
            f"/api/v1/projects/{world['project'].id}/lifecycle",
            json={"state": state, "expected_revision": revision},
        )
        assert changed.status_code == 200, changed.text
    response = world["field"].get(path)
    assert response.status_code == 200, response.text
    assert response.json()["project_lifecycle_state"] == "ARCHIVED"
    assert "plan_archived" not in response.json()


def test_fev_item_scoped_photo_impact_and_invalidation(
    db_session, make_client, monkeypatch, tmp_path
):
    """FEV-AC16／26：兩張單各自保留有效照片與點位覆蓋範圍。"""
    from app.models import Evidence, EvidencePointLink, TaskSnapshotPoint
    from tests.api.test_evidence_upload import _jpeg, _upload

    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path))
    world = _planning_world(db_session, make_client)
    admin, project_id = world["admin"], world["project"].id

    for key in ("item", "item_two"):
        listed = admin.get(
            f"/api/v1/projects/{project_id}/inspection-items",
            params={"include": "points"},
        )
        assert listed.status_code == 200, listed.text
        checklist = next(
            row
            for row in listed.json()["items"]
            if row["id"] == str(world[key].id)
        )
        source_point = checklist["inspection_points"][0]
        point_body = {
            "id": source_point["id"],
            "sequence": source_point["sequence"],
            "title": source_point["title"],
            "instruction": source_point["instruction"],
            "text_standard": source_point["text_standard"],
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
                for field in source_point["measurement_fields"]
            ],
            "evidence_requirements": [{"min_count": 1}],
        }
        item_url = (
            f"/api/v1/projects/{project_id}/inspection-items/{world[key].id}"
        )
        seeded = _patch_item_from_open_version(
            admin, item_url, json={"inspection_points": [point_body]}
        )
        assert seeded.status_code == 200, seeded.text

    # SHT-R02：每張 Task 只套用一張 Checklist，X 與 Y 用正式開單分開建立。
    task_ids = {
        key: _create_sheet(
            world,
            f"照片範圍 {key}",
            checklist_id=world[key].id,
            assignee_id=world["field_user"].id,
        )["id"]
        for key in ("item", "item_two")
    }
    for task_id in task_ids.values():
        dispatched = admin.post(f"/api/v1/inspection-tasks/{task_id}:dispatch")
        assert dispatched.status_code == 200, dispatched.text
        started = world["field"].post(
            f"/api/v1/inspection-tasks/{task_id}:start"
        )
        assert started.status_code == 200, started.text

    task_items = {
        key: db_session.scalar(
            select(TaskInspectionItem).where(
                TaskInspectionItem.task_id == UUID(task_ids[key])
            )
        )
        for key in task_ids
    }
    assert all(task_items.values())

    def source_point_id(key):
        task_item = task_items[key]
        assert task_item is not None
        return db_session.scalars(
            select(TaskSnapshotPoint.source_point_id)
            .join(TaskRequirementSnapshot)
            .where(
                TaskRequirementSnapshot.task_inspection_item_id
                == task_item.id,
                TaskRequirementSnapshot.is_current.is_(True),
            )
        ).one()

    def upload(key, *, overview=False):
        task_item = task_items[key]
        assert task_item is not None
        response = _upload(
            world,
            task_ids[key],
            task_item.id,
            [] if overview else source_point_id(key),
            _jpeg(),
            uuid4(),
            is_overview="true" if overview else "false",
        )
        assert response.status_code == 201, response.text
        return UUID(response.json()["id"])

    def task_has_record(key):
        response = admin.get(
            f"/api/v1/projects/{project_id}/inspection-items/"
            f"{world[key].id}/tasks",
            params={"limit": 100},
        )
        assert response.status_code == 200, response.text
        task = next(
            row
            for row in response.json()["items"]
            if row["id"] == task_ids[key]
        )
        return task["has_record"]

    def preview_has_result(key):
        item_url = (
            f"/api/v1/projects/{project_id}/inspection-items/{world[key].id}"
        )
        listed = admin.get(
            f"/api/v1/projects/{project_id}/inspection-items",
            params={"include": "points"},
        )
        assert listed.status_code == 200, listed.text
        checklist = next(
            row
            for row in listed.json()["items"]
            if row["id"] == str(world[key].id)
        )
        source_point = checklist["inspection_points"][0]
        point_body = {
            "id": source_point["id"],
            "sequence": source_point["sequence"],
            "title": source_point["title"],
            "instruction": source_point["instruction"] + " preview",
            "text_standard": source_point["text_standard"],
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
                for field in source_point["measurement_fields"]
            ],
            "evidence_requirements": [
                {"min_count": row["min_count"]}
                for row in source_point["evidence_requirements"]
            ],
        }
        response = admin.post(
            item_url + ":preview-change",
            json={
                "content_version": checklist["content_version"],
                "inspection_points": [point_body],
            },
        )
        assert response.status_code == 200, response.text
        sheet = next(
            row
            for row in response.json()["open_sheets"]
            if row["id"] == task_ids[key]
        )
        point = next(
            row
            for row in sheet["points"]
            if row["point_id"] == source_point["id"]
        )
        return point["has_result"]

    def field_photos(key):
        task_item = task_items[key]
        assert task_item is not None
        response = world["field"].get(
            f"/api/v1/field/inspection-tasks/{task_ids[key]}/photos",
            params={"item_id": str(task_item.id)},
        )
        assert response.status_code == 200, response.text
        return response.json()["items"]

    def coverage(key):
        task_item = task_items[key]
        assert task_item is not None
        response = world["field"].get(
            f"/api/v1/field/inspection-tasks/{task_ids[key]}/evidence"
        )
        assert response.status_code == 200, response.text
        item = next(
            row
            for row in response.json()["items"]
            if row["item_id"] == str(task_item.id)
        )
        point = next(
            row
            for row in item["points"]
            if row["id"] == str(source_point_id(key))
        )
        return item["overview_count"], point["photo_count"]

    x_snapshot_before = _snapshot_state(
        db_session,
        world["field"]
        .get(f"/api/v1/inspection-tasks/{task_ids['item']}")
        .json(),
    )
    y_snapshot_before = _snapshot_state(
        db_session,
        world["field"]
        .get(f"/api/v1/inspection-tasks/{task_ids['item_two']}")
        .json(),
    )
    assert task_has_record("item") is False
    assert task_has_record("item_two") is False
    assert preview_has_result("item") is False
    assert preview_has_result("item_two") is False

    y_photo = upload("item_two")
    assert task_has_record("item") is False
    assert task_has_record("item_two") is True
    assert field_photos("item") == []
    y_photos = field_photos("item_two")
    assert [row["id"] for row in y_photos] == [str(y_photo)]
    assert len(y_photos[0]["point_ids"]) == 1
    assert coverage("item") == (0, 0)
    assert coverage("item_two") == (0, 1)
    assert preview_has_result("item") is False
    assert preview_has_result("item_two") is False

    x_regular = upload("item")
    x_overview = upload("item", overview=True)
    assert task_has_record("item") is True
    assert task_has_record("item_two") is True
    x_photos = field_photos("item")
    assert {row["id"] for row in x_photos} == {
        str(x_regular),
        str(x_overview),
    }
    regular_row = next(row for row in x_photos if row["id"] == str(x_regular))
    overview_row = next(
        row for row in x_photos if row["id"] == str(x_overview)
    )
    assert regular_row["point_ids"] == [str(source_point_id("item"))]
    assert overview_row["point_ids"] == []
    assert coverage("item") == (1, 1)
    assert coverage("item_two") == (0, 1)
    assert preview_has_result("item") is False
    assert preview_has_result("item_two") is False

    listed = admin.get(
        f"/api/v1/projects/{project_id}/inspection-items",
        params={"include": "points"},
    )
    assert listed.status_code == 200, listed.text
    checklist = next(
        row
        for row in listed.json()["items"]
        if row["id"] == str(world["item"].id)
    )
    source_point = checklist["inspection_points"][0]
    standard_point = {
        "id": source_point["id"],
        "sequence": source_point["sequence"],
        "title": source_point["title"],
        "instruction": source_point["instruction"],
        "text_standard": {"text": "標準變更後"},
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
            for field in source_point["measurement_fields"]
        ],
        "evidence_requirements": [
            {"min_count": row["min_count"]}
            for row in source_point["evidence_requirements"]
        ],
    }
    item_url = (
        f"/api/v1/projects/{project_id}/inspection-items/{world['item'].id}"
    )
    preview_body = {
        "content_version": checklist["content_version"],
        "inspection_points": [standard_point],
    }
    preview = admin.post(item_url + ":preview-change", json=preview_body)
    assert preview.status_code == 200, preview.text
    x_sheet_preview = next(
        row
        for row in preview.json()["open_sheets"]
        if row["id"] == task_ids["item"]
    )
    x_point_preview = next(
        row
        for row in x_sheet_preview["points"]
        if row["point_id"] == source_point["id"]
    )
    assert x_point_preview == {
        "point_id": source_point["id"],
        "change": "STANDARD",
        "has_result": False,
        "draft_count": 0,
    }
    changed = admin.patch(
        item_url,
        json={
            **preview_body,
            "preview_token": preview.json()["preview_token"],
            "apply_to_open_sheets": True,
            "reinspect": True,
        },
    )
    assert changed.status_code == 200, changed.text
    db_session.expire_all()

    x_link = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == x_regular,
            EvidencePointLink.source_point_id == UUID(source_point["id"]),
        )
    ).one()
    y_link = db_session.scalars(
        select(EvidencePointLink).where(
            EvidencePointLink.evidence_id == y_photo,
            EvidencePointLink.source_point_id == source_point_id("item_two"),
        )
    ).one()
    x_evidence = db_session.get(Evidence, x_regular)
    y_evidence = db_session.get(Evidence, y_photo)
    overview_evidence = db_session.get(Evidence, x_overview)
    assert x_evidence is not None
    assert x_link.voided_at is not None
    assert x_link.void_reason == "STANDARD_CHANGED"
    assert x_evidence.voided_at is not None
    assert x_evidence.void_reason == "STANDARD_CHANGED"
    assert y_evidence is not None
    assert y_link.voided_at is None
    assert y_link.void_reason is None
    assert y_evidence.voided_at is None
    assert overview_evidence is not None
    assert overview_evidence.voided_at is None
    assert (
        db_session.scalar(
            select(EvidencePointLink.id).where(
                EvidencePointLink.evidence_id == x_overview
            )
        )
        is None
    )

    assert task_has_record("item") is True
    assert task_has_record("item_two") is True
    assert [row["id"] for row in field_photos("item")] == [str(x_overview)]
    assert [row["id"] for row in field_photos("item_two")] == [str(y_photo)]
    assert coverage("item") == (1, 0)
    assert coverage("item_two") == (0, 1)
    x_snapshot_after = _snapshot_state(
        db_session,
        world["field"]
        .get(f"/api/v1/inspection-tasks/{task_ids['item']}")
        .json(),
    )
    y_snapshot_after = _snapshot_state(
        db_session,
        world["field"]
        .get(f"/api/v1/inspection-tasks/{task_ids['item_two']}")
        .json(),
    )
    assert x_snapshot_after["points"][0]["text_standard"] == {
        "text": "標準變更後"
    }
    assert x_snapshot_after != x_snapshot_before
    assert y_snapshot_after == y_snapshot_before

    # 標題更正不作廢照片；overview 仍不連到任何 point。
    corrected = _patch_item_from_open_version(
        admin,
        item_url,
        json={
            "title": "檢查表標題文字更正",
            "apply_to_open_sheets": True,
            "reinspect": False,
        },
    )
    assert corrected.status_code == 200, corrected.text
    db_session.expire_all()
    assert db_session.get(Evidence, x_overview).voided_at is None
    assert db_session.get(Evidence, y_photo).voided_at is None
    assert db_session.get(EvidencePointLink, x_link.id).void_reason == (
        "STANDARD_CHANGED"
    )
    assert [row["id"] for row in field_photos("item")] == [str(x_overview)]
    assert [row["id"] for row in field_photos("item_two")] == [str(y_photo)]
    assert coverage("item") == (1, 0)
    assert coverage("item_two") == (0, 1)


def _answer_task_na(db, task_id, client):
    """完成成功案例必須明確備齊結果；不替任務提供隱藏預設。"""
    from app.models import TaskRequirementSnapshot, TaskSnapshotPoint

    points = db.scalars(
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
            TaskInspectionItem.task_id == UUID(task_id),
            TaskRequirementSnapshot.is_current.is_(True),
        )
    ).all()
    for point in points:
        response = client.put(
            f"/api/v1/inspection-tasks/{task_id}/results/"
            f"{point.source_point_id}",
            json={
                "outcome": "NA",
                "na_kind": "NONE",
                "na_reason": "本次情境不適用",
            },
        )
        assert response.status_code == 201, response.text
