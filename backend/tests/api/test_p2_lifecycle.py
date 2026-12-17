"""驗收 P2 人員管理範圍與帳號、公司生命週期 API。"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, text, update
from sqlalchemy.engine import Engine as SQLAlchemyEngine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.api.v1 import auth as auth_api
from app.auth import login as login_module
from app.auth.passwords import hash_password
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.models import (
    AuditLog,
    AuthSession,
    Company,
    CompanyContact,
    CompanyIdentifierReservation,
    InspectionPlan,
    InspectionTask,
    LoginCounter,
    LoginFailure,
    ProjectMember,
    ProjectMemberRole,
    Report,
    ReportCompanyRoleMapping,
    ReportSeries,
    ReportTemplate,
    ReportTemplateVersion,
    Role,
    RolePermission,
    User,
    UserModulePermission,
    UserPassword,
)
from app.services import user_lifecycle
from app.services.companies import (
    DeletedCompanyError,
    _company_reference_count,
    create_company,
)
from app.services.company_profile import update_profile
from app.services.project_members import add_project_member
from app.services.projects import create_project
from app.services.user_lifecycle import _user_reference_count
from app.services.users import CompanyNotActiveError, create_user
from tests.db.conftest import create_root_user_with_company


def test_reference_tracker_retains_targets_until_outer_transaction_ends(
    db_session, make_client
):
    """同一交易重用已解析目標，並在根交易結束後釋放強引用。"""
    make_client()
    target = create_root_user_with_company(db_session, "P2REFKEEP")
    source = create_root_user_with_company(db_session, "P2REFSOURCE")
    target.has_ever_been_referenced = False
    db_session.commit()

    source.updated_by = target.id
    source.name_zh = "一般欄位修改"
    db_session.flush()

    retained = db_session.info.get("historical_reference_targets")
    assert retained is not None
    assert retained[(User, target.id)] is target
    assert target.has_ever_been_referenced is True

    db_session.commit()
    assert "historical_reference_targets" not in db_session.info


def test_reference_tracker_retains_company_targets_until_commit(
    db_session, make_client
):
    """公司 FK 也強引用已解析目標，且根交易提交後釋放。"""
    make_client()
    target = create_root_user_with_company(db_session, "P2REFCOMP")
    source = create_root_user_with_company(db_session, "P2REFCOMPSRC")
    company = db_session.get(Company, target.company_id)
    assert company is not None
    company.has_ever_been_referenced = False
    db_session.commit()

    source.company_id = company.id
    db_session.flush()

    retained = db_session.info.get("historical_reference_targets")
    assert retained is not None
    assert retained[(Company, company.id)] is company
    assert company.has_ever_been_referenced is True

    db_session.commit()
    assert "historical_reference_targets" not in db_session.info


def test_reference_tracker_nested_rollback_rechecks_reference_target(
    db_session, make_client
):
    """巢狀回滾不清除根交易目標，後續 flush 仍重新標記引用。"""
    make_client()
    target = create_root_user_with_company(db_session, "P2REFNEST")
    source = create_root_user_with_company(db_session, "P2REFNESTSRC")
    target.has_ever_been_referenced = False
    db_session.commit()

    nested = db_session.begin_nested()
    source.updated_by = target.id
    db_session.flush()
    assert target.has_ever_been_referenced is True
    assert (
        db_session.info["historical_reference_targets"][(User, target.id)]
        is target
    )

    nested.rollback()
    db_session.expire(target, ["has_ever_been_referenced"])
    assert target.has_ever_been_referenced is False
    assert "historical_reference_targets" in db_session.info

    source.updated_by = target.id
    db_session.flush()
    assert target.has_ever_been_referenced is True
    db_session.commit()
    assert "historical_reference_targets" not in db_session.info


@pytest.mark.parametrize("ending", ["rollback", "close"])
def test_reference_tracker_releases_targets_on_rollback_and_close(
    db_session, make_client, ending
):
    """根交易回滾或 Session 關閉都釋放暫存的 ORM 強引用。"""
    make_client()
    target = create_root_user_with_company(db_session, "P2REFEND")
    source = create_root_user_with_company(db_session, "P2REFENDSRC")
    target.has_ever_been_referenced = False
    db_session.commit()

    source.updated_by = target.id
    db_session.flush()
    assert "historical_reference_targets" in db_session.info

    if ending == "rollback":
        db_session.rollback()
    else:
        db_session.close()

    assert "historical_reference_targets" not in db_session.info


def _client(user: User, db_session, make_client) -> TestClient:
    """建立指定登入者的 API client。"""
    _session, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def _admin(db_session) -> User:
    """建立符合內建 Admin 約束的測試操作者。"""
    admin = create_root_user_with_company(db_session, "P2ADMIN")
    admin.username = "admin"
    admin.is_system = True
    admin.is_admin = True
    admin.company_id = None
    admin.employee_no = None
    admin.department = None
    admin.location = None
    admin.name_en = None
    admin.name_zh = None
    admin.email = None
    db_session.flush()
    return admin


@pytest.mark.parametrize("submitted_password", ["Demo-Pass-123!", "wrong"])
def test_password_change_cannot_recreate_credentials_after_user_retirement(
    db_session, engine, make_client, monkeypatch, submitted_password
):
    """退場交易提交後，在途改密碼不得重建密碼、登入狀態或計數。"""
    actor = _admin(db_session)
    user = create_user(
        db_session,
        username="p2passwordrace",
        email="p2passwordrace@example.test",
        name_zh="改密碼競態",
        is_external_collaborator=False,
    )
    user.has_ever_been_referenced = True
    db_session.add(
        UserPassword(
            user_id=user.id,
            password_hash=hash_password("Demo-Pass-123!"),
            must_change_password=False,
            created_by=user.id,
            updated_by=user.id,
        )
    )
    db_session.commit()
    _login_session, token = create_session(db_session, user)
    db_session.commit()
    user_id = user.id
    actor_id = actor.id
    admin_client = _client(actor, db_session, make_client)

    interleaved = False
    original_wait = auth_api.wait_for_sqlite_login_write_lock

    def retire_before_user_lock(session):
        nonlocal interleaved
        if not interleaved:
            interleaved = True
            disabled = admin_client.put(
                f"/api/v1/users/{user_id}/active",
                json={"is_active": False},
            )
            assert disabled.status_code == 200, disabled.text
            deleted = admin_client.request(
                "DELETE",
                f"/api/v1/users/{user_id}",
                json={"confirmation_name": "p2passwordrace"},
            )
            assert deleted.status_code == 200, deleted.text
        original_wait(session)

    monkeypatch.setattr(
        auth_api,
        "wait_for_sqlite_login_write_lock",
        retire_before_user_lock,
    )
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    response = client.post(
        "/api/v1/auth/password",
        json={
            "current_password": submitted_password,
            "new_password": "Demo-New-Pass1",
        },
    )

    assert interleaved
    assert response.status_code == 401, response.text
    db_session.expire_all()
    retired = db_session.get(User, user_id)
    assert retired is not None and retired.deleted_at is not None
    for model in (UserPassword, AuthSession, LoginCounter, LoginFailure):
        assert (
            db_session.scalar(
                select(func.count())
                .select_from(model)
                .where(model.user_id == user_id)
            )
            == 0
        )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.entity_id == user_id,
                AuditLog.event_type == "user.password_set",
            )
        )
        == 0
    )
    assert (
        db_session.scalar(
            select(AuditLog.created_by).where(
                AuditLog.entity_id == user_id,
                AuditLog.event_type == "user.deleted",
            )
        )
        == actor_id
    )


@pytest.mark.parametrize("submitted_password", ["Demo-Pass-123!", "wrong"])
def test_login_cannot_create_state_after_user_retirement(
    db_session, engine, make_client, monkeypatch, submitted_password
):
    """讀取密碼後若帳號已退場，登入不得新增 Session 或計數。"""
    actor = _admin(db_session)
    user = create_user(
        db_session,
        username="p2loginrace",
        email="p2loginrace@example.test",
        name_zh="登入競態",
        is_external_collaborator=False,
    )
    user.has_ever_been_referenced = True
    db_session.add(
        UserPassword(
            user_id=user.id,
            password_hash=hash_password("Demo-Pass-123!"),
            must_change_password=False,
            created_by=user.id,
            updated_by=user.id,
        )
    )
    db_session.commit()
    user_id = user.id
    actor_id = actor.id
    admin_client = _client(actor, db_session, make_client)

    interleaved = False
    original_wait = login_module.wait_for_sqlite_login_write_lock

    def retire_before_user_lock(session):
        nonlocal interleaved
        if not interleaved:
            interleaved = True
            disabled = admin_client.put(
                f"/api/v1/users/{user_id}/active",
                json={"is_active": False},
            )
            assert disabled.status_code == 200, disabled.text
            deleted = admin_client.request(
                "DELETE",
                f"/api/v1/users/{user_id}",
                json={"confirmation_name": "p2loginrace"},
            )
            assert deleted.status_code == 200, deleted.text
        original_wait(session)

    monkeypatch.setattr(
        login_module,
        "wait_for_sqlite_login_write_lock",
        retire_before_user_lock,
    )
    response = make_client().post(
        "/api/v1/auth/login",
        json={
            "login": "p2loginrace",
            "password": submitted_password,
        },
    )

    assert interleaved
    assert response.status_code == 401, response.text
    db_session.expire_all()
    retired = db_session.get(User, user_id)
    assert retired is not None and retired.deleted_at is not None
    for model in (UserPassword, AuthSession, LoginCounter, LoginFailure):
        assert (
            db_session.scalar(
                select(func.count())
                .select_from(model)
                .where(model.user_id == user_id)
            )
            == 0
        )
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.entity_id == user_id,
                AuditLog.event_type == "user.password_set",
            )
        )
        == 0
    )
    assert (
        db_session.scalar(
            select(AuditLog.created_by).where(
                AuditLog.entity_id == user_id,
                AuditLog.event_type == "user.deleted",
            )
        )
        == actor_id
    )


def test_people_manager_company_user_routes_hide_and_protect_admins(
    db_session, make_client
):
    _admin(db_session)
    manager = create_user(
        db_session,
        username="p2companymanager",
        email="p2companymanager@demo.example",
        name_zh="公司管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    company_owner = create_root_user_with_company(db_session, "P2COWNER")
    company = db_session.get(Company, company_owner.company_id)
    assert company is not None
    company_owner.is_active = False
    admin_target = create_user(
        db_session,
        username="p2companyadmin",
        email="p2companyadmin@demo.example",
        name_zh="管理員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    admin_target.is_admin = True
    ordinary = create_user(
        db_session,
        username="p2companyordinary",
        email="p2companyordinary@demo.example",
        name_zh="一般人員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    db_session.commit()
    client = _client(manager, db_session, make_client)

    active = client.get(f"/api/v1/companies/{company.id}/active-users")
    all_people = client.get(f"/api/v1/companies/{company.id}/users")
    assert active.status_code == 200, active.text
    assert all_people.status_code == 200, all_people.text
    assert active.json()["count"] == 1
    assert [row["id"] for row in active.json()["users"]] == [str(ordinary.id)]
    assert all(row["deleted_at"] is None for row in all_people.json()["items"])
    all_items = {
        row["id"]: row["is_active"] for row in all_people.json()["items"]
    }
    assert all_items == {str(company_owner.id): False, str(ordinary.id): True}

    single = client.put(
        f"/api/v1/companies/{company.id}/active",
        json={"is_active": False, "disable_user_ids": [str(admin_target.id)]},
    )
    batch = client.post(
        "/api/v1/companies:batch-status",
        json={
            "items": [
                {
                    "company_id": str(company.id),
                    "is_active": False,
                    "disable_user_ids": [str(admin_target.id)],
                }
            ]
        },
    )
    assert single.status_code == 404
    assert batch.status_code == 404
    db_session.refresh(admin_target)
    db_session.refresh(company)
    assert admin_target.is_active is True
    assert company.is_active is True


def test_people_manager_can_manage_company_vendor_and_contacts(
    db_session, make_client
):
    _admin(db_session)
    company = create_company(db_session, name="P2供應商權限公司")
    manager = create_user(
        db_session,
        username="p2vendorpeople",
        email="p2vendorpeople@demo.example",
        name_zh="公司資料管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    ordinary = create_user(
        db_session,
        username="p2vendorordinary",
        email="p2vendorordinary@demo.example",
        name_zh="無權人員",
        is_external_collaborator=False,
    )
    db_session.commit()
    manager_client = _client(manager, db_session, make_client)
    ordinary_client = _client(ordinary, db_session, make_client)
    path = f"/api/v1/companies/{company.id}"

    assert manager_client.get(f"{path}/vendor-profile").status_code == 200
    updated = manager_client.patch(
        f"{path}/vendor-profile", json={"vendor_code": "P2-MANAGED"}
    )
    assert updated.status_code == 200, updated.text
    assert manager_client.get(f"{path}/contacts").json() == {"items": []}
    contacts = manager_client.put(
        f"{path}/contacts",
        json={
            "items": [
                {
                    "name": "窗口甲",
                    "phone": "0912345678",
                    "is_primary": True,
                }
            ]
        },
    )
    assert contacts.status_code == 200, contacts.text
    assert contacts.json()["items"][0]["name"] == "窗口甲"
    assert ordinary_client.get(f"{path}/vendor-profile").status_code == 403
    assert ordinary_client.get(f"{path}/contacts").status_code == 403
    assert (
        ordinary_client.put(f"{path}/contacts", json={"items": []}).status_code
        == 403
    )


def test_deleted_company_rejects_all_company_subresource_writes(
    db_session, make_client
):
    from datetime import UTC, datetime

    admin = _admin(db_session)
    company = create_company(db_session, name="P2退場唯讀公司")
    company.is_active = False
    company.deleted_at = datetime.now(UTC)
    db_session.commit()
    client = _client(admin, db_session, make_client)
    path = f"/api/v1/companies/{company.id}"

    responses = [
        client.patch(
            f"{path}/vendor-profile", json={"work_scope": "不得回填"}
        ),
        client.put(
            f"{path}/contacts",
            json={
                "items": [
                    {
                        "name": "不得回填",
                        "phone": "0912345678",
                        "is_primary": True,
                    }
                ]
            },
        ),
        client.patch(
            f"{path}/report-profile", json={"report_name": "不得改寫"}
        ),
        client.delete(f"{path}/logo"),
    ]
    assert [response.status_code for response in responses] == [404] * 4
    db_session.refresh(company)
    assert company.work_scope is None
    assert company.report_name is None
    assert (
        db_session.scalar(
            select(func.count(CompanyContact.id)).where(
                CompanyContact.company_id == company.id
            )
        )
        == 0
    )


def test_people_manager_cannot_reset_or_grant_privileged_rights(
    db_session, make_client
):
    admin = _admin(db_session)
    manager = create_user(
        db_session,
        username="p2manager",
        email="manager@demo.example",
        name_zh="管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    target = create_user(
        db_session,
        username="p2target",
        email="target@demo.example",
        name_zh="一般人員",
        is_external_collaborator=False,
    )
    db_session.commit()
    manager.updated_by = target.id
    db_session.commit()
    admin_client = _client(admin, db_session, make_client)
    manager_grants = {
        "people": True,
        "all_projects": True,
        "templates": False,
    }
    granted = admin_client.put(
        f"/api/v1/users/{manager.id}/management-rights",
        json=manager_grants,
    )
    assert granted.status_code == 200, granted.text
    db_session.refresh(manager)
    assert manager.updated_by == admin.id
    no_op_grant = admin_client.put(
        f"/api/v1/users/{manager.id}/management-rights",
        json=manager_grants,
    )
    assert no_op_grant.status_code == 200, no_op_grant.text
    db_session.refresh(manager)
    assert manager.updated_by == admin.id
    grant_event = db_session.scalar(
        select(AuditLog)
        .where(
            AuditLog.event_type == "user.management_right_changed",
            AuditLog.entity_id == manager.id,
        )
        .order_by(AuditLog.created_at.desc())
    )
    assert grant_event is not None
    assert grant_event.created_by == admin.id
    client = _client(manager, db_session, make_client)
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200, me.text
    assert me.json()["management_grants"] == manager_grants
    assert me.json()["management_rights"] == manager_grants

    users = client.get("/api/v1/users")
    assert users.status_code == 200
    assert all(item["id"] != str(admin.id) for item in users.json()["items"])
    listed_target = next(
        item for item in users.json()["items"] if item["id"] == str(target.id)
    )
    assert listed_target["management_rights"] == {
        "people": False,
        "all_projects": False,
        "templates": False,
    }
    assert (
        client.post(
            f"/api/v1/users/{target.id}/temporary-password", json={}
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/users/{target.id}/admin", json={"is_admin": True}
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/users/{target.id}/management-rights",
            json={"people": True, "all_projects": False, "templates": False},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/v1/users/{target.id}",
            json={"can_manage_people": True},
        ).status_code
        == 422
    )
    revoked = admin_client.put(
        f"/api/v1/users/{manager.id}/management-rights",
        json={"people": False, "all_projects": False, "templates": False},
    )
    assert revoked.status_code == 200, revoked.text
    me_after_revoke = client.get("/api/v1/auth/me").json()
    assert me_after_revoke["management_grants"] == {
        "people": False,
        "all_projects": False,
        "templates": False,
    }
    assert (
        me_after_revoke["management_rights"]
        == me_after_revoke["management_grants"]
    )


def test_people_manager_batch_reactivation_is_denied_before_any_write(
    db_session, make_client
):
    """重新啟用僅限 Admin：人員管理者的批次啟用回 403，不是 500。"""
    _admin(db_session)
    manager = create_user(
        db_session,
        username="p2batchmanager",
        email="batchmanager@demo.example",
        name_zh="批次管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    target = create_user(
        db_session,
        username="p2batchtarget",
        email="batchtarget@demo.example",
        name_zh="已停用人員",
        is_external_collaborator=False,
    )
    target.is_active = False
    db_session.commit()
    client = _client(manager, db_session, make_client)

    response = client.post(
        "/api/v1/users:batch-active-status",
        json={
            "user_ids": [str(target.id)],
            "is_active": True,
            "restore": [
                {
                    "user_id": str(target.id),
                    "restore": {
                        "permission_codes": [],
                        "delegated_modules": [],
                        "project_ids": [],
                        "task_ids": [],
                    },
                }
            ],
        },
    )

    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == "permission.denied"
    db_session.expire_all()
    assert db_session.get(User, target.id).is_active is False


def test_single_deactivation_cannot_target_self(db_session, make_client):
    """單筆停用與批次、刪除一致：不可停用自己（ADM-R13、#414）。"""
    _admin(db_session)
    manager = create_user(
        db_session,
        username="p2selfmanager",
        email="selfmanager@demo.example",
        name_zh="自停管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    db_session.commit()
    client = _client(manager, db_session, make_client)

    response = client.put(
        f"/api/v1/users/{manager.id}/active", json={"is_active": False}
    )

    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "request.validation_failed"
    db_session.expire_all()
    assert db_session.get(User, manager.id).is_active is True


def test_user_list_counts_ignore_status_filter_and_page(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2示範公司")
    create_user(
        db_session,
        username="p2active",
        email="active@demo.example",
        name_zh="啟用人員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    inactive = create_user(
        db_session,
        username="p2inactive",
        email="inactive@demo.example",
        name_zh="停用人員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    inactive.is_active = False
    db_session.commit()
    client = _client(admin, db_session, make_client)

    response = client.get(
        "/api/v1/users",
        params={
            "is_active": "false",
            "company_id": str(company.id),
            "limit": 1,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["counts"]["active"] == 1
    assert body["counts"]["inactive"] == 1
    assert body["counts"]["all"] == 2
    assert body["counts"]["deleted"] == 0
    assert body["items"][0]["id"] == str(inactive.id)
    assert len(body["items"]) == 1


def test_deleted_member_is_permanently_retired_and_history_keeps_membership(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2人員公司")
    target = create_user(
        db_session,
        username="p2retire",
        email="retire@demo.example",
        name_zh="待刪除姓名",
        company_id=company.id,
        mobile="0912000000",
        is_external_collaborator=False,
    )
    project = create_project(
        db_session,
        project_code="P2-DELETE",
        name="示範專案",
        client_name="示範業主",
        site_location="示範地點",
    )
    member = add_project_member(
        db_session,
        project_id=project.id,
        user_id=target.id,
        role_ids=[],
    )
    plan = InspectionPlan(
        project_id=project.id,
        name="歷史查核",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(plan)
    db_session.flush()
    task = InspectionTask(
        project_id=project.id,
        plan_id=plan.id,
        name="歷史任務",
        status="COMPLETED",
        started_by=target.id,
        completed_by=target.id,
        completed_by_snapshot=None,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(task)
    db_session.add(
        UserPassword(
            user_id=target.id,
            password_hash="test-only-hash",
            created_by=target.id,
            updated_by=target.id,
        )
    )
    target_session, _ = create_session(db_session, target)
    target_session_id = target_session.id
    target.is_active = False
    db_session.commit()
    client = _client(admin, db_session, make_client)

    impact = client.get(f"/api/v1/users/{target.id}/delete-impact")
    assert impact.status_code == 200, impact.text
    assert impact.json()["referenced_project_count"] == 1
    wrong_confirmation = client.request(
        "DELETE",
        f"/api/v1/users/{target.id}",
        json={"confirmation_name": "待刪除姓名"},
    )
    assert wrong_confirmation.status_code == 422
    assert wrong_confirmation.json()["error"]["fields"] == [
        {"path": "/confirmation_name", "code": "field.invalid"}
    ]
    result = client.request(
        "DELETE",
        f"/api/v1/users/{target.id}",
        json={"confirmation_name": "p2retire"},
    )
    assert result.status_code == 200, result.text
    assert result.json() == {
        "id": str(target.id),
        "deleted": True,
        "permanently_disabled": True,
        "display_name": "已刪除人員",
        "physically_deleted": False,
    }
    for status in (None, "false"):
        params = {}
        if status is not None:
            params["is_active"] = status
        directory = client.get("/api/v1/users", params=params)
        assert directory.status_code == 200, directory.text
        body = directory.json()
        assert all(item["id"] != str(target.id) for item in body["items"])
        assert body["counts"] == {
            "all": 1,
            "active": 1,
            "inactive": 0,
            "deleted": 1,
        }
    member_list = client.get(f"/api/v1/projects/{project.id}/members")
    assert member_list.status_code == 200, member_list.text
    assert member_list.json()[0]["name_zh"] == "已刪除人員"
    db_session.expire_all()
    retired = db_session.get(User, target.id)
    assert retired is not None
    assert retired.deleted_at is not None
    assert retired.is_active is False
    assert retired.email is None
    assert retired.mobile is None
    assert retired.company_id is None
    assert (
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == target.id)
        )
        is None
    )
    assert db_session.get(AuthSession, target_session_id) is None
    assert db_session.get(ProjectMember, member.id) is not None
    task_history = client.get(f"/api/v1/inspection-tasks/{task.id}")
    assert task_history.status_code == 200, task_history.text
    assert task_history.json()["started_by_user"] == {
        "id": str(target.id),
        "name_zh": "待刪除姓名",
        "name_source": "pre_deletion_last_known_name",
    }
    assert task_history.json()["completed_by_user"] == {
        "id": str(target.id),
        "name_zh": "待刪除姓名",
        "name_source": "pre_deletion_last_known_name",
    }
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "user.deleted",
            AuditLog.entity_id == target.id,
        )
    )

    assert event is not None
    assert event.before["name_zh"] == "待刪除姓名"
    assert event.after is None
    assert (
        client.get(f"/api/v1/users/{target.id}").json()["name_zh"]
        == "已刪除人員"
    )
    assert (
        client.post(
            f"/api/v1/users/{target.id}/temporary-password", json={}
        ).status_code
        == 422
    )
    repeated = client.request(
        "DELETE",
        f"/api/v1/users/{target.id}",
        json={"confirmation_name": "已刪除人員"},
    )
    assert repeated.status_code == 200
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "user.deleted",
                AuditLog.entity_id == target.id,
            )
        )
        == 1
    )


def test_user_cannot_delete_self(db_session, make_client):
    admin = _admin(db_session)
    client = _client(admin, db_session, make_client)

    response = client.request(
        "DELETE",
        f"/api/v1/users/{admin.id}",
        json={"confirmation_name": admin.username},
    )

    assert response.status_code == 409, response.text
    assert response.json()["error"]["details"] == {
        "reason": "cannot_delete_self"
    }


def test_user_delete_audit_failure_rolls_back_snapshot_and_credentials(
    db_session, make_client, monkeypatch
):
    admin = _admin(db_session)
    person = create_user(
        db_session,
        username="p2rollbackhistory",
        email="rollback-history@demo.example",
        name_zh="回滾歷史姓名",
        is_external_collaborator=False,
    )
    project = create_project(
        db_session,
        project_code="P2-ROLLBACK-HISTORY",
        name="回滾快照專案",
        client_name="業主",
        site_location="地點",
    )
    plan = InspectionPlan(
        project_id=project.id,
        name="待回填快照",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(plan)
    db_session.flush()
    task = InspectionTask(
        project_id=project.id,
        plan_id=plan.id,
        name="舊任務",
        status="COMPLETED",
        started_by=person.id,
        started_by_snapshot=None,
        completed_by=person.id,
        completed_by_snapshot=None,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(task)
    db_session.add(
        UserPassword(
            user_id=person.id,
            password_hash="test-only-hash",
            created_by=person.id,
            updated_by=person.id,
        )
    )
    session_row, _ = create_session(db_session, person)
    person.is_active = False
    db_session.commit()
    person_id, task_id, session_id = person.id, task.id, session_row.id
    assert (
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == person_id)
        )
        is not None
    )
    assert db_session.get(AuthSession, session_id) is not None
    client = _client(admin, db_session, make_client)
    audit_service = __import__("app.services.audit", fromlist=["unused"])
    record = audit_service.record_audit_event

    def reject_user_event(session, event_type, **kwargs):
        if event_type == "user.deleted":
            raise RuntimeError("injected user deletion audit failure")
        return record(session, event_type, **kwargs)

    monkeypatch.setattr(
        "app.services.audit.record_audit_event", reject_user_event
    )
    with pytest.raises(
        RuntimeError, match="injected user deletion audit failure"
    ):
        client.request(
            "DELETE",
            f"/api/v1/users/{person_id}",
            json={"confirmation_name": "p2rollbackhistory"},
        )

    db_session.rollback()
    db_session.expire_all()
    assert db_session.get(User, person_id).name_zh == "回滾歷史姓名"
    assert (
        db_session.scalar(
            select(UserPassword).where(UserPassword.user_id == person_id)
        )
        is not None
    )
    assert db_session.get(AuthSession, session_id) is not None
    assert db_session.get(InspectionTask, task_id).started_by_snapshot is None
    assert (
        db_session.get(InspectionTask, task_id).completed_by_snapshot is None
    )
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "user.deleted",
                AuditLog.entity_id == person_id,
            )
        )
        == 0
    )


def test_self_contact_is_narrow_and_updates_current_user(
    db_session, make_client
):
    _admin(db_session)
    person = create_user(
        db_session,
        username="p2contact",
        email="contact@demo.example",
        name_zh="聯絡人員",
        is_external_collaborator=False,
    )
    client = _client(person, db_session, make_client)
    original_updated_at = person.updated_at
    original_event_count = db_session.scalar(
        select(func.count(AuditLog.id)).where(AuditLog.entity_id == person.id)
    )

    updated = client.patch(
        "/api/v1/auth/me/contact",
        json={"mobile": "0912345678", "line_id": "demo-line"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["mobile"] == "0912345678"
    assert updated.json()["line_id"] == "demo-line"
    reloaded = client.get("/api/v1/auth/me")
    assert reloaded.json()["mobile"] == "0912345678"
    assert reloaded.json()["line_id"] == "demo-line"
    db_session.refresh(person)
    assert person.mobile == "0912345678"
    assert person.line_id == "demo-line"
    assert person.updated_by == person.id
    assert person.updated_at > original_updated_at
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.entity_id == person.id
            )
        )
        == original_event_count
    )
    forbidden = client.patch(
        "/api/v1/auth/me/contact",
        json={"email": "takeover@demo.example", "is_admin": True},
    )
    assert forbidden.status_code == 422
    too_long = client.patch(
        "/api/v1/auth/me/contact",
        json={"mobile": "1" * 65},
    )
    assert too_long.status_code == 422
    assert too_long.json()["error"]["fields"] == [
        {"path": "/mobile", "code": "field.too_long"}
    ]
    db_session.refresh(person)
    assert person.email == "contact@demo.example"
    assert person.is_admin is False


def test_company_delete_clears_contacts_and_preserves_unique_identifier(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2退場公司")
    company.vendor_code = "P2-VENDOR"
    rename_target = create_company(db_session, name="P2重新命名目標")
    vendor_target = create_company(db_session, name="P2廠商代碼目標")
    company.is_active = False
    contact = CompanyContact(
        company_id=company.id,
        name="聯絡窗口",
        phone="0912000000",
        is_primary=True,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(contact)
    db_session.commit()
    company_id = company.id
    contact_id = contact.id
    client = _client(admin, db_session, make_client)

    impact = client.get(f"/api/v1/companies/{company_id}/delete-impact")
    assert impact.status_code == 200, impact.text
    assert impact.json()["employee_count"] == 0
    assert impact.json()["reference_count"] == 0, impact.text

    company.is_active = True
    db_session.commit()
    active_company = client.request(
        "DELETE",
        f"/api/v1/companies/{company_id}",
        json={"confirmation_name": "P2退場公司"},
    )
    assert active_company.status_code == 422, active_company.text
    assert active_company.json()["error"]["fields"] == [
        {"path": "/is_active", "code": "field.invalid"}
    ]
    db_session.refresh(company)
    assert company.is_active is True
    assert db_session.get(CompanyContact, contact_id) is not None

    company.is_active = False
    db_session.commit()
    wrong_confirmation = client.request(
        "DELETE",
        f"/api/v1/companies/{company_id}",
        json={"confirmation_name": "錯誤公司名稱"},
    )
    assert wrong_confirmation.status_code == 422, wrong_confirmation.text
    assert wrong_confirmation.json()["error"]["code"] == (
        "company.delete_blocked"
    )
    assert wrong_confirmation.json()["error"]["fields"] == [
        {"path": "/confirmation_name", "code": "field.invalid"}
    ]

    response = client.request(
        "DELETE",
        f"/api/v1/companies/{company_id}",
        json={"confirmation_name": "P2退場公司"},
    )
    assert response.status_code == 200, response.text
    assert response.json() == {
        "id": str(company_id),
        "deleted": True,
        "permanently_retired": False,
        "physically_deleted": True,
    }
    db_session.expire_all()
    assert db_session.get(CompanyContact, contact_id) is None
    assert db_session.get(Company, company_id) is None
    ledger = db_session.scalar(
        select(CompanyIdentifierReservation).where(
            CompanyIdentifierReservation.name == "P2退場公司"
        )
    )
    assert ledger is not None
    assert ledger.vendor_code == "P2-VENDOR"
    assert (
        client.post(
            "/api/v1/companies", json={"name": " p2退場公司 "}
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/v1/companies/{rename_target.id}",
            json={"name": "P2退場公司"},
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/v1/companies/{vendor_target.id}/vendor-profile",
            json={"vendor_code": " p2-vendor "},
        ).status_code
        == 409
    )
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "company.deleted",
            AuditLog.entity_id == company_id,
        )
    )
    assert event is not None
    assert event.before["branch"] == "physical"


def test_company_delete_stale_state_is_a_conflict(
    db_session, make_client, monkeypatch
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2退場競態公司")
    company.is_active = False
    db_session.commit()
    client = _client(admin, db_session, make_client)

    def stale_company(*args, **kwargs):
        raise DeletedCompanyError("Company is no longer available")

    monkeypatch.setattr("app.api.v1.companies.delete_company", stale_company)
    response = client.request(
        "DELETE",
        f"/api/v1/companies/{company.id}",
        json={"confirmation_name": company.name},
    )

    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "company.delete_blocked"


def test_credentials_alone_do_not_force_user_retirement(
    db_session, make_client
):
    admin = _admin(db_session)
    target = create_user(
        db_session,
        username="p2physical",
        email="physical@demo.example",
        name_zh="短期帳號",
        is_external_collaborator=False,
    )
    create_session(db_session, target)
    target.is_active = False
    db_session.commit()
    user_id = target.id
    assert target.has_ever_been_referenced is False
    client = _client(admin, db_session, make_client)

    response = client.request(
        "DELETE",
        f"/api/v1/users/{user_id}",
        json={"confirmation_name": "p2physical"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["physically_deleted"] is True
    db_session.expire_all()
    assert db_session.get(User, user_id) is None


def test_report_company_reference_retains_company_and_report_history(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2報告歷史公司")
    company.is_active = False
    project = create_project(
        db_session,
        project_code="P2-COMPANY-REF",
        name="報告專案",
        client_name="業主",
        site_location="地點",
    )
    template = ReportTemplate(
        name="P2測試範本",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(template)
    db_session.flush()
    version = ReportTemplateVersion(
        template_id=template.id,
        version=1,
        docx_storage_key="p2/company-template.docx",
        mapping_json={},
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(version)
    db_session.flush()
    template.active_version_id = version.id
    series = ReportSeries(
        project_id=project.id,
        document_number="P2-REPORT-1",
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(series)
    db_session.flush()
    report = Report(
        series_id=series.id,
        project_id=project.id,
        revision=1,
        status="DRAFT",
        template_version_id=version.id,
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(report)
    db_session.flush()
    mapping = ReportCompanyRoleMapping(
        report_id=report.id,
        role_key="client",
        company_id=company.id,
        field_overrides_json={},
        created_by=admin.id,
        updated_by=admin.id,
    )
    db_session.add(mapping)
    db_session.commit()
    company_id = company.id
    mapping_id = mapping.id
    client = _client(admin, db_session, make_client)

    impact = client.get(f"/api/v1/companies/{company_id}/delete-impact")
    assert impact.status_code == 200, impact.text
    assert impact.json()["reference_count"] == 1
    assert impact.json()["report_project_count"] == 1
    deleted = client.request(
        "DELETE",
        f"/api/v1/companies/{company_id}",
        json={"confirmation_name": "P2報告歷史公司"},
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["permanently_retired"] is True
    assert deleted.json()["physically_deleted"] is False
    db_session.expire_all()
    retained = db_session.get(Company, company_id)
    assert retained is not None and retained.deleted_at is not None
    assert (
        db_session.get(ReportCompanyRoleMapping, mapping_id).company_id
        == company_id
    )


def test_company_delete_rolls_back_when_audit_write_fails(
    db_session, make_client, monkeypatch
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2稽核回滾公司")
    company.is_active = False
    db_session.commit()
    company_id = company.id
    client = _client(admin, db_session, make_client)

    def reject_audit(*_args, **_kwargs):
        raise RuntimeError("injected audit failure")

    monkeypatch.setattr("app.services.audit.record_audit_event", reject_audit)
    with pytest.raises(RuntimeError, match="injected audit failure"):
        client.request(
            "DELETE",
            f"/api/v1/companies/{company_id}",
            json={"confirmation_name": "P2稽核回滾公司"},
        )

    db_session.expire_all()
    unchanged = db_session.get(Company, company_id)
    assert unchanged is not None
    assert unchanged.deleted_at is None
    assert unchanged.is_active is False
    reservation = db_session.scalar(
        select(CompanyIdentifierReservation).where(
            CompanyIdentifierReservation.name == "P2稽核回滾公司"
        )
    )
    assert reservation is not None
    assert reservation.retired_at is None
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "company.deleted",
                AuditLog.entity_id == company_id,
            )
        )
        == 0
    )


def test_disabled_sole_project_manager_cannot_be_deleted(
    db_session, make_client
):
    admin = _admin(db_session)
    target = create_user(
        db_session,
        username="p2solepm",
        email="solepm@demo.example",
        name_zh="唯一專案管理者",
        is_external_collaborator=False,
    )
    target.is_active = False
    project = create_project(
        db_session,
        project_code="P2-SOLE-PM",
        name="唯一 PM 專案",
        client_name="業主",
        site_location="地點",
    )
    role = Role(
        name="P2唯一PM角色",
        created_by=admin.id,
        updated_by=admin.id,
        permission_codes=[RolePermission(code="project_member.manage")],
    )
    db_session.add(role)
    db_session.flush()
    db_session.add_all(
        [
            UserModulePermission(
                user_id=target.id,
                permission_code="project.use",
                source="manual",
            ),
            ProjectMember(
                project_id=project.id,
                user_id=target.id,
                created_by=admin.id,
                updated_by=admin.id,
                role_assignments=[ProjectMemberRole(role_id=role.id)],
            ),
        ]
    )
    db_session.commit()
    user_id = target.id
    client = _client(admin, db_session, make_client)

    impact = client.get(f"/api/v1/users/{user_id}/delete-impact")
    assert impact.status_code == 200, impact.text
    assert impact.json()["sole_project_manager"] is True
    blocked = client.request(
        "DELETE",
        f"/api/v1/users/{user_id}",
        json={"confirmation_name": "p2solepm"},
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"] == {
        "reason": "sole_project_manager"
    }
    db_session.expire_all()
    assert db_session.get(User, user_id).deleted_at is None


def test_deleted_project_manager_no_longer_counts_as_sole_manager(
    db_session, make_client
):
    admin = _admin(db_session)
    people = [
        create_user(
            db_session,
            username=f"p2sharedpm{index}",
            email=f"shared-pm-{index}@demo.example",
            name_zh=f"共管者{index}",
            is_external_collaborator=False,
        )
        for index in (1, 2)
    ]
    for person in people:
        person.is_active = False
    project = create_project(
        db_session,
        project_code="P2-SHARED-PM",
        name="共管 PM 專案",
        client_name="業主",
        site_location="地點",
    )
    role = Role(
        name="P2共管PM角色",
        created_by=admin.id,
        updated_by=admin.id,
        permission_codes=[RolePermission(code="project_member.manage")],
    )
    db_session.add(role)
    db_session.flush()
    for person in people:
        db_session.add_all(
            [
                UserModulePermission(
                    user_id=person.id,
                    permission_code="project.use",
                    source="manual",
                ),
                ProjectMember(
                    project_id=project.id,
                    user_id=person.id,
                    created_by=admin.id,
                    updated_by=admin.id,
                    role_assignments=[ProjectMemberRole(role_id=role.id)],
                ),
            ]
        )
    db_session.commit()
    first_id, remaining_id = (person.id for person in people)
    client = _client(admin, db_session, make_client)

    removed = client.request(
        "DELETE",
        f"/api/v1/users/{first_id}",
        json={"confirmation_name": "p2sharedpm1"},
    )
    assert removed.status_code == 200, removed.text
    assert removed.json()["physically_deleted"] is False
    assert (
        db_session.scalar(
            select(func.count(ProjectMember.id)).where(
                ProjectMember.user_id == first_id,
                ProjectMember.project_id == project.id,
            )
        )
        == 1
    )

    impact = client.get(f"/api/v1/users/{remaining_id}/delete-impact")
    assert impact.status_code == 200, impact.text
    assert impact.json()["sole_project_manager"] is True
    blocked = client.request(
        "DELETE",
        f"/api/v1/users/{remaining_id}",
        json={"confirmation_name": "p2sharedpm2"},
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"] == {
        "reason": "sole_project_manager"
    }


def test_concurrent_project_manager_deletes_are_serialized_on_postgresql(
    db_session, monkeypatch
):
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("需 PostgreSQL READ COMMITTED 驗證雙交易刪除競態")
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    admin = _admin(db_session)
    people = [
        create_user(
            db_session,
            username=f"p2concurrentpm{index}",
            email=f"concurrent-pm-{index}@demo.example",
            name_zh=f"並行共管者{index}",
            is_external_collaborator=False,
        )
        for index in (1, 2)
    ]
    for person in people:
        person.is_active = False
    project = create_project(
        db_session,
        project_code="P2-CONCURRENT-PM",
        name="並行共管 PM 專案",
        client_name="業主",
        site_location="地點",
    )
    role = Role(
        name="P2並行共管PM角色",
        created_by=admin.id,
        updated_by=admin.id,
        permission_codes=[RolePermission(code="project_member.manage")],
    )
    db_session.add(role)
    db_session.flush()
    for person in people:
        db_session.add_all(
            [
                UserModulePermission(
                    user_id=person.id,
                    permission_code="project.use",
                    source="manual",
                ),
                ProjectMember(
                    project_id=project.id,
                    user_id=person.id,
                    created_by=admin.id,
                    updated_by=admin.id,
                    role_assignments=[ProjectMemberRole(role_id=role.id)],
                ),
            ]
        )
    db_session.commit()
    first_id, second_id = (person.id for person in people)
    admin_id = admin.id
    factory = sessionmaker(bind=db_session.get_bind(), expire_on_commit=False)
    first, second = factory(), factory()
    lock_started = Event()
    second_done = Event()
    original_lock = user_lifecycle._lock_project

    def signal_second_project_lock(session, project_id):
        if session is second:
            lock_started.set()
        original_lock(session, project_id)

    monkeypatch.setattr(
        user_lifecycle, "_lock_project", signal_second_project_lock
    )
    monkeypatch.setattr(
        user_lifecycle,
        "get_current_operator",
        lambda session: session.get(User, admin_id),
    )

    def delete_second_manager():
        try:
            second_target = second.get(User, second_id)
            if second_target is None:
                raise AssertionError("second project manager disappeared")
            user_lifecycle.delete_user(
                second,
                second_target,
                confirmed_name="p2concurrentpm2",
            )
            second.commit()
            return "deleted"
        except user_lifecycle.UserDeletionError as exc:
            second.rollback()
            return exc.reason
        finally:
            second_done.set()

    try:
        first_target = first.get(User, first_id)
        second_target = second.get(User, second_id)
        assert first_target is not None and second_target is not None
        assert (
            first.scalar(text("SHOW transaction_isolation"))
            == "read committed"
        )
        assert (
            second.scalar(text("SHOW transaction_isolation"))
            == "read committed"
        )
        assert (
            user_lifecycle.delete_user(
                first, first_target, confirmed_name="p2concurrentpm1"
            )
            is False
        )

        with ThreadPoolExecutor(max_workers=1) as executor:
            result = executor.submit(delete_second_manager)
            assert lock_started.wait(timeout=5)
            assert not second_done.wait(timeout=0.2)
            first.commit()
            assert result.result(timeout=5) == "sole_project_manager"

        db_session.expire_all()
        assert db_session.get(User, first_id).deleted_at is not None
        assert db_session.get(User, second_id).deleted_at is None
        assert (
            db_session.scalar(
                select(func.count(ProjectMember.id)).where(
                    ProjectMember.project_id == project.id,
                    ProjectMember.user_id.in_((first_id, second_id)),
                )
            )
            == 2
        )
    finally:
        first.rollback()
        second.rollback()
        first.close()
        second.close()


def test_company_active_change_audits_real_transition_once(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2狀態稽核公司")
    target = create_user(
        db_session,
        username="p2statusaudituser",
        email="statusaudit@demo.example",
        name_zh="公司停用連帶人員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    db_session.commit()
    company_id, user_id = company.id, target.id
    client = _client(admin, db_session, make_client)

    changed = client.put(
        f"/api/v1/companies/{company_id}/active",
        json={"is_active": False, "disable_user_ids": [str(user_id)]},
    )
    assert changed.status_code == 200, changed.text
    event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "company.active_changed",
            AuditLog.entity_id == company_id,
        )
    )
    assert event is not None
    assert event.before["is_active"] is True
    assert event.after["is_active"] is False
    assert event.before["name"] == "P2狀態稽核公司"
    assert event.after["name"] == "P2狀態稽核公司"
    user_event = db_session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "user.active_changed",
            AuditLog.entity_id == user_id,
        )
    )
    assert user_event is not None
    assert user_event.before["is_active"] is True
    assert user_event.after["is_active"] is False

    no_op = client.put(
        f"/api/v1/companies/{company_id}/active",
        json={"is_active": False, "disable_user_ids": []},
    )
    assert no_op.status_code == 200, no_op.text
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "company.active_changed",
                AuditLog.entity_id == company_id,
            )
        )
        == 1
    )
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type == "user.active_changed",
                AuditLog.entity_id == user_id,
            )
        )
        == 1
    )


def test_company_status_audit_failure_rolls_back_linked_user(
    db_session, make_client, monkeypatch
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2狀態原子公司")
    target = create_user(
        db_session,
        username="p2statusmember",
        email="statusmember@demo.example",
        name_zh="狀態連帶人員",
        company_id=company.id,
        is_external_collaborator=False,
    )
    db_session.commit()
    company_id, user_id = company.id, target.id
    client = _client(admin, db_session, make_client)
    audit_service = __import__("app.services.audit", fromlist=["unused"])
    record = audit_service.record_audit_event

    def reject_company_event(session, event_type, **kwargs):
        if event_type == "company.active_changed":
            raise RuntimeError("injected company status audit failure")
        return record(session, event_type, **kwargs)

    monkeypatch.setattr(
        "app.services.audit.record_audit_event", reject_company_event
    )
    with pytest.raises(
        RuntimeError, match="injected company status audit failure"
    ):
        client.put(
            f"/api/v1/companies/{company_id}/active",
            json={"is_active": False, "disable_user_ids": [str(user_id)]},
        )

    db_session.rollback()
    db_session.expire_all()
    assert db_session.get(Company, company_id).is_active is True
    assert db_session.get(User, user_id).is_active is True
    assert (
        db_session.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.event_type.in_(
                    ("company.active_changed", "user.active_changed")
                ),
                AuditLog.entity_id.in_((company_id, user_id)),
            )
        )
        == 0
    )


def test_stale_company_object_cannot_repopulate_retired_profile(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2過期公司物件")
    company.is_active = False
    company.has_ever_been_referenced = True
    db_session.commit()
    company_id = company.id
    factory = sessionmaker(bind=db_session.get_bind(), expire_on_commit=False)
    stale_session = factory()
    try:
        stale_company = stale_session.get(Company, company_id)
        assert stale_company is not None
        stale_session.commit()
        client = _client(admin, db_session, make_client)
        response = client.request(
            "DELETE",
            f"/api/v1/companies/{company_id}",
            json={"confirmation_name": "P2過期公司物件"},
        )
        assert response.status_code == 200, response.text
        with pytest.raises(DeletedCompanyError, match="retired"):
            update_profile(
                stale_session, stale_company, {"address": "不可重填"}
            )
        stale_session.rollback()
        with pytest.raises(CompanyNotActiveError, match="retired"):
            create_user(
                stale_session,
                username="p2retiredcompany",
                email="retired-company@demo.example",
                name_zh="不得綁定退場公司",
                company_id=company_id,
                is_external_collaborator=False,
            )
    finally:
        stale_session.close()
    db_session.expire_all()
    assert db_session.get(Company, company_id).address is None


def test_stale_user_object_cannot_repopulate_retired_personal_data(
    db_session, monkeypatch
):
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("需 PostgreSQL READ COMMITTED 驗證跨交易退場競態")
    from app.api.errors import APIError
    from app.api.v1 import users as users_api

    admin = _admin(db_session)
    manager = create_user(
        db_session,
        username="p2staleusermanager",
        email="stale-manager@demo.example",
        name_zh="人員管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    target = create_user(
        db_session,
        username="p2staleuser",
        email="stale-user@demo.example",
        name_zh="退場前姓名",
        is_external_collaborator=False,
    )
    target.is_active = False
    target.has_ever_been_referenced = True
    db_session.commit()
    target_id, manager_id, admin_id = target.id, manager.id, admin.id

    factory = sessionmaker(bind=db_session.get_bind(), expire_on_commit=False)
    first, second = factory(), factory()
    try:
        stale_target = first.get(User, target_id)
        stale_manager = first.get(User, manager_id)
        assert stale_target is not None and stale_manager is not None
        assert (
            first.scalar(text("SHOW transaction_isolation"))
            == "read committed"
        )
        assert first.in_transaction()

        fresh_admin = second.get(User, admin_id)
        fresh_target = second.get(User, target_id)
        assert fresh_admin is not None and fresh_target is not None
        monkeypatch.setattr(
            user_lifecycle,
            "get_current_operator",
            lambda _session: fresh_admin,
        )
        user_lifecycle.delete_user(
            second, fresh_target, confirmed_name="p2staleuser"
        )
        second.commit()

        monkeypatch.setattr(
            users_api, "get_current_operator", lambda _session: stale_manager
        )
        with pytest.raises(APIError) as patch_error:
            users_api.edit_user(
                target_id,
                users_api.UpdateUserRequest(email="resurrected@demo.example"),
                first,
            )
        assert patch_error.value.status_code == 422
        with pytest.raises(APIError) as grant_error:
            users_api.put_management_rights(
                target_id,
                users_api.ManagementRightsRequest(
                    people=True, all_projects=False, templates=False
                ),
                first,
            )
        assert grant_error.value.status_code == 422
        first.rollback()

        persisted = second.get(User, target_id)
        assert persisted is not None
        assert persisted.deleted_at is not None
        assert persisted.email is None
        assert persisted.mobile is None
        assert (
            second.scalar(
                select(func.count(AuditLog.id)).where(
                    AuditLog.event_type == "user.deleted",
                    AuditLog.entity_id == target_id,
                )
            )
            == 1
        )

        disabled = create_user(
            db_session,
            username="p2reactivatedbeforedelete",
            email="reactivated-before-delete@demo.example",
            name_zh="重新啟用競態",
            is_external_collaborator=False,
        )
        disabled.is_active = False
        db_session.commit()
        disabled_id = disabled.id
        stale_disabled = first.get(User, disabled_id)
        assert stale_disabled is not None
        user_lifecycle.reactivate_user(
            second,
            user_id=disabled_id,
            permission_codes=[],
            delegated_modules=[],
            project_ids=[],
            task_ids=[],
        )
        second.commit()
        with pytest.raises(user_lifecycle.UserDeletionError) as delete_error:
            user_lifecycle.delete_user(
                first,
                stale_disabled,
                confirmed_name="p2reactivatedbeforedelete",
            )
        assert delete_error.value.reason == "must_disable_first"
        first.rollback()
        reactivated = second.get(User, disabled_id)
        assert reactivated is not None
        assert reactivated.is_active is True

        promoted = create_user(
            db_session,
            username="p2promotedafterlookup",
            email="promoted-after-lookup@demo.example",
            name_zh="升權競態",
            is_external_collaborator=False,
        )
        db_session.commit()
        stale_promoted = first.get(User, promoted.id)
        assert stale_promoted is not None
        fresh_promoted = second.get(User, promoted.id)
        assert fresh_promoted is not None
        fresh_promoted.is_admin = True
        second.commit()
        with pytest.raises(APIError) as promoted_error:
            users_api._lock_general_user_target(
                first, stale_manager, stale_promoted
            )
        assert promoted_error.value.status_code == 404
        first.rollback()
    finally:
        first.close()
        second.close()


def test_audit_entity_ids_prevent_physical_user_and_company_deletion(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2稽核對象公司")
    target = create_user(
        db_session,
        username="p2auditentity",
        email="audit-entity@demo.example",
        name_zh="稽核對象人員",
        is_external_collaborator=False,
    )
    db_session.commit()
    client = _client(admin, db_session, make_client)

    disabled_user = client.put(
        f"/api/v1/users/{target.id}/active", json={"is_active": False}
    )
    assert disabled_user.status_code == 200, disabled_user.text
    disabled_company = client.put(
        f"/api/v1/companies/{company.id}/active",
        json={"is_active": False, "disable_user_ids": []},
    )
    assert disabled_company.status_code == 200, disabled_company.text
    db_session.expire_all()
    # 模擬舊列尚未回填；刪除服務仍須盤點無 FK 的稽核對象識別。
    db_session.execute(
        update(User)
        .where(User.id == target.id)
        .values(has_ever_been_referenced=False)
    )
    db_session.execute(
        update(Company)
        .where(Company.id == company.id)
        .values(has_ever_been_referenced=False)
    )
    db_session.commit()
    assert _user_reference_count(db_session, target.id) > 0
    assert _company_reference_count(db_session, company.id) > 0

    user_deleted = client.request(
        "DELETE",
        f"/api/v1/users/{target.id}",
        json={"confirmation_name": "p2auditentity"},
    )
    assert user_deleted.status_code == 200, user_deleted.text
    assert user_deleted.json()["physically_deleted"] is False
    company_deleted = client.request(
        "DELETE",
        f"/api/v1/companies/{company.id}",
        json={"confirmation_name": "P2稽核對象公司"},
    )
    assert company_deleted.status_code == 200, company_deleted.text
    assert company_deleted.json()["physically_deleted"] is False
    db_session.expire_all()
    assert db_session.get(User, target.id).deleted_at is not None
    assert db_session.get(Company, company.id).deleted_at is not None


def test_create_user_duplicate_username_and_email_return_field_conflicts(
    db_session, make_client
):
    admin = _admin(db_session)
    existing = create_user(
        db_session,
        username="p2duplicate",
        email="duplicate@demo.example",
        name_zh="既有人員",
        is_external_collaborator=False,
    )
    db_session.commit()
    client = _client(admin, db_session, make_client)
    base = {
        "name_zh": "新示範人員",
        "is_external_collaborator": False,
    }

    duplicate_username = client.post(
        "/api/v1/users",
        json={
            **base,
            "username": existing.username,
            "email": "unique-username@demo.example",
        },
    )
    assert duplicate_username.status_code == 409
    assert (
        duplicate_username.json()["error"]["code"] == "user.username_conflict"
    )
    assert duplicate_username.json()["error"]["details"] == {
        "field": "/username",
        "reason": "conflict",
    }

    duplicate_email = client.post(
        "/api/v1/users",
        json={
            **base,
            "username": "unique-email",
            "email": existing.email,
        },
    )
    assert duplicate_email.status_code == 409
    assert duplicate_email.json()["error"]["code"] == "user.email_conflict"
    assert duplicate_email.json()["error"]["details"] == {
        "field": "/email",
        "reason": "conflict",
    }


def test_creating_user_does_not_change_company_timestamp_for_lock(
    db_session, make_client
):
    admin = _admin(db_session)
    company = create_company(db_session, name="P2公司鎖定時間")
    company.has_ever_been_referenced = True
    company.updated_at = company.created_at
    db_session.commit()
    db_session.refresh(company)
    expected_updated_at = company.updated_at
    client = _client(admin, db_session, make_client)

    response = client.post(
        "/api/v1/users",
        json={
            "username": "p2companytimestamp",
            "email": "company-timestamp@demo.example",
            "name_zh": "新公司人員",
            "company_id": str(company.id),
            "is_external_collaborator": False,
        },
    )

    assert response.status_code == 201, response.text
    db_session.expire_all()
    reloaded_company = db_session.get(Company, company.id)
    assert reloaded_company.updated_at == expected_updated_at


def test_company_directory_summaries_match_visible_roster_without_n_plus_one(
    db_session, make_client
):
    from datetime import UTC, datetime

    from app.db.engine import get_engine

    admin = _admin(db_session)
    manager = create_user(
        db_session,
        username="p2summarymanager",
        email="summary-manager@demo.example",
        name_zh="公司清單管理者",
        is_external_collaborator=False,
    )
    manager.can_manage_people = True
    first = create_company(db_session, name="P2摘要甲公司")
    second = create_company(db_session, name="P2摘要乙公司")
    first_people = [
        create_user(
            db_session,
            username="p2summaryactive",
            email="summary-active@demo.example",
            name_zh="啟用人員",
            company_id=first.id,
            is_external_collaborator=False,
        ),
        create_user(
            db_session,
            username="p2summaryinactive",
            email="summary-inactive@demo.example",
            name_zh="停用人員",
            company_id=first.id,
            is_external_collaborator=False,
        ),
    ]
    first_people[1].is_active = False
    deleted = create_user(
        db_session,
        username="p2summarydeleted",
        email="summary-deleted@demo.example",
        name_zh="已刪除人員",
        company_id=first.id,
        is_external_collaborator=False,
    )
    deleted.deleted_at = datetime.now(UTC)
    deleted.is_active = False
    admin_target = create_user(
        db_session,
        username="p2summaryadmin",
        email="summary-admin@demo.example",
        name_zh="管理者帳號",
        company_id=first.id,
        is_external_collaborator=False,
    )
    admin_target.is_admin = True
    create_user(
        db_session,
        username="p2summaryother",
        email="summary-other@demo.example",
        name_zh="另一家公司人員",
        company_id=second.id,
        is_external_collaborator=False,
    )
    db_session.add_all(
        [
            CompanyContact(
                company_id=first.id,
                name="甲窗口一",
                phone="02-11111111",
                created_by=admin.id,
                updated_by=admin.id,
            ),
            CompanyContact(
                company_id=first.id,
                name="甲窗口二",
                phone="02-22222222",
                created_by=admin.id,
                updated_by=admin.id,
            ),
            CompanyContact(
                company_id=second.id,
                name="乙窗口",
                phone="02-33333333",
                created_by=admin.id,
                updated_by=admin.id,
            ),
        ]
    )
    first.report_name = "甲報告名稱"
    first.tax_id = "12345678"
    first.work_scope = "結構檢查"
    db_session.flush()
    company_admin = create_user(
        db_session,
        username="p2companyadmin",
        email="company-admin@demo.example",
        name_zh="公司管理員",
        company_id=first.id,
        is_external_collaborator=False,
    )
    company_admin.is_admin = True
    db_session.commit()
    client = _client(manager, db_session, make_client)
    query_count = 0

    def count_selects(*args):
        nonlocal query_count
        if args[2].lstrip().lower().startswith("select"):
            query_count += 1

    engine = get_engine()
    event.listen(SQLAlchemyEngine, "before_cursor_execute", count_selects)
    try:
        one_company = client.get("/api/v1/companies", params={"limit": 1})
        assert one_company.status_code == 200, one_company.text
        one_company_queries = query_count
        query_count = 0
        all_companies = client.get("/api/v1/companies", params={"limit": 100})
        assert all_companies.status_code == 200, all_companies.text
        all_company_queries = query_count
    finally:
        event.remove(SQLAlchemyEngine, "before_cursor_execute", count_selects)
    assert engine.url == db_session.get_bind().url
    assert all_company_queries == one_company_queries
    items = {item["id"]: item for item in all_companies.json()["items"]}
    first_item = items[str(first.id)]
    second_item = items[str(second.id)]
    assert first_item["report_name"] == "甲報告名稱", all_companies.text
    assert first_item["tax_id"] == "12345678"
    assert first_item["work_scope"] == "結構檢查"
    assert first_item["people_count"] == 2
    assert first_item["contact_count"] == 2
    assert second_item["people_count"] == 1
    assert second_item["contact_count"] == 1
    manager_roster = client.get(f"/api/v1/companies/{first.id}/users")
    assert manager_roster.status_code == 200, manager_roster.text
    assert first_item["people_count"] == len(manager_roster.json()["items"])
    admin_client = _client(admin, db_session, make_client)
    admin_companies = admin_client.get(
        "/api/v1/companies", params={"limit": 100}
    )
    assert admin_companies.status_code == 200, admin_companies.text
    admin_items = {
        item["id"]: item for item in admin_companies.json()["items"]
    }
    admin_roster = admin_client.get(f"/api/v1/companies/{first.id}/users")
    assert admin_roster.status_code == 200, admin_roster.text
    assert admin_items[str(first.id)]["people_count"] == len(
        admin_roster.json()["items"]
    )


def test_identifier_reservation_rejects_concurrent_reuse_on_postgresql(
    db_session,
):
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("需 PostgreSQL READ COMMITTED 才能驗證兩交易交錯")
    admin = _admin(db_session)
    company = create_company(db_session, name="P2並行保留公司")
    company.is_active = False
    db_session.commit()
    company_id, admin_id = company.id, admin.id
    factory = sessionmaker(bind=db_session.get_bind(), expire_on_commit=False)
    first, second = factory(), factory()
    try:
        assert (
            first.scalar(
                select(CompanyIdentifierReservation.id).where(
                    CompanyIdentifierReservation.name == "P2並行保留公司"
                )
            )
            is not None
        )
        assert first.in_transaction()
        isolation = first.scalar(text("SHOW transaction_isolation"))
        assert isolation == "read committed"
        second_company = second.get(Company, company_id)
        assert second_company is not None
        from app.services.companies import delete_company

        delete_company(second, second_company, confirmed_name="P2並行保留公司")
        second.commit()
        replacement = Company(
            name="P2並行保留公司",
            created_by=admin_id,
            updated_by=admin_id,
        )
        first.add(replacement)
        first.flush()
        first.add(
            CompanyIdentifierReservation(
                company_id=replacement.id,
                name=replacement.name,
            )
        )
        with pytest.raises(IntegrityError):
            first.flush()
        first.rollback()
        assert (
            first.scalar(
                select(func.count(Company.id)).where(
                    Company.name == "P2並行保留公司"
                )
            )
            == 0
        )
        reservation = first.scalar(
            select(CompanyIdentifierReservation).where(
                CompanyIdentifierReservation.name == "P2並行保留公司"
            )
        )
        assert reservation is not None
        assert reservation.retired_at is not None
        assert (
            first.scalar(
                select(func.count(AuditLog.id)).where(
                    AuditLog.entity_type == "company",
                    AuditLog.entity_id == company_id,
                    AuditLog.event_type == "company.deleted",
                )
            )
            == 1
        )
    finally:
        first.close()
        second.close()


def test_reservation_unique_indexes_map_race_conflicts_to_409(
    db_session, make_client, monkeypatch
):
    admin = _admin(db_session)
    retired = create_company(
        db_session, name="P2唯一保留名稱", is_active=False
    )
    target = create_company(db_session, name="P2唯一保留目標")
    db_session.commit()
    retired_id, target_id = retired.id, target.id
    client = _client(admin, db_session, make_client)
    code_set = client.patch(
        f"/api/v1/companies/{retired_id}/vendor-profile",
        json={"vendor_code": "P2-UNIQUE-CODE"},
    )
    assert code_set.status_code == 200, code_set.text
    retired_response = client.request(
        "DELETE",
        f"/api/v1/companies/{retired_id}",
        json={"confirmation_name": "P2唯一保留名稱"},
    )
    assert retired_response.status_code == 200, retired_response.text
    assert retired_response.json()["physically_deleted"] is False
    db_session.expire_all()
    assert db_session.get(Company, retired_id).deleted_at is not None

    def skip_precheck(*_args, **_kwargs):
        return None

    monkeypatch.setattr(
        "app.services.companies.ensure_retired_identifier_available",
        skip_precheck,
    )
    monkeypatch.setattr(
        "app.services.company_vendor.ensure_retired_identifier_available",
        skip_precheck,
    )
    duplicate_name = client.post(
        "/api/v1/companies", json={"name": "P2唯一保留名稱"}
    )
    assert duplicate_name.status_code == 409, duplicate_name.text
    duplicate_code = client.patch(
        f"/api/v1/companies/{target_id}/vendor-profile",
        json={"vendor_code": "P2-UNIQUE-CODE"},
    )
    assert duplicate_code.status_code == 409, duplicate_code.text
    db_session.expire_all()
    assert db_session.get(Company, target_id).vendor_code is None
