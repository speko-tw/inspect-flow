"""驗證 DOM-AC56/63 與 AUT-AC74 的預建資料及權限回填。"""

from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import Uuid, bindparam, select, text
from sqlalchemy.orm import Session, sessionmaker

from alembic import command
from app.db.engine import create_engine_from_settings, dispose_engine
from app.models import (
    CreatorRoleSetting,
    PermissionBundle,
    PermissionBundlePermission,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    User,
    UserModulePermission,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.conftest import run_historical_init as run_init

pytestmark = pytest.mark.usefixtures("historical_user_schema")

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_ALEMBIC_INI = _BACKEND_DIR / "alembic.ini"
_PARENT_REVISION = "6eaaafbe0ef2"
_PERMISSION_MIGRATION_REVISION = "9b7a6c2d1e45"
# migration 的回填條件是歷史資料契約，測試不可隨 runtime registry 增碼而改變。
_PROJECT_CODES = {
    "project_member.manage",
    "project.update",
    "project.read",
    "project_inspection_item.edit",
    "project_inspection_item.read",
    "project_zone.read",
    "project_zone.manage",
    "inspection_plan.read",
    "inspection_plan.create",
    "inspection_plan.manage",
    "inspection_plan.archive",
    "inspection_plan.unarchive",
    "inspection_task.read",
    "inspection_task.manage",
    "inspection_task.create",
    "inspection_task.dispatch",
    "inspection_task.assign",
    "inspection_task.inspect",
    "inspection_task.delete_draft",
    "inspection_task.cancel",
}
_MODULE_CODES = {
    "project.use",
    "project.create",
    "all_project_progress.read",
    "inspection.use",
    "template.use",
    "template.manage",
}


def _legacy_access_snapshot(session, user_id, project_id):
    """重建 migration 前由成員、角色與系統角色共同提供的舊授權。

    舊版兩層權限程式已不在此 revision 的測試執行環境；因此依其資料來源
    保存 migration 前快照，再與目前的集中計算入口逐人比對（AUT-AC74）。
    """
    user = session.get(User, user_id)
    assert user is not None
    members = session.scalars(
        select(ProjectMember).where(ProjectMember.user_id == user_id)
    ).all()
    project_codes: set[str] = set()
    applicable = False
    for member in members:
        for assignment in member.role_assignments:
            codes = {item.code for item in assignment.role.permission_codes}
            if member.project_id == project_id:
                project_codes.update(codes)
            applicable = applicable or (
                "project_inspection_item.edit" in codes
            )

    if user.is_admin:
        module_codes = set(_MODULE_CODES)
    else:
        module_codes = set()
        if members:
            module_codes.update({"project.use", "inspection.use"})
        if applicable:
            module_codes.add("template.use")
        if not user.is_external_collaborator and _has_legacy_template_admin(
            session, user_id
        ):
            module_codes.update({"template.manage", "template.use"})
    return frozenset(module_codes), frozenset(project_codes)


def _has_legacy_template_admin(session: Session, user_id) -> bool:
    return bool(
        session.scalar(
            text(
                """SELECT EXISTS (
                    SELECT 1 FROM system_role_assignments
                    WHERE user_id = :user_id
                      AND role_code = 'template_admin'
                )"""
            ).bindparams(bindparam("user_id", type_=Uuid())),
            {"user_id": user_id},
        )
    )


def _insert_legacy_template_admin(session: Session, user_id, actor_id):
    now = datetime.now(UTC)
    session.execute(
        text(
            """INSERT INTO system_role_assignments
               (id, created_at, updated_at, created_by, updated_by,
                user_id, role_code)
               VALUES (:id, :created_at, :updated_at, :created_by,
                       :updated_by, :user_id, 'template_admin')"""
        ).bindparams(
            bindparam("id", type_=Uuid()),
            bindparam("created_by", type_=Uuid()),
            bindparam("updated_by", type_=Uuid()),
            bindparam("user_id", type_=Uuid()),
        ),
        {
            "id": uuid4(),
            "created_at": now,
            "updated_at": now,
            "created_by": actor_id,
            "updated_by": actor_id,
            "user_id": user_id,
        },
    )


@pytest.fixture(autouse=True)
def _dispose_shared_engine() -> Generator[None, None, None]:
    dispose_engine()
    try:
        yield
    finally:
        dispose_engine()


def _cfg() -> Config:
    return Config(str(_ALEMBIC_INI))


def _new_role(actor: User, name: str, *codes: str) -> Role:
    role = Role(
        name=name,
        created_by=actor.id,
        updated_by=actor.id,
    )
    role.permission_codes.extend(RolePermission(code=code) for code in codes)
    return role


def _new_project(actor: User, suffix: str) -> Project:
    return Project(
        name=f"工程 {suffix}",
        client_name="測試業主",
        site_location="測試工地",
        project_code=f"P-{suffix}",
        created_by=actor.id,
        updated_by=actor.id,
    )


def test_migration_seeds_named_defaults_without_overwriting_existing_rows(
    db_url,
):
    command.upgrade(_cfg(), _PARENT_REVISION)
    old_engine = create_engine_from_settings(db_url)
    try:
        with Session(old_engine) as session:
            actor = create_root_user_with_company(session, "M575X")
            custom_field_role = _new_role(
                actor, "現場工程師", "project_zone.manage"
            )
            custom_setting_target = _new_role(
                actor, "自訂建立者角色", "project.read"
            )
            session.add_all([custom_field_role, custom_setting_target])
            session.flush()
            session.add(CreatorRoleSetting(role_id=custom_setting_target.id))
            custom_bundle = PermissionBundle(
                name="公司主管",
                created_by=actor.id,
                updated_by=actor.id,
                permission_codes=[
                    PermissionBundlePermission(
                        permission_code="project.create"
                    )
                ],
            )
            session.add(custom_bundle)
            session.commit()
            role_id = custom_field_role.id
            setting_role_id = custom_setting_target.id
            bundle_id = custom_bundle.id
    finally:
        old_engine.dispose()

    command.upgrade(_cfg(), _PERMISSION_MIGRATION_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            assert (
                session.scalar(
                    select(Role.id).where(Role.name == "現場工程師")
                )
                == role_id
            )
            role = session.get(Role, role_id)
            assert role is not None
            assert role.is_assignable is False
            assert role.is_external_allowed is False
            assert {item.code for item in role.permission_codes} == {
                "project_zone.manage",
                "project.read",
            }
            assert (
                session.scalar(select(CreatorRoleSetting.role_id))
                == setting_role_id
            )
            assert (
                session.scalar(
                    select(PermissionBundle.id).where(
                        PermissionBundle.name == "公司主管"
                    )
                )
                == bundle_id
            )
            bundle = session.get(PermissionBundle, bundle_id)
            assert bundle is not None
            assert {
                item.permission_code for item in bundle.permission_codes
            } == {"project.create"}
    finally:
        engine.dispose()

    command.downgrade(_cfg(), _PARENT_REVISION)
    command.upgrade(_cfg(), _PERMISSION_MIGRATION_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            assert len(session.scalars(select(Role)).all()) == 4
            assert len(session.scalars(select(PermissionBundle)).all()) == 3
            assert len(session.scalars(select(CreatorRoleSetting)).all()) == 1
            assert (
                len(session.scalars(select(UserModulePermission)).all()) == 0
            )
            role = session.get(Role, role_id)
            assert role is not None
            assert {item.code for item in role.permission_codes} == {
                "project_zone.manage",
                "project.read",
            }
            bundle = session.get(PermissionBundle, bundle_id)
            assert bundle is not None
            assert {
                item.permission_code for item in bundle.permission_codes
            } == {"project.create"}
    finally:
        engine.dispose()


def test_reapplying_migration_after_preset_rename_preserves_renamed_role(
    db_url,
):
    command.upgrade(_cfg(), _PARENT_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        assert (
            run_init(sessionmaker(bind=engine), output=lambda _line: None) == 0
        )
    finally:
        engine.dispose()

    command.upgrade(_cfg(), _PERMISSION_MIGRATION_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            role = session.scalars(
                select(Role).where(Role.name == "現場工程師")
            ).one()
            role.name = "維護者自訂現場角色"
            role_id = role.id
            expected_codes = {item.code for item in role.permission_codes}
            session.commit()
    finally:
        engine.dispose()

    # Alembic 已記錄 revision；再次 upgrade 不應重建或覆寫管理員改名的角色。
    command.upgrade(_cfg(), _PERMISSION_MIGRATION_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            assert (
                session.scalar(
                    select(Role.id).where(Role.name == "現場工程師")
                )
                is None
            )
            role = session.get(Role, role_id)
            assert role is not None
            assert role.name == "維護者自訂現場角色"
            assert {
                item.code for item in role.permission_codes
            } == expected_codes
    finally:
        engine.dispose()


def test_init_after_migration_does_not_duplicate_default_permissions(
    db_url,
):
    command.upgrade(_cfg(), _PARENT_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        assert (
            run_init(sessionmaker(bind=engine), output=lambda _line: None) == 0
        )
    finally:
        engine.dispose()

    command.upgrade(_cfg(), _PERMISSION_MIGRATION_REVISION)
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as session:
            counts_before = (
                len(session.scalars(select(Role)).all()),
                len(session.scalars(select(RolePermission)).all()),
                len(session.scalars(select(CreatorRoleSetting)).all()),
                len(session.scalars(select(PermissionBundle)).all()),
                len(session.scalars(select(PermissionBundlePermission)).all()),
            )
    finally:
        engine.dispose()

    engine = create_engine_from_settings(db_url)
    try:
        assert (
            run_init(sessionmaker(bind=engine), output=lambda _line: None) == 0
        )
        with Session(engine) as session:
            counts_after = (
                len(session.scalars(select(Role)).all()),
                len(session.scalars(select(RolePermission)).all()),
                len(session.scalars(select(CreatorRoleSetting)).all()),
                len(session.scalars(select(PermissionBundle)).all()),
                len(session.scalars(select(PermissionBundlePermission)).all()),
            )
            assert counts_after == counts_before
    finally:
        engine.dispose()
