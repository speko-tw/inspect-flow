"""Fixed project roles and the role-to-permission matrix (DOM-R19~R21).

每位專案成員在每個專案恰有一個固定角色，四層逐層包含：高階角色具有
低階角色的全部能力（DOM-R19）。角色定義只讀，沒有自訂角色、權限集合或
角色管理（DOM-R20）。這份模組是「角色 → 權限代碼」的唯一來源：權限判斷
（``app/services/permissions.py``）、``/auth/me`` 摘要與角色目錄 API 都讀
這裡，不各自重算（DOM-R59、AUT-R51）。
"""

from dataclasses import dataclass
from enum import StrEnum

from app.permission_codes import PERMISSION_DEFINITIONS


class ProjectRole(StrEnum):
    """DOM-R19 四個固定專案角色，值即資料庫與 API 的角色鍵。"""

    VIEWER = "viewer"
    INSPECTOR = "inspector"
    ENGINEER = "engineer"
    MANAGER = "manager"


# 由低到高；序號即層級，高層級包含低層級（DOM-R19）。
ROLE_ORDER: tuple[ProjectRole, ...] = (
    ProjectRole.VIEWER,
    ProjectRole.INSPECTOR,
    ProjectRole.ENGINEER,
    ProjectRole.MANAGER,
)
ROLE_RANK: dict[str, int] = {
    role.value: rank for rank, role in enumerate(ROLE_ORDER)
}
ROLE_KEYS: frozenset[str] = frozenset(ROLE_RANK)


@dataclass(frozen=True)
class RoleDefinition:
    """角色目錄的一筆；``description`` 是白話說明（ADM-R21）。"""

    key: str
    name: str
    description: str


ROLE_DEFINITIONS: tuple[RoleDefinition, ...] = (
    RoleDefinition(
        "viewer",
        "專案查閱人員",
        "看進度、查核計畫、查核項目、成員名冊、範本，以及目前有效的"
        "照片、結果與已核發報告。",
    ),
    RoleDefinition(
        "inspector",
        "專案查核人員",
        "包含查閱人員的能力；可執行查核（拍照、填結果、更正），"
        "並可看作廢與更正紀錄。",
    ),
    RoleDefinition(
        "engineer",
        "專案工程師",
        "包含查核人員的能力；可規劃查核項目與分區、新增計畫與任務並派出、"
        "內業編修、修改專案資料、套用範本與產生報告。",
    ),
    RoleDefinition(
        "manager",
        "專案經理",
        "包含工程師的能力；可加入成員、修改角色、移出成員、"
        "轉移專案經理，並核發報告。",
    ),
)
ROLE_NAMES: dict[str, str] = {item.key: item.name for item in ROLE_DEFINITIONS}


def is_valid_role(value: object) -> bool:
    """``value`` 是否為四個固定角色鍵之一。"""
    return isinstance(value, str) and value in ROLE_KEYS


def role_at_least(role: str | None, minimum: str) -> bool:
    """``role`` 是否不低於 ``minimum``；``None`` 或未知角色一律否。"""
    if role is None or role not in ROLE_RANK:
        return False
    return ROLE_RANK[role] >= ROLE_RANK[minimum]


def role_permission_codes(role: str | None) -> frozenset[str]:
    """回傳固定角色持有的專案權限代碼（逐層包含，DOM-R19）。

    ``None`` 與未知角色（尚未轉換的舊資料，#1083）不持有任何代碼。
    """
    if role is None or role not in ROLE_RANK:
        return frozenset()
    return frozenset(
        code
        for code, definition in PERMISSION_DEFINITIONS.items()
        if definition.scope == "project"
        and role_at_least(role, definition.min_role)
    )


def role_has_permission(role: str | None, code: str) -> bool:
    """固定角色是否持有 ``code``。"""
    definition = PERMISSION_DEFINITIONS.get(code)
    return definition is not None and role_at_least(role, definition.min_role)
