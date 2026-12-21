"""#1083：依負責人確認過的決定檔，一次切換底層授權。

流程分兩步，結果必須一致：

1. dry-run（預設）：唯讀載入快照，列出未決定項目與將寫入的內容及
   ``digest``，不寫任何資料。
2. ``--apply``：在單一交易內重新計算同一份計畫，``digest`` 與 dry-run
   相同才寫入；只新增專案成員的固定角色與管理權旗標，並為每位實際
   轉換的人員新增一筆 ``user.permission_migrated``（ALG-R35）。不改寫、
   不刪除任何既有操作紀錄與舊制資料表。提交前後各以真實授權入口逐帳號
   比對有效權限。

冪等：寫入只針對「尚無固定角色」的成員與「尚未持有」的管理權；重跑時
計畫為空，不寫入也不新增紀錄，只重做比對。
"""

import argparse
import json
import sys
import uuid
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, select
from sqlalchemy.exc import NoSuchModuleError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.cli.ops_common import alembic_heads
from app.cli.permission_preview import (
    Snapshot,
    ensure_database_exists,
    load_snapshot,
    open_readonly_engine,
    readonly_session,
)
from app.cli.permission_preview import _escape as escape
from app.db.engine import create_engine_from_settings
from app.db.settings import get_database_url
from app.models import ProjectMember, User
from app.services.audit import record_audit_event
from app.services.operator import (
    MultipleOperatorsFoundError,
    OperatorNotFoundError,
    get_system_operator,
)
from app.services.permission_conversion import (
    DecisionFileError,
    ParsedDecisions,
    build_plan,
    parse_decisions,
)
from app.services.permission_cutover_state import prior_conversion_events
from app.services.permissions import calculate_effective_access

_PROG = "permission-apply"
# 管理權鍵 → User 欄位；與 services 的鍵一致，另在測試逐項核對。
_RIGHT_COLUMNS = {
    "people": "can_manage_people",
    "all_projects": "can_manage_all_projects",
    "templates": "can_manage_templates",
}


class PostCommitError(Exception):
    """已提交之後才發生的問題；資料已寫入，只能依備份還原（結束碼 3）。"""


class RefusedError(Exception):
    """條件不符而拒絕執行；訊息逐行列給維運人員看。"""

    def __init__(self, lines: Sequence[str]):
        super().__init__("；".join(lines))
        self.lines = list(lines)


def _readiness_problems(
    parsed: ParsedDecisions, snapshot: Snapshot, *, applying: bool
) -> list[str]:
    """過期決定檔、未升版資料庫，以及（apply 時）缺少確認人。"""
    problems: list[str] = []
    if snapshot.revisions != tuple(sorted(alembic_heads())):
        problems.append("資料庫尚未升到目前版本；請先完成 migration")
    if parsed.revisions != snapshot.revisions:
        problems.append(
            "決定檔的 database_revisions 與資料庫不符；"
            "請用目前資料庫重新產生範本並確認"
        )
    if applying and not parsed.confirmed_by:
        problems.append("決定檔必須填 confirmed_by（負責人確認者）")
    return problems


def compare_access(session: Session, plan: Mapping[str, Any]) -> dict:
    """以真實授權入口逐帳號比對管理權與各專案有效權限。

    期望值來自 ``build_plan``（與預覽同一份計算，已剔除比較別名）；
    實際值來自 ``calculate_effective_access``，也就是所有路由守衛用的
    同一個入口，所以通過代表實際授權與預覽一致。
    """
    accounts = []
    for user in plan["users"]:
        access = calculate_effective_access(
            session, user_id=uuid.UUID(user["user_id"])
        )
        rights = sorted(
            key
            for key, column in _RIGHT_COLUMNS.items()
            if getattr(access, column)
        )
        problems: list[dict] = []
        if rights != user["expected"]["rights"]:
            problems.append(
                {
                    "item": "management_rights",
                    "expected": user["expected"]["rights"],
                    "actual": rights,
                }
            )
        for project_id, expected in user["expected"]["projects"].items():
            key = uuid.UUID(project_id)
            role = access.project_roles.get(key)
            codes = sorted(access.project_permissions_by_project.get(key, ()))
            if role != expected["role"] or codes != expected["codes"]:
                problems.append(
                    {
                        "item": "project_permissions",
                        "project_id": project_id,
                        "expected": {
                            "role": expected["role"],
                            "codes": expected["codes"],
                        },
                        "actual": {"role": role, "codes": codes},
                    }
                )
        accounts.append(
            {
                "user_id": user["user_id"],
                "username": user["username"],
                "ok": not problems,
                "management_rights": rights,
                "projects_checked": len(user["expected"]["projects"]),
                "problems": problems,
            }
        )
    return {
        "ok": all(a["ok"] for a in accounts),
        "accounts_checked": len(accounts),
        "mismatched_accounts": sum(1 for a in accounts if not a["ok"]),
        "accounts": accounts,
    }


def _write_plan(session: Session, plan: Mapping[str, Any]) -> None:
    """只新增固定角色與管理權；與計畫不符（資料已被改動）就中止。"""
    try:
        operator_id = get_system_operator(session).id
    except (OperatorNotFoundError, MultipleOperatorsFoundError) as error:
        raise RefusedError(
            ["找不到唯一的內建 admin；請先完成系統初始化"]
        ) from error
    for item in plan["users"]:
        if not (item["rights_add"] or item["role_writes"]):
            continue
        user = session.get(User, uuid.UUID(item["user_id"]))
        if user is None:
            raise RefusedError([f"人員 {item['user_id']} 已不存在"])
        for right in item["rights_add"]:
            column = _RIGHT_COLUMNS[right]
            if getattr(user, column):
                raise RefusedError([f"{item['username']} 的 {right} 已被改動"])
            setattr(user, column, True)
        if item["rights_add"]:
            user.updated_by = operator_id
        for write in item["role_writes"]:
            member = session.scalars(
                select(ProjectMember).where(
                    ProjectMember.user_id == user.id,
                    ProjectMember.project_id == uuid.UUID(write["project_id"]),
                )
            ).one()
            if member.role is not None:
                raise RefusedError(
                    [
                        f"{item['username']} 在 {write['project_name']} 的角色"
                        "已被改動"
                    ]
                )
            member.role = write["role"]
            member.updated_by = operator_id
    session.flush()


def _record(
    session: Session,
    plan: Mapping[str, Any],
    parsed: ParsedDecisions,
) -> None:
    """依 ALG-R35 為每位實際轉換的人員寫一筆 ``user.permission_migrated``。

    各筆共用同一個轉換識別；只記有變動的欄位，姓名與聯絡資料不進事件。
    沒有變動的人不寫，所以重跑不會新增任何紀錄。
    """
    conversion_id = uuid.uuid4()
    for item in plan["users"]:
        if not (item["rights_add"] or item["role_writes"]):
            continue
        common = {
            "conversion_id": str(conversion_id),
            "plan_digest": plan["digest"],
            "confirmed_by": parsed.confirmed_by,
        }
        before: dict[str, Any] = dict(common)
        after: dict[str, Any] = dict(common)
        if item["rights_add"]:
            final = set(item["expected"]["rights"])
            before["management_rights"] = sorted(
                final - set(item["rights_add"])
            )
            after["management_rights"] = sorted(final)
        if item["role_writes"]:
            before["project_roles"] = {
                w["project_id"]: None for w in item["role_writes"]
            }
            after["project_roles"] = {
                w["project_id"]: w["role"] for w in item["role_writes"]
            }
        record_audit_event(
            session,
            "user.permission_migrated",
            entity_id=uuid.UUID(item["user_id"]),
            before=before,
            after=after,
            system_event=True,
        )


@contextmanager
def write_session(engine: Engine) -> Iterator[tuple[Session, Any]]:
    """單一寫入交易：SQLite 先取寫入鎖，PostgreSQL 用可序列化隔離。

    兩者都讓「讀快照 → 算計畫 → 寫入」之間不可能被別的寫入插隊；
    發生衝突時交易失敗並整個回滾，不會留下半套結果。
    """
    with engine.connect() as connection:
        if connection.dialect.name == "postgresql":
            connection.execution_options(isolation_level="SERIALIZABLE")
        elif connection.dialect.name == "sqlite":
            # db-dependency: sqlite；開頭就持有寫入鎖。
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        else:
            raise ValueError("僅支援 SQLite 與 PostgreSQL")
        try:
            with Session(bind=connection, autoflush=False) as session:
                yield session, connection
        except BaseException:
            connection.rollback()
            raise


def run_apply(
    parsed: ParsedDecisions, expect_digest: str, *, allow_rerun: bool = False
) -> tuple[dict, dict, bool]:
    """套用並回傳 (計畫, 比對報告, 是否有寫入)。

    提交前任何一步失敗（含比對不一致）都回滾，資料庫維持原狀；提交後
    才失敗時拋 ``PostCommitError``，資料已寫入。
    """
    ensure_database_exists()
    engine = create_engine_from_settings(get_database_url())
    try:
        with write_session(engine) as (session, connection):
            snapshot = load_snapshot(session)
            plan = build_plan(
                snapshot.people, snapshot.projects, parsed.decisions
            )
            prior = prior_conversion_events(session)
            plan["prior_conversion_events"] = prior
            problems = _readiness_problems(parsed, snapshot, applying=True)
            if prior and not allow_rerun:
                problems.append(
                    f"資料庫已有 {prior} 筆權限轉換紀錄，這不是第一次執行；"
                    "確認要再次轉換請加 --allow-rerun"
                )
            _check_plan(plan, problems)
            changed = bool(plan["changes"])
            if changed:
                if plan["digest"] != expect_digest:
                    raise RefusedError(
                        [
                            "目前的計畫與 --expect-digest 不同；資料或決定檔"
                            "在 dry-run 之後改變了，請重新 dry-run 並確認"
                        ]
                    )
                _write_plan(session, plan)
                _record(session, plan, parsed)
            report = compare_access(session, plan)
            if not report["ok"]:
                raise RefusedError(
                    ["提交前比對有效權限不一致，交易已回滾，沒有任何寫入"]
                )
            connection.commit()
        # 提交後以全新連線重做一次，證明留在資料庫的就是比對過的內容；
        # 此後任何失敗都已無法回滾，一律改報 PostCommitError。
        try:
            with Session(engine) as fresh:
                after = compare_access(fresh, plan)
        except Exception as error:
            raise PostCommitError("提交後比對時發生錯誤") from error
        return plan, after, changed
    finally:
        engine.dispose()


def _check_plan(plan: Mapping[str, Any], problems: Sequence[str]) -> None:
    """有前置問題、決定檔錯誤或未決定項目就拒絕，並一次逐項列出。"""
    lines = [*problems, *plan["errors"]]
    lines.extend(
        f"未決定：{item['name']}（{item['username']}）"
        + (f"／{item['project_name']}" if item["project_name"] else "")
        + f"：{item['decision']}"
        for item in plan["unresolved"]
    )
    if lines:
        raise RefusedError(lines)


def render_plan(plan: Mapping[str, Any], parsed: ParsedDecisions) -> str:
    """給負責人核對的寫入計畫；只列有變動者與未決項目。"""
    summary = plan["summary"]
    lines = [
        "# 權限轉換計畫",
        "",
        f"確認者：{escape(parsed.confirmed_by or '（未填）')}；"
        f"計畫 digest：`{plan['digest']}`",
        "",
        f"共 {summary['users']} 人；有變動 {summary['users_changed']} 人，"
        f"新增固定角色 {summary['roles_assigned']} 筆、"
        f"新增管理權 {summary['rights_granted']} 項；"
        f"未決定 {summary['unresolved']} 項。",
        "",
    ]
    if plan.get("prior_conversion_events"):
        lines += [
            f"注意：資料庫已有 {plan['prior_conversion_events']} 筆權限轉換"
            "紀錄；apply 需加 --allow-rerun。",
            "",
        ]
    if plan["errors"]:
        lines += ["## 決定檔問題", ""]
        lines += [f"- {escape(e)}" for e in plan["errors"]]
        lines.append("")
    if plan["unresolved"]:
        lines += [
            "## 未決定（apply 會拒絕執行）",
            "",
            "| 人員 | 專案 | 要你決定 |",
            "|---|---|---|",
        ]
        lines += [
            f"| {escape(i['name'])}（{escape(i['username'])}）"
            f" | {escape(i['project_name'] or '全域')}"
            f" | {escape(i['decision'])} |"
            for i in plan["unresolved"]
        ]
        lines.append("")
    changed = [u for u in plan["users"] if u["rights_add"] or u["role_writes"]]
    lines += ["## 將寫入的內容", ""]
    if changed:
        lines += ["| 人員 | 新增管理權 | 新增固定角色 |", "|---|---|---|"]
        for u in changed:
            roles = "、".join(
                f"{escape(w['project_name'])}={w['role']}"
                for w in u["role_writes"]
            )
            lines.append(
                f"| {escape(u['name'])}（{escape(u['username'])}）"
                f" | {'、'.join(u['rights_add']) or '無'}"
                f" | {roles or '無'} |"
            )
    else:
        lines.append("無（已套用過，或沒有可寫入的項目）。")
    lines.append("")
    if plan["projects_without_active_manager"]:
        lines += ["## 轉換後沒有啟用中專案經理的專案", ""]
        lines += [
            f"- {escape(p['project_name'])}"
            for p in plan["projects_without_active_manager"]
        ]
        lines += ["", "這類專案須由 Admin 或跨專案管理權補指定經理。", ""]
    return "\n".join(lines)


def render_report(report: Mapping[str, Any]) -> str:
    """逐帳號比對報告：管理權與各專案有效權限是否與計畫一致。"""
    lines = [
        "## 轉換後比對報告",
        "",
        f"比對 {report['accounts_checked']} 個帳號；"
        f"不一致 {report['mismatched_accounts']} 個。",
        "",
        "| 帳號 | 管理權 | 比對專案數 | 結果 |",
        "|---|---|---|---|",
    ]
    lines += [
        f"| {escape(a['username'])}"
        f" | {'、'.join(a['management_rights']) or '無'}"
        f" | {a['projects_checked']}"
        f" | {'一致' if a['ok'] else '不一致'} |"
        for a in report["accounts"]
    ]
    return "\n".join(lines + [""])


def _load_decisions(path: str) -> ParsedDecisions:
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise DecisionFileError(
            ["無法讀取或解析決定檔（須為 UTF-8 JSON）"]
        ) from error
    return parse_decisions(raw)


def main(argv: Sequence[str] | None = None) -> int:
    """退出碼：0 完成；1 拒絕（資料未動）；2 設定錯誤；3 已提交須還原。"""
    parser = argparse.ArgumentParser(
        prog=_PROG,
        description="依決定檔切換底層授權（預設 dry-run，不寫資料）",
    )
    parser.add_argument("--decisions", required=True, help="決定檔路徑")
    parser.add_argument(
        "--apply", action="store_true", help="實際寫入（預設只 dry-run）"
    )
    parser.add_argument(
        "--confirm-backup",
        action="store_true",
        help="聲明已完成並驗證備份；apply 必填",
    )
    parser.add_argument(
        "--expect-digest",
        help="dry-run 印出的計畫 digest；apply 必填，不同即拒絕",
    )
    parser.add_argument(
        "--allow-rerun",
        action="store_true",
        help="資料庫已有轉換紀錄時仍要再次轉換（預設拒絕）",
    )
    parser.add_argument(
        "--format", choices=("markdown", "json"), default="markdown"
    )
    args = parser.parse_args(argv)
    if args.apply and not (args.confirm_backup and args.expect_digest):
        print(
            f"{_PROG}: --apply 必須同時提供 --confirm-backup 與 "
            "--expect-digest；請先備份並完成 dry-run。",
            file=sys.stderr,
        )
        return 2
    try:
        parsed = _load_decisions(args.decisions)
        if args.apply:
            plan, report, changed = run_apply(
                parsed, args.expect_digest, allow_rerun=args.allow_rerun
            )
            _emit(plan, report, parsed, args.format)
            if not report["ok"]:
                print(
                    f"{_PROG}: 已提交，但提交後比對不一致；"
                    "須依備份還原，不要啟動服務。",
                    file=sys.stderr,
                )
                return 3
            if not changed:
                print(
                    f"{_PROG}: 沒有可寫入的項目（已套用過）。",
                    file=sys.stderr,
                )
            return 0
        engine = open_readonly_engine()
        try:
            with readonly_session(engine) as session:
                snapshot = load_snapshot(session)
                prior = prior_conversion_events(session)
        finally:
            engine.dispose()
        problems = _readiness_problems(parsed, snapshot, applying=False)
        if problems:
            raise RefusedError(problems)
        plan = build_plan(snapshot.people, snapshot.projects, parsed.decisions)
        plan["prior_conversion_events"] = prior
        _emit(plan, None, parsed, args.format)
        return 1 if plan["errors"] or plan["unresolved"] else 0
    except PostCommitError as error:
        print(
            f"{_PROG}: 已提交，但{error}；資料已寫入，須依備份還原，"
            "不要啟動服務。",
            file=sys.stderr,
        )
        return 3
    except DecisionFileError as error:
        print(f"{_PROG}: 決定檔有問題：", file=sys.stderr)
        for problem in error.problems:
            print(f"  - {problem}", file=sys.stderr)
        return 2
    except RefusedError as error:
        print(f"{_PROG}: 拒絕執行：", file=sys.stderr)
        for line in error.lines:
            print(f"  - {line}", file=sys.stderr)
        return 1
    except (ImportError, NoSuchModuleError):
        print(f"{_PROG}: 缺少資料庫驅動或不支援指定驅動。", file=sys.stderr)
        return 2
    except ValueError:
        print(
            f"{_PROG}: 資料庫設定無效；僅支援 SQLite 與 PostgreSQL。",
            file=sys.stderr,
        )
        return 2
    except (SQLAlchemyError, OSError):
        print(
            f"{_PROG}: 無法讀寫資料庫，交易已回滾；請確認連線、權限與 "
            "schema 已升版。",
            file=sys.stderr,
        )
        return 2


def _emit(
    plan: Mapping[str, Any],
    report: Mapping[str, Any] | None,
    parsed: ParsedDecisions,
    fmt: str,
) -> None:
    if fmt == "json":
        print(
            json.dumps(
                {"plan": plan, "comparison": report},
                ensure_ascii=False,
                indent=2,
                sort_keys=True,
            )
        )
        return
    print(render_plan(plan, parsed))
    if report is not None:
        print(render_report(report))


if __name__ == "__main__":
    raise SystemExit(main())
