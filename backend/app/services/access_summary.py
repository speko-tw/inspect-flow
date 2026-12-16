"""計算 AUT-R08 使用者的專案與模組存取摘要。

前端依摘要決定工作台入口，
不得只依 ``is_admin`` 推測權限。
專案權限碼分類為內業、現場與唯讀；模組權限另外回傳。
唯讀碼不代表內業或現場權限；`inspection_task.read` 不能代替
現場清單需要的 `inspection_task.inspect`（ADM-R18）。

有效權限經 DOM-R69 的單一入口計算，不逐專案查詢。
"""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import User
from app.permission_codes import (
    PermissionCode,
    permission_code_module,
    permission_code_scope,
)
from app.services.permissions import calculate_effective_access

# 現場執行碼只有 inspection_task.inspect（AUT-R08）。
FIELD_PERMISSION_CODES: frozenset[str] = frozenset({"inspection_task.inspect"})
# 內業碼：ADM-R18 所稱「任何內業權限」。單有代碼不算，還要具備該代碼
# 所屬模組的「可使用」權限才成立（AUT-R19，見 summarize_access）。
OFFICE_PERMISSION_CODES: frozenset[str] = frozenset(
    {
        "evidence.manage",
        "inspection_result.follow_up",
        "project_member.manage",
        "project.update",
        "project_inspection_item.edit",
        "project_zone.manage",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.archive",
        "inspection_plan.unarchive",
        "inspection_task.manage",
        "inspection_task.create",
        "inspection_task.dispatch",
        "inspection_task.assign",
        "inspection_task.delete_draft",
        "inspection_task.cancel",
    }
)
# CMV D14：更正碼是分類例外，不提供內業或現場入口。
UNCLASSIFIED_PERMISSION_CODES = frozenset({"inspection_task.correct"})
# 唯讀碼：專案範圍中以 .read 結尾者。它不代表內業或現場權限
# （AUT-R08），所以不併入上面兩組。
READ_ONLY_PERMISSION_CODES: frozenset[str] = frozenset(
    code.value
    for code in PermissionCode
    if permission_code_scope(code.value) == "project"
    and code.value.endswith(".read")
)
PROJECT_OFFICE_PERMISSION_CODES: frozenset[str] = frozenset(
    code
    for code in OFFICE_PERMISSION_CODES
    if permission_code_module(code) == "project"
)
INSPECTION_OFFICE_PERMISSION_CODES: frozenset[str] = frozenset(
    code
    for code in OFFICE_PERMISSION_CODES
    if permission_code_module(code) == "inspection"
)
# 規劃或管理成員用的內業碼；ADM-R23 的登入落點用它判斷：現場人員若
# 同時能規劃或管理成員，就不走「直接進 /tasks」這條，改依後面的
# 順序決定（ADM-R23）。
PROJECT_PLANNING_OR_MEMBERS_PERMISSION_CODES: frozenset[str] = frozenset(
    {
        "project_member.manage",
        "inspection_plan.create",
        "inspection_plan.manage",
        "inspection_plan.archive",
        "inspection_plan.unarchive",
        "inspection_task.manage",
        "inspection_task.create",
        "inspection_task.dispatch",
        "inspection_task.assign",
        "inspection_task.delete_draft",
        "inspection_task.cancel",
    }
)


@dataclass(frozen=True)
class AccessSummary:
    """前端決定落點與導覽入口所需的存取摘要（AUT-R08、ADM-R23）。

    多數欄位是由有效權限算出的布林值，不是角色名稱；
    module_permissions、delegated_modules 是集合。Admin 的布林欄位
    一律為真，集合為全部：module_permissions 是全部已登記的模組
    權限代碼，delegated_modules 是全部模組。
    """

    has_office_access: bool
    has_field_access: bool
    # 現場入口須同時符合查核模組與專案任務權限。
    can_inspect_tasks: bool
    can_manage_project_planning_or_members: bool
    # has_template_access 是管理權的相容欄位，語意等同
    # can_manage_template_library（AUT-R08）。
    has_template_access: bool
    can_browse_templates: bool
    can_manage_template_library: bool
    module_permissions: frozenset[str]
    delegated_modules: frozenset[str]
    can_create_project: bool
    # 具 project.use 且在任一專案有 project.read；唯讀成員也算，
    # 登入後可進「我的專案」唯讀檢視（ADM-R24）。
    has_project_access: bool


def summarize_access(session: Session, user: User) -> AccessSummary:
    """依 AUT-R08 計算目前使用者的正式存取摘要。"""
    access = calculate_effective_access(session, user_id=user.id)
    # Admin 不需要資料列就放行所有權限（AUT-R08、DOM-R59），
    # 摘要直接全部為真。
    if access.is_admin:
        return AccessSummary(
            has_office_access=True,
            has_field_access=True,
            can_inspect_tasks=True,
            can_manage_project_planning_or_members=True,
            has_template_access=True,
            can_browse_templates=True,
            can_manage_template_library=True,
            module_permissions=access.module_permissions,
            delegated_modules=access.delegated_modules,
            can_create_project=True,
            has_project_access=True,
        )
    module_permissions = access.module_permissions
    # 專案代碼要搭配模組「可使用」才有效（AUT-R19）；下面把所有專案
    # 的代碼併成一組，只回答「在任一專案是否有」，不分專案。
    project_access_codes = set()
    has_project_access = "project.use" in module_permissions and any(
        "project.read" in permissions
        for permissions in access.project_permissions_by_project.values()
    )
    for project_codes in access.project_permissions_by_project.values():
        project_access_codes.update(project_codes)

    def has_module_for_code(code: str) -> bool:
        module = permission_code_module(code)
        return module is not None and f"{module}.use" in module_permissions

    # 被委派範本模組不算管理權：委派不附帶編輯能力（DOM-R61、
    # AUT-R08），誰能維護範本庫只看 template.manage。
    has_template_access = "template.manage" in module_permissions
    can_browse_templates = "template.use" in module_permissions
    office_access = any(
        code in OFFICE_PERMISSION_CODES and has_module_for_code(code)
        for code in project_access_codes
    )
    field_access = (
        "inspection_task.inspect" in project_access_codes
        and "inspection.use" in module_permissions
    )
    # has_field_access（AUT-R08）與 can_inspect_tasks（AUT-R52）目前
    # 算式相同，但語意分開：前者答「有沒有現場權限」，後者專供任務
    # 入口與登入落點。日後規則可能各自演變，不要合併成同一個變數。
    can_inspect_tasks = (
        "inspection_task.inspect" in project_access_codes
        and "inspection.use" in module_permissions
    )
    can_manage_project_planning_or_members = any(
        code in PROJECT_PLANNING_OR_MEMBERS_PERMISSION_CODES
        and has_module_for_code(code)
        for code in project_access_codes
    )
    return AccessSummary(
        has_office_access=office_access,
        has_field_access=field_access,
        can_inspect_tasks=can_inspect_tasks,
        can_manage_project_planning_or_members=(
            can_manage_project_planning_or_members
        ),
        has_template_access=has_template_access,
        can_browse_templates=can_browse_templates,
        can_manage_template_library=has_template_access,
        module_permissions=module_permissions,
        delegated_modules=access.delegated_modules,
        can_create_project="project.create" in module_permissions,
        has_project_access=has_project_access,
    )


def has_project_office_access(
    session: Session, *, user_id: UUID, project_id: UUID
) -> bool:
    """依 IP-R09／ADM-R59 檢查同專案有效內業碼，不借用他案權限。"""
    access = calculate_effective_access(
        session, user_id=user_id, project_id=project_id
    )
    return access.is_active and (
        access.is_admin
        or any(
            code in OFFICE_PERMISSION_CODES
            and f"{permission_code_module(code)}.use"
            in access.module_permissions
            for code in access.project_permissions
        )
    )
