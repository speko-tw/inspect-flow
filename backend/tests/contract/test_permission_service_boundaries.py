"""靜態鎖定固定角色授權的責任邊界（DOM-R59、AUT-R51、#1075）。

授權只有一個來源：``app/project_roles.py`` 的固定角色矩陣，經
``app/services/permissions.py`` 的單一入口計算。這裡用靜態掃描確認：

- 舊制資料表（自訂角色、模組權限、委派、權限組合、建立者角色）不再被
  任何授權或業務程式匯入，只有 ORM 模型本身（保留供 #1083 轉換）；
- 讀取 ``ProjectMember.role`` 來決定權限的模組限於已知清單，新增的
  端點不得各自重算授權。
"""

import ast
import json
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


LEGACY_MODULE_CODES = {
    "project.use",
    "project.create",
    "inspection.use",
    "template.use",
    "template.manage",
    "all_project_progress.read",
}

# 只有單一授權入口可以查固定角色矩陣（role_permission_codes 等）。
MATRIX_READERS = {"services/permissions.py", "project_roles.py"}


def _string_constants(tree: ast.AST):
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            yield node.value


def test_no_module_permission_decisions_remain() -> None:
    """授權不再有「模組可使用」這一層（DOM-R59）：程式裡不得再出現
    舊的模組權限碼字串，權限代碼登記表也不得登記它們。
    """
    offenders: list[str] = []
    for path, relative in _python_files():
        if relative.startswith("models/"):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        found = LEGACY_MODULE_CODES & set(_string_constants(tree))
        if found:
            offenders.append(f"{relative}: {sorted(found)}")
        if relative != "services/audit.py" and any(
            "module_permissions" in value for value in _string_constants(tree)
        ):
            offenders.append(f"{relative}: module_permissions")
    assert offenders == []
    registry = json.loads(
        (APP / "permission_codes.json").read_text(encoding="utf-8")
    )
    registered = {item["code"] for item in registry["codes"]}
    assert not registered & LEGACY_MODULE_CODES


# 固定角色矩陣與判斷函式：只有權限服務自己可以讀（DOM-R69）。
MATRIX_NAMES = {
    "role_permission_codes",
    "role_at_least",
    "role_has_permission",
    "ROLE_RANK",
    "is_valid_role",
}


def _matrix_uses(tree: ast.AST) -> set[str]:
    """回傳語法樹內碰到矩陣名稱的方式：匯入、模組屬性存取或別名。"""
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            if node.module in {"app.project_roles", "app"}:
                for alias in node.names:
                    if alias.name in MATRIX_NAMES:
                        found.add(f"from-import {alias.name}")
                    if alias.name == "project_roles":
                        # from app import project_roles：之後以屬性存取，
                        # 由下面的 Attribute 分支抓。
                        found.add("module project_roles")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "app.project_roles":
                    found.add("module project_roles")
        elif isinstance(node, ast.Attribute) and node.attr in MATRIX_NAMES:
            found.add(f"attribute {node.attr}")
    # 只有匯入模組本身、沒有碰矩陣名稱不算違規。
    if not any(
        item.startswith(("from-import", "attribute")) for item in found
    ):
        return set()
    return found


def test_only_the_single_entry_reads_the_role_matrix() -> None:
    """授權決策必須走 ``calculate_effective_access``：固定角色矩陣
    （``role_permission_codes``、``role_at_least``、``ROLE_RANK``、
    ``is_valid_role`` 等）只有權限服務自己讀取，端點與其他服務不得各自
    重算授權（DOM-R69）。掃的是語法樹（匯入、別名與屬性存取），不是
    字串比對。
    """
    offenders: list[str] = []
    for path, relative in _python_files():
        if relative in MATRIX_READERS:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        used = _matrix_uses(tree)
        if used:
            offenders.append(f"{relative}: {sorted(used)}")
    assert offenders == []


def test_project_permission_guards_go_through_the_single_entry() -> None:
    """正向確認：``app/auth/access.py`` 的 ``require_project_permission*``
    守衛要嘛直接呼叫 ``calculate_effective_access``，要嘛組合另一個
    同系列守衛，沒有第三條路（避免守衛被改成自己讀矩陣或放行）。
    """
    tree = ast.parse((APP / "auth/access.py").read_text(encoding="utf-8"))
    guards = {
        node.name: node
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and node.name.startswith("require_project_permission")
        or isinstance(node, ast.FunctionDef)
        and node.name == "require_named_project_permission"
    }
    assert "require_project_permission" in guards
    assert "require_named_project_permission" in guards

    def called_names(fn: ast.FunctionDef) -> set[str]:
        return {
            call.func.id
            for call in ast.walk(fn)
            if isinstance(call, ast.Call) and isinstance(call.func, ast.Name)
        }

    for name, fn in guards.items():
        calls = called_names(fn)
        composes = any(
            other.startswith(("require_project_permission", "require_named_"))
            for other in calls
        )
        assert "calculate_effective_access" in calls or composes, name
