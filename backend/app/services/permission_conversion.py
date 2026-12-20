"""#1200／#1083 權限轉換的純計算；不寫入資料或替負責人裁定。

舊側凍結自 b209b60 的 permissions、module_permissions、auth/access 與
default_permissions；不得以 P3 登記表反推已撤回的模組使用權。
輸出是授權能力比較，不取代業務狀態、原作答者、生命週期或 CAS 守門。
"""

from collections.abc import Mapping
from dataclasses import dataclass

from app.project_roles import ROLE_RANK, role_permission_codes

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
    "can_create_project": "原可開專案；未自動授予跨專案管理",
    "delegate": "舊制委派者；未從委派推定管理權",
    "no_role": "專案成員未有舊角色或固定角色",
    "module_not_enabled": "成員角色所需模組未完整開通",
    "custom_role": "自建、改名或調整過內容的角色；未推定固定角色",
    "external_account": "舊制外部帳號；未推定角色或新增管理權",
    "deleted_account": "已刪除帳號；須確認保留的歷史授權",
}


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


def proposed_role(person: Person, member: Membership) -> str | None:
    """已轉換成員保留現值；有未決條件時不擅自補 viewer 或最高角色。"""
    if member.current_role is not None:
        return member.current_role
    if person.external or classify(person, member):
        return None
    candidates = [ROLE_MAPPING[r.name] for r in member.roles]
    return max(candidates, key=ROLE_RANK.__getitem__, default=None)


def proposed_management_rights(person: Person) -> frozenset[str]:
    """僅套用已裁定兩項映射，保留三項既有管理權（DOM-R60）。"""
    rights = set(person.management_rights)
    if not person.external:
        if "all_project_progress.read" in person.module_codes:
            rights.add("all_projects")
        if "template.manage" in person.module_codes:
            rights.add("templates")
    return frozenset(rights)


def _global_capabilities(person: Person, *, after: bool) -> frozenset[str]:
    if person.admin:
        return frozenset({"admin.all"})
    codes = set()
    rights = (
        proposed_management_rights(person)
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
        role = proposed_role(person, member) if member else None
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
    after_global = _global_capabilities(person, after=True)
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
        "management_after": sorted(proposed_management_rights(person)),
        "mapping_complete": not review,
        "global_held": _comparison(before_global, after_global),
        "global_effective": _comparison(
            before_global if enabled else frozenset(),
            after_global if enabled else frozenset(),
        ),
        "projects": projects,
        "review": review,
    }
