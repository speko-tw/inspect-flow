"""SQLite／PostgreSQL 共用的 #1200 實際預覽與全表不變驗收。"""

import hashlib
import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import Engine, MetaData, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.cli.permission_preview import build_preview, readonly_session
from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    ProjectMemberRole,
    Role,
    User,
    UserModuleDelegation,
    UserModulePermission,
    UserPassword,
)
from tests.db.conftest import create_root_user_with_company
from tests.fixtures.upgrade.seeder import Seeder
from tests.permission_conversion_fixtures import (
    LEGACY_ROLE_CODES,
    SEED_EMAIL,
    SEED_PASSWORD_HASH,
)


def seed_legacy(engine: Engine, *, include_variants: bool = False) -> None:
    """以非空歷史資料與一筆操作紀錄證明預覽確有讀到指定資料庫。"""
    with Session(engine) as session:
        actor = create_root_user_with_company(session, "PREVIEW")
        actor.username = "demo-preview"
        actor.name_zh = "DEMO 權限演練"
        actor.email = SEED_EMAIL
        audit = {"created_by": actor.id, "updated_by": actor.id}
        project = Project(
            project_code="DEMO-PREVIEW",
            name="DEMO 工程",
            client_name="測試業主",
            site_location="測試工地",
            **audit,
        )
        role = Role(name="專案工程師", **audit)
        session.add_all([project, role])
        session.flush()
        # 此處代表已存在的舊列；不能透過現行 ORM 新建已撤回的授權碼。
        legacy = Seeder(session.connection())
        for code in LEGACY_ROLE_CODES[role.name]:
            legacy.add(
                "role_permissions",
                f"{role.id}:{code}",
                role_id=role.id,
                code=code,
            )
        member = ProjectMember(
            project_id=project.id, user_id=actor.id, role=None, **audit
        )
        session.add(member)
        session.flush()
        session.add(
            ProjectMemberRole(project_member_id=member.id, role_id=role.id)
        )
        for code in (
            "project.use",
            "inspection.use",
            "project.create",
            "all_project_progress.read",
            "template.manage",
            "template.use",
        ):
            session.add(
                UserModulePermission(
                    user_id=actor.id, permission_code=code, source="manual"
                )
            )
        session.add(UserModuleDelegation(user_id=actor.id, module="project"))
        session.add(
            AuditLog(
                created_by=actor.id,
                actor_snapshot="歷史姓名",
                entity_id=actor.id,
                entity_type="user",
                event_type="module_permission.granted",
                after={"permission_code": "project.use"},
            )
        )
        session.add(
            UserPassword(
                user_id=actor.id, password_hash=SEED_PASSWORD_HASH, **audit
            )
        )
        if include_variants:
            _seed_variants(session, actor, project, role, legacy)
        session.commit()


def _seed_variants(
    session: Session,
    actor: User,
    project: Project,
    engineer: Role,
    legacy: Seeder,
) -> None:
    """隔離旗標與角色組合，讓兩種 DB 都能抓出載入欄位錯接。"""
    audit = {"created_by": actor.id, "updated_by": actor.id}
    roles = {"專案工程師": engineer}
    for name in ("現場工程師", "專案查閱人員", "自建角色"):
        role = Role(name=name, **audit)
        session.add(role)
        session.flush()
        codes = LEGACY_ROLE_CODES.get(name, frozenset({"project.read"}))
        for code in codes:
            legacy.add(
                "role_permissions",
                f"{role.id}:{code}",
                role_id=role.id,
                code=code,
            )
        roles[name] = role
    session.add(
        Project(
            project_code="DEMO-OTHER",
            name="未加入的第二工程",
            client_name="測試業主",
            site_location="測試工地",
            **audit,
        )
    )
    variants = {
        "external": {"is_external_collaborator": True},
        "current": {},
        "people": {"can_manage_people": True},
        "all-projects": {"can_manage_all_projects": True},
        "templates": {"can_manage_templates": True},
        "multi": {},
        "custom": {},
        "inactive": {"is_active": False},
        "no-role": {},
        "unprovisioned": {},
        "deleted": {
            "is_active": False,
            "deleted_at": datetime(2026, 1, 1, tzinfo=UTC),
        },
        "admin": {"is_admin": True},
    }
    assignments = {
        "external": ("專案查閱人員",),
        "current": ("現場工程師",),
        "multi": ("現場工程師", "專案工程師", "專案查閱人員"),
        "custom": ("自建角色",),
        "inactive": ("現場工程師",),
        "no-role": (),
        "unprovisioned": ("專案查閱人員",),
        "deleted": ("專案查閱人員",),
    }
    for key, flags in variants.items():
        user = User(
            username=f"preview-{key}",
            name_zh=f"載入測試 {key}",
            email=f"{key}@example.test",
            **flags,
            **audit,
        )
        if key == "deleted":
            user.name_zh = "已刪除人員"
            user.email = None
        session.add(user)
        session.flush()
        if key not in assignments:
            continue
        fixed_role = {
            "current": "engineer",
            "inactive": "inspector",
            "deleted": "viewer",
        }.get(key)
        member = ProjectMember(
            project_id=project.id, user_id=user.id, role=fixed_role, **audit
        )
        session.add(member)
        session.flush()
        session.add_all(
            [
                ProjectMemberRole(
                    project_member_id=member.id, role_id=roles[name].id
                )
                for name in assignments[key]
            ]
        )
        module_codes = (
            ()
            if key == "no-role"
            else ("project.use",)
            if key == "unprovisioned"
            else ("project.use", "inspection.use")
        )
        session.add_all(
            [
                UserModulePermission(
                    user_id=user.id, permission_code=code, source="manual"
                )
                for code in module_codes
            ]
        )


def assert_loaded_variants(report: dict) -> None:
    """依獨立期待值核對 build_preview 的實際欄位對應，供雙 DB 共用。"""
    users = {user["username"]: user for user in report["users"]}
    assert len(users) == 13
    for key, right in (
        ("people", "people"),
        ("all-projects", "all_projects"),
        ("templates", "templates"),
    ):
        user = users[f"preview-{key}"]
        assert user["management_before"] == [right]
        assert user["management_after"] == [right]
        assert user["projects"] == []
    external = users["preview-external"]
    assert external["external"] is True
    assert external["projects"][0]["proposed_role"] is None
    current = users["preview-current"]["projects"][0]
    assert current["current_role"] == current["proposed_role"] == "engineer"
    assert users["preview-multi"]["projects"][0]["proposed_role"] == "manager"
    assert len(users["preview-multi"]["projects"][0]["legacy_roles"]) == 3
    for key, reason in (
        ("custom", "custom_role"),
        ("no-role", "no_role"),
        ("unprovisioned", "module_not_enabled"),
    ):
        user = users[f"preview-{key}"]
        assert user["projects"][0]["proposed_role"] is None
        item = next(
            item for item in user["review"] if item["reason"] == reason
        )
        assert item["project_name"] == "DEMO 工程"
        if key == "unprovisioned":
            assert item["missing_module_codes"] == ["inspection.use"]
    inactive = users["preview-inactive"]
    assert inactive["active"] is False and inactive["status"] == "inactive"
    assert inactive["deleted_at"] is None
    assert inactive["projects"][0]["held"]["after"]
    assert inactive["projects"][0]["effective"]["after"] == []
    deleted = users["preview-deleted"]
    assert deleted["active"] is False and deleted["status"] == "deleted"
    assert deleted["deleted_at"] == "2026-01-01T00:00:00+00:00"
    assert {item["reason"] for item in deleted["review"]} == {
        "deleted_account"
    }
    assert deleted["projects"][0]["effective"]["after"] == []
    admin = users["preview-admin"]
    assert admin["admin"] is True
    assert {p["project_name"] for p in admin["projects"]} == {
        "DEMO 工程",
        "未加入的第二工程",
    }
    for key in ("external", "custom", "no-role", "unprovisioned", "inactive"):
        codes = set(users[f"preview-{key}"]["global_held"]["after"])
        assert "project.create" not in codes
        assert not any(code.startswith("management.") for code in codes)


def fingerprint(engine: Engine) -> dict[str, tuple[int, str]]:
    """逐表讀所有欄位，排序後比對列數與內容雜湊，含歷史稽核及 revision。"""
    metadata = MetaData()
    metadata.reflect(bind=engine)
    result = {}
    with engine.connect() as connection:
        for name, table in sorted(metadata.tables.items()):
            rows = sorted(
                json.dumps(
                    list(row), default=str, sort_keys=True, ensure_ascii=False
                )
                for row in connection.execute(select(table))
            )
            result[name] = (
                len(rows),
                hashlib.sha256(
                    json.dumps(rows, ensure_ascii=False).encode()
                ).hexdigest(),
            )
    return result


def exercise_preview(engine: Engine) -> dict:
    """預覽重跑一致、資料非空、DB 主動拒絕寫入、全表內容完全不變。"""
    seed_legacy(engine, include_variants=True)
    before = fingerprint(engine)
    assert before["users"][0] >= 1 and before["audit_logs"][0] == 1
    with readonly_session(engine) as session:
        report = build_preview(session)
    with readonly_session(engine) as session:
        assert build_preview(session) == report
    assert_loaded_variants(report)
    assert report["database_revisions"]
    user = next(u for u in report["users"] if u["username"] == "demo-preview")
    assert user["projects"][0]["proposed_role"] == "manager"
    assert user["management_after"] == ["all_projects", "templates"]
    assert {r["reason"] for r in user["review"]} == {
        "can_create_project",
        "delegate",
    }
    assert "inspection_task.inspect" in user["projects"][0]["held"]["added"]
    # 先由成功的 SELECT 證明連線有效，再讓 DB 拒絕真正 UPDATE。
    with pytest.raises(DBAPIError):
        with readonly_session(engine) as session:
            assert session.scalar(select(User.id).limit(1)) is not None
            session.execute(update(User).values(is_active=False))
    assert fingerprint(engine) == before
    return report
