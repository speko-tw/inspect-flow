"""SQLite／PostgreSQL 共用的 #1083 正式轉換驗收。

沿用 #1200 的非空舊制資料（含各種待確認類別），依序走完整流程：
範本 → dry-run 拒絕 → 填決定檔 → dry-run → apply → 逐帳號比對 → 重跑。
每一步都用全表指紋證明「只改了該改的表」。
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.cli import permission_apply
from app.cli.__main__ import main
from app.cli.init_system import initialize_system
from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    ProjectMemberRole,
    Role,
    User,
    UserModulePermission,
)
from tests.cli.permission_preview_support import fingerprint, seed_legacy

# apply 唯一可以動的資料表；其餘（含舊制授權表、既有稽核）必須逐位元不變。
WRITABLE = {"project_members", "users", "audit_logs"}
BACKUP = ["--confirm-backup"]


def seed_world(engine: Engine) -> None:
    """舊制資料加上正式環境必有的內建 admin（轉換紀錄的操作者）。"""
    seed_legacy(engine, include_variants=True)
    with Session(engine) as session:
        initialize_system(session)
        _seed_deleted_legacy(session)
        session.commit()


def _seed_deleted_legacy(session: Session) -> None:
    """已刪除帳號、舊預設角色可辨識、固定角色仍為空：不得被自動映射。"""
    actor = session.scalars(
        select(User).where(User.is_admin.is_(False))
    ).first()
    assert actor is not None
    audit = {"created_by": actor.id, "updated_by": actor.id}
    project = session.scalars(
        select(Project).where(Project.name == "DEMO 工程")
    ).one()
    role = session.scalars(
        select(Role).where(Role.name == "專案查閱人員")
    ).one()
    user = User(
        username="preview-deleted-legacy",
        name_zh="已刪除人員",
        email=None,
        is_active=False,
        deleted_at=datetime(2026, 1, 1, tzinfo=UTC),
        **audit,
    )
    session.add(user)
    session.flush()
    member = ProjectMember(
        project_id=project.id, user_id=user.id, role=None, **audit
    )
    session.add(member)
    session.flush()
    session.add(
        ProjectMemberRole(project_member_id=member.id, role_id=role.id)
    )
    session.add(
        UserModulePermission(
            user_id=user.id, permission_code="project.use", source="manual"
        )
    )


def run(capsys, *args: str) -> tuple[int, str, str]:
    code = main(["permission-apply", *args])
    captured = capsys.readouterr()
    return code, captured.out, captured.err


def template(capsys) -> dict:
    assert main(["permission-preview", "--format", "decisions-template"]) == 0
    return json.loads(capsys.readouterr().out)


def state(engine: Engine) -> dict:
    """依帳號與專案名稱取出固定角色與管理權，供前後與期望值比對。"""
    with Session(engine) as session:
        rights = {
            u.username: sorted(
                key
                for key, flag in (
                    ("people", u.can_manage_people),
                    ("all_projects", u.can_manage_all_projects),
                    ("templates", u.can_manage_templates),
                )
                if flag
            )
            for u in session.scalars(select(User))
        }
        roles = {
            (username, project): role
            for username, project, role in session.execute(
                select(User.username, Project.name, ProjectMember.role)
                .join(ProjectMember, ProjectMember.user_id == User.id)
                .join(Project, Project.id == ProjectMember.project_id)
            )
        }
    return {"rights": rights, "roles": roles}


def audit_count(engine: Engine, event_type: str | None = None) -> int:
    with Session(engine) as session:
        query = select(AuditLog.id)
        if event_type:
            query = query.where(AuditLog.event_type == event_type)
        return len(session.scalars(query).all())


def fill(raw: dict, path: Path) -> dict:
    """把範本填成負責人的決定：每種類別各取一個有代表性的答案。"""
    by_username = {e["username"]: e for e in raw["users"].values()}
    base = {
        "demo-preview",
        "preview-external",
        "preview-custom",
        "preview-no-role",
        "preview-unprovisioned",
        "preview-deleted",
    }
    # 額外的已刪除帳號只在 seed_world 建立；範本一律預填「不授予」。
    gone = {"preview-deleted-legacy"} & set(by_username)
    assert set(by_username) == base | gone
    for name in {"preview-deleted"} | gone:
        entry = by_username[name]
        assert entry["management_rights"] == []
        assert set(entry.get("project_roles", {}).values()) <= {"none"}
    by_username["demo-preview"]["management_rights"] = ["people"]
    by_username["preview-external"]["management_rights"] = []
    by_username["preview-deleted"]["management_rights"] = []
    answers = {
        "preview-external": "viewer",
        "preview-custom": "engineer",
        "preview-no-role": "none",
        "preview-unprovisioned": "inspector",
    }
    for username, role in answers.items():
        (project_id,) = by_username[username]["project_roles"]
        by_username[username]["project_roles"][project_id] = role
    raw["confirmed_by"] = "DEMO 負責人"
    path.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    return raw


def sides(event: AuditLog) -> tuple[dict, dict]:
    """轉換事件的前後值都必須是物件（ALG-R09 修改事件兩側皆有）。"""
    assert isinstance(event.before, dict) and isinstance(event.after, dict)
    return event.before, event.after


def changed_tables(before: dict, after: dict) -> set[str]:
    return {name for name in before if before[name] != after[name]}


def exercise_apply(
    engine: Engine, capsys, tmp_path: Path, *, seed: bool = True
) -> None:
    """完整流程；任何一步的資料庫變動都必須剛好等於預期。"""
    if seed:
        seed_world(engine)
    decisions = tmp_path / "decisions.json"
    raw = template(capsys)
    # 範本只列待決項目；一般人全是 null，已刪除帳號預填不授予。
    for entry in raw["users"].values():
        empty = "deleted" in entry["username"]
        assert (entry.get("management_rights") is None) is not empty
        expected = "none" if empty else None
        assert all(
            v == expected for v in entry.get("project_roles", {}).values()
        )
    assert "新制 engineer 才是" in raw["_說明"]
    assert raw["confirmed_by"] is None and raw["database_revisions"]
    decisions.write_text(json.dumps(raw, ensure_ascii=False))
    pristine = fingerprint(engine)
    old = state(engine)

    # 1. 未決定：dry-run 與 apply 都拒絕，並列出每個未決人員與要答的問題。
    code, out, _ = run(capsys, "--decisions", str(decisions))
    assert code == 1
    assert "未決定（apply 會拒絕執行）" in out and "要你決定" in out
    assert "preview-custom" in out and "demo-preview" in out
    code, _, err = run(
        capsys,
        "--decisions",
        str(decisions),
        "--apply",
        *BACKUP,
        "--expect-digest",
        "0" * 64,
    )
    assert code == 1 and "未決定：" in err and "preview-no-role" in err
    assert fingerprint(engine) == pristine

    # 2. 填好決定檔：dry-run 通過，只輸出計畫，資料庫全表不變。
    fill(raw, decisions)
    code, out, _ = run(
        capsys, "--decisions", str(decisions), "--format", "json"
    )
    assert code == 0
    plan = json.loads(out)["plan"]
    digest = plan["digest"]
    assert plan["unresolved"] == [] and plan["errors"] == []
    assert plan["summary"]["roles_assigned"] == len(
        [c for c in plan["changes"] if c.startswith("role:")]
    )
    assert fingerprint(engine) == pristine

    # 3. apply 的安全閥：沒備份旗標、沒 digest、digest 不符都不寫。
    base = ["--decisions", str(decisions), "--apply"]
    assert run(capsys, *base, "--expect-digest", digest)[0] == 2
    assert run(capsys, *base, *BACKUP)[0] == 2
    code, _, err = run(capsys, *base, *BACKUP, "--expect-digest", "f" * 64)
    assert code == 1 and "--expect-digest" in err
    assert fingerprint(engine) == pristine

    # 4. 過期決定檔（revision 不符）與未填確認者都拒絕。
    stale = dict(raw, database_revisions=["not-the-head"])
    stale_path = tmp_path / "stale.json"
    stale_path.write_text(json.dumps(stale))
    code, _, err = run(
        capsys,
        "--decisions",
        str(stale_path),
        "--apply",
        *BACKUP,
        "--expect-digest",
        digest,
    )
    assert code == 1 and "database_revisions" in err
    anonymous = tmp_path / "anonymous.json"
    anonymous.write_text(json.dumps(dict(raw, confirmed_by=None)))
    code, _, err = run(
        capsys,
        "--decisions",
        str(anonymous),
        "--apply",
        *BACKUP,
        "--expect-digest",
        digest,
    )
    assert code == 1 and "confirmed_by" in err
    assert fingerprint(engine) == pristine

    # 5. 提交前比對失敗 → 整筆回滾（原子性）。
    real_compare = permission_apply.compare_access
    calls = []

    def failing(session, plan):
        calls.append(1)
        report = real_compare(session, plan)
        if len(calls) == 1:
            report["ok"] = False
        return report

    permission_apply.compare_access = failing
    try:
        code, _, err = run(capsys, *base, *BACKUP, "--expect-digest", digest)
    finally:
        permission_apply.compare_access = real_compare
    assert code == 1 and "已回滾" in err
    assert fingerprint(engine) == pristine

    # 6. 寫入後（紀錄寫入前）出錯 → 整筆回滾。
    real_record = permission_apply._record

    def boom(*_args, **_kwargs):
        raise RuntimeError("injected")

    permission_apply._record = boom
    try:
        with pytest.raises(RuntimeError):
            main(
                [
                    "permission-apply",
                    *base,
                    *BACKUP,
                    "--expect-digest",
                    digest,
                ]
            )
    finally:
        permission_apply._record = real_record
    capsys.readouterr()
    assert fingerprint(engine) == pristine

    # 7. 正式套用。
    code, out, err = run(
        capsys, *base, *BACKUP, "--expect-digest", digest, "--format", "json"
    )
    assert code == 0, err
    result = json.loads(out)
    # dry-run 與 apply 的計畫逐位元一致。
    assert result["plan"] == plan
    assert result["comparison"]["ok"] is True
    assert result["comparison"]["accounts_checked"] == len(plan["users"])
    after = fingerprint(engine)
    assert changed_tables(pristine, after) == WRITABLE
    # 既有操作紀錄不改寫：只依實際轉換的人員各多一筆（ALG-R35），
    # 舊列內容不變；沒有變動的人不產生事件。
    changed_users = {
        u["user_id"]
        for u in plan["users"]
        if u["rights_add"] or u["role_writes"]
    }
    assert len(changed_users) == plan["summary"]["users_changed"] > 1
    assert audit_count(engine) == 1 + len(changed_users)
    assert audit_count(engine, "user.permission_migrated") == len(
        changed_users
    )
    with Session(engine) as session:
        events = session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "user.permission_migrated"
            )
        ).all()
        assert {str(e.entity_id) for e in events} == changed_users
        assert len({sides(e)[1]["conversion_id"] for e in events}) == 1
        for event in events:
            old_side, new_side = sides(event)
            assert event.entity_type == "user" and event.project_id is None
            assert new_side["plan_digest"] == digest
            assert new_side["confirmed_by"] == "DEMO 負責人"
            assert old_side["conversion_id"] == new_side["conversion_id"]
            creator = session.get(User, event.created_by)
            assert creator is not None and creator.is_system
            assert "preview-custom" not in json.dumps(new_side)
        demo = next(
            e
            for e in events
            if str(e.entity_id)
            == next(
                u["user_id"]
                for u in plan["users"]
                if u["username"] == "demo-preview"
            )
        )
        demo_before, demo_after = sides(demo)
        assert demo_before["management_rights"] == []
        assert demo_after["management_rights"] == [
            "all_projects",
            "people",
            "templates",
        ]
        assert list(demo_before["project_roles"].values()) == [None]
        assert list(demo_after["project_roles"].values()) == ["manager"]
        legacy = session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "module_permission.granted"
            )
        ).one()
        assert legacy.actor_snapshot == "歷史姓名"

    # 實際寫入的差異等於計畫的 changes（不多不少）。
    new = state(engine)
    diff = {
        f"right:{u}:{r}"
        for u, rights in new["rights"].items()
        for r in rights
        if r not in old["rights"][u]
    }
    assert sorted(
        c.rsplit(":", 1)[-1] for c in plan["changes"] if c.startswith("right:")
    ) == sorted(c.rsplit(":", 1)[-1] for c in diff)
    assert len(diff) == plan["summary"]["rights_granted"]
    assigned = {
        key: role
        for key, role in new["roles"].items()
        if old["roles"][key] != role
    }
    assert len(assigned) == plan["summary"]["roles_assigned"]
    # 決定檔的答案逐一落地。
    project = "DEMO 工程"
    assert new["roles"][("demo-preview", project)] == "manager"
    assert new["roles"][("preview-external", project)] == "viewer"
    assert new["roles"][("preview-custom", project)] == "engineer"
    assert new["roles"][("preview-no-role", project)] is None
    assert new["roles"][("preview-unprovisioned", project)] == "inspector"
    assert new["roles"][("preview-multi", project)] == "manager"
    # 既有固定角色不被覆蓋（現場工程師 preset 但已是 engineer）。
    assert new["roles"][("preview-current", project)] == "engineer"
    assert new["rights"]["demo-preview"] == [
        "all_projects",
        "people",
        "templates",
    ]
    assert new["rights"]["preview-deleted"] == []
    assert new["rights"]["preview-external"] == []

    # 8. 已有轉換紀錄時，同樣指令重跑預設拒絕；明確加旗標才允許，且不寫入。
    code, _, err = run(capsys, *base, *BACKUP, "--expect-digest", digest)
    assert code == 1 and "--allow-rerun" in err
    assert fingerprint(engine) == after
    code, out, err = run(
        capsys,
        *base,
        *BACKUP,
        "--expect-digest",
        digest,
        "--allow-rerun",
        "--format",
        "json",
    )
    assert code == 0 and "已套用過" in err
    rerun = json.loads(out)
    assert rerun["plan"]["changes"] == []
    assert rerun["comparison"]["ok"] is True
    assert fingerprint(engine) == after
    # dry-run 也顯示沒有待寫入項目，並提醒已有轉換紀錄。
    code, out, _ = run(capsys, "--decisions", str(decisions))
    assert code == 0 and "已套用過" in out and "--allow-rerun" in out
    assert fingerprint(engine) == after
    # 已刪除帳號不被自動映射：維持沒有固定角色與管理權。
    assert new["roles"][("preview-deleted-legacy", project)] is None
    assert new["rights"]["preview-deleted-legacy"] == []


def exercise_stale_digest(engine: Engine, capsys, tmp_path: Path) -> None:
    """dry-run 之後資料又變動：apply 因 digest 不符拒絕，不寫入。"""
    seed_world(engine)
    decisions = tmp_path / "decisions.json"
    fill(template(capsys), decisions)
    code, out, _ = run(
        capsys, "--decisions", str(decisions), "--format", "json"
    )
    assert code == 0
    digest = json.loads(out)["plan"]["digest"]
    with Session(engine) as session:
        member = session.scalars(
            select(ProjectMember)
            .join(User, User.id == ProjectMember.user_id)
            .where(User.username == "preview-multi")
        ).one()
        member.role = "viewer"
        session.commit()
    before = fingerprint(engine)
    code, _, err = run(
        capsys,
        "--decisions",
        str(decisions),
        "--apply",
        *BACKUP,
        "--expect-digest",
        digest,
    )
    assert code == 1 and "--expect-digest" in err
    assert fingerprint(engine) == before


def exercise_post_commit_failure(
    engine: Engine, capsys, tmp_path: Path, mode: str
) -> None:
    """提交後才失敗：資料已寫入，必須用結束碼 3，且不得說「已回滾」。"""
    seed_world(engine)
    decisions = tmp_path / "decisions.json"
    fill(template(capsys), decisions)
    code, out, _ = run(
        capsys, "--decisions", str(decisions), "--format", "json"
    )
    digest = json.loads(out)["plan"]["digest"]
    pristine = fingerprint(engine)
    real = permission_apply.compare_access
    calls = []

    def after_commit_failure(session, plan):
        calls.append(1)
        if len(calls) == 2:
            if mode == "error":
                raise RuntimeError("post-commit boom")
            report = real(session, plan)
            report["ok"] = False
            return report
        return real(session, plan)

    permission_apply.compare_access = after_commit_failure
    try:
        code, _, err = run(
            capsys,
            "--decisions",
            str(decisions),
            "--apply",
            *BACKUP,
            "--expect-digest",
            digest,
        )
    finally:
        permission_apply.compare_access = real
    assert code == 3
    assert "已提交" in err and "依備份還原" in err and "已回滾" not in err
    # 資料確實已寫入：不是回滾。
    assert fingerprint(engine) != pristine
    assert audit_count(engine, "user.permission_migrated") > 0
