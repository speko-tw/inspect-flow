"""#1083：決定檔解析與寫入計畫（純計算，無資料庫）。"""

from dataclasses import replace

import pytest

from app.services.permission_conversion import (
    DECISIONS_KIND,
    Decision,
    DecisionFileError,
    LegacyRole,
    Membership,
    Person,
    build_plan,
    decision_prompt,
    decisions_template,
    parse_decisions,
    preview_person,
    proposed_management_rights,
)
from tests.permission_conversion_fixtures import LEGACY_ROLE_CODES


def member(project: str, *names: str, **kwargs) -> Membership:
    return Membership(
        project,
        f"工程 {project}",
        tuple(
            LegacyRole(f"{project}-{i}", n, LEGACY_ROLE_CODES[n])
            for i, n in enumerate(names)
        ),
        **kwargs,
    )


def person(uid: str = "u", **kwargs) -> Person:
    return replace(
        Person(
            id=uid,
            username=f"user-{uid}",
            name=f"人員 {uid}",
            module_codes=frozenset({"project.use", "inspection.use"}),
        ),
        **kwargs,
    )


def raw(**users) -> dict:
    return {
        "kind": DECISIONS_KIND,
        "database_revisions": ["r1"],
        "confirmed_by": "DEMO 負責人",
        "users": users,
    }


def test_can_create_project_prompt_explains_both_sources():
    """可開專案的問句要分清楚：映射來的跨專案管理 vs 未自動授予的開專案。"""
    plain = person(module_codes=frozenset({"project.create"}))
    mapped = person(
        module_codes=frozenset({"project.create", "all_project_progress.read"})
    )
    assert "要不要授予跨專案管理" in decision_prompt(
        "can_create_project", plain
    )
    assert "已裁定" in decision_prompt("can_create_project", mapped)
    assert "project.create" in decision_prompt("can_create_project", mapped)
    item = preview_person(mapped, ())["review"][0]
    assert item["reason"] == "can_create_project" and item["decision"]
    assert proposed_management_rights(mapped) == {"all_projects"}
    assert proposed_management_rights(plain) == frozenset()


def test_deleted_accounts_never_get_mapped_rights():
    gone = person(
        module_codes=frozenset({"template.manage"}),
        deleted_at="2026-01-01T00:00:00+00:00",
        active=False,
    )
    assert proposed_management_rights(gone) == frozenset()


def test_parse_rejects_every_malformed_shape_at_once():
    bad = {
        "kind": "wrong",
        "database_revisions": "r1",
        "confirmed_by": "  ",
        "extra": 1,
        "users": {
            "a": {
                "management_rights": ["root"],
                "project_roles": {"p": "god"},
            },
            "b": "x",
            "c": {"nope": 1},
        },
    }
    with pytest.raises(DecisionFileError) as caught:
        parse_decisions(bad)
    text = "\n".join(caught.value.problems)
    for needle in (
        "kind",
        "database_revisions",
        "confirmed_by",
        "未知欄位",
        "management_rights",
        "角色必須是",
        "必須是物件",
    ):
        assert needle in text
    with pytest.raises(DecisionFileError):
        parse_decisions([])


def test_parse_keeps_null_as_undecided_and_none_as_decided():
    parsed = parse_decisions(
        raw(
            a={
                "_note": "給人看",
                "management_rights": None,
                "project_roles": {"p1": None, "p2": "none", "p3": "viewer"},
            },
            b={"management_rights": []},
        )
    )
    assert parsed.confirmed_by == "DEMO 負責人"
    a, b = parsed.decisions["a"], parsed.decisions["b"]
    assert a.rights is None and a.project_roles["p1"] is None
    assert a.project_roles["p2"] == "none"
    assert b.rights == frozenset()


def test_plan_lists_each_unresolved_item_and_refuses_guessing():
    people = [
        person("a", module_codes=frozenset({"project.create"})),
        person("b", memberships=(member("p1"),)),
        person(
            "c", external=True, memberships=(member("p1", "專案查閱人員"),)
        ),
        person("d", memberships=(member("p1", "專案工程師"),)),
    ]
    plan = build_plan(people, {"p1": "工程 p1"}, {})
    items = {(u["user_id"], u["item"]) for u in plan["unresolved"]}
    assert items == {
        ("a", "management_rights"),
        ("b", "project_role"),
        ("c", "management_rights"),
        ("c", "project_role"),
    }
    # 無歧義者（d）直接映射，其餘未決者不補任何角色或權限。
    assert plan["changes"] == ["role:d:p1:manager"]
    assert all(u["decision"] for u in plan["unresolved"])


def test_plan_applies_decisions_and_digest_is_stable():
    people = [
        person("a", module_codes=frozenset({"project.create"})),
        person("b", memberships=(member("p1"),)),
    ]
    decisions = {
        "a": Decision(frozenset({"all_projects"})),
        "b": Decision(project_roles={"p1": "engineer"}),
    }
    plan = build_plan(people, {"p1": "工程 p1"}, decisions)
    assert plan["unresolved"] == [] and plan["errors"] == []
    assert plan["changes"] == [
        "right:a:all_projects",
        "role:b:p1:engineer",
    ]
    assert plan == build_plan(people, {"p1": "工程 p1"}, decisions)
    other = build_plan(
        people,
        {"p1": "工程 p1"},
        {**decisions, "b": Decision(project_roles={"p1": "viewer"})},
    )
    assert other["digest"] != plan["digest"]
    # none = 已決定、維持無角色：不寫入，也不再算未決。
    none = build_plan(
        people,
        {"p1": "工程 p1"},
        {**decisions, "b": Decision(project_roles={"p1": "none"})},
    )
    assert none["unresolved"] == []
    assert none["changes"] == ["right:a:all_projects"]
    expected = none["users"][1]["expected"]["projects"]["p1"]
    assert expected == {"role": None, "codes": []}


def test_plan_is_empty_after_conversion_and_never_overwrites_roles():
    done = person(
        "a",
        module_codes=frozenset({"all_project_progress.read"}),
        management_rights=frozenset({"all_projects"}),
        memberships=(member("p1", "專案工程師", current_role="viewer"),),
    )
    plan = build_plan([done], {"p1": "工程 p1"}, {})
    assert plan["changes"] == []
    assert plan["users"][0]["expected"]["projects"]["p1"]["role"] == "viewer"


def test_plan_reports_bad_references_and_deleted_rights():
    gone = person("g", deleted_at="2026-01-01T00:00:00+00:00", active=False)
    plan = build_plan(
        [gone],
        {},
        {
            "g": Decision(frozenset({"people"}), {"nope": "viewer"}, "other"),
            "zzz": Decision(frozenset()),
        },
    )
    text = "\n".join(plan["errors"])
    assert "不在資料庫中" in text
    assert "帳號 other 與資料庫不符" in text
    assert "不是此人的成員專案" in text
    assert "已刪除帳號不得授予管理權" in text


def test_plan_flags_projects_left_without_active_manager():
    plan = build_plan(
        [person("a", memberships=(member("p1", "專案查閱人員"),))],
        {"p1": "工程 p1", "p2": "空專案"},
        {},
    )
    names = {
        p["project_name"] for p in plan["projects_without_active_manager"]
    }
    assert names == {"工程 p1", "空專案"}


def test_template_lists_only_pending_with_nulls():
    template = decisions_template(
        [
            person("a", module_codes=frozenset({"project.create"})),
            person("b", memberships=(member("p1"),)),
            person("ok", memberships=(member("p1", "專案工程師"),)),
        ],
        ["r1"],
    )
    assert set(template["users"]) == {"a", "b"}
    assert template["users"]["a"]["management_rights"] is None
    assert template["users"]["b"]["project_roles"] == {"p1": None}
    assert (
        template["kind"] == DECISIONS_KIND and template["confirmed_by"] is None
    )
    # 範本本身可被解析（底線註記被忽略），且仍是全部未決定。
    parsed = parse_decisions(template)
    assert parsed.decisions["a"].rights is None


def test_unneeded_or_ineffective_decisions_are_errors_not_ignored():
    """R1：不需決定（已可自動映射）或不會生效的條目要列為錯誤。"""
    auto = person("a", memberships=(member("p1", "專案工程師"),))
    done = person(
        "b", memberships=(member("p1", "專案查閱人員", current_role="viewer"),)
    )
    plain = person("c")
    projects = {"p1": "工程 p1"}
    plan = build_plan(
        [auto, done, plain],
        projects,
        {
            "a": Decision(project_roles={"p1": "viewer"}),
            "b": Decision(project_roles={"p1": "manager"}),
            "c": Decision(frozenset({"people"})),
        },
    )
    text = "\n".join(plan["errors"])
    assert "已可依舊角色自動映射" in text
    assert "已有固定角色 viewer" in text
    assert "沒有需要決定的管理權" in text
    # 同一份決定檔重跑：答案與現值相同的條目不算錯。
    again = build_plan(
        [done],
        projects,
        {"b": Decision(project_roles={"p1": "viewer"})},
    )
    assert again["errors"] == []


def test_deleted_accounts_are_never_auto_mapped():
    """已刪除帳號即使舊角色可辨識也不自動映射；範本預填 none。"""
    gone = person(
        "g",
        active=False,
        deleted_at="2026-01-01T00:00:00+00:00",
        memberships=(member("p1", "專案工程師"),),
    )
    plan = build_plan([gone], {"p1": "工程 p1"}, {})
    assert plan["changes"] == []
    assert {u["item"] for u in plan["unresolved"]} == {
        "management_rights",
        "project_role",
    }
    template = decisions_template([gone], ["r1"])["users"]["g"]
    assert template["management_rights"] == []
    assert template["project_roles"] == {"p1": "none"}
    decided = build_plan(
        [gone],
        {"p1": "工程 p1"},
        {"g": Decision(frozenset(), {"p1": "none"})},
    )
    assert decided["unresolved"] == [] and decided["changes"] == []
    # 停用但未刪除者仍照映射（重新啟用時的影響要看得到）。
    inactive = replace(gone, deleted_at=None)
    assert build_plan([inactive], {"p1": "工程 p1"}, {})["changes"] == [
        "role:g:p1:manager"
    ]
