"""專案成員 API：單一固定角色、經理保護與轉移（DOM-R19、DOM-R67、
DOM-R70、ADM-R26、ADM-R27）。
"""

from uuid import uuid4

from sqlalchemy import select

from app.models import AuditLog, ProjectMember


def _members(world):
    return f"/api/v1/projects/{world.project.id}/members"


def _events(world, event_type):
    world.db.expire_all()
    return list(
        world.db.scalars(
            select(AuditLog)
            .where(AuditLog.event_type == event_type)
            .order_by(AuditLog.created_at, AuditLog.id)
        )
    )


def test_manager_adds_member_with_one_fixed_role_and_audit(perm_world):
    target = perm_world.user("stranger")
    response = perm_world.client("manager").post(
        _members(perm_world),
        json={"user_id": str(target.id), "role_id": "inspector"},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["role_id"] == "inspector"
    assert body["role_name"] == "專案查核人員"
    [event] = [
        item
        for item in _events(perm_world, "project_member.roles_changed")
        if item.entity_id.hex == body["id"].replace("-", "")
    ]
    assert event.before["role"] is None
    assert event.after["role"] == "inspector"
    assert event.created_by == perm_world.user("manager").id
    # 加入直接生效：對方立刻能讀專案內容。
    assert (
        perm_world.client("stranger")
        .get(f"/api/v1/projects/{perm_world.project.id}")
        .status_code
        == 200
    )


def test_admin_can_add_members_too(perm_world):
    response = perm_world.client("admin").post(
        _members(perm_world),
        json={
            "user_id": str(perm_world.user("stranger").id),
            "role_id": "viewer",
        },
    )
    assert response.status_code == 201


def test_member_add_errors(perm_world):
    client = perm_world.client("manager")
    path = _members(perm_world)
    stranger = perm_world.user("stranger")
    duplicate = client.post(
        path,
        json={
            "user_id": str(perm_world.user("viewer").id),
            "role_id": "viewer",
        },
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "project.member_conflict"
    for bad in ("", "admin", "Viewer", "custom"):
        response = client.post(
            path, json={"user_id": str(stranger.id), "role_id": bad}
        )
        assert response.status_code == 422, bad
        assert response.json()["error"]["fields"] == [
            {"path": "/role_id", "code": "field.invalid"}
        ]
    # 舊的多角色欄位不再被接受。
    legacy = client.post(
        path, json={"user_id": str(stranger.id), "role_ids": [str(uuid4())]}
    )
    assert legacy.status_code == 422
    missing = client.post(
        path, json={"user_id": str(uuid4()), "role_id": "viewer"}
    )
    assert missing.status_code == 404
    perm_world.user("stranger").is_active = False
    perm_world.db.commit()
    inactive = client.post(
        path, json={"user_id": str(stranger.id), "role_id": "viewer"}
    )
    assert inactive.status_code == 422
    assert not [
        member
        for member in perm_world.db.scalars(select(ProjectMember))
        if member.user_id == stranger.id
    ]


def test_role_change_is_single_valued_and_audited(perm_world):
    target = perm_world.user("viewer")
    path = f"{_members(perm_world)}/{target.id}/roles"
    client = perm_world.client("manager")
    changed = client.put(path, json={"role_id": "engineer"})
    assert changed.status_code == 200, changed.text
    assert changed.json()["role_id"] == "engineer"
    same = client.put(path, json={"role_id": "engineer"})
    assert same.status_code == 200
    events = [
        event
        for event in _events(perm_world, "project_member.roles_changed")
        if event.before.get("role") == "viewer"
    ]
    assert len(events) == 1
    assert events[0].after["role"] == "engineer"
    for bad in ({"role_ids": ["engineer"]}, {"role_id": ["engineer"]}, {}):
        assert client.put(path, json=bad).status_code == 422
    missing = client.put(
        f"{_members(perm_world)}/{uuid4()}/roles", json={"role_id": "viewer"}
    )
    assert missing.status_code == 404


def test_manager_cannot_change_own_role_but_admin_can_edit_others(perm_world):
    me = perm_world.user("manager")
    response = perm_world.client("manager").put(
        f"{_members(perm_world)}/{me.id}/roles", json={"role_id": "engineer"}
    )
    assert response.status_code == 422
    assert (
        response.json()["error"]["code"] == "project.member_self_role_change"
    )
    denied = _events(perm_world, "project_member.assignment_denied")
    assert denied and denied[-1].after["reason"] == "self_role_change"
    assert denied[-1].after["role"] == "engineer"


def test_managers_cannot_demote_or_remove_each_other(perm_world):
    other = perm_world.user("manager2")
    path = f"{_members(perm_world)}/{other.id}"
    manager = perm_world.client("manager")
    demote = manager.put(
        f"{path}/roles", json={"role_id": "viewer", "reason": "想換人"}
    )
    assert demote.status_code == 422
    assert demote.json()["error"]["code"] == "project.manager_protected"
    remove = manager.delete(path, params={"reason": "想換人"})
    assert remove.status_code == 422
    assert remove.json()["error"]["code"] == "project.manager_protected"
    perm_world.db.expire_all()
    member = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == other.id)
    )
    assert member is not None and member.role == "manager"
    reasons = {
        event.after["reason"]
        for event in _events(perm_world, "project_member.assignment_denied")
    }
    assert "manager_protected" in reasons


def test_admin_demotes_a_manager_with_reason_and_audit(perm_world):
    other = perm_world.user("manager2")
    path = f"{_members(perm_world)}/{other.id}/roles"
    admin = perm_world.client("admin")
    # 沒有原因：422 指到 /reason，什麼都不變。
    for body in (
        {"role_id": "engineer"},
        {"role_id": "engineer", "reason": "  "},
    ):
        missing = admin.put(path, json=body)
        assert missing.status_code == 422, body
        assert missing.json()["error"]["fields"] == [
            {"path": "/reason", "code": "field.required"}
        ]
    ok = admin.put(
        path,
        json={
            "role_id": "engineer",
            "reason": "經理異動，專案改由一位經理負責",
        },
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["role_id"] == "engineer"
    event = [
        item
        for item in _events(perm_world, "project_member.roles_changed")
        if item.after.get("reason")
    ][-1]
    assert event.before["role"] == "manager"
    assert event.after["role"] == "engineer"
    assert event.after["reason"] == "經理異動，專案改由一位經理負責"
    assert event.created_by == perm_world.user("admin").id


def test_admin_removes_a_manager_with_reason_but_not_the_last_one(perm_world):
    admin = perm_world.client("admin")
    second = perm_world.user("manager2")
    first = perm_world.user("manager")
    no_reason = admin.delete(f"{_members(perm_world)}/{second.id}")
    assert no_reason.status_code == 422
    # 測試世界裡還有一位同時持有管理權的經理，先一併調離。
    for leaving in (second, perm_world.user("cross_and_manager")):
        removed = admin.delete(
            f"{_members(perm_world)}/{leaving.id}",
            params={"reason": "調離專案"},
        )
        assert removed.status_code == 204
    [event] = [
        item
        for item in _events(perm_world, "project_member.removed")
        if item.before["user_id"] == str(second.id)
    ]
    assert event.before["reason"] == "調離專案"
    # 只剩一位經理：降級或移出都被擋（必須先指定接手者）。
    last_remove = admin.delete(
        f"{_members(perm_world)}/{first.id}", params={"reason": "調離專案"}
    )
    assert last_remove.status_code == 422
    assert last_remove.json()["error"]["code"] == "project.last_manager"
    last_demote = admin.put(
        f"{_members(perm_world)}/{first.id}/roles",
        json={"role_id": "engineer", "reason": "調離專案"},
    )
    assert last_demote.status_code == 422
    assert last_demote.json()["error"]["code"] == "project.last_manager"
    perm_world.db.expire_all()
    still = perm_world.db.scalar(
        select(ProjectMember).where(ProjectMember.user_id == first.id)
    )
    assert still is not None and still.role == "manager"


def test_remove_member_writes_one_removed_event(perm_world):
    target = perm_world.user("inspector")
    response = perm_world.client("manager").delete(
        f"{_members(perm_world)}/{target.id}"
    )
    assert response.status_code == 204
    [event] = [
        item
        for item in _events(perm_world, "project_member.removed")
        if item.before["user_id"] == str(target.id)
    ]
    assert event.before["role"] == "inspector"
    assert event.after is None
    assert (
        perm_world.client("inspector")
        .get(f"/api/v1/projects/{perm_world.project.id}")
        .status_code
        == 403
    )
    assert (
        perm_world.client("manager")
        .delete(f"{_members(perm_world)}/{uuid4()}")
        .status_code
        == 404
    )


def test_batch_role_replacement_is_atomic(perm_world):
    path = f"{_members(perm_world)[: -len('/members')]}/members:batch-roles"
    viewer = perm_world.user("viewer")
    inspector = perm_world.user("inspector")
    ok = perm_world.client("manager").post(
        path,
        json={
            "items": [
                {"user_id": str(viewer.id), "role_id": "inspector"},
                {"user_id": str(inspector.id), "role_id": "engineer"},
            ]
        },
    )
    assert ok.status_code == 200, ok.text
    assert [item["role_id"] for item in ok.json()["items"]] == [
        "inspector",
        "engineer",
    ]
    # 其中一筆是經理降級 -> 全批回滾。
    failed = perm_world.client("manager").post(
        path,
        json={
            "items": [
                {"user_id": str(viewer.id), "role_id": "viewer"},
                {
                    "user_id": str(perm_world.user("manager2").id),
                    "role_id": "viewer",
                },
            ]
        },
    )
    assert failed.status_code == 422
    perm_world.db.expire_all()
    roles = {
        member.user_id: member.role
        for member in perm_world.db.scalars(select(ProjectMember))
    }
    assert roles[viewer.id] == "inspector"
    for payload in (
        {"items": []},
        {
            "items": [
                {"user_id": str(viewer.id), "role_id": "viewer"},
                {"user_id": str(viewer.id), "role_id": "engineer"},
            ]
        },
        {"items": [{"user_id": str(viewer.id), "role_id": "bogus"}]},
        {"items": [{"user_id": str(uuid4()), "role_id": "viewer"}]},
    ):
        response = perm_world.client("manager").post(path, json=payload)
        assert response.status_code == 422, payload


def test_manager_transfer_swaps_roles_atomically(perm_world):
    path = f"/api/v1/projects/{perm_world.project.id}/manager-transfer"
    target = perm_world.user("engineer")
    response = perm_world.client("manager").post(
        path, json={"to_user_id": str(target.id)}
    )
    assert response.status_code == 200, response.text
    roles = {
        item["user_id"]: item["role_id"] for item in response.json()["items"]
    }
    assert roles == {
        str(perm_world.user("manager").id): "engineer",
        str(target.id): "manager",
    }
    [event] = _events(perm_world, "project.manager_transferred")
    assert event.project_id == perm_world.project.id
    assert event.after["to_role"] == "manager"
    # 交棒的人不再是經理：不能再轉移或管理成員。
    again = perm_world.client("manager").post(
        path, json={"to_user_id": str(perm_world.user("viewer").id)}
    )
    assert again.status_code == 403


def test_manager_transfer_errors_change_nothing(perm_world):
    path = f"/api/v1/projects/{perm_world.project.id}/manager-transfer"
    manager = perm_world.client("manager")
    for body in (
        {"to_user_id": str(perm_world.user("stranger").id)},
        {"to_user_id": str(perm_world.user("manager2").id)},
        {"to_user_id": str(perm_world.user("manager").id)},
        {"to_user_id": str(uuid4())},
    ):
        response = manager.post(path, json=body)
        assert response.status_code == 422, body
        assert (
            response.json()["error"]["code"]
            == "project.manager_transfer_invalid"
        )
    # 經理只能轉移自己的責任；Admin 必須指定交棒者。
    other = manager.post(
        path,
        json={
            "to_user_id": str(perm_world.user("viewer").id),
            "from_user_id": str(perm_world.user("manager2").id),
        },
    )
    assert other.status_code == 403
    admin_missing = perm_world.client("admin").post(
        path, json={"to_user_id": str(perm_world.user("viewer").id)}
    )
    assert admin_missing.status_code == 422
    admin_ok = perm_world.client("admin").post(
        path,
        json={
            "to_user_id": str(perm_world.user("viewer").id),
            "from_user_id": str(perm_world.user("manager2").id),
            "previous_manager_role": "inspector",
            "reason": "專案人力重整",
        },
    )
    assert admin_ok.status_code == 200, admin_ok.text
    assert not _events(perm_world, "project_member.roles_changed") or all(
        event.after["role"] != "manager"
        for event in _events(perm_world, "project_member.roles_changed")
        if event.after.get("user_id") == str(perm_world.user("viewer").id)
    )


def test_member_candidates_expose_only_roster_fields(perm_world):
    client = perm_world.client("manager")
    response = client.get(
        f"/api/v1/projects/{perm_world.project.id}/member-candidates",
        params={"q": "st"},
    )
    assert response.status_code == 200
    items = response.json()["items"]
    assert items
    for item in items:
        assert set(item) == {"id", "username", "name_zh", "company_name"}
    ids = {item["id"] for item in items}
    assert str(perm_world.user("stranger").id) in ids
    assert str(perm_world.user("viewer").id) not in ids
    assert str(perm_world.user("admin").id) not in ids


def test_assignable_roles_and_roles_directory(perm_world):
    base = f"/api/v1/projects/{perm_world.project.id}"
    assignable = perm_world.client("manager").get(f"{base}/assignable-roles")
    assert [item["id"] for item in assignable.json()["items"]] == [
        "viewer",
        "inspector",
        "engineer",
        "manager",
    ]
    for item in assignable.json()["items"]:
        assert set(item) == {"id", "name", "role_key", "description"}
        assert "permission_codes" not in item
        assert "is_assignable" not in item
        assert "is_external_allowed" not in item


def test_manager_candidates_for_creating_projects(perm_world):
    path = "/api/v1/projects/manager-candidates"
    ok = perm_world.client("all_projects_mgr").get(path, params={"q": "stran"})
    assert ok.status_code == 200
    assert [item["username"] for item in ok.json()["items"]] == ["stranger"]
    for who in ("manager", "people_mgr", "template_mgr", "stranger"):
        denied = perm_world.client(who).get(path, params={"q": "st"})
        assert denied.status_code == 403
    admin = perm_world.client("admin").get(path, params={"q": "st"})
    assert admin.status_code == 200
    assert admin.json()["items"]
    assert all(item["username"] != "admin" for item in admin.json()["items"])


def test_transfer_default_role_choice_and_leaving_the_project(perm_world):
    path = f"/api/v1/projects/{perm_world.project.id}/manager-transfer"
    # 預設改為專案工程師（已由第一個轉移測試覆蓋）；這裡改選其他角色。
    chosen = perm_world.client("manager").post(
        path,
        json={
            "to_user_id": str(perm_world.user("engineer").id),
            "previous_manager_role": "viewer",
        },
    )
    assert chosen.status_code == 200, chosen.text
    roles = {
        item["user_id"]: item["role_id"] for item in chosen.json()["items"]
    }
    assert roles[str(perm_world.user("manager").id)] == "viewer"
    # 原經理也可退出專案（只回接任者）。
    leave = perm_world.client("manager2").post(
        path,
        json={
            "to_user_id": str(perm_world.user("inspector").id),
            "leave_project": True,
        },
    )
    assert leave.status_code == 200, leave.text
    assert [item["role_id"] for item in leave.json()["items"]] == ["manager"]
    perm_world.db.expire_all()
    gone = perm_world.db.scalar(
        select(ProjectMember).where(
            ProjectMember.user_id == perm_world.user("manager2").id
        )
    )
    assert gone is None
    event = _events(perm_world, "project.manager_transferred")[-1]
    assert event.after["from_role"] is None
    # 目標必須是啟用中人員。
    inactive = perm_world.user("viewer")
    inactive.is_active = False
    perm_world.db.commit()
    refused = perm_world.client("admin").post(
        path,
        json={
            "to_user_id": str(inactive.id),
            "from_user_id": str(perm_world.user("inspector").id),
            "reason": "專案人力重整",
        },
    )
    assert refused.status_code == 422
    assert (
        refused.json()["error"]["code"] == "project.manager_transfer_invalid"
    )
