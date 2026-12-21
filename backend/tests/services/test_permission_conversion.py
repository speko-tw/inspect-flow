"""#1200：逐條已裁定映射與不得猜測的分類。"""

from dataclasses import replace

import pytest

from app.project_roles import role_permission_codes
from app.services.permission_conversion import (
    LEGACY_PRESETS,
    LegacyRole,
    Membership,
    Person,
    classify,
    legacy_permissions,
    preview_person,
    proposed_management_rights,
    proposed_role,
)
from tests.permission_conversion_fixtures import LEGACY_ROLE_CODES


def member(*names: str, **kwargs) -> Membership:
    """以歷史 preset 建立純計算輸入，無資料庫副作用。"""
    return Membership(
        "p",
        "工程",
        tuple(
            LegacyRole(str(i), name, LEGACY_ROLE_CODES[name])
            for i, name in enumerate(names)
        ),
        **kwargs,
    )


def person(**kwargs) -> Person:
    """預設已開通舊制兩模組，讓測試只變動正在驗收的條件。"""
    return replace(
        Person(
            id="u",
            username="worker",
            name="工程師",
            module_codes=frozenset({"project.use", "inspection.use"}),
        ),
        **kwargs,
    )


@pytest.mark.parametrize(
    ("names", "expected"),
    [
        (("專案工程師",), "manager"),
        (("現場工程師",), "inspector"),
        (("專案查閱人員",), "viewer"),
        (("專案查閱人員", "現場工程師", "專案工程師"), "manager"),
        (("專案查閱人員", "現場工程師"), "inspector"),
        (("專案工程師", "現場工程師", "專案查閱人員"), "manager"),
        (("現場工程師", "專案工程師", "專案查閱人員"), "manager"),
        (("現場工程師", "專案查閱人員"), "inspector"),
    ],
)
def test_maps_each_role_and_keeps_highest(names, expected):
    assert proposed_role(person(), member(*names)) == expected


def test_viewer_gains_read_codes_and_inspector_loses_office_history():
    viewer = member("專案查閱人員")
    inspector = member("現場工程師")
    p = person(memberships=(viewer,))
    report = preview_person(p, ("p",))["projects"][0]
    assert set(report["held"]["after"]) == role_permission_codes("viewer")
    assert "report.read" in report["held"]["added"]
    assert "inspection_result.read_history" in report["held"]["removed"]
    assert "inspection_task.inspect" not in report["held"]["after"]
    assert "evidence.read" not in legacy_permissions(p, inspector)
    assert "inspection_task.inspect" in legacy_permissions(p, inspector)


def test_unions_actual_legacy_codes_and_filters_by_module():
    m = member("專案查閱人員", "現場工程師")
    before = legacy_permissions(
        person(module_codes=frozenset({"project.use"})), m
    )
    assert before == {"project.read"}
    p = person(memberships=(member("專案工程師"),))
    report = preview_person(p, ("p",))["projects"][0]
    assert "report.generate" in report["held"]["before"]
    assert "report.generate" not in report["held"]["added"]
    assert "report.issue" in report["held"]["added"]


@pytest.mark.parametrize(
    ("code", "right"),
    [
        ("all_project_progress.read", "all_projects"),
        ("template.manage", "templates"),
    ],
)
def test_maps_management_without_project_content(code, right):
    p = person(module_codes=frozenset({code}))
    assert proposed_management_rights(p) == {right}
    assert preview_person(p, ("unrelated",))["projects"] == []


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        (
            {"module_codes": frozenset({"project.create"})},
            "can_create_project",
        ),
        ({"delegations": frozenset({"project"})}, "delegate"),
        ({"external": True}, "external_account"),
    ],
)
def test_person_review_categories_do_not_grant_rights(changes, reason):
    p = person(**changes)
    assert reason in classify(p)
    assert proposed_management_rights(p) == frozenset()
    codes = preview_person(p, ())["global_held"]["after"]
    assert "project.create" not in codes
    assert not any(code.startswith("management.") for code in codes)


@pytest.mark.parametrize(
    ("m", "modules", "reason"),
    [
        (member(), {"project.use", "inspection.use"}, "no_role"),
        (member("專案查閱人員"), {"project.use"}, "module_not_enabled"),
        (
            Membership("p", "工程", (LegacyRole("c", "自建", frozenset()),)),
            {"project.use"},
            "custom_role",
        ),
        (
            Membership(
                "p", "工程", (LegacyRole("c", "專案工程師", frozenset()),)
            ),
            {"project.use"},
            "custom_role",
        ),
    ],
)
def test_membership_review_categories_never_default(m, modules, reason):
    p = person(module_codes=frozenset(modules), memberships=(m,))
    assert reason in classify(p, m)
    assert proposed_role(p, m) is None
    report = preview_person(p, ("p",))
    assert not report["mapping_complete"]
    assert not report["projects"][0]["held"]["after"]


def test_custom_mixed_with_known_does_not_guess_highest():
    m = member("現場工程師")
    m = replace(m, roles=m.roles + (LegacyRole("x", "自建", frozenset()),))
    assert proposed_role(person(), m) is None


def test_external_known_roles_and_modules_remain_unresolved():
    p = person(
        external=True,
        module_codes=frozenset(
            {
                "project.use",
                "inspection.use",
                "all_project_progress.read",
                "template.manage",
            }
        ),
        memberships=(member("專案工程師"),),
    )
    assert proposed_role(p, p.memberships[0]) is None
    assert proposed_management_rights(p) == frozenset()
    codes = preview_person(p, ())["global_held"]["after"]
    assert "project.create" not in codes
    assert not any(code.startswith("management.") for code in codes)
    assert "external_account" in classify(p)


def test_inactive_retains_held_but_effective_empty_and_admin_exception():
    p = person(active=False, memberships=(member("專案工程師"),))
    report = preview_person(p, ("p",))
    assert report["projects"][0]["held"]["before"]
    assert report["projects"][0]["effective"] == {
        k: [] for k in ("before", "after", "added", "removed")
    }
    admin = preview_person(person(admin=True), ("p", "other"))
    assert len(admin["projects"]) == 2
    assert all(not p["effective"]["added"] for p in admin["projects"])
    assert all(not p["effective"]["removed"] for p in admin["projects"])


def test_preserves_existing_fixed_role_and_independent_rights():
    p = person(external=True, management_rights=frozenset({"people"}))
    assert proposed_management_rights(p) == {"people"}
    assert proposed_role(p, member(current_role="engineer")) == "engineer"


def test_projects_are_independent_and_output_is_stable():
    p = person(
        memberships=(
            member("現場工程師"),
            replace(member("專案工程師"), project_id="q"),
        )
    )
    report = preview_person(p, ("q", "p", "unrelated"))
    assert [x["proposed_role"] for x in report["projects"]] == [
        "inspector",
        "manager",
    ]
    assert report == preview_person(p, ("unrelated", "p", "q"))


def test_legacy_template_apply_requires_template_use_but_propose_does_not():
    m = member("專案工程師")
    p = person()
    codes = legacy_permissions(p, m)
    assert "template.propose" in codes
    assert "template.apply" not in codes
    codes = legacy_permissions(
        replace(
            p,
            module_codes=p.module_codes | {"template.use"},
        ),
        m,
    )
    assert "template.apply" in codes


def test_admin_global_exception_does_not_report_spurious_module_changes():
    p = person(
        admin=True,
        memberships=(member("專案工程師"),),
        delegations=frozenset({"project"}),
    )
    report = preview_person(p, ("p",))
    assert report["global_effective"]["added"] == []
    assert report["global_effective"]["removed"] == []


def test_frozen_presets_match_independent_migration_target_literals():
    """a64b82e1f309 的目標集合是獨立依據，不從待測常數產生期待值。"""
    assert {name: len(codes) for name, codes in LEGACY_ROLE_CODES.items()} == {
        "專案工程師": 24,
        "現場工程師": 7,
        "專案查閱人員": 7,
    }
    assert LEGACY_PRESETS == LEGACY_ROLE_CODES


def test_review_contains_project_name_and_exact_missing_modules():
    p = person(module_codes=frozenset(), memberships=(member("專案查閱人員"),))
    item = next(
        item
        for item in preview_person(p, ("p",))["review"]
        if item["reason"] == "module_not_enabled"
    )
    assert item["project_name"] == "工程"
    assert item["missing_module_codes"] == ["inspection.use", "project.use"]


def test_deleted_is_distinct_from_inactive_and_is_not_auto_mapped():
    p = person(
        active=False,
        deleted_at="2026-01-01T00:00:00+00:00",
        memberships=(member("現場工程師"),),
    )
    report = preview_person(p, ("p",))
    assert report["status"] == "deleted"
    # #1083：已退場帳號不自動映射固定角色，改由負責人逐人確認。
    assert report["projects"][0]["proposed_role"] is None
    assert report["mapping_complete"] is False
    assert {item["reason"] for item in report["review"]} == {"deleted_account"}
    inactive = preview_person(replace(p, deleted_at=None), ("p",))
    assert inactive["status"] == "inactive"
    assert inactive["projects"][0]["proposed_role"] == "inspector"


def test_create_and_delegate_keep_known_role_but_require_confirmation():
    p = person(
        module_codes=frozenset(
            {"project.use", "inspection.use", "project.create"}
        ),
        delegations=frozenset({"project"}),
        memberships=(member("專案工程師"),),
    )
    report = preview_person(p, ("p",))
    assert report["projects"][0]["proposed_role"] == "manager"
    assert report["mapping_complete"] is False
    assert {item["reason"] for item in report["review"]} == {
        "can_create_project",
        "delegate",
    }
