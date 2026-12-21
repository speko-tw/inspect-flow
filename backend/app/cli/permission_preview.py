"""#1200／#1083：以唯讀快照輸出轉換前的逐人確認材料與決定檔範本。"""

import argparse
import json
import sys
from collections import defaultdict
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import NoSuchModuleError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.db.settings import get_database_url
from app.models import (
    Project,
    ProjectMember,
    ProjectMemberRole,
    Role,
    RolePermission,
    User,
    UserModuleDelegation,
    UserModulePermission,
)
from app.permission_codes import PermissionCode
from app.project_roles import ROLE_NAMES
from app.services.permission_conversion import (
    REVIEW_REASONS,
    LegacyRole,
    Membership,
    Person,
    decisions_template,
    preview_person,
)

# Markdown 供負責人閱讀；JSON 保留穩定代碼供逐帳號比對。
_CAPABILITY_NAMES = {
    code.value: code.description for code in PermissionCode
} | {
    "project.use": "使用專案模組（舊制）",
    "inspection.use": "使用查核模組（舊制）",
    "report.use": "使用報告模組（舊制）",
    "template.use": "讀取範本庫",
    "project.create": "新增專案",
    "all_project_progress.read": "查看全部專案進度",
    "template.manage": "管理範本庫",
    "management.people": "人員管理權",
    "management.all_projects": "跨專案管理權",
    "management.templates": "範本管理權",
    "people": "人員管理權",
    "all_projects": "跨專案管理權",
    "templates": "範本管理權",
    "report.draft.read": "讀取報告草稿",
    "template.propose": "提出範本建議",
    "admin.all": "Admin 全域例外",
    "admin.all_project_content": "Admin 全部專案內容例外",
    **{
        f"delegation.{key}": f"舊制{label}模組委派"
        for key, label in (
            ("project", "專案"),
            ("inspection", "查核"),
            ("template", "範本"),
            ("report", "報告"),
        )
    },
    **ROLE_NAMES,
}


@contextmanager
def readonly_session(engine: Engine) -> Iterator[Session]:
    """同一快照完成預覽，資料庫拒絕寫入；結束一律回滾。

    不用一般引擎的 SQLite WAL 初始化 hook，避免預覽更動 journal 模式。
    dialect 指令只設定交易，不變更 schema 或業務資料（PR-03）。
    """
    with engine.connect() as connection:
        dialect = connection.dialect.name
        if dialect not in {"sqlite", "postgresql"}:
            raise ValueError("僅支援 SQLite 與 PostgreSQL")
        try:
            if dialect == "sqlite":
                # db-dependency: sqlite；BEGIN 避免多次 SELECT 讀到不同快照。
                connection.exec_driver_sql("PRAGMA query_only=ON")
                connection.exec_driver_sql("BEGIN")
            else:
                # db-dependency: postgresql；第一個讀取前固定唯讀快照。
                connection.exec_driver_sql(
                    "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
                )
            with Session(bind=connection, autoflush=False) as session:
                yield session
        finally:
            connection.rollback()
            if dialect == "sqlite":
                # db-dependency: sqlite；還原這條連線的唯讀設定。
                connection.exec_driver_sql("PRAGMA query_only=OFF")
                connection.rollback()


@dataclass(frozen=True)
class Snapshot:
    """同一快照內載入的授權資料；預覽與正式轉換共用，避免兩邊各讀各的。"""

    people: tuple[Person, ...]
    projects: Mapping[str, str]
    revisions: tuple[str, ...]


def load_snapshot(session: Session) -> Snapshot:
    """只批次 SELECT 必要授權欄位，不讀取帳號認證或個人聯絡資料。"""
    with session.no_autoflush:
        projects = dict(
            session.execute(select(Project.id, Project.name)).all()
        )
        codes: dict[Any, set[str]] = defaultdict(set)
        for role_id, code in session.execute(
            select(RolePermission.role_id, RolePermission.code)
        ):
            codes[role_id].add(code)
        roles = {
            role_id: LegacyRole(str(role_id), name, frozenset(codes[role_id]))
            for role_id, name in session.execute(select(Role.id, Role.name))
        }
        assignments: dict[Any, list[LegacyRole]] = defaultdict(list)
        for member_id, role_id in session.execute(
            select(
                ProjectMemberRole.project_member_id, ProjectMemberRole.role_id
            )
        ):
            assignments[member_id].append(roles[role_id])
        memberships: dict[Any, list[Membership]] = defaultdict(list)
        for member_id, user_id, project_id, role in session.execute(
            select(
                ProjectMember.id,
                ProjectMember.user_id,
                ProjectMember.project_id,
                ProjectMember.role,
            )
        ):
            memberships[user_id].append(
                Membership(
                    str(project_id),
                    projects[project_id],
                    tuple(assignments[member_id]),
                    role,
                )
            )
        modules: dict[Any, set[str]] = defaultdict(set)
        for user_id, code in session.execute(
            select(
                UserModulePermission.user_id,
                UserModulePermission.permission_code,
            )
        ):
            modules[user_id].add(code)
        delegations: dict[Any, set[str]] = defaultdict(set)
        for user_id, module in session.execute(
            select(UserModuleDelegation.user_id, UserModuleDelegation.module)
        ):
            delegations[user_id].add(module)
        people = []
        for row in session.execute(
            select(
                User.id,
                User.username,
                User.name_zh,
                User.name_en,
                User.is_active,
                User.deleted_at,
                User.is_admin,
                User.is_external_collaborator,
                User.can_manage_people,
                User.can_manage_all_projects,
                User.can_manage_templates,
            ).order_by(User.id)
        ):
            rights = frozenset(
                name
                for name, enabled in (
                    ("people", row.can_manage_people),
                    ("all_projects", row.can_manage_all_projects),
                    ("templates", row.can_manage_templates),
                )
                if enabled
            )
            people.append(
                Person(
                    id=str(row.id),
                    username=row.username,
                    name=row.name_zh or row.name_en or row.username,
                    active=row.is_active,
                    admin=row.is_admin,
                    external=row.is_external_collaborator,
                    deleted_at=row.deleted_at.isoformat()
                    if row.deleted_at is not None
                    else None,
                    module_codes=frozenset(modules[row.id]),
                    delegations=frozenset(delegations[row.id]),
                    management_rights=rights,
                    memberships=tuple(memberships[row.id]),
                )
            )
        revisions = sorted(
            session.scalars(
                text("SELECT version_num FROM alembic_version")
            ).all()
        )
    return Snapshot(
        tuple(people),
        {str(key): name for key, name in projects.items()},
        tuple(revisions),
    )


def build_preview(session: Session) -> dict[str, Any]:
    """逐人預覽；與正式轉換共用 ``load_snapshot`` 的同一份資料。"""
    snapshot = load_snapshot(session)
    project_ids = tuple(snapshot.projects)
    people = [
        preview_person(person, project_ids, project_names=snapshot.projects)
        for person in snapshot.people
    ]
    revisions = list(snapshot.revisions)
    return {
        "kind": "permission-conversion-preview",
        "legacy_source": "b209b60",
        "database_revisions": revisions,
        "notes": [
            "唯讀預覽，未執行轉換，未新增或改寫操作紀錄。",
            "待確認者的 after 僅列已知部分；removed 不代表已核准收回。",
            "held 是持有授權，effective 另排除停用及已刪除帳號。",
            "evidence.read 新增代表內業照片讀取路徑；舊制現場人員原可"
            "透過查核任務看照片，不代表原本看不到照片。",
            "比較授權動作與模組碼，非逐端點業務可操作保證；"
            "狀態、原作答者、生命週期及 CAS 等條件仍適用。",
            "舊模組 .use 碼退場不等於同模組功能全部消失，"
            "請一併查看專案動作差異與三項管理權。",
            "管理權的來源有兩種，不要混在一起看：已裁定的映射"
            "（「看全部專案進度」→ 跨專案管理權、「管理範本」→ 範本管理權）"
            "會自動套用；「未自動授予」指的是可開專案（project.create），"
            "沒有對應映射，須在「要你決定」欄逐人回答。",
        ],
        "review_summary": _review_summary(people),
        "review_reasons": REVIEW_REASONS,
        "users": people,
    }


def _review_summary(people: Sequence[dict[str, Any]]) -> dict[str, Any]:
    pending = [user for user in people if user["review"]]
    return {
        "pending_users": len(pending),
        "total_users": len(people),
        "items": [
            {
                "user_id": user["user_id"],
                "username": user["username"],
                "name": user["name"],
                "status": user["status"],
                **item,
            }
            for user in pending
            for item in user["review"]
        ],
    }


def _escape(value: object) -> str:
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("|", "&#124;")
        .replace("`", "&#96;")
        .replace("\r", " ")
        .replace("\n", " ")
    )


def _codes(values: Sequence[str]) -> str:
    return (
        "、".join(
            _escape(
                f"{_CAPABILITY_NAMES[v]} ({v})"
                if v in _CAPABILITY_NAMES
                else v
            )
            for v in values
        )
        or "無"
    )


def _render_comparison(title: str, comparison: dict) -> list[str]:
    return [
        f"**{title}**",
        "",
        "| 轉換前 | 轉換後 | 多了什麼 | 少了什麼 |",
        "|---|---|---|---|",
        "| "
        + " | ".join(
            _codes(comparison[k])
            for k in ("before", "after", "added", "removed")
        )
        + " |",
        "",
    ]


def _review_reason(item: dict) -> str:
    reason = REVIEW_REASONS[item["reason"]]
    if item["missing_module_codes"]:
        reason += "；缺少 " + _codes(item["missing_module_codes"])
    return reason


def _render_access(title: str, held: dict, effective: dict) -> list[str]:
    lines = _render_comparison(title + "持有授權", held)
    if held != effective:
        lines.extend(_render_comparison(title + "目前可用", effective))
    return lines


def _render_review_summary(summary: dict) -> list[str]:
    lines = [
        f"## 待確認 {summary['pending_users']}／{summary['total_users']} 人",
        "",
        "管理權來源：已裁定的映射（「看全部專案進度」→ 跨專案管理權、"
        "「管理範本」→ 範本管理權）會自動套用，不在此列；下表「原因」是"
        "未自動決定的類別（例如可開專案 project.create），"
        "「要你決定」是需要你回答的問題。",
        "",
        "| 人員 | 原因 | 專案名稱 | 要你決定 |",
        "|---|---|---|---|",
    ]
    for item in summary["items"]:
        person = f"{item['name']}（{item['username']}）"
        lines.append(
            "| "
            + " | ".join(
                (
                    _escape(person),
                    _review_reason(item),
                    _escape(item["project_name"] or "全域"),
                    _escape(item["decision"]),
                )
            )
            + " |"
        )
    if not summary["items"]:
        lines.append("| 無 | 無待確認項目 | — | — |")
    return lines + [""]


def render_markdown(report: dict[str, Any]) -> str:
    """產出負責人可核對的逐人清單；跳脫資料中的表格與 HTML 語法。"""
    lines = [
        "# 權限轉換唯讀預覽",
        "",
        *report["notes"],
        "",
        "資料庫 revision：" + _codes(report["database_revisions"]),
        "",
    ]
    lines.extend(_render_review_summary(report["review_summary"]))
    for user in report["users"]:
        status = {"active": "啟用", "inactive": "停用", "deleted": "已刪除"}[
            user["status"]
        ]
        lines.extend(
            [
                f"## {_escape(user['name'])}（{_escape(user['username'])}）",
                "",
                f"人員識別：{user['user_id']}",
                "",
                f"帳號：{status}；"
                f"Admin：{'是' if user['admin'] else '否'}；"
                "映射："
                + ("已知" if user["mapping_complete"] else "待逐人確認"),
                "",
                "管理權："
                + _codes(user["management_before"])
                + " → "
                + _codes(user["management_after"]),
                "",
                "舊模組碼：" + _codes(user["module_codes"]),
                "",
                "舊委派：" + _codes(user["delegations"]),
                "",
            ]
        )
        lines.extend(
            _render_access(
                "全域", user["global_held"], user["global_effective"]
            )
        )
        if user["admin"]:
            lines.extend(
                [
                    "Admin 全部專案內容例外（admin.all_project_content）："
                    "仍依帳號狀態、業務狀態及資料完整性規則判定存取。",
                    "涵蓋專案："
                    + (
                        "、".join(
                            _escape(project["project_name"])
                            for project in user["projects"]
                        )
                        or "無"
                    ),
                    "",
                ]
            )
        for project in [] if user["admin"] else user["projects"]:
            lines.extend(
                [
                    "### " + _escape(project["project_name"]),
                    "",
                    "專案識別：" + project["project_id"],
                    "",
                    "舊角色："
                    + _codes(
                        [
                            f"{r['name']} ({r['id']})"
                            for r in project["legacy_roles"]
                        ]
                    ),
                    "",
                    "目前固定角色："
                    + _codes(
                        [project["current_role"]]
                        if project["current_role"]
                        else []
                    )
                    + "；"
                    "預計固定角色："
                    + (
                        _codes([project["proposed_role"]])
                        if project["proposed_role"]
                        else "待確認"
                    ),
                    "",
                ]
            )
            lines.extend(
                _render_access("專案", project["held"], project["effective"])
            )
        lines.extend(["**逐人確認清單**", ""])
        lines.extend(
            "- "
            + _review_reason(item)
            + (
                f"（專案 {_escape(item['project_name'])}）"
                if item["project_name"]
                else ""
            )
            + "。要你決定："
            + _escape(item["decision"])
            for item in user["review"]
        )
        if not user["review"]:
            lines.append("無")
        lines.append("")
    return "\n".join(lines)


def ensure_database_exists() -> None:
    """SQLite 只允許既有檔案，避免拼錯路徑時建立空資料庫（預覽與轉換共用）。"""
    url = make_url(get_database_url())
    if url.get_backend_name() not in {"sqlite", "postgresql"}:
        raise ValueError("Unsupported database backend")
    if url.get_backend_name() == "sqlite":
        Path(url.database or "").resolve(strict=True)


def open_readonly_engine() -> Engine:
    """依環境變數建立引擎；SQLite 只開既有檔案並以 ``mode=ro`` 開啟。"""
    ensure_database_exists()
    url = make_url(get_database_url())
    if url.get_backend_name() == "sqlite":
        path = Path(url.database or "").resolve(strict=True)
        url = url.set(
            database=path.as_uri(),
            query={"mode": "ro", "uri": "true"},
        )
    return create_engine(url)


def main(argv: Sequence[str] | None = None) -> int:
    """沿用資料庫環境變數，只輸出 stdout；錯誤不洩露連線字串。"""
    parser = argparse.ArgumentParser(
        description="權限轉換唯讀預覽（不轉換資料）"
    )
    parser.add_argument(
        "--format",
        choices=("markdown", "json", "decisions-template"),
        default="markdown",
        help="decisions-template 輸出待填的決定檔範本（供 permission-apply）",
    )
    args = parser.parse_args(argv)
    engine = None
    try:
        engine = open_readonly_engine()
        with readonly_session(engine) as session:
            if args.format == "decisions-template":
                snapshot = load_snapshot(session)
                report = decisions_template(
                    snapshot.people, snapshot.revisions
                )
            else:
                report = build_preview(session)
        print(
            json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True)
            if args.format != "markdown"
            else render_markdown(report)
        )
        return 0
    except (ImportError, NoSuchModuleError):
        print(
            "permission-preview: 缺少資料庫驅動或不支援指定驅動，"
            "請確認安裝與設定。",
            file=sys.stderr,
        )
        return 2
    except ValueError:
        print(
            "permission-preview: 資料庫設定無效或不支援；"
            "僅支援 SQLite 與 PostgreSQL。",
            file=sys.stderr,
        )
        return 2
    except (SQLAlchemyError, OSError):
        print(
            "permission-preview: 無法讀取資料庫，請確認連線與 schema 已升版。",
            file=sys.stderr,
        )
        return 2
    finally:
        if engine is not None:
            engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
