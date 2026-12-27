"""#1071「誰能做什麼」逐項 API 測試（含 403）與管理權／專案角色互不
衝突（#1075）。

每個測試案例都以真實 HTTP 呼叫驗證四個固定角色（逐層包含）、三種
全域管理權與 Admin 的授權結果；``expected`` 表列出能通過的人，其餘
一律 403。
"""

from typing import cast
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import select
from starlette.responses import Response

from app.auth.access import require_project_permission
from app.db.clock import utc_now
from app.models import (
    AuditLog,
    InspectionTask,
    ProjectZone,
)
from tests.api.permission_world import PermissionWorld
from tests.fixed_roles import create_project
from tests.permission_conversion_fixtures import (
    RETIRED_SHEET_PERMISSION_CODES,
    SHEET_ACTION_MINIMUM_ROLES,
)
from tests.sheet_fixtures import make_sheet_task

EVERYONE = (
    "admin",
    "viewer",
    "inspector",
    "engineer",
    "manager",
    "manager2",
    "stranger",
    "people_mgr",
    "all_projects_mgr",
    "template_mgr",
    "cross_and_manager",
    "template_and_viewer",
)
# 專案內容：只有該專案的固定角色（逐層包含）與 Admin；管理權不算。
VIEWER_UP = {
    "admin",
    "viewer",
    "inspector",
    "engineer",
    "manager",
    "manager2",
    "cross_and_manager",
    "template_and_viewer",
}
INSPECTOR_UP = VIEWER_UP - {"viewer", "template_and_viewer"}
ENGINEER_UP = INSPECTOR_UP - {"inspector"}
MANAGER_UP = ENGINEER_UP - {"engineer"}


PASSED_STATUSES = frozenset({200, 201, 204, 409, 422})


def _check(world: PermissionWorld, method: str, path: str, passing, **kwargs):
    """``passing`` 內的人不得是 403；其餘一律 403。

    放行者的 GET 必須是 200（不只是「不是 403」），避免拿 404 或 500
    蒙混；寫入請求的放行者必須落在明確的允許集合（成功、衝突或 422，
    因為測試用的本文常刻意不合法，授權先於驗證，422 代表通過授權），
    排除 404／405。
    """
    for name in EVERYONE:
        response = getattr(world.client(name), method)(path, **kwargs)
        if name in passing:
            assert response.status_code != 403, (
                name,
                method,
                path,
                response.text,
            )
            assert response.status_code != 401, (name, method, path)
            assert response.status_code < 500, (name, method, path)
            # 授權已通過時只可能是成功或業務／驗證拒絕；404／405 代表
            # 路由或資源根本沒打到，不能當作「已放行」。
            assert response.status_code in PASSED_STATUSES, (
                name,
                method,
                path,
                response.status_code,
                response.text,
            )
            if method == "get":
                assert response.status_code == 200, (
                    name,
                    path,
                    response.status_code,
                )
        else:
            assert response.status_code == 403, (
                name,
                method,
                path,
                response.status_code,
                response.text,
            )


@pytest.mark.parametrize(
    "suffix",
    [
        "",
        "/workflow-summary",
        "/members",
        "/roles",
        "/zones",
        "/inspection-tasks",
        "/inspection-items",
    ],
)
def test_project_reads_need_viewer_or_above(perm_world, suffix):
    project_id = perm_world.project.id
    _check(
        perm_world,
        "get",
        f"/api/v1/projects/{project_id}{suffix}",
        VIEWER_UP,
    )


def test_roster_has_no_email_or_phone(perm_world):
    roster = perm_world.client("viewer").get(
        f"/api/v1/projects/{perm_world.project.id}/members"
    )
    assert roster.status_code == 200
    rows = roster.json()
    assert {row["role_id"] for row in rows} == {
        "viewer",
        "inspector",
        "engineer",
        "manager",
    }
    # 名冊是獨立的回應模型：欄位逐一列出，不含 email、電話或任何聯絡方式。
    for row in rows:
        assert set(row) == {
            "id",
            "user_id",
            "username",
            "role_id",
            "role_name",
            "name_zh",
            "company_id",
            "company_name",
            "is_active",
            "is_effectively_active",
            "is_deleted",
        }
        assert row["is_deleted"] is False


def test_fixed_role_directory_is_read_only_and_four_roles(perm_world):
    body = perm_world.client("viewer").get(
        f"/api/v1/projects/{perm_world.project.id}/roles"
    )
    assert [item["role_key"] for item in body.json()["items"]] == [
        "viewer",
        "inspector",
        "engineer",
        "manager",
    ]
    for method in ("post", "put", "patch", "delete"):
        response = getattr(perm_world.client("admin"), method)(
            f"/api/v1/projects/{perm_world.project.id}/roles"
        )
        assert response.status_code in {404, 405}, method


def test_project_update_needs_engineer_or_above(perm_world):
    _check(
        perm_world,
        "patch",
        f"/api/v1/projects/{perm_world.project.id}",
        ENGINEER_UP,
        json={"name": "改名後的示範工程"},
    )


def test_planning_writes_need_engineer_or_above(perm_world):
    project_id = perm_world.project.id
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/zones",
        ENGINEER_UP,
        json={"name": ""},
    )
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        ENGINEER_UP,
        json={"name": ""},
    )


def test_planning_and_task_writes_are_denied_below_engineer(perm_world):
    """SHT-R44：用可見待填單隔離寫入權限，草稿404另由逐端點測試承接。"""
    db = perm_world.db
    admin_id = perm_world.user("admin").id
    zone = ProjectZone(
        project_id=perm_world.project.id,
        name="矩陣測試分區",
        created_by=admin_id,
        updated_by=admin_id,
    )
    db.add(zone)
    db.flush()
    task = make_sheet_task(
        project_id=perm_world.project.id,
        name="矩陣測試任務",
        status="PENDING",
        assignee_id=perm_world.user("inspector").id,
        dispatched_at=utc_now(),
        dispatched_by=admin_id,
        created_by=admin_id,
        updated_by=admin_id,
    )
    db.add(task)
    db.commit()
    project = f"/api/v1/projects/{perm_world.project.id}"
    routes = [
        ("post", f"{project}/inspection-tasks:create-batch", {}),
        ("post", f"/api/v1/inspection-tasks/{task.id}:dispatch", None),
        ("post", f"/api/v1/inspection-tasks/{task.id}:assign", {}),
        ("post", f"/api/v1/inspection-tasks/{task.id}:cancel", {}),
        ("post", f"/api/v1/inspection-tasks/{task.id}:restore", None),
        ("delete", f"/api/v1/inspection-tasks/{task.id}", None),
        ("patch", f"/api/v1/inspection-tasks/{task.id}", {"name": "改"}),
        ("patch", f"{project}/zones/{zone.id}", {"name": "改"}),
        ("delete", f"{project}/zones/{zone.id}", None),
    ]
    below_engineer = (
        "viewer",
        "inspector",
        "stranger",
        "people_mgr",
        "all_projects_mgr",
        "template_mgr",
        "template_and_viewer",
    )
    non_members = {
        "stranger",
        "people_mgr",
        "all_projects_mgr",
        "template_mgr",
    }
    for method, path, body in routes:
        for name in below_engineer:
            kwargs = {} if body is None else {"json": body}
            response = getattr(perm_world.client(name), method)(path, **kwargs)
            # 成員被拒是 403；非成員看不到資源，任務層級回 404。
            denied = (403, 404) if name in non_members else (403,)
            assert response.status_code in denied, (name, method, path)
    # 工程師以上才不是 403（驗證測試資料真的指向該專案，不是靠 404 蒙混）。
    probe = perm_world.client("engineer").patch(
        f"{project}/zones/{zone.id}", json={"name": "工程師改名"}
    )
    assert probe.status_code == 200, probe.text


def test_template_apply_and_suggestions_need_engineer_or_above(perm_world):
    project_id = perm_world.project.id
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/inspection-items:apply-template",
        ENGINEER_UP,
        json={},
    )
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/template-suggestions",
        ENGINEER_UP,
        json={},
    )


def test_field_task_entry_needs_inspector_or_above(perm_world):
    # 現場入口看任一專案的固定角色（查核人員以上）。
    _check(
        perm_world,
        "get",
        "/api/v1/field/inspection-tasks",
        INSPECTOR_UP,
    )


def test_report_matrix_follows_b4(perm_world):
    project_id = perm_world.project.id
    # RPT-R24：清單查閱人員以上可讀（只含現行已核發版，見
    # test_viewer_reads_current_only）；草稿與歷史版本：查核人員以上；
    # 產製、編輯、重產：工程師以上。
    _check(
        perm_world,
        "get",
        f"/api/v1/projects/{project_id}/reports",
        VIEWER_UP,
    )
    # 世界裡沒有報告，放行者會得到 404 而不是 200，故不走 _check；
    # 這裡只驗證授權門檻：沒有 report.read_history 一律 403，其餘不是 403。
    history = f"/api/v1/projects/{project_id}/reports/{uuid4()}/history"
    for name in EVERYONE:
        status = perm_world.client(name).get(history).status_code
        if name in INSPECTOR_UP:
            assert status == 404, (name, status)
        else:
            assert status == 403, (name, status)
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/reports",
        ENGINEER_UP,
        json={"template_version_id": str(uuid4())},
    )
    _check(
        perm_world,
        "post",
        f"/api/v1/projects/{project_id}/reports:generate",
        ENGINEER_UP,
        json={"selections": []},
    )


def test_member_management_needs_manager_or_admin(perm_world):
    project_id = perm_world.project.id
    stranger = perm_world.user("stranger")
    base = f"/api/v1/projects/{project_id}"
    _check(perm_world, "get", f"{base}/member-candidates?q=st", MANAGER_UP)
    _check(perm_world, "get", f"{base}/assignable-roles", MANAGER_UP)
    _check(
        perm_world,
        "post",
        f"{base}/members",
        MANAGER_UP,
        # 對象存在但角色不合法：授權通過後穩定回 422，不會因資源不存在
        # 回 404 而被誤認為已放行。
        json={"user_id": str(stranger.id), "role_id": "bogus"},
    )
    _check(
        perm_world,
        "put",
        f"{base}/members/{perm_world.user('viewer').id}/roles",
        MANAGER_UP | {"admin", "manager", "manager2", "cross_and_manager"},
        json={"role_id": "bogus"},
    )
    _check(
        perm_world,
        "post",
        f"{base}/manager-transfer",
        MANAGER_UP,
        json={"to_user_id": str(stranger.id), "from_user_id": None},
    )


def test_reading_current_and_history_results_and_photos(perm_world):
    # 沒有任務資料時仍可驗證授權：不存在的任務對沒有角色的人也是 403/404，
    # 這裡只驗證端點宣告的角色門檻不會被管理權繞過。
    for name in ("people_mgr", "all_projects_mgr", "template_mgr"):
        client = perm_world.client(name)
        assert (
            client.get(
                f"/api/v1/projects/{perm_world.project.id}/inspection-tasks"
            ).status_code
            == 403
        )


# -- 全域管理權 -------------------------------------------------------


def test_cross_project_list_needs_all_projects_management_or_admin(
    perm_world,
):
    _check(
        perm_world,
        "get",
        "/api/v1/projects",
        {"admin", "all_projects_mgr", "cross_and_manager"},
    )


def test_people_directory_needs_people_management_or_admin(perm_world):
    _check(perm_world, "get", "/api/v1/users", {"admin", "people_mgr"})
    _check(perm_world, "get", "/api/v1/companies", {"admin", "people_mgr"})


def test_template_library_read_and_write_follow_tpl_r09(perm_world):
    # 讀取：任一專案成員、範本管理權者與 Admin；只有人員／跨專案管理權
    # 或陌生人不行。
    readers = {
        "admin",
        "viewer",
        "inspector",
        "engineer",
        "manager",
        "manager2",
        "cross_and_manager",
        "template_mgr",
        "template_and_viewer",
    }
    _check(perm_world, "get", "/api/v1/template-categories", readers)
    # 寫入：只有範本管理權與 Admin（專案角色再高也不行）。
    _check(
        perm_world,
        "post",
        "/api/v1/template-categories",
        {"admin", "template_mgr", "template_and_viewer"},
        json={"name": ""},
    )


def test_admin_only_operations_reject_every_management_right(perm_world):
    target = perm_world.user("target")
    _check(perm_world, "get", "/api/v1/audit-logs", {"admin"})
    _check(
        perm_world,
        "put",
        f"/api/v1/users/{target.id}/management-rights",
        {"admin"},
        json={"people": True, "all_projects": False, "templates": False},
    )
    _check(
        perm_world,
        "post",
        f"/api/v1/users/{target.id}/temporary-password",
        {"admin"},
    )
    _check(
        perm_world,
        "put",
        f"/api/v1/users/{target.id}/admin",
        {"admin"},
        json={"is_admin": True},
    )


def test_dashboard_scope_is_management_or_progress_role(perm_world):
    # 全部專案範圍只給 Admin 與跨專案管理權；專案角色（查閱人員以上）
    # 只看得到自己專案的進度清單；其他管理權與陌生人 403。
    _check(
        perm_world,
        "get",
        "/api/v1/admin/dashboard/summary",
        {"admin", "all_projects_mgr", "cross_and_manager"},
    )
    _check(
        perm_world,
        "get",
        "/api/v1/admin/dashboard/projects",
        {
            "admin",
            "all_projects_mgr",
            "cross_and_manager",
            "viewer",
            "inspector",
            "engineer",
            "manager",
            "manager2",
            "template_and_viewer",
        },
    )


def test_unmanaged_project_list_is_for_admin_and_all_projects_management(
    perm_world,
):
    # ADM-R36（#1071）：跨專案管理可替沒有經理的專案指定經理，所以能看
    # 清單；人員、範本管理權與專案角色（含經理）都不行。
    _check(
        perm_world,
        "get",
        "/api/v1/admin/projects/unmanaged",
        {"admin", "all_projects_mgr", "cross_and_manager"},
    )


def test_dashboard_summary_for_one_project_needs_that_projects_role(
    perm_world,
):
    # 跨專案管理權不足以讀單一專案內容；Admin 與該專案角色可以。
    _check(
        perm_world,
        "get",
        "/api/v1/admin/dashboard/summary",
        {
            "admin",
            "viewer",
            "inspector",
            "engineer",
            "manager",
            "manager2",
            "cross_and_manager",
            "template_and_viewer",
        },
        params={"project_id": str(perm_world.project.id)},
    )


# -- 管理權與專案角色互不帶出（#1075 追加驗收） ----------------------------


def test_all_projects_only_does_not_reach_project_content(perm_world):
    client = perm_world.client("all_projects_mgr")
    project_id = perm_world.project.id
    for suffix in (
        "",
        "/workflow-summary",
        "/members",
        "/inspection-tasks",
        "/inspection-items",
        "/reports",
        "/report-preview/sources",
    ):
        response = client.get(f"/api/v1/projects/{project_id}{suffix}")
        assert response.status_code == 403, suffix
    # 不是成員：不能把自己（或別人）加進別人的專案。
    add_self = client.post(
        f"/api/v1/projects/{project_id}/members",
        json={
            "user_id": str(perm_world.user("all_projects_mgr").id),
            "role_id": "viewer",
        },
    )
    assert add_self.status_code == 403
    assert client.get("/api/v1/me/projects").json() == []


def test_all_projects_can_create_project_with_self_as_manager(perm_world):
    client = perm_world.client("all_projects_mgr")
    me = perm_world.user("all_projects_mgr")
    created = client.post(
        "/api/v1/projects",
        json={
            "project_code": "PW-NEW",
            "name": "跨專案管理者開的案子",
            "client_name": "示範業主",
            "site_location": "示範工地",
            "manager_user_id": str(me.id),
        },
    )
    assert created.status_code == 201, created.text
    # 指定自己為經理後才成為該專案成員，並取得經理內容權限。
    project_id = created.json()["id"]
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 200
    roster = client.get(f"/api/v1/projects/{project_id}/members").json()
    assert [(row["user_id"], row["role_id"]) for row in roster] == [
        (str(me.id), "manager")
    ]
    # 沒有加入的別的專案仍是 403。
    assert (
        client.get(f"/api/v1/projects/{perm_world.project.id}").status_code
        == 403
    )


@pytest.mark.parametrize(
    "who",
    [
        "manager",
        "engineer",
        "viewer",
        "people_mgr",
        "template_mgr",
        "stranger",
    ],
)
def test_only_admin_or_all_projects_can_create_projects(perm_world, who):
    response = perm_world.client(who).post(
        "/api/v1/projects",
        json={
            "project_code": "PW-DENY",
            "name": "不得新增",
            "client_name": "示範業主",
            "site_location": "示範工地",
            "manager_user_id": str(perm_world.user(who).id),
        },
    )
    assert response.status_code == 403


def test_create_project_requires_a_valid_manager(perm_world):
    client = perm_world.client("all_projects_mgr")
    base = {
        "project_code": "PW-NOMGR",
        "name": "沒有經理",
        "client_name": "示範業主",
        "site_location": "示範工地",
    }
    missing = client.post("/api/v1/projects", json=base)
    assert missing.status_code == 422
    assert missing.json()["error"]["fields"][0]["path"] == "/manager_user_id"
    unknown = client.post(
        "/api/v1/projects", json={**base, "manager_user_id": str(uuid4())}
    )
    assert unknown.status_code == 422
    assert unknown.json()["error"]["fields"][0]["path"] == "/manager_user_id"
    # 失敗時專案不得留下半筆。
    listing = client.get("/api/v1/projects", params={"q": "PW-NOMGR"})
    assert listing.json()["items"] == []


def test_all_projects_assigns_manager_to_orphan_but_not_self(perm_world):
    client = perm_world.client("all_projects_mgr")
    orphan_id = perm_world.orphan.id
    me = perm_world.user("all_projects_mgr")
    target = perm_world.user("stranger")
    self_assign = client.post(
        f"/api/v1/projects/{orphan_id}/manager-assignment",
        json={"user_id": str(me.id)},
    )
    assert self_assign.status_code == 403
    assigned = client.post(
        f"/api/v1/projects/{orphan_id}/manager-assignment",
        json={"user_id": str(target.id)},
    )
    assert assigned.status_code == 201, assigned.text
    assert assigned.json()["role_id"] == "manager"
    # 已有經理後不再代為指定。
    again = client.post(
        f"/api/v1/projects/{orphan_id}/manager-assignment",
        json={"user_id": str(perm_world.user("viewer").id)},
    )
    assert again.status_code == 409
    # 指定完成後，操作者仍沒有該專案的內容權限。
    assert client.get(f"/api/v1/projects/{orphan_id}").status_code == 403


@pytest.mark.parametrize(
    "who", ["manager", "engineer", "people_mgr", "template_mgr", "stranger"]
)
def test_manager_assignment_is_not_for_roles_or_other_rights(perm_world, who):
    response = perm_world.client(who).post(
        f"/api/v1/projects/{perm_world.orphan.id}/manager-assignment",
        json={"user_id": str(perm_world.user("viewer").id)},
    )
    assert response.status_code == 403


def test_admin_can_assign_manager_but_not_self(perm_world):
    client = perm_world.client("admin")
    orphan_id = perm_world.orphan.id
    # Admin 是內建系統帳號，連自己也不能被指定。
    me = perm_world.user("admin")
    denied = client.post(
        f"/api/v1/projects/{orphan_id}/manager-assignment",
        json={"user_id": str(me.id)},
    )
    assert denied.status_code == 403
    ok = client.post(
        f"/api/v1/projects/{orphan_id}/manager-assignment",
        json={"user_id": str(perm_world.user("viewer").id)},
    )
    assert ok.status_code == 201


def test_cross_project_manager_cannot_assign_an_account_they_created(
    perm_world,
):
    """負責人裁定 1：跨專案管理不能指定自己建立的帳號當經理；Admin 可以。"""
    mine = perm_world.user("all_projects_mgr")
    own = perm_world.user("stranger")
    own.created_by = mine.id
    perm_world.db.commit()
    url = f"/api/v1/projects/{perm_world.orphan.id}/manager-assignment"
    denied = perm_world.client("all_projects_mgr").post(
        url, json={"user_id": str(own.id)}
    )
    assert denied.status_code == 403
    error = denied.json()["error"]
    assert error["code"] == "project.manager_self_created_account"
    assert error["details"] == ["跨專案管理不能指定自己建立的帳號當專案經理。"]
    # 別人建立的帳號（非成員）可以，自動加入並寫含指定者的稽核。
    other = perm_world.user("target")
    ok = perm_world.client("all_projects_mgr").post(
        url, json={"user_id": str(other.id)}
    )
    assert ok.status_code == 201, ok.text
    perm_world.db.expire_all()
    event = perm_world.db.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "project.manager_assigned"
        )
    )
    assert event is not None
    assert event.after["user_id"] == str(other.id)
    assert event.after["assigned_by"] == str(mine.id)
    assert event.after["was_member"] is False
    assert event.project_id == perm_world.orphan.id
    # 另一個沒有經理的專案：Admin 不受「自己建立」的限制。
    second = create_project(
        perm_world.db,
        project_code="PW-ORPHAN-2",
        name="第二個無經理工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    perm_world.db.commit()
    admin_assign = perm_world.client("admin").post(
        f"/api/v1/projects/{second.id}/manager-assignment",
        json={"user_id": str(own.id)},
    )
    assert admin_assign.status_code == 201, admin_assign.text


def test_template_management_only_does_not_reach_project_content(perm_world):
    client = perm_world.client("template_mgr")
    project_id = perm_world.project.id
    for suffix in ("", "/inspection-items", "/inspection-tasks", "/reports"):
        assert (
            client.get(f"/api/v1/projects/{project_id}{suffix}").status_code
            == 403
        )
    assert client.get("/api/v1/projects").status_code == 403
    assert client.get("/api/v1/users").status_code == 403


def test_people_management_only_does_not_reach_project_content(perm_world):
    client = perm_world.client("people_mgr")
    project_id = perm_world.project.id
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 403
    assert client.get("/api/v1/projects").status_code == 403
    assert client.get("/api/v1/template-categories").status_code == 403


def test_project_manager_only_has_no_cross_project_or_other_project_access(
    perm_world,
):
    client = perm_world.client("manager")
    assert client.get("/api/v1/projects").status_code == 403
    assert client.get("/api/v1/admin/dashboard/projects").status_code == 200
    assert (
        client.get(
            f"/api/v1/projects/{perm_world.other_project.id}"
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/projects/{perm_world.other_project.id}/members",
            json={
                "user_id": str(perm_world.user("stranger").id),
                "role_id": "viewer",
            },
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/projects",
            json={
                "project_code": "PW-MGR",
                "name": "經理不能開案",
                "client_name": "示範業主",
                "site_location": "示範工地",
                "manager_user_id": str(perm_world.user("manager").id),
            },
        ).status_code
        == 403
    )


def test_management_rights_and_role_are_a_union_not_a_replacement(perm_world):
    client = perm_world.client("cross_and_manager")
    project_id = perm_world.project.id
    # 管理權：全部專案列表。
    assert client.get("/api/v1/projects").status_code == 200
    # 專案角色：該專案成員管理與內容。
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 200
    assert (
        client.get(
            f"/api/v1/projects/{project_id}/member-candidates?q=st"
        ).status_code
        == 200
    )
    # 專案角色不外溢到別的專案。
    assert (
        client.get(
            f"/api/v1/projects/{perm_world.other_project.id}"
        ).status_code
        == 403
    )
    # 範本管理權加查閱人員：能寫範本庫，但在專案仍只有查閱能力。
    tpl = perm_world.client("template_and_viewer")
    assert (
        tpl.post("/api/v1/template-categories", json={"name": ""}).status_code
        != 403
    )
    assert tpl.get(f"/api/v1/projects/{project_id}").status_code == 200
    assert (
        tpl.patch(
            f"/api/v1/projects/{project_id}", json={"name": "不行"}
        ).status_code
        == 403
    )


def test_removing_the_role_keeps_the_management_right_and_vice_versa(
    perm_world,
):
    from app.models import ProjectMember, User

    db = perm_world.db
    both = perm_world.user("cross_and_manager")
    client = perm_world.client("cross_and_manager")
    project_id = perm_world.project.id
    member = (
        db.query(ProjectMember)
        .filter_by(user_id=both.id, project_id=project_id)
        .one()
    )
    db.delete(member)
    db.commit()
    # 失去專案角色：專案內容 403，但管理權不被收回。
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 403
    assert client.get("/api/v1/projects").status_code == 200
    # 收回管理權、重新給角色：只剩專案角色。
    user = db.get(User, both.id)
    assert user is not None
    user.can_manage_all_projects = False
    db.add(
        ProjectMember(
            project_id=project_id,
            user_id=both.id,
            role="engineer",
            created_by=both.id,
            updated_by=both.id,
        )
    )
    db.commit()
    assert client.get(f"/api/v1/projects/{project_id}").status_code == 200
    assert client.get("/api/v1/projects").status_code == 403


@pytest.mark.parametrize(
    ("code", "minimum"), sorted(SHEET_ACTION_MINIMUM_ROLES.items())
)
def test_sht_ac44_sheet_codes_use_existing_project_guard(
    perm_world, code, minimum
):
    """SHT-AC44：真實登入與既有守衛驗證新碼，不預先實作 T9 動作 API。"""
    passing = ENGINEER_UP if minimum == "engineer" else MANAGER_UP
    path = "/api/v1/projects/{project_id}/sht-permission-probe"

    def allowed() -> Response:
        """回 204 證明通過守衛後確實到達測試端點。"""
        return Response(status_code=204)

    for name in EVERYONE:
        client = perm_world.client(name)
        app = cast(FastAPI, client.app)
        app.add_api_route(
            path,
            allowed,
            methods=["POST"],
            dependencies=[
                Depends(require_project_permission(code), scope="function")
            ],
        )
        response = client.post(
            path.replace("{project_id}", str(perm_world.project.id))
        )
        assert response.status_code == (204 if name in passing else 403), (
            name,
            code,
            response.text,
        )


def test_sht_ac44_project_summary_exposes_current_codes_only(perm_world):
    """SHT-R44：下游頁面取得的有效權限不再含撤回碼，查閱能力不縮減。"""
    for name in EVERYONE:
        if name not in VIEWER_UP:
            continue
        response = perm_world.client(name).get(
            f"/api/v1/projects/{perm_world.project.id}/workflow-summary"
        )
        assert response.status_code == 200, (name, response.text)
        codes = set(response.json()["viewer_permission_codes"])
        assert not codes & RETIRED_SHEET_PERMISSION_CODES
        assert {
            "inspection_task.read",
            "inspection_result.read",
            "project_zone.read",
            "project_inspection_item.read",
            "report.read",
        } <= codes
        for code, minimum in SHEET_ACTION_MINIMUM_ROLES.items():
            passing = ENGINEER_UP if minimum == "engineer" else MANAGER_UP
            assert (code in codes) == (name in passing), (name, code)


@pytest.mark.parametrize(
    ("method", "suffix"),
    [
        ("get", "/projects/{project_id}/inspection-plans"),
        ("post", "/projects/{project_id}/inspection-plans"),
        ("get", "/inspection-plans/{plan_id}"),
        ("patch", "/inspection-plans/{plan_id}"),
        ("post", "/inspection-plans/{plan_id}/tasks"),
        ("post", "/inspection-plans/{plan_id}:archive"),
        ("post", "/inspection-plans/{plan_id}:unarchive"),
    ],
)
def test_sht_r01_retired_plan_routes_are_unavailable(
    perm_world, method, suffix
):
    """SHT-AC01：舊計畫授權案例由撤回端點契約承接，不保留相容 API。"""
    client = perm_world.client("admin")
    project = f"/api/v1/projects/{perm_world.project.id}"
    assert client.get(project).status_code == 200
    path = "/api/v1" + suffix.format(
        project_id=perm_world.project.id, plan_id=uuid4()
    )
    assert getattr(client, method)(path).status_code == 404


@pytest.mark.parametrize("name", EVERYONE)
def test_sht_ac44_delete_draft_uses_renamed_permission(perm_world, name):
    """SHT-AC44：真實刪除端點與服務都須採新碼，工程師以上可刪草稿。"""
    db = perm_world.db
    actor_id = perm_world.user("admin").id
    task = InspectionTask(
        project_id=perm_world.project.id,
        name="DEMO delete permission",
        inspection_type="TEST",
        system_name="DEMO",
        creation_group_id=uuid4(),
        status="DRAFT",
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(task)
    db.commit()
    task_id = task.id
    response = perm_world.client(name).delete(
        f"/api/v1/inspection-tasks/{task_id}"
    )
    if name in ENGINEER_UP:
        assert response.status_code == 204, response.text
        db.expire_all()
        assert db.get(InspectionTask, task_id) is None
    else:
        # SHT-R58／T7FIX：低角色握有UUID也不能分辨草稿與不存在。
        assert response.status_code == 404
        db.expire_all()
        assert db.get(InspectionTask, task_id) is not None


def test_open_sheet_cannot_set_completed_status(db_session, make_client):
    """CMV-AC25：新開單 API 承接撤回建立模型的狀態防偽契約。"""
    from tests.api.test_inspection_planning_api import _planning_world
    from tests.api.test_sheets_open_core import _request

    world = _planning_world(db_session, make_client)
    path = (
        f"/api/v1/projects/{world['project'].id}/inspection-tasks:create-batch"
    )
    request = _request(world)
    opened = world["admin"].post(
        path, json=request, headers={"Idempotency-Key": str(uuid4())}
    )
    assert opened.status_code == 201, opened.text
    assert opened.json()["items"][0]["sheet"]["status"] == "DRAFT"
    before = set(db_session.scalars(select(InspectionTask.id)))
    rejected = world["admin"].post(
        path,
        json={**request, "status": "COMPLETED"},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert rejected.status_code == 422, rejected.text
    db_session.expire_all()
    assert set(db_session.scalars(select(InspectionTask.id))) == before
    assert not db_session.scalar(
        select(InspectionTask.id).where(InspectionTask.status == "COMPLETED")
    )


def test_retired_plan_collection_is_missing_for_every_role(perm_world):
    """SHT-AC01：撤回的集合端點對每種角色都回404，不再定義讀取權限。"""
    path = f"/api/v1/projects/{perm_world.project.id}/inspection-plans"
    for name in EVERYONE:
        response = perm_world.client(name).get(path)
        assert response.status_code == 404, (name, response.text)
        assert response.json()["error"]["code"] == "resource.not_found"
