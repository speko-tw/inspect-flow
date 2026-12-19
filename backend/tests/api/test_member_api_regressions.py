"""成員、經理與候選人 API 的回歸（#1075 審查補強）：前端契約、N+1、
分頁與搜尋規則、批次上限與回滾、建立專案回滾、授權拒絕稽核。
"""

import json
from pathlib import Path
from uuid import uuid4

from sqlalchemy import func, select

from app.models import AuditLog, Project, ProjectMember
from app.services.users import create_user
from tests.api.query_count import select_count

_FIXTURE = (
    Path(__file__).parents[3]
    / "frontend/src/admin/projects/fixtures/member-roles-contract.json"
)


def _members(world):
    return f"/api/v1/projects/{world.project.id}/members"


def _new_person(world, name: str):
    person = create_user(
        world.db,
        username=name,
        email=f"{name}@demo.example",
        name_zh=f"示範{name}",
    )
    world.db.commit()
    return person


def _events(world, event_type):
    world.db.expire_all()
    return list(
        world.db.scalars(
            select(AuditLog)
            .where(AuditLog.event_type == event_type)
            .order_by(AuditLog.created_at, AuditLog.id)
        )
    )


def test_member_api_matches_frontend_contract_fixture(perm_world):
    """RG-M22：前端測試 mock 的形狀就是真實 API 的形狀。"""
    fixture = json.loads(_FIXTURE.read_text(encoding="utf-8"))
    client = perm_world.client("manager")
    target = perm_world.user("stranger")
    add_body = {"user_id": str(target.id), "role_id": "viewer"}
    assert sorted(add_body) == fixture["add_request_keys"]
    created = client.post(_members(perm_world), json=add_body)
    assert created.status_code == 201, created.text
    assert sorted(created.json()) == fixture["member_write_response_keys"]
    set_body = {"role_id": "inspector"}
    assert sorted(set_body) == fixture["set_roles_request_keys"]
    replaced = client.put(
        f"{_members(perm_world)}/{target.id}/roles", json=set_body
    )
    assert replaced.status_code == 200
    assert sorted(replaced.json()) == fixture["member_write_response_keys"]
    listed = client.get(_members(perm_world))
    assert listed.status_code == 200
    assert listed.json(), "名冊不可為空，否則逐列欄位檢查什麼都沒驗"
    assert all(
        sorted(row) == fixture["member_list_item_keys"]
        for row in listed.json()
    )
    refused = client.post(
        _members(perm_world),
        json={"user_id": str(perm_world.user("target").id), "role_id": "x"},
    )
    expected = fixture["invalid_role_error"]
    assert refused.status_code == expected["status"]
    error = refused.json()["error"]
    assert error["code"] == expected["code"]
    assert error["fields"][0]["path"] == expected["path"]
    candidates = client.get(
        f"/api/v1/projects/{perm_world.project.id}/member-candidates",
        # stranger 前面已加入專案，候選清單不會再列他；改找尚未加入的 target。
        params={"q": "targ"},
    )
    assert candidates.status_code == 200, candidates.text
    assert sorted(candidates.json()) == fixture["candidate_page_keys"]
    assert candidates.json()["items"]
    assert all(
        sorted(item) == fixture["member_candidate_item_keys"]
        for item in candidates.json()["items"]
    )
    roles = client.get(
        f"/api/v1/projects/{perm_world.project.id}/assignable-roles"
    )
    assert roles.status_code == 200, roles.text
    assert roles.json()["items"]
    assert all(
        sorted(item) == fixture["assignable_role_item_keys"]
        for item in roles.json()["items"]
    )


def test_roster_and_candidate_query_counts_do_not_grow(perm_world):
    client = perm_world.client("manager")
    roster_url = _members(perm_world)
    candidates_url = (
        f"/api/v1/projects/{perm_world.project.id}/member-candidates"
    )
    roster_before, rows_before = select_count(client, roster_url)
    candidate_before, _ = select_count(
        client, candidates_url, limit=20, q="cand"
    )
    for index in range(6):
        person = _new_person(perm_world, f"grow{index}")
        add = client.post(
            roster_url,
            json={"user_id": str(person.id), "role_id": "viewer"},
        )
        assert add.status_code == 201, add.text
    for index in range(6):
        _new_person(perm_world, f"cand{index}")
    roster_after, rows_after = select_count(client, roster_url)
    candidate_after, _ = select_count(
        client, candidates_url, limit=20, q="cand"
    )
    assert rows_after == rows_before + 6
    assert roster_after == roster_before
    assert candidate_after == candidate_before


def test_candidate_search_paging_and_cross_company_rules(perm_world):
    client = perm_world.client("manager")
    url = f"/api/v1/projects/{perm_world.project.id}/member-candidates"
    for index in range(25):
        _new_person(perm_world, f"pagec{index:02}")
    # 候選人不限公司：不同公司的人員也可以被找到。
    from tests.db.conftest import create_root_user_with_company

    # perm_world 的操作者沒有公司，這裡先替他建公司 A，再建公司 B 的人。
    home = create_root_user_with_company(perm_world.db, "HCOMPANY")
    other_company = create_root_user_with_company(perm_world.db, "XCOMPANY")
    perm_world.user("manager").company_id = home.company_id
    perm_world.db.commit()
    # 操作者屬公司 A、被找的人屬另一家公司 B：證明候選不限公司。
    assert other_company.company_id is not None
    assert home.company_id != other_company.company_id
    assert perm_world.user("manager").company_id == home.company_id
    found = client.get(url, params={"q": other_company.username[:6]})
    assert found.status_code == 200
    assert str(other_company.id) in {i["id"] for i in found.json()["items"]}
    # 一頁最多 20 筆；超過 20 回 422（intents 07、ADM-R34）。
    # 帶 q 才能證明 422 是 limit 超限造成，而不是缺 q 湊巧失敗。
    too_many = client.get(url, params={"q": "pa", "limit": 21})
    assert too_many.status_code == 422
    # 缺 q 的 422 會指到 /q；limit 是 query 參數驗證，沒有欄位指標。
    assert too_many.json() == {"error": {"code": "request.validation_failed"}}
    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": 20, "q": "pagec"}
        if cursor:
            params["cursor"] = cursor
        page = client.get(url, params=params)
        assert page.status_code == 200, page.text
        body = page.json()
        assert len(body["items"]) <= 20
        seen.extend(item["id"] for item in body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert len(seen) == len(set(seen)) == 25
    # 關鍵字必填且至少 2 字（去頭尾空白後）：沒給、空白、一個字都 422，
    # 兩個字才可以（協調者決定，ADM-R34）。
    assert client.get(url).status_code == 422
    blank = client.get(url, params={"q": "   "})
    assert blank.status_code == 422
    assert blank.json()["error"]["fields"][0]["path"] == "/q"
    assert client.get(url, params={"q": "p"}).status_code == 422
    assert client.get(url, params={"q": " p "}).status_code == 422
    assert client.get(url, params={"q": "pa"}).status_code == 200
    # 跨專案管理者找經理候選人：同樣關鍵字至少 2 字、一頁最多 20 筆。
    manager_candidates = perm_world.client("all_projects_mgr").get(
        "/api/v1/projects/manager-candidates", params={"q": "st"}
    )
    assert manager_candidates.status_code == 200
    assert manager_candidates.json()["items"]
    assert (
        perm_world.client("all_projects_mgr")
        .get("/api/v1/projects/manager-candidates", params={"q": "s"})
        .status_code
        == 422
    )
    assert (
        perm_world.client("all_projects_mgr")
        .get(
            "/api/v1/projects/manager-candidates",
            params={"q": "st", "limit": 21},
        )
        .status_code
        == 422
    )


def test_batch_roles_cap_and_inactive_member_roll_back_the_whole_batch(
    perm_world,
):
    url = f"/api/v1/projects/{perm_world.project.id}/members:batch-roles"
    manager = perm_world.client("manager")
    too_many = manager.post(
        url,
        json={
            "items": [
                {"user_id": str(uuid4()), "role_id": "viewer"}
                for _ in range(201)
            ]
        },
    )
    assert too_many.status_code == 422
    # 被擋的原因必須是批次上限（指到 /items、field.too_long、附限額訊息），
    # 不能是別的 422 湊巧通過。
    error = too_many.json()["error"]
    assert error["fields"] == [{"path": "/items", "code": "field.too_long"}]
    assert error["details"] == ["一次最多選取 200 筆，請減少數量後再試。"]
    # 剛好 200 筆不被上限擋下（之後因成員不存在才失敗，但不是上限錯誤）。
    at_cap = manager.post(
        url,
        json={
            "items": [
                {"user_id": str(uuid4()), "role_id": "viewer"}
                for _ in range(200)
            ]
        },
    )
    assert at_cap.status_code == 422
    assert at_cap.json()["error"].get("details") != error["details"]
    assert at_cap.json()["error"].get("fields") != error["fields"]
    viewer = perm_world.user("viewer")
    inspector = perm_world.user("inspector")
    inspector.is_active = False
    perm_world.db.commit()
    failed = manager.post(
        url,
        json={
            "items": [
                {"user_id": str(viewer.id), "role_id": "engineer"},
                {"user_id": str(inspector.id), "role_id": "engineer"},
            ]
        },
    )
    assert failed.status_code == 422, failed.text
    perm_world.db.expire_all()
    roles = {
        member.user_id: member.role
        for member in perm_world.db.scalars(select(ProjectMember))
    }
    assert roles[viewer.id] == "viewer"
    assert roles[inspector.id] == "inspector"


def test_create_project_with_invalid_manager_leaves_no_project_or_audit(
    perm_world,
):
    client = perm_world.client("all_projects_mgr")
    projects_before = perm_world.db.scalar(
        select(func.count()).select_from(Project)
    )
    audits_before = perm_world.db.scalar(
        select(func.count()).select_from(AuditLog)
    )
    inactive = _new_person(perm_world, "inactivemgr")
    inactive.is_active = False
    perm_world.db.commit()
    for manager_id in (str(uuid4()), str(inactive.id)):
        response = client.post(
            "/api/v1/projects",
            json={
                "project_code": "ROLLBACK",
                "name": "回滾測試",
                "client_name": "業主",
                "site_location": "工地",
                "manager_user_id": manager_id,
            },
        )
        assert response.status_code == 422, response.text
        assert response.json()["error"]["fields"][0]["path"] == (
            "/manager_user_id"
        )
    perm_world.db.expire_all()
    assert (
        perm_world.db.scalar(select(func.count()).select_from(Project))
        == projects_before
    )
    assert (
        perm_world.db.scalar(select(func.count()).select_from(AuditLog))
        == audits_before
    )
    assert not [
        event
        for event in _events(perm_world, "project.created")
        if event.after.get("project_code") == "ROLLBACK"
    ]


def test_unmanaged_list_content_counts_and_paging(perm_world):
    """ADM-R36：只列沒有啟用中經理的專案，member_count 只算啟用人員。"""
    client = perm_world.client("all_projects_mgr")
    extra = []
    for index in range(3):
        project = Project(
            project_code=f"UNM{index}",
            name=f"無經理{index}",
            client_name="業主",
            site_location="工地",
            created_by=perm_world.user("admin").id,
            updated_by=perm_world.user("admin").id,
        )
        perm_world.db.add(project)
        extra.append(project)
    perm_world.db.flush()
    # 有經理但經理已停用 → 也算無經理；有啟用經理的專案不列。
    perm_world.db.add(
        ProjectMember(
            project_id=extra[0].id,
            user_id=perm_world.user("target").id,
            role="manager",
            created_by=perm_world.user("admin").id,
            updated_by=perm_world.user("admin").id,
        )
    )
    perm_world.user("target").is_active = False
    perm_world.db.commit()
    seen: list[dict] = []
    cursor = None
    while True:
        params = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        page = client.get("/api/v1/admin/projects/unmanaged", params=params)
        assert page.status_code == 200, page.text
        body = page.json()
        seen.extend(body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    ids = {item["id"] for item in seen}
    assert str(perm_world.project.id) not in ids
    assert str(perm_world.orphan.id) in ids
    assert {str(project.id) for project in extra} <= ids
    assert all(
        set(item) == {"id", "project_code", "name", "member_count"}
        for item in seen
    )
    stopped = next(item for item in seen if item["id"] == str(extra[0].id))
    assert stopped["member_count"] == 0
    assert len(ids) == len(seen)


def test_denied_manager_removals_are_audited_even_without_a_role(perm_world):
    """B2：移出被拒絕時 role 為空值，仍要寫獨立的拒絕稽核。"""
    other = perm_world.user("manager2")
    manager = perm_world.client("manager")
    denied = manager.delete(f"{_members(perm_world)}/{other.id}")
    assert denied.status_code == 422
    # 經理不能把自己移出（先擋經理保護，再擋自我操作）。
    me = perm_world.user("manager")
    own = manager.delete(f"{_members(perm_world)}/{me.id}")
    assert own.status_code == 422
    # 工程師沒有成員管理權，連移出自己也是 403。
    engineer = perm_world.user("engineer")
    engineer_removal = perm_world.client("engineer").delete(
        f"{_members(perm_world)}/{engineer.id}"
    )
    assert engineer_removal.status_code == 403
    events = _events(perm_world, "project_member.assignment_denied")
    protected = [
        event
        for event in events
        if event.after["reason"] == "manager_protected"
    ]
    assert {event.after["user_id"] for event in protected} >= {
        str(other.id),
        str(me.id),
    }
    assert protected
    assert all(event.after["role"] is None for event in protected)


def test_admin_transfer_for_another_manager_needs_a_reason(perm_world):
    path = f"/api/v1/projects/{perm_world.project.id}/manager-transfer"
    admin = perm_world.client("admin")
    body = {
        "to_user_id": str(perm_world.user("engineer").id),
        "from_user_id": str(perm_world.user("manager2").id),
    }
    missing = admin.post(path, json=body)
    assert missing.status_code == 422
    assert missing.json()["error"]["fields"] == [
        {"path": "/reason", "code": "field.required"}
    ]
    ok = admin.post(path, json={**body, "reason": "  專案人力重整  "})
    assert ok.status_code == 200, ok.text
    event = _events(perm_world, "project.manager_transferred")[-1]
    assert event.after["reason"] == "專案人力重整"
    # 經理自己交棒不需要原因。
    own = perm_world.client("manager").post(
        path, json={"to_user_id": str(perm_world.user("inspector").id)}
    )
    assert own.status_code == 200, own.text


def test_manager_assignment_to_existing_member_records_previous_role(
    perm_world,
):
    url = f"/api/v1/projects/{perm_world.orphan.id}/manager-assignment"
    viewer = perm_world.user("viewer")
    perm_world.db.add(
        ProjectMember(
            project_id=perm_world.orphan.id,
            user_id=viewer.id,
            role="viewer",
            created_by=perm_world.user("admin").id,
            updated_by=perm_world.user("admin").id,
        )
    )
    perm_world.db.commit()
    ok = perm_world.client("all_projects_mgr").post(
        url, json={"user_id": str(viewer.id)}
    )
    assert ok.status_code == 201, ok.text
    event = _events(perm_world, "project.manager_assigned")[-1]
    assert event.after["was_member"] is True
    assert event.after["previous_role"] == "viewer"


def test_manager_assignment_refuses_inactive_and_builtin_accounts(perm_world):
    url = f"/api/v1/projects/{perm_world.orphan.id}/manager-assignment"
    client = perm_world.client("all_projects_mgr")
    inactive = _new_person(perm_world, "assigninactive")
    inactive.is_active = False
    perm_world.db.commit()
    for user_id in (inactive.id, perm_world.user("admin").id, uuid4()):
        response = client.post(url, json={"user_id": str(user_id)})
        assert response.status_code == 422, (user_id, response.text)
    assert (
        perm_world.db.scalar(
            select(func.count())
            .select_from(ProjectMember)
            .where(ProjectMember.project_id == perm_world.orphan.id)
        )
        == 0
    )


def test_member_removal_and_batch_roles_are_manager_only(perm_world):
    base = _members(perm_world)
    target = perm_world.user("stranger")
    added = perm_world.client("manager").post(
        base, json={"user_id": str(target.id), "role_id": "viewer"}
    )
    assert added.status_code == 201
    for name in ("viewer", "inspector", "engineer"):
        client = perm_world.client(name)
        removal = client.delete(f"{base}/{target.id}")
        assert removal.status_code == 403, name
        batch = client.post(
            f"{base[: -len('/members')]}/members:batch-roles",
            json={"items": [{"user_id": str(target.id), "role_id": "viewer"}]},
        )
        assert batch.status_code == 403, name
    perm_world.db.expire_all()
    assert (
        perm_world.db.scalar(
            select(ProjectMember).where(ProjectMember.user_id == target.id)
        )
        is not None
    )


def test_inactive_other_managers_do_not_count_as_successors(perm_world):
    """Admin 降級經理時，另一位經理已停用就視為最後一位（裁定 2）。"""
    for name in ("manager2", "cross_and_manager"):
        perm_world.user(name).is_active = False
    perm_world.db.commit()
    me = perm_world.user("manager")
    demote = perm_world.client("admin").put(
        f"{_members(perm_world)}/{me.id}/roles",
        json={"role_id": "engineer", "reason": "調整人力"},
    )
    assert demote.status_code == 422
    assert demote.json()["error"]["code"] == "project.last_manager"
    remove = perm_world.client("admin").delete(
        f"{_members(perm_world)}/{me.id}", params={"reason": "調整人力"}
    )
    assert remove.status_code == 422
    assert remove.json()["error"]["code"] == "project.last_manager"


def test_reactivation_preview_counts_manager_projects(perm_world):
    manager = perm_world.user("manager")
    manager.is_active = False
    perm_world.db.commit()
    preview = perm_world.client("admin").get(
        f"/api/v1/users/{manager.id}/reactivation-preview"
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["manager_project_count"] == 1
    assert [
        (item["project_id"], item["role_id"], item["role_name"])
        for item in body["project_memberships"]
    ] == [(str(perm_world.project.id), "manager", "專案經理")]
    # manager2 仍是啟用中的經理：回去後的角色是工程師（#1071 裁定）。
    assert [
        (item["restored_role_id"], item["restored_role_name"])
        for item in body["project_memberships"]
    ] == [("engineer", "專案工程師")]


def test_admin_restore_demotes_manager_when_another_manager_is_active(
    perm_world,
):
    """專案已有其他啟用中經理：還原後以工程師回去並寫稽核（#1071）。"""
    manager = perm_world.user("manager")
    manager.is_active = False
    perm_world.db.commit()
    project_id = str(perm_world.project.id)
    restored = perm_world.client("admin").post(
        f"/api/v1/users/{manager.id}:reactivate",
        json={"restore": {"project_ids": [project_id], "task_ids": []}},
    )
    assert restored.status_code == 200, restored.text
    perm_world.db.expire_all()
    member = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == manager.id)
    )
    assert member is not None and member.role == "engineer"
    # 另一位經理不受影響，專案仍有經理。
    other = perm_world.db.scalar(
        select(ProjectMember).where(
            ProjectMember.user_id == perm_world.user("manager2").id
        )
    )
    assert other is not None and other.role == "manager"
    active = perm_world.db.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "user.active_changed",
            AuditLog.entity_id == manager.id,
        )
    ).all()
    assert [event.after["demoted_project_ids"] for event in active] == [
        [project_id]
    ]
    changed = perm_world.db.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "project_member.roles_changed",
            AuditLog.entity_id == member.id,
        )
    ).all()
    assert [(e.before["role"], e.after["role"]) for e in changed][-1] == (
        "manager",
        "engineer",
    )


def test_reactivation_keeps_manager_when_no_other_manager(perm_world):
    """沒有其他啟用中經理時，Admin 還原的經理仍是經理，不寫降級稽核。"""
    manager = perm_world.user("manager")
    for name in ("manager", "manager2", "cross_and_manager"):
        perm_world.user(name).is_active = False
    perm_world.db.commit()
    admin = perm_world.client("admin")
    preview = admin.get(f"/api/v1/users/{manager.id}/reactivation-preview")
    assert preview.status_code == 200, preview.text
    assert [
        item["restored_role_id"]
        for item in preview.json()["project_memberships"]
    ] == ["manager"]
    people = perm_world.client("people_mgr").get(
        f"/api/v1/users/{manager.id}/reactivation-preview"
    )
    assert people.json()["manager_demoted_count"] == 0
    restored = admin.post(
        f"/api/v1/users/{manager.id}:reactivate",
        json={
            "restore": {
                "project_ids": [str(perm_world.project.id)],
                "task_ids": [],
            }
        },
    )
    assert restored.status_code == 200, restored.text
    perm_world.db.expire_all()
    kept = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == manager.id)
    )
    assert kept is not None and kept.role == "manager"


def test_people_manager_preview_is_counts_only(perm_world):
    """B3：人員管理者只看數量與角色名稱，不看專案與任務內容。"""
    manager = perm_world.user("manager")
    manager.is_active = False
    perm_world.db.commit()
    people = perm_world.client("people_mgr")
    preview = people.get(f"/api/v1/users/{manager.id}/reactivation-preview")
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert set(body) == {
        "user_id",
        "username",
        "management_rights",
        "is_admin",
        "manager_project_count",
        "manager_demoted_count",
        "project_count",
        "role_summary",
        "task_count",
    }
    assert body["manager_project_count"] == 1
    # manager2 仍在任，所以回去後改為工程師；只給數量（#1071 裁定）。
    assert body["manager_demoted_count"] == 1
    assert body["project_count"] == 1
    assert body["role_summary"] == [
        {"role_id": "manager", "role_name": "專案經理", "count": 1}
    ]
    assert perm_world.project.name not in preview.text
    assert perm_world.project.project_code not in preview.text
    # 不能逐項勾選（看不到名稱）；只能全部還原或全部不還原。
    picked = people.post(
        f"/api/v1/users/{manager.id}:reactivate",
        json={
            "restore": {
                "project_ids": [str(perm_world.project.id)],
                "task_ids": [],
            }
        },
    )
    assert picked.status_code == 422
    restored = people.post(
        f"/api/v1/users/{manager.id}:reactivate",
        json={
            "restore": {"project_ids": [], "task_ids": [], "restore_all": True}
        },
    )
    assert restored.status_code == 200, restored.text
    perm_world.db.expire_all()
    kept = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == manager.id)
    )
    # 專案已有另一位啟用中經理（manager2），所以以工程師回去。
    assert kept is not None and kept.role == "engineer"


def test_people_manager_restore_none_removes_memberships(perm_world):
    viewer = perm_world.user("viewer")
    viewer.is_active = False
    perm_world.db.commit()
    people = perm_world.client("people_mgr")
    restored = people.post(
        f"/api/v1/users/{viewer.id}:reactivate",
        json={"restore": {"project_ids": [], "task_ids": []}},
    )
    assert restored.status_code == 200, restored.text
    perm_world.db.expire_all()
    assert (
        perm_world.db.scalar(
            select(ProjectMember).where(ProjectMember.user_id == viewer.id)
        )
        is None
    )


def test_people_manager_cannot_restore_none_for_a_project_manager(perm_world):
    """人員管理者對經理目標選「全部不還原」會移出經理，只有 Admin 能做
    （裁定 2、9）：回 422 且不動任何資料，也不啟用帳號。
    """
    manager = perm_world.user("manager")
    manager.is_active = False
    perm_world.db.commit()
    refused = perm_world.client("people_mgr").post(
        f"/api/v1/users/{manager.id}:reactivate",
        json={"restore": {"project_ids": [], "task_ids": []}},
    )
    assert refused.status_code == 422, refused.text
    assert "此人是專案經理，移出經理須由系統管理員處理" in refused.text
    perm_world.db.expire_all()
    assert perm_world.db.get(type(manager), manager.id).is_active is False
    kept = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == manager.id)
    )
    assert kept is not None and kept.role == "manager"
    # Admin 仍可選擇不還原（移出經理由 Admin 負責）。
    assert (
        perm_world.client("admin")
        .post(
            f"/api/v1/users/{manager.id}:reactivate",
            json={"restore": {"project_ids": [], "task_ids": []}},
        )
        .status_code
        == 200
    )


def test_restore_all_cannot_be_mixed_with_picked_ids(perm_world):
    viewer = perm_world.user("viewer")
    viewer.is_active = False
    perm_world.db.commit()
    mixed = perm_world.client("admin").post(
        f"/api/v1/users/{viewer.id}:reactivate",
        json={
            "restore": {
                "project_ids": [str(perm_world.project.id)],
                "task_ids": [],
                "restore_all": True,
            }
        },
    )
    assert mixed.status_code == 422, mixed.text


def test_manager_change_reason_errors_are_distinct(perm_world):
    """原因沒填回 ``field.required``，過長回 ``field.too_long``，兩者都
    指向 ``/reason``（Admin 降級經理，裁定 2）。
    """
    admin = perm_world.client("admin")
    url = (
        f"/api/v1/projects/{perm_world.project.id}/members/"
        f"{perm_world.user('manager').id}/roles"
    )
    missing = admin.put(url, json={"role_id": "engineer"})
    assert missing.status_code == 422, missing.text
    assert missing.json()["error"]["fields"][0] == {
        "path": "/reason",
        "code": "field.required",
    }
    too_long = admin.put(
        url, json={"role_id": "engineer", "reason": "長" * 501}
    )
    assert too_long.status_code == 422, too_long.text
    field = too_long.json()["error"]["fields"][0]
    assert field["path"].endswith("/reason")
    assert field["code"] == "field.too_long"
