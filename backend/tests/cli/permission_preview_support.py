"""SQLite／PostgreSQL 共用的 #1200 實際預覽與全表不變驗收。"""

import hashlib
import json
from pathlib import Path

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
    RolePermission,
    User,
    UserModuleDelegation,
    UserModulePermission,
)
from app.services.permission_conversion import LEGACY_PRESETS
from tests.db.conftest import create_root_user_with_company


def seed_legacy(engine: Engine) -> None:
    """以非空歷史資料與一筆操作紀錄證明預覽確有讀到指定資料庫。"""
    with Session(engine) as session:
        actor = create_root_user_with_company(session, "PREVIEW")
        actor.username = "demo-preview"
        actor.name_zh = "DEMO 權限演練"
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
        for code in LEGACY_PRESETS[role.name]:
            session.add(RolePermission(role_id=role.id, code=code))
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
        session.commit()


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
    seed_legacy(engine)
    before = fingerprint(engine)
    assert before["users"][0] >= 1 and before["audit_logs"][0] == 1
    with readonly_session(engine) as session:
        report = build_preview(session)
    with readonly_session(engine) as session:
        assert build_preview(session) == report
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


def write_sample(engine: Engine, directory: Path) -> None:
    """供交付產生使用同一組 DEMO 授權情境的實際預覽樣本。"""
    from app.cli.permission_preview import render_markdown

    report = exercise_preview(engine)
    (directory / "preview.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    )
    (directory / "preview.md").write_text(render_markdown(report))
