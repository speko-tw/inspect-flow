"""T7FIX：寫入權限先於生命週期，草稿存在性由所有端點共同保護。"""

import json
import re
from pathlib import Path
from uuid import uuid4

import pytest

from app.api.errors import ErrorCode
from app.api.project_lifecycle import (
    guard_project_write,
    guard_task_visibility,
)
from app.auth.access import _iter_business_routes, _route_declaration
from app.db.clock import utc_now
from app.main import create_app
from app.models import (
    Evidence,
    InspectionTask,
    ProjectInspectionItem,
    ProjectInspectionPoint,
)
from app.permission_codes import permission_code_min_role
from app.project_roles import ROLE_ORDER
from app.services.inspection_planning_snapshots import create_task_items
from tests.sheet_fixtures import make_sheet_task


def _rows():
    return json.loads(
        Path(__file__).with_name("project_write_permissions.json").read_text()
    )


def _task(world, status):
    actor = world.user("admin").id
    task = make_sheet_task(
        project_id=world.project.id,
        name="DEMO precedence",
        status=status,
        created_by=actor,
        updated_by=actor,
    )
    world.db.add(task)
    world.db.commit()
    return task.id


def _photo(world, task_id):
    """以真實父列與快照建立他人照片，授權測試不能拿不存在ID冒充403。"""
    actor = world.user("admin").id
    audit = {"created_by": actor, "updated_by": actor}
    source = ProjectInspectionItem(
        project_id=world.project.id,
        sequence=1,
        title="DEMO guard source",
        instruction="DEMO",
        **audit,
    )
    world.db.add(source)
    world.db.flush()
    world.db.add(
        ProjectInspectionPoint(
            project_inspection_item_id=source.id,
            sequence=1,
            title="DEMO point",
            instruction="DEMO",
            **audit,
        )
    )
    world.db.flush()
    items = create_task_items(
        world.db,
        task=world.db.get(InspectionTask, task_id),
        project_inspection_item_ids=[source.id],
        operator_id=actor,
    )
    photo = Evidence(
        project_id=world.project.id,
        task_id=task_id,
        task_inspection_item_id=items[0].id,
        snapshot_revision=1,
        upload_key=uuid4(),
        request_fingerprint="0" * 64,
        uploader_snapshot={},
        label_source={},
        **audit,
    )
    world.db.add(photo)
    world.db.commit()
    assert world.db.get(Evidence, photo.id) is not None
    return photo.id


def _state(world, state):
    world.project.lifecycle_state = state
    world.project.archived_at = utc_now() if state == "ARCHIVED" else None
    world.db.commit()


def _path(path, project, task, photo=None):
    return re.sub(
        r"\{([^}]+)\}",
        lambda m: str(
            {"project_id": project, "task_id": task, "photo_id": photo}.get(
                m[1]
            )
            or uuid4()
        ),
        path,
    )


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_each_write_checks_role_before_project_state(perm_world, state):
    """全部寫入路由逐角色驗拒絕／409，保留結案報告與公司寫入例外。"""
    world = perm_world
    task = _task(world, "PENDING")
    photo = _photo(world, task)
    project = world.project.id
    _state(world, state)
    inventory = json.loads(
        Path(__file__).with_name("project_write_routes.json").read_text()
    )
    pinned = _rows()
    assert {(r["method"], r["path"]) for r in pinned} == {
        (r["method"], r["path"])
        for r in inventory
        if r["policy"] in {"inspection", "report", "companies", "read_only"}
    }
    policies = {(r["method"], r["path"]): r["policy"] for r in inventory}
    order = [role.value for role in ROLE_ORDER]
    for role in [
        "viewer",
        "inspector",
        "engineer",
        "manager",
        "template_and_viewer",
    ]:
        effective_role = "viewer" if role == "template_and_viewer" else role
        for row in pinned:
            code = row["permission_code"]
            minimum = permission_code_min_role(code) if code else None
            allowed = False
            if code is not None:
                assert minimum is not None, row
                allowed = order.index(effective_role) >= order.index(minimum)
            if row["management"] == "all_projects":
                allowed = False
            if row["management"] == "templates":
                allowed = allowed and role == "template_and_viewer"
            response = world.client(role).request(
                row["method"],
                _path(row["path"], project, task, photo),
                # 新現場入口先通過本文結構，才會進入服務層授權。
                json=row.get("body", {}),
            )
            error = response.json().get("error", {}).get("code")
            detail = (role, state, row["method"], row["path"], response.text)
            if not allowed:
                denied_status = row.get("denied_status", 403)
                assert response.status_code == denied_status, detail
                expected_code = (
                    ErrorCode.RESOURCE_NOT_FOUND
                    if denied_status == 404
                    else ErrorCode.PERMISSION_DENIED
                )
                assert error == expected_code.value, detail
            elif policies[(row["method"], row["path"])] == "read_only":
                assert response.status_code != 403, detail
                assert error not in {
                    ErrorCode.PROJECT_CLOSED.value,
                    ErrorCode.PROJECT_ARCHIVED.value,
                }, detail
            elif state == "CLOSED" and policies[
                (row["method"], row["path"])
            ] in {"report", "companies"}:
                assert response.status_code != 403, detail
                assert error not in {
                    ErrorCode.PROJECT_CLOSED.value,
                    ErrorCode.PROJECT_ARCHIVED.value,
                }, detail
            else:
                assert response.status_code == 409, detail
                assert error == "project." + state.lower(), detail


@pytest.mark.parametrize("state", ["CLOSED", "ARCHIVED"])
def test_zone_batch_create_checks_permission_before_project_state(
    perm_world, state
):
    """新增批次位置入口也要先驗角色，再驗專案生命週期。"""
    world = perm_world
    _state(world, state)
    path = f"/api/v1/projects/{world.project.id}/zones:batch-create"
    body = {"rows": [{"name": "DEMO zone"}]}

    denied = world.client("viewer").post(path, json=body)
    assert denied.status_code == 403, denied.text
    assert denied.json() == {"error": {"code": "permission.denied"}}

    blocked = world.client("manager").post(path, json=body)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json() == {"error": {"code": f"project.{state.lower()}"}}


@pytest.mark.parametrize("state", ["ACTIVE", "CLOSED", "ARCHIVED"])
def test_every_task_endpoint_hides_inaccessible_drafts(perm_world, state):
    """真實所有task_id路由，低角色看草稿與不存在UUID的回應必須完全相同。"""
    world = perm_world
    task = _task(world, "DRAFT")
    project = world.project.id
    missing = uuid4()
    _state(world, state)
    endpoints = {
        (method, path)
        for route, path, _ in _iter_business_routes(create_app())
        if "{task_id}" in path
        for method in route.methods or set()
    }
    assert len(endpoints) >= 20
    for role in ["viewer", "inspector", "stranger", "all_projects_mgr"]:
        for method, path in sorted(endpoints):
            existing = world.client(role).request(
                method, _path(path, project, task), json={}
            )
            absent = world.client(role).request(
                method, _path(path, project, missing), json={}
            )
            detail = (role, state, method, path, existing.text, absent.text)
            assert existing.status_code == absent.status_code == 404, detail
            assert (
                existing.json()
                == absent.json()
                == {"error": {"code": ErrorCode.RESOURCE_NOT_FOUND.value}}
            ), detail


def test_every_write_permission_matches_the_pinned_contract():
    """不得只改守門與期望一起取綠；權限碼須符合獨立固定的完整路由清單。"""
    expected = {(row["method"], row["path"]): row for row in _rows()}
    actual = {}
    for route, path, deps in _iter_business_routes(create_app()):
        declaration = _route_declaration(deps)
        custom = {
            getattr(dep.call, "__project_permission_code__", None)
            for dep in deps
        }
        custom.discard(None)
        if declaration and declaration.permission_code:
            custom.add(declaration.permission_code)
        for method in route.methods or set():
            key = method, path
            if key not in expected:
                continue
            pinned = expected[key]
            assert custom == (
                {pinned["permission_code"]}
                if pinned["permission_code"]
                else set()
            ), key
            actual[key] = True
    assert set(actual) == set(expected)


def test_every_task_route_carries_a_visibility_guard():
    """全部task_id路由必須掛共同可見性，不只檢查列在工作單的CRUD。"""

    def protected(deps):
        return any(
            dep.call in {guard_project_write, guard_task_visibility}
            or protected(dep.dependencies)
            for dep in deps
        )

    routes = [
        (path, deps)
        for _, path, deps in _iter_business_routes(create_app())
        if "{task_id}" in path
    ]
    assert routes
    assert [path for path, deps in routes if not protected(deps)] == []
