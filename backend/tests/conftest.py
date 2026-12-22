"""Fixtures shared across more than one ``backend/tests/``
subpackage. Anything only one subpackage needs stays in that
subpackage's own ``conftest.py`` (e.g. ``tests/db/conftest.py``'s
``db_url``); this file is only for fixtures reused across
subpackage boundaries.
"""

import pytest

from app import permission_codes
from app.api.errors import DescribedStrEnum
from app.db import clock
from app.permission_codes import PermissionDefinition
from tests.suspend_aware_clock import SuspendAwareClock


@pytest.fixture(autouse=True)
def _suspend_aware_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """每個測試改用扣除主機睡眠的時鐘，結束時由 monkeypatch 還原。

    #1203：本機完整檢查途中主機睡眠，測試睡前建立的登入狀態在醒來後
    被 AUT-R15 判為閒置逾時。沒有睡眠時回傳真實時間，其他測試不受影響。
    ``_real_now`` 一併替換，測試自行 ``reset_clock`` 後仍用此時鐘；
    刻意驗證逾時的測試照舊以 ``set_clock`` 指定時間。每個測試重新起算，
    睡眠量不會累積到後續測試與真實時間比對的斷言。
    """
    source = SuspendAwareClock(clock._real_now)
    monkeypatch.setattr(clock, "_real_now", source)
    monkeypatch.setattr(clock, "_clock_source", source)


class _TestPermissionCode(DescribedStrEnum):
    """Test-only registry standing in for the production
    ``PermissionCode`` (``app/permission_codes.py``).
    Mirrors ``tests/contract/test_error_envelope.py``'s
    ``SupersetCode``/``SwappedCode`` pattern (API-AC10b): a
    throwaway ``DescribedStrEnum`` subclass exercised in tests,
    never a member added to the production ``PermissionCode``.

    ``EVIDENCE_CREATE``/``EVIDENCE_UPDATE`` were added for T4's
    AUT-AC44 (``tests/auth/test_access.py``), which needs a code per
    non-read action to prove Admin passes every one of them.
    """

    REPORT_READ = ("report.read", "test")
    REPORT_APPROVE = ("report.approve", "test")
    EVIDENCE_READ = ("evidence.read", "test")
    EVIDENCE_CREATE = ("evidence.create", "test")
    EVIDENCE_UPDATE = ("evidence.update", "test")
    EVIDENCE_DELETE = ("evidence.delete", "test")
    PROJECT_MEMBER_MANAGE = ("project_member.manage", "test")
    PROJECT_USE = ("project.use", "test")
    INSPECTION_USE = ("inspection.use", "test")


@pytest.fixture
def registered_permission_codes(
    monkeypatch: pytest.MonkeyPatch,
) -> type[DescribedStrEnum]:
    """Swap DOM-R35's active registry for ``_TestPermissionCode`` for
    the duration of one test, then restore it -- lets a test exercise
    the registered/unregistered behavior without ever registering a
    fake code against the real ``PermissionCode``.

    Shared by ``tests/db/test_role_member.py`` (T3, DOM-AC25) and the
    future T5 (``tests/services/test_permissions.py``)/T7
    (``tests/services/test_roles.py``) tasks (plan.md), which is why
    it lives here rather than under ``tests/db/`` alone.
    """
    monkeypatch.setattr(
        permission_codes, "_active_registry", _TestPermissionCode
    )
    definitions = dict(permission_codes.PERMISSION_DEFINITIONS)
    definitions.update(
        {
            code: PermissionDefinition(scope="project", module="project")
            for code in (
                "report.read",
                "evidence.read",
                "evidence.create",
                "evidence.update",
                "evidence.delete",
            )
        }
    )
    definitions["report.approve"] = PermissionDefinition(
        scope="project", module="inspection"
    )
    definitions["inspection.use"] = PermissionDefinition(
        scope="module", module="inspection"
    )
    monkeypatch.setattr(
        permission_codes, "PERMISSION_DEFINITIONS", definitions
    )
    return _TestPermissionCode


@pytest.fixture
def extra_company_role(monkeypatch: pytest.MonkeyPatch) -> str:
    """Register a temporary company role for one test (DOM-AC73).

    Proves a new role needs only a registry entry: no migration and no
    table change. The registry is swapped for an extended copy and
    restored afterwards, so the production tuple never changes.
    """
    from app import company_roles

    value = "pcm"
    monkeypatch.setattr(
        company_roles,
        "_registry",
        (
            *company_roles._registry,
            company_roles.CompanyRoleDefinition(
                value, "專案管理顧問", company_roles.SPOT_CHECK
            ),
        ),
    )
    return value
