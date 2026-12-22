"""靜態鎖定固定角色授權的責任邊界（DOM-R59、AUT-R51、#1075）。

授權只有一個來源：``app/project_roles.py`` 的固定角色矩陣，經
``app/services/permissions.py`` 的單一入口計算。這裡用靜態掃描確認：

- 舊制資料表（自訂角色、模組權限、委派、權限組合、建立者角色）不再被
  任何授權或業務程式匯入；ORM 模型及隔離的唯讀預覽例外（#1200）；
- 讀取 ``ProjectMember.role`` 來決定權限的模組限於已知清單，新增的
  端點不得各自重算授權。
"""

import ast
import json
from pathlib import Path

APP = Path(__file__).parents[2] / "app"

# #1200 只在維運 CLI 重建歷史資料；不得讓例外擴散到業務授權。
PREVIEW_CLI = "cli/permission_preview.py"
PREVIEW_SERVICE = "services/permission_conversion.py"
PREVIEW_MODULES = {PREVIEW_CLI, PREVIEW_SERVICE}
# #1083 的正式轉換指令：只能由維運 CLI 載入，且寫入範圍另行鎖定。
APPLY_CLI = "cli/permission_apply.py"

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
    PREVIEW_CLI,
    "api/v1/me.py",
    "api/v1/users.py",
    # 逾期彙整信依專案經理身分決定收件者（ADM-R86）。
    "mail/overdue.py",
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
        if relative.startswith("models/") or relative == PREVIEW_CLI:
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
MATRIX_READERS = {
    "services/permissions.py",
    "project_roles.py",
    PREVIEW_SERVICE,
}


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
        if relative.startswith("models/") or relative in PREVIEW_MODULES:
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


def _preview_write_calls(tree: ast.AST) -> set[str]:
    """預覽 CLI 只允許 SELECT 和有限的交易設定，拒絕 DML 或 commit。"""
    forbidden = {
        "add",
        "add_all",
        "delete",
        "flush",
        "commit",
        "merge",
        "insert",
        "update",
        "bulk_save_objects",
        "bulk_insert_mappings",
        "bulk_update_mappings",
    }
    controls = {
        "PRAGMA query_only=ON",
        "BEGIN",
        "PRAGMA query_only=OFF",
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    }
    violations = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        name = (
            node.func.attr
            if isinstance(node.func, ast.Attribute)
            else node.func.id
            if isinstance(node.func, ast.Name)
            else ""
        )
        # 三個已宣告的 set 集合是在彙整讀取結果，並非 Session.add。
        collection_add = (
            name == "add"
            and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Subscript)
            and isinstance(node.func.value.value, ast.Name)
            and node.func.value.value.id in {"codes", "modules", "delegations"}
        )
        if name in forbidden and not collection_add:
            violations.add(name)
        if name in {"text", "exec_driver_sql"}:
            allowed = (
                controls
                if name == "exec_driver_sql"
                else {
                    "SELECT version_num FROM alembic_version",
                }
            )
            if not node.args or not isinstance(node.args[0], ast.Constant):
                violations.add("dynamic SQL")
            elif node.args[0].value not in allowed:
                violations.add("SQL outside read-only controls")
    return violations


def test_preview_exception_is_isolated_and_readonly() -> None:
    """#1200 精確例外：業務模組不能消費預覽計算，CLI 不能送出寫入。"""
    targets = {
        "app.cli.permission_preview",
        "app.cli.permission_apply",
        "app.services.permission_conversion",
    }
    allowed = PREVIEW_MODULES | {"cli/__main__.py", APPLY_CLI}
    offenders = []
    for path, relative in _python_files():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        if relative == PREVIEW_CLI:
            assert _preview_write_calls(tree) == set()
        if relative in allowed:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                imported = {node.module} | {
                    f"{node.module}.{alias.name}" for alias in node.names
                }
            elif isinstance(node, ast.Import):
                imported = {alias.name for alias in node.names}
            else:
                continue
            if any(
                module
                and any(
                    module == t or module.startswith(t + ".") for t in targets
                )
                for module in imported
            ):
                offenders.append(relative)
    assert offenders == []


def test_preview_write_probe_detects_writes_and_dynamic_sql() -> None:
    """正向探針防止預覽的靜態寫入防線變成永遠回空集合。"""
    assert _preview_write_calls(ast.parse("session.commit()")) == {"commit"}
    assert _preview_write_calls(ast.parse("session.add(person)")) == {"add"}
    assert (
        _preview_write_calls(ast.parse('codes[key].add("project.read")'))
        == set()
    )
    assert _preview_write_calls(
        ast.parse('session.execute(text("UPDATE users SET is_active=false"))')
    ) == {"SQL outside read-only controls"}
    assert _preview_write_calls(
        ast.parse("connection.exec_driver_sql(sql)")
    ) == {"dynamic SQL"}
    assert (
        _preview_write_calls(ast.parse('connection.exec_driver_sql("BEGIN")'))
        == set()
    )


def test_apply_cli_writes_are_narrow_and_never_touch_audit_rows() -> None:
    """#1083：正式轉換只改成員角色與管理權旗標，並經單一入口寫一筆紀錄。

    靜態確認：不用原始 SQL（唯一例外是 SQLite 取寫入鎖）、不新增或刪除
    資料列、不碰操作紀錄表與舊制資料表；紀錄只走 ``record_audit_event``。
    """
    source = (APP / APPLY_CLI).read_text(encoding="utf-8")
    tree = ast.parse(source)
    calls = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        name = (
            func.attr
            if isinstance(func, ast.Attribute)
            else func.id
            if isinstance(func, ast.Name)
            else ""
        )
        calls.add(name)
        if name in {"text", "exec_driver_sql"}:
            assert name == "exec_driver_sql"
            assert isinstance(node.args[0], ast.Constant)
            assert node.args[0].value == "BEGIN IMMEDIATE"
    assert not calls & {
        "add",
        "add_all",
        "delete",
        "insert",
        "update",
        "merge",
        "execute",
        "bulk_save_objects",
    }
    assert "record_audit_event" in calls
    imported = {
        alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
        and node.module
        and node.module.startswith("app.models")
        for alias in node.names
    }
    assert imported == {"ProjectMember", "User"}
    assert "audit_logs" not in source and "AuditLog" not in source
