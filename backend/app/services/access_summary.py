"""計算 AUT-R08 使用者的專案與管理權存取摘要。

前端依摘要決定工作台入口，不得只依 ``is_admin`` 推測權限，也不得自行
合併角色與管理權（AUT-R51）。摘要只供入口顯示，不能代替端點授權
（AUT-R52）。

專案權限碼分類為內業、現場與唯讀；有效權限經 DOM-R59／DOM-R69 的
單一入口依固定角色計算，不逐專案查詢。管理權（人員、跨專案、範本）
與專案角色獨立：管理權不帶出任何專案內容入口（DOM-R60）。
"""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import User
from app.project_roles import ROLE_ORDER, ProjectRole
from app.services.permissions import calculate_effective_access

# 現場執行碼只有 inspection_task.inspect（AUT-R08）。
FIELD_PERMISSION_CODES: frozenset[str] = frozenset({"inspection_task.inspect"})
# 內業碼：ADM-R18 所稱「任何內業權限」。專案工程師以上才持有。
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
        "report.generate",
        "report.issue",
    }
)
# CMV D14：更正碼是分類例外，不提供內業或現場入口。
UNCLASSIFIED_PERMISSION_CODES = frozenset({"inspection_task.correct"})


@dataclass(frozen=True)
class AccessSummary:
    """前端決定落點與導覽入口所需的存取摘要（AUT-R08、ADM-R23）。

    布林欄位由有效權限算出，不是角色名稱；``project_roles`` 是本人在
    所有專案持有的固定角色鍵（去重，由高到低），供登入落點依專案
    固定角色判斷（ADM-R23）。Admin 的布林欄位一律為真。
    """

    has_office_access: bool
    has_field_access: bool
    # 現場入口：任一專案的固定角色為查核人員以上。
    can_inspect_tasks: bool
    # 管理權的相容欄位，語意等同 can_manage_template_library（AUT-R08）。
    has_template_access: bool
    can_browse_templates: bool
    can_manage_template_library: bool
    can_create_project: bool
    # 任一專案的成員且持有 project.read；唯讀成員也算，登入後可進
    # 「我的專案」唯讀檢視（ADM-R24）。
    has_project_access: bool
    project_roles: tuple[str, ...]
    # 本人實際的三項全域管理權（不含 Admin 隱含），與 Admin 例外分開。
    can_manage_people: bool
    can_manage_all_projects: bool
    can_manage_templates: bool


def _ordered_roles(roles: set[str]) -> tuple[str, ...]:
    return tuple(
        role.value for role in reversed(ROLE_ORDER) if role.value in roles
    )


def summarize_access(session: Session, user: User) -> AccessSummary:
    """依 AUT-R08 計算目前使用者的正式存取摘要。"""
    access = calculate_effective_access(session, user_id=user.id)
    held_roles = {
        role for role in access.project_roles.values() if role is not None
    }
    project_roles = _ordered_roles(held_roles)
    # Admin 不需要資料列就放行所有權限（AUT-R08、DOM-R59），
    # 摘要直接全部為真。
    if access.is_admin:
        return AccessSummary(
            has_office_access=True,
            has_field_access=True,
            can_inspect_tasks=True,
            has_template_access=True,
            can_browse_templates=True,
            can_manage_template_library=True,
            can_create_project=True,
            has_project_access=True,
            project_roles=project_roles,
            can_manage_people=access.can_manage_people,
            can_manage_all_projects=access.can_manage_all_projects,
            can_manage_templates=access.can_manage_templates,
        )
    project_codes: set[str] = set()
    for codes in access.project_permissions_by_project.values():
        project_codes.update(codes)
    field_access = "inspection_task.inspect" in project_codes
    return AccessSummary(
        has_office_access=bool(project_codes & OFFICE_PERMISSION_CODES),
        has_field_access=field_access,
        # has_field_access（AUT-R08）與 can_inspect_tasks（AUT-R52）目前
        # 算式相同，但語意分開：前者答「有沒有現場權限」，後者專供任務
        # 入口與登入落點。日後規則可能各自演變，不要合併成同一個變數。
        can_inspect_tasks=field_access,
        has_template_access=access.can_manage_templates,
        # TPL-R09：任一專案成員或範本管理權者可讀範本庫；只有人員／
        # 跨專案管理權不行。
        can_browse_templates=(
            access.can_manage_templates or access.is_member_of_any_project
        ),
        can_manage_template_library=access.can_manage_templates,
        can_create_project=access.can_manage_all_projects,
        has_project_access="project.read" in project_codes,
        project_roles=project_roles,
        can_manage_people=access.can_manage_people,
        can_manage_all_projects=access.can_manage_all_projects,
        can_manage_templates=access.can_manage_templates,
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
        or bool(access.project_permissions & OFFICE_PERMISSION_CODES)
    )


def is_manager_role(role: str | None) -> bool:
    """方便呼叫端判斷固定角色是否為專案經理。"""
    return role == ProjectRole.MANAGER.value
