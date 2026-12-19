"""靜態鎖定固定角色授權的責任邊界（DOM-R59、AUT-R51、#1075）。

授權只有一個來源：``app/project_roles.py`` 的固定角色矩陣，經
``app/services/permissions.py`` 的單一入口計算。這裡用靜態掃描確認：

- 舊制資料表（自訂角色、模組權限、委派、權限組合、建立者角色）不再被
  任何授權或業務程式匯入，只有 ORM 模型本身（保留供 #1083 轉換）；
- 讀取 ``ProjectMember.role`` 來決定權限的模組限於已知清單，新增的
  端點不得各自重算授權。
"""

import ast
from pathlib import Path

APP = Path(__file__).parents[2] / "app"

LEGACY_NAMES = {
    "Role",
    "RolePermission",
    "ProjectMemberRole",
    "UserModulePermission",
    "UserModuleDelegation",
    "PermissionBundle",
    "PermissionBundlePermission",
    "CreatorRoleSetting",
}

# 可以直接讀 ProjectMember.role 的模組：計算授權的唯一入口、成員寫入
# 服務，以及需要「列出／統計經理或角色」的顯示與生命週期查詢。
ROLE_COLUMN_READERS = {
    "api/v1/me.py",
    "api/v1/users.py",
    "models/project_member.py",
    "services/permissions.py",
    "services/project_members.py",
    "services/user_lifecycle.py",
}


def _python_files():
    for path in APP.rglob("*.py"):
        yield path, path.relative_to(APP).as_posix()


def test_legacy_permission_tables_are_not_used_outside_models() -> None:
    offenders: list[str] = []
    for path, relative in _python_files():
        if relative.startswith("models/"):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                names = {alias.name for alias in node.names}
                if node.module.startswith("app.models") and (
                    names & LEGACY_NAMES
                ):
                    offenders.append(
                        f"{relative}: {sorted(names & LEGACY_NAMES)}"
                    )
    assert offenders == []


def test_removed_modules_are_gone() -> None:
    for relative in (
        "services/module_permissions.py",
        "services/roles.py",
        "services/default_permissions.py",
        "api/v1/roles.py",
    ):
        assert not (APP / relative).exists(), relative


def test_role_column_is_read_only_by_known_modules() -> None:
    offenders: list[str] = []
    for path, relative in _python_files():
        source = path.read_text(encoding="utf-8")
        if "ProjectMember.role" in source and relative not in (
            ROLE_COLUMN_READERS
        ):
            offenders.append(relative)
    assert offenders == []


def test_no_module_permission_decisions_remain() -> None:
    """授權不再有「模組可使用」這一層（DOM-R59）。"""
    for path, relative in _python_files():
        if relative.startswith("models/"):
            continue
        source = path.read_text(encoding="utf-8")
        assert "module_permissions" not in source, relative
        assert ".use" not in {
            part
            for part in source.split('"')
            if part.endswith(".use") and part.count(".") == 1
        }, relative
