"""Contract checks for the fixed-role permission registry (DOM-R19、
DOM-R35).
"""

import pytest

from app.models.role import PermissionCodeValidationError, RolePermission
from app.permission_codes import (
    MODULES,
    PERMISSION_DEFINITIONS,
    PermissionCode,
    permission_code_descriptions,
    permission_code_min_role,
    permission_code_module,
    permission_code_scope,
)
from app.project_roles import ROLE_KEYS, ROLE_NAMES


def test_tpl_r09_registers_project_inspection_item_edit() -> None:
    assert (
        PermissionCode.PROJECT_INSPECTION_ITEM_EDIT.value
        == "project_inspection_item.edit"
    )
    assert (
        permission_code_descriptions()["project_inspection_item.edit"]
        == "編輯專案查核項目"
    )


def test_registered_codes_have_project_scope_module_and_min_role() -> None:
    registered = {member.value for member in PermissionCode}
    assert registered == set(PERMISSION_DEFINITIONS)
    for code, definition in PERMISSION_DEFINITIONS.items():
        assert definition.scope == "project", code
        assert definition.module in MODULES, code
        assert definition.min_role in ROLE_KEYS, code
        assert permission_code_descriptions()[code]
    assert permission_code_scope("project.read") == "project"
    assert permission_code_module("project.read") == "project"
    assert permission_code_min_role("project.read") == "viewer"
    assert permission_code_min_role("project_member.manage") == "manager"
    assert permission_code_min_role("not.registered") is None


def test_old_module_scoped_codes_are_no_longer_registered() -> None:
    for code in (
        "project.use",
        "project.create",
        "inspection.use",
        "template.use",
        "template.manage",
        "all_project_progress.read",
    ):
        assert code not in PERMISSION_DEFINITIONS


def test_fixed_role_directory_has_exactly_four_roles() -> None:
    assert ROLE_KEYS == {"viewer", "inspector", "engineer", "manager"}
    assert set(ROLE_NAMES.values()) == {
        "專案查閱人員",
        "專案查核人員",
        "專案工程師",
        "專案經理",
    }


def test_legacy_role_rejects_unregistered_code() -> None:
    with pytest.raises(PermissionCodeValidationError):
        RolePermission(code="project.create")


@pytest.mark.parametrize(
    ("code", "minimum"),
    [
        ("evidence.read", "viewer"),
        ("evidence.read_history", "inspector"),
        ("evidence.manage", "engineer"),
        ("inspection_result.read", "viewer"),
        ("inspection_result.read_history", "inspector"),
        ("inspection_result.follow_up", "engineer"),
        ("inspection_task.correct", "inspector"),
        ("report.read", "viewer"),
        ("report.read_history", "inspector"),
        ("report.generate", "engineer"),
        ("report.issue", "manager"),
    ],
)
def test_photo_result_and_report_matrix(code: str, minimum: str) -> None:
    assert permission_code_min_role(code) == minimum
