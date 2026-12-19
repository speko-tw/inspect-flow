"""Fixed-role permission code registry (DOM-R35, DOM-R19, DOM-R26).

P3 起授權只有四個固定專案角色（專案查閱人員、專案查核人員、專案工程師、
專案經理），沒有自訂角色，也沒有模組權限。權限代碼因此退化為「動作名稱
對應最低角色」的單一登記表：``permission_codes.json`` 每個代碼都標
``min_role``，角色逐層包含（DOM-R19），由
``app/project_roles.py`` 展開成每個角色的代碼集合。權限判斷只讀這一份
登記表，端點、``/auth/me`` 與 Service 不各自重算（DOM-R59、AUT-R51）。

``is_permission_code_registered`` 仍是 ``app/models/role.py`` 舊制
``RolePermission`` 寫入前的檢查；舊 Role 資料表只為 P3 轉換（#1083）
保留，不再參與授權。

``_active_registry`` 供測試暫時替換登記表（Enum 成員無法事後新增）；
production 一律指向 ``PermissionCode``。
"""

import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Protocol, cast

from app.api.errors import DescribedStrEnum


class _PermissionCodeRegistry(Protocol):
    def __iter__(self) -> Iterator[DescribedStrEnum]: ...

    def __getattr__(self, name: str) -> DescribedStrEnum: ...


@dataclass(frozen=True)
class PermissionDefinition:
    """Metadata required to validate and route one permission code.

    ``min_role`` 是能做這個動作的最低固定專案角色（DOM-R19 逐層包含）。
    """

    scope: str
    module: str
    min_role: str = "manager"


_permission_catalog = json.loads(
    Path(__file__)
    .with_name("permission_codes.json")
    .read_text(encoding="utf-8")
)["codes"]

# 共用 DOM-R35 權限目錄，避免前後端各自維護一份權限定義。
if TYPE_CHECKING:
    PermissionCode = cast(_PermissionCodeRegistry, None)
else:
    PermissionCode = DescribedStrEnum(
        "PermissionCode",
        {
            item["name"]: (item["code"], item["description"])
            for item in _permission_catalog
        },
        module=__name__,
    )


# Always ``PermissionCode`` in production. Only
# ``tests/conftest.py``'s ``registered_permission_codes`` fixture
# reassigns this, and only for the duration of one test.
_active_registry: _PermissionCodeRegistry = PermissionCode

MODULES = frozenset({"project", "inspection", "template", "report"})

# Every production permission has explicit scope, owning module and the
# minimum fixed role that holds it. Test-only registry entries use the
# conservative fallback below.
PERMISSION_DEFINITIONS = {
    item["code"]: PermissionDefinition(
        scope=item["scope"],
        module=item["module"],
        min_role=item["min_role"],
    )
    for item in _permission_catalog
}


def permission_code_scope(code: str) -> str | None:
    """Return the registered code scope (always ``project`` in P3)."""
    if not is_permission_code_registered(code):
        return None
    definition = PERMISSION_DEFINITIONS.get(code)
    return definition.scope if definition else "project"


def permission_code_module(code: str) -> str | None:
    """Return the module owning a registered code."""
    if permission_code_scope(code) is None:
        return None
    definition = PERMISSION_DEFINITIONS.get(code)
    if definition:
        return definition.module
    return code.split(".", 1)[0]


def is_permission_code_registered(code: str) -> bool:
    """DOM-R35: whether ``code`` is currently registered in
    whichever registry is active (``PermissionCode`` in production).
    """
    return code in {member.value for member in _active_registry}


def permission_code_descriptions() -> dict[str, str]:
    """A ``{code: description}`` snapshot of every code in the
    currently active registry, for a future admin screen or API to
    list the available codes -- mirrors
    ``app.api.errors.build_error_code_descriptions``.
    """
    return {member.value: member.description for member in _active_registry}


def permission_code_min_role(code: str) -> str | None:
    """Return the lowest fixed project role holding ``code`` (DOM-R19)."""
    if not is_permission_code_registered(code):
        return None
    definition = PERMISSION_DEFINITIONS.get(code)
    return definition.min_role if definition else None
