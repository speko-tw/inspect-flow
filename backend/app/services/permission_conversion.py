"""#1200／#1083 權限轉換的純計算；不寫入資料或替負責人裁定。

舊側凍結自 b209b60 的 permissions、module_permissions、auth/access 與
default_permissions；不得以 P3 登記表反推已撤回的模組使用權。
輸出是授權能力比較，不取代業務狀態、原作答者、生命週期或 CAS 守門。
"""

import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from app.project_roles import ROLE_KEYS, ROLE_RANK, role_permission_codes

LEGACY_PROJECT_CODES = frozenset(
    {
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
        "evidence.read",
        "evidence.manage",
        "inspection_result.read",
        "inspection_result.follow_up",
        "inspection_task.correct",
    }
)
# 歷史 preset 可被管理員修改；同名但內容改過也須人工確認。
_READ_CODES = frozenset(c for c in LEGACY_PROJECT_CODES if c.endswith(".read"))
LEGACY_PRESETS = {
    "專案工程師": LEGACY_PROJECT_CODES - {"inspection_task.inspect"},
    "現場工程師": (_READ_CODES - {"evidence.read", "inspection_result.read"})
    | {"inspection_task.inspect", "inspection_task.correct"},
    "專案查閱人員": _READ_CODES,
}
ROLE_MAPPING = {
    "專案工程師": "manager",
    "現場工程師": "inspector",
    "專案查閱人員": "viewer",
}
REVIEW_REASONS = {
    "can_create_project": "原可開專案（project.create）；此項本身未自動授予"
    "跨專案管理",
    "delegate": "舊制委派者；未從委派推定管理權",
    "no_role": "專案成員未有舊角色或固定角色",
    "module_not_enabled": "成員角色所需模組未完整開通",
    "custom_role": "自建、改名或調整過內容的角色；未推定固定角色",
    "external_account": "舊制外部帳號；未推定角色或新增管理權",
    "deleted_account": "已刪除帳號；須確認保留的歷史授權",
}


# 必須由負責人逐人回答的全域類別；其餘（專案層）類別由專案角色決定。
GLOBAL_DECISION_REASONS = frozenset(
    {"can_create_project", "delegate", "external_account", "deleted_account"}
)
RIGHT_KEYS = frozenset({"people", "all_projects", "templates"})
# 決定檔以 "none" 表示「維持無固定角色」，與尚未決定（null）區分。
NO_ROLE = "none"
# 預覽為比較舊制而加的別名，並非登記的權限碼，與真實授權比對時要剔除。
ALIAS_CODES = frozenset({"report.draft.read", "template.propose"})
PLAN_KIND = "permission-conversion-plan"
DECISIONS_KIND = "permission-conversion-decisions"


@dataclass(frozen=True)
class LegacyRole:
    """保留角色識別與實際代碼，避免只靠名稱猜自建角色的能力。"""

    id: str
    name: str
    codes: frozenset[str]


@dataclass(frozen=True)
class Membership:
    """一個專案的舊指派與已存在的固定角色。"""

    project_id: str
    project_name: str
    roles: tuple[LegacyRole, ...] = ()
    current_role: str | None = None


@dataclass(frozen=True)
class Person:
    """唯讀載入的最小授權資料；刻意不包含密碼、電話或 email。"""

    id: str
    username: str
    name: str
    active: bool = True
    admin: bool = False
    external: bool = False
    deleted_at: str | None = None
    module_codes: frozenset[str] = frozenset()
    delegations: frozenset[str] = frozenset()
    management_rights: frozenset[str] = frozenset()
    memberships: tuple[Membership, ...] = ()


@dataclass(frozen=True)
class Decision:
    """負責人對單一人員的確認結果（決定檔的一筆）。

    ``rights`` 為「額外授予」的管理權（None 表示尚未決定，空集合表示
    確認不授予）；``project_roles`` 以專案識別對應固定角色或 ``none``，
    值為 None 同樣是尚未決定。
    """

    rights: frozenset[str] | None = None
    project_roles: Mapping[str, str | None] = field(default_factory=dict)
    username: str | None = None


def legacy_module(code: str) -> str:
    """b209b60：專案基本資料屬 project，其餘查核碼屬 inspection。"""
    if code.startswith("report."):
        return "report"
    if code in {"project_member.manage", "project.update", "project.read"}:
        return "project"
    return "inspection"


def legacy_permissions(person: Person, member: Membership) -> frozenset[str]:
    """重建 AUT-R19：多角色聯集仍須搭配所屬模組可使用。

    此處計算已授權的動作；停用後的實際可用集合由 preview_person 清空。
    委派及外部標記不會取代既有的角色／模組 guard。
    """
    codes = frozenset(c for role in member.roles for c in role.codes)
    effective = {
        c for c in codes if f"{legacy_module(c)}.use" in person.module_codes
    }
    # b209b60 的照片／結果內業讀取也能讀作廢紀錄；P3 才拆成獨立碼。
    for resource in ("evidence", "inspection_result"):
        if f"{resource}.read" in effective:
            effective.add(f"{resource}.read_history")
    # R3 草稿產製沿用 edit，而非尚未登記的 report 模組碼。
    if "project_inspection_item.edit" in effective:
        effective.update(
            {
                "report.generate",
                "report.draft.read",
                "template.propose",
            }
        )
        if "template.use" in person.module_codes:
            effective.add("template.apply")
    return frozenset(effective)


def missing_module_codes(person: Person, member: Membership) -> list[str]:
    """列出舊角色尚缺的模組開通碼，讓負責人知道待確認的具體原因。"""
    if person.admin:
        return []
    required = {
        f"{legacy_module(code)}.use"
        for role in member.roles
        for code in role.codes
    }
    return sorted(required - person.module_codes)


def classify(person: Person, member: Membership | None = None) -> list[str]:
    """依 #1083 列出確認原因，不用分類結果創造新的權限。"""
    reasons: set[str] = set()
    if member is None:
        if "project.create" in person.module_codes and not person.admin:
            reasons.add("can_create_project")
        if person.delegations:
            reasons.add("delegate")
        if person.external:
            reasons.add("external_account")
        if person.deleted_at is not None:
            reasons.add("deleted_account")
    else:
        if not member.roles and member.current_role is None:
            reasons.add("no_role")
        if any(
            r.name not in LEGACY_PRESETS or r.codes != LEGACY_PRESETS[r.name]
            for r in member.roles
        ):
            reasons.add("custom_role")
        if missing_module_codes(person, member):
            reasons.add("module_not_enabled")
    return sorted(reasons)


def proposed_role(
    person: Person, member: Membership, decision: Decision | None = None
) -> str | None:
    """已轉換成員保留現值；有未決條件時不擅自補 viewer 或最高角色。

    映射無法決定時，只採負責人在決定檔明確指定的固定角色；``none``
    與未決定一樣回 None（沒有固定角色）。
    """
    if member.current_role is not None:
        return member.current_role
    if (
        person.external
        or person.deleted_at is not None
        or classify(person, member)
    ):
        choice = (
            decision.project_roles.get(member.project_id) if decision else None
        )
        return choice if choice in ROLE_KEYS else None
    candidates = [ROLE_MAPPING[r.name] for r in member.roles]
    return max(candidates, key=ROLE_RANK.__getitem__, default=None)


def proposed_management_rights(
    person: Person, decision: Decision | None = None
) -> frozenset[str]:
    """套用已裁定的兩項映射，保留既有管理權（DOM-R60），再加負責人額外授予。

    「看全部專案進度」→ 跨專案管理、「管理範本」→ 範本管理是已裁定映射；
    可開專案（project.create）沒有對應映射，不會因此取得任何管理權，
    只能由 ``decision.rights`` 逐人加授。已刪除帳號依 DOM-R93 不得持有
    管理權，不套用映射。
    """
    rights = set(person.management_rights)
    if not person.external and person.deleted_at is None:
        if "all_project_progress.read" in person.module_codes:
            rights.add("all_projects")
        if "template.manage" in person.module_codes:
            rights.add("templates")
    if decision is not None and decision.rights:
        rights |= decision.rights
    return frozenset(rights)


def global_decision_reasons(person: Person) -> list[str]:
    """需要逐人回答「要不要授予管理權」的原因。"""
    return [r for r in classify(person) if r in GLOBAL_DECISION_REASONS]


def projects_needing_role(person: Person) -> list[Membership]:
    """尚無固定角色、且映射無法決定的成員專案，須由負責人逐一指定。

    已刪除帳號（DOM-R93 退場）不自動映射；即使舊角色可辨識，也由負責人
    確認，範本預設建議 ``none``。
    """
    return [
        m
        for m in person.memberships
        if m.current_role is None and proposed_role(person, m) is None
    ]


def decision_prompt(reason: str, person: Person) -> str:
    """把原因改寫成「要你決定」的問句，讓負責人知道要回答什麼。"""
    if reason == "can_create_project":
        if "all_project_progress.read" in person.module_codes:
            return (
                "此人已因已裁定的「看全部專案進度」映射取得跨專案管理權；"
                "可開專案（project.create）不另外自動授予，"
                "要不要加授其他管理權？"
            )
        return "此人可開專案：轉換後要不要授予跨專案管理？（未自動授予）"
    prompts = {
        "delegate": "此人是舊制委派者：轉換後要不要授予人員管理？"
        "（委派不自動換成管理權）",
        "no_role": "此人是專案成員但沒有舊角色：要給哪個固定角色，"
        "或維持無角色？",
        "module_not_enabled": "舊角色所需模組未完整開通：要照舊角色映射"
        "給固定角色、降級，或維持無角色？",
        "custom_role": "自建或改過內容的角色：要對應哪個固定角色，"
        "或維持無角色？",
        "external_account": "外部帳號：每個專案要給哪個固定角色，"
        "要不要授予管理權？",
        "deleted_account": "已刪除帳號：已退場帳號不得持有管理權，"
        "請確認不授予（填空清單）。",
    }
    return prompts[reason]


def _global_capabilities(
    person: Person, *, after: bool, decision: Decision | None = None
) -> frozenset[str]:
    if person.admin:
        return frozenset({"admin.all"})
    codes = set()
    rights = (
        proposed_management_rights(person, decision)
        if after
        else person.management_rights
    )
    for right in rights:
        codes.add(f"management.{right}")
    if "all_projects" in rights:
        codes.update({"project.create", "all_project_progress.read"})
    if "templates" in rights:
        codes.update({"template.use", "template.manage"})
    if after:
        if person.memberships:
            codes.add("template.use")
    else:
        codes.update(person.module_codes)
        codes.update(f"delegation.{m}" for m in person.delegations)
    return frozenset(codes)


def _comparison(before: frozenset[str], after: frozenset[str]) -> dict:
    return {
        "before": sorted(before),
        "after": sorted(after),
        "added": sorted(after - before),
        "removed": sorted(before - after),
    }


def preview_person(
    person: Person,
    project_ids: tuple[str, ...],
    *,
    project_names: Mapping[str, str] | None = None,
    decision: Decision | None = None,
) -> dict:
    """產出確定性逐人比較；有未決映射的 after 僅為已知部分。

    Admin 以全域例外涵蓋所有專案；非成員不因全域管理權取得內容權限。
    停用帳號仍列出 held，effective 則為空，避免隱藏重新啟用的影響。
    """
    enabled = person.active and person.deleted_at is None
    review = [
        {
            "reason": r,
            "project_id": None,
            "project_name": None,
            "missing_module_codes": [],
            "decision": decision_prompt(r, person),
        }
        for r in classify(person)
    ]
    names = project_names or {}
    projects = []
    members = {m.project_id: m for m in person.memberships}
    for project_id in sorted(set(project_ids) | set(members)):
        member = members.get(project_id)
        if member is None and not person.admin:
            continue
        role = proposed_role(person, member, decision) if member else None
        project_name = (
            member.project_name
            if member
            else names.get(project_id, project_id)
        )
        if member:
            review.extend(
                {
                    "reason": r,
                    "project_id": project_id,
                    "project_name": project_name,
                    "missing_module_codes": missing_module_codes(
                        person, member
                    )
                    if r == "module_not_enabled"
                    else [],
                    "decision": decision_prompt(r, person),
                }
                for r in classify(person, member)
            )
        before = legacy_permissions(person, member) if member else frozenset()
        after = role_permission_codes(role)
        if "template.apply" in after:
            after = after | {"template.propose"}
        if "report.read_history" in after:
            after = after | {"report.draft.read"}
        if person.admin:
            before = after = frozenset({"admin.all_project_content"})
        projects.append(
            {
                "project_id": project_id,
                "project_name": project_name,
                "legacy_roles": [
                    {"id": r.id, "name": r.name, "codes": sorted(r.codes)}
                    for r in sorted(member.roles, key=lambda r: r.id)
                ]
                if member
                else [],
                "current_role": member.current_role if member else None,
                "proposed_role": role,
                "held": _comparison(before, after),
                "effective": _comparison(
                    before if enabled else frozenset(),
                    after if enabled else frozenset(),
                ),
            }
        )
    before_global = _global_capabilities(person, after=False)
    after_global = _global_capabilities(person, after=True, decision=decision)
    return {
        "user_id": person.id,
        "username": person.username,
        "name": person.name,
        "active": person.active,
        "admin": person.admin,
        "external": person.external,
        "deleted_at": person.deleted_at,
        "status": "deleted"
        if person.deleted_at is not None
        else ("active" if person.active else "inactive"),
        "module_codes": sorted(person.module_codes),
        "delegations": sorted(person.delegations),
        "management_before": sorted(person.management_rights),
        "management_after": sorted(
            proposed_management_rights(person, decision)
        ),
        "mapping_complete": not review,
        "global_held": _comparison(before_global, after_global),
        "global_effective": _comparison(
            before_global if enabled else frozenset(),
            after_global if enabled else frozenset(),
        ),
        "projects": projects,
        "review": review,
    }


# ---------------------------------------------------------------------------
# 正式轉換（#1083）：決定檔解析與寫入計畫。
# 仍是純計算；實際寫入與比對由 cli/permission_apply.py 負責。
# ---------------------------------------------------------------------------


class DecisionFileError(ValueError):
    """決定檔格式或內容有誤；``problems`` 逐條列出，供負責人修正。"""

    def __init__(self, problems: Sequence[str]):
        super().__init__("；".join(problems))
        self.problems = list(problems)


@dataclass(frozen=True)
class ParsedDecisions:
    """決定檔解析結果；``revisions`` 用來擋掉過期的決定檔。"""

    confirmed_by: str | None
    revisions: tuple[str, ...]
    decisions: Mapping[str, Decision]


def _public(mapping: Mapping[str, Any]) -> dict[str, Any]:
    """決定檔以底線開頭的鍵是給人看的註記，程式一律忽略。"""
    return {k: v for k, v in mapping.items() if not k.startswith("_")}


def parse_decisions(raw: object) -> ParsedDecisions:
    """嚴格解析決定檔；一次回報所有格式問題，不猜測也不補預設值。"""
    problems: list[str] = []
    if not isinstance(raw, dict):
        raise DecisionFileError(["決定檔最外層必須是 JSON 物件"])
    top = _public(raw)
    if top.get("kind") != DECISIONS_KIND:
        problems.append(f"kind 必須是 {DECISIONS_KIND}")
    unknown = set(top) - {
        "kind",
        "database_revisions",
        "confirmed_by",
        "users",
    }
    if unknown:
        problems.append(f"未知欄位：{sorted(unknown)}")
    confirmed_by = top.get("confirmed_by")
    if confirmed_by is not None and (
        not isinstance(confirmed_by, str) or not confirmed_by.strip()
    ):
        problems.append("confirmed_by 必須是非空字串或 null")
        confirmed_by = None
    revisions = top.get("database_revisions")
    if not isinstance(revisions, list) or not all(
        isinstance(r, str) for r in revisions
    ):
        problems.append("database_revisions 必須是字串清單")
        revisions = []
    users = top.get("users")
    if not isinstance(users, dict):
        problems.append("users 必須是以人員識別為鍵的物件")
        users = {}
    decisions: dict[str, Decision] = {}
    for user_id, entry in users.items():
        if user_id.startswith("_"):
            continue
        if not isinstance(entry, dict):
            problems.append(f"{user_id}：必須是物件")
            continue
        body = _public(entry)
        extra = set(body) - {"username", "management_rights", "project_roles"}
        if extra:
            problems.append(f"{user_id}：未知欄位 {sorted(extra)}")
        rights = body.get("management_rights")
        parsed_rights: frozenset[str] | None = None
        if rights is not None:
            if not isinstance(rights, list) or not set(rights) <= RIGHT_KEYS:
                problems.append(
                    f"{user_id}：management_rights 只能是 "
                    f"{sorted(RIGHT_KEYS)} 的清單或 null"
                )
            else:
                parsed_rights = frozenset(rights)
        roles = body.get("project_roles", {})
        parsed_roles: dict[str, str | None] = {}
        if not isinstance(roles, dict):
            problems.append(f"{user_id}：project_roles 必須是物件")
        else:
            for project_id, role in _public(roles).items():
                if role is not None and role not in ROLE_KEYS | {NO_ROLE}:
                    problems.append(
                        f"{user_id}／{project_id}：角色必須是 "
                        f"{sorted(ROLE_KEYS)}、{NO_ROLE} 或 null"
                    )
                else:
                    parsed_roles[project_id] = role
        username = body.get("username")
        if username is not None and not isinstance(username, str):
            problems.append(f"{user_id}：username 必須是字串")
            username = None
        decisions[user_id] = Decision(parsed_rights, parsed_roles, username)
    if problems:
        raise DecisionFileError(problems)
    return ParsedDecisions(confirmed_by, tuple(revisions), decisions)


def decisions_template(
    people: Sequence[Person], revisions: Sequence[str]
) -> dict:
    """列出每個待決項目的空白決定檔，值為 null 代表尚未決定。"""
    users: dict[str, dict] = {}
    for person in people:
        reasons = global_decision_reasons(person)
        needed = projects_needing_role(person)
        if not reasons and not needed:
            continue
        entry: dict[str, Any] = {
            "_name": person.name,
            "username": person.username,
        }
        # 已刪除帳號只預填「不授予」，仍須負責人檢視並填 confirmed_by。
        gone = person.deleted_at is not None
        if reasons:
            entry["_questions"] = [decision_prompt(r, person) for r in reasons]
            entry["management_rights"] = [] if gone else None
        if needed:
            entry["_project_names"] = {
                m.project_id: m.project_name for m in needed
            }
            entry["project_roles"] = {
                m.project_id: NO_ROLE if gone else None for m in needed
            }
        users[person.id] = entry
    return {
        "_說明": "management_rights 填額外授予的管理權清單（可空 []，"
        f"選項 {sorted(RIGHT_KEYS)}）；project_roles 填 {sorted(ROLE_KEYS)} "
        f"之一，或 {NO_ROLE}（維持無固定角色）。null 代表尚未決定；"
        "已刪除帳號預填不授予。角色對照：viewer＝專案查閱人員、"
        "inspector＝專案查核人員、engineer＝專案工程師（新制）、"
        "manager＝專案經理。注意：舊制「專案工程師」映射為新制 manager，"
        "新制 engineer 才是「專案工程師」，兩者不同。",
        "kind": DECISIONS_KIND,
        "database_revisions": list(revisions),
        "confirmed_by": None,
        "users": users,
    }


def _digest(changes: Sequence[str]) -> str:
    payload = json.dumps(list(changes), ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def build_plan(
    people: Sequence[Person],
    projects: Mapping[str, str],
    decisions: Mapping[str, Decision],
) -> dict:
    """由資料庫快照加決定檔算出寫入計畫；dry-run 與 apply 共用本函式。

    ``changes`` 是唯一會被寫入的內容（固定角色與管理權的新增），其
    sha256 即 ``digest``。每人另附 ``expected``：轉換後應有的管理權與
    各專案權限碼，取自同一份預覽計算（扣除比較別名），apply 後以真實
    授權入口逐帳號比對。
    """
    by_id = {p.id: p for p in people}
    errors: list[str] = []
    for user_id, decision in decisions.items():
        person = by_id.get(user_id)
        if person is None:
            errors.append(f"決定檔的人員識別 {user_id} 不在資料庫中")
            continue
        if (
            decision.username is not None
            and decision.username != person.username
        ):
            errors.append(f"{user_id}：帳號 {decision.username} 與資料庫不符")
        members = {m.project_id: m for m in person.memberships}
        needed = {m.project_id for m in projects_needing_role(person)}
        for project_id, choice in decision.project_roles.items():
            member = members.get(project_id)
            if member is None:
                errors.append(
                    f"{user_id}：專案 {project_id} 不是此人的成員專案"
                )
            elif project_id in needed:
                continue
            elif member.current_role is not None:
                # 同一份決定檔重跑時，已寫入的答案相同才容忍；其餘不覆蓋。
                if choice != member.current_role:
                    errors.append(
                        f"{user_id}／{member.project_name}：已有固定角色 "
                        f"{member.current_role}，決定檔的答案不會覆蓋，請移除"
                    )
            else:
                errors.append(
                    f"{user_id}／{member.project_name}：此專案已可依舊角色"
                    "自動映射，不需決定，請移除"
                )
        if decision.rights is not None and not global_decision_reasons(person):
            errors.append(f"{user_id}：此人沒有需要決定的管理權，請移除")
        if person.deleted_at is not None and decision.rights:
            errors.append(f"{user_id}：已刪除帳號不得授予管理權")
    unresolved: list[dict] = []
    users: list[dict] = []
    changes: list[str] = []
    project_ids = tuple(projects)
    for person in people:
        decision = decisions.get(person.id)
        reasons = global_decision_reasons(person)
        if reasons and (decision is None or decision.rights is None):
            unresolved.append(
                {
                    "user_id": person.id,
                    "username": person.username,
                    "name": person.name,
                    "item": "management_rights",
                    "project_id": None,
                    "project_name": None,
                    "reasons": reasons,
                    "decision": "；".join(
                        decision_prompt(r, person) for r in reasons
                    ),
                }
            )
        for member in projects_needing_role(person):
            if decision is None or (
                decision.project_roles.get(member.project_id) is None
            ):
                member_reasons = classify(person, member)
                if person.deleted_at is not None:
                    member_reasons = [*member_reasons, "deleted_account"]
                unresolved.append(
                    {
                        "user_id": person.id,
                        "username": person.username,
                        "name": person.name,
                        "item": "project_role",
                        "project_id": member.project_id,
                        "project_name": member.project_name,
                        "reasons": member_reasons
                        or (["external_account"] if person.external else []),
                        "decision": "；".join(
                            decision_prompt(r, person) for r in member_reasons
                        )
                        or decision_prompt("external_account", person),
                    }
                )
        preview = preview_person(
            person, project_ids, project_names=projects, decision=decision
        )
        final_rights = proposed_management_rights(person, decision)
        user_changes: list[str] = [
            f"right:{person.id}:{right}"
            for right in sorted(final_rights - person.management_rights)
        ]
        expected_projects: dict[str, dict] = {}
        role_writes: list[dict] = []
        for member in person.memberships:
            role = proposed_role(person, member, decision)
            if member.current_role is None and role is not None:
                role_writes.append(
                    {
                        "project_id": member.project_id,
                        "project_name": member.project_name,
                        "role": role,
                    }
                )
                user_changes.append(
                    f"role:{person.id}:{member.project_id}:{role}"
                )
            entry = next(
                p
                for p in preview["projects"]
                if p["project_id"] == member.project_id
            )
            codes = (
                role_permission_codes(role)
                if person.admin
                else frozenset(entry["held"]["after"]) - ALIAS_CODES
            )
            expected_projects[member.project_id] = {
                "role": role,
                "codes": sorted(codes),
            }
        changes.extend(user_changes)
        users.append(
            {
                "user_id": person.id,
                "username": person.username,
                "name": person.name,
                "status": preview["status"],
                "rights_add": sorted(final_rights - person.management_rights),
                "role_writes": role_writes,
                "expected": {
                    "rights": sorted(final_rights),
                    "projects": expected_projects,
                },
            }
        )
    changes.sort()
    managers = {
        member.project_id
        for person in people
        if person.active and person.deleted_at is None
        for member in person.memberships
        if proposed_role(person, member, decisions.get(person.id)) == "manager"
    }
    return {
        "kind": PLAN_KIND,
        "errors": errors,
        "unresolved": unresolved,
        "changes": changes,
        "digest": _digest(changes),
        "summary": {
            "users": len(users),
            "users_changed": sum(
                1 for u in users if u["rights_add"] or u["role_writes"]
            ),
            "roles_assigned": sum(len(u["role_writes"]) for u in users),
            "rights_granted": sum(len(u["rights_add"]) for u in users),
            "unresolved": len(unresolved),
        },
        "projects_without_active_manager": [
            {"project_id": pid, "project_name": name}
            for pid, name in sorted(projects.items(), key=lambda kv: kv[1])
            if pid not in managers
        ],
        "users": users,
    }
