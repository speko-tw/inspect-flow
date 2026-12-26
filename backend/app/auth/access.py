"""Route access-level declarations (AUT-R18~AUT-R23, AUT-R33).

AUT-R18 requires every ``/api/v1`` business route to declare exactly
one access level -- 公開 (public), 需登入 (login required), 需 Admin
(admin required), 需管理權 (people / all-projects / template
management), 需專案固定角色 (project permission) or 本人或 Admin
(self or admin) -- and an automated test to fail for any route that
does not. This module provides:

- One FastAPI dependency (or dependency *factory* when it needs a
  parameter) per access level. Each dependency
  callable carries a :class:`RouteAccessDeclaration` on a
  ``__route_access__`` attribute, so :func:`iter_route_access` can
  read a route's declared level back off its resolved dependency
  tree without any separate registry to keep in sync.
- :func:`iter_route_access`/:func:`check_route_access_declarations`:
  AUT-AC16's "list every route's declaration, and flag any route
  that does not have exactly one" mechanism.
- :data:`PUBLIC_ROUTES`: the single, centralized list of routes
  allowed to declare 公開 (plan.md's risk section: a new public route
  must touch this constant, making it visible in review).

Every level except 公開 is built on top of ``app.auth.dependencies
.require_login`` (``Depends(require_login)``), never a separate
login check of its own -- plan.md's risk section requires this so
T9's temporary-password gate (AUT-R33), which lives inside
``require_login``, keeps applying no matter which access level a
route declares (AUT-AC43). 公開 routes are the only ones that do not
go through ``require_login`` at all, and instead depend directly on
``bind_request_scope`` so a bare ``FastAPI()`` test app (which does
not get ``create_app()``'s app-level ``Depends(bind_request_scope)``
for free) still marks the request scope correctly.

A route's access level is read only from the *top level* of its
resolved dependency tree, not recursed into further -- verified
empirically that FastAPI does not fold ``require_login`` in as a
top-level entry when it is only reached *through* e.g.
``require_admin``'s own ``Depends(require_login)`` parameter; it
appears nested one level down, inside ``require_admin``'s own
``Dependant.dependencies``. Reading only the top level therefore
finds exactly the one dependency a route declared for itself, never
also the login check hiding underneath it.

That top level is *not* simply ``route.dependant.dependencies`` on
the original ``APIRoute`` -- verified empirically (FastAPI 0.141.1)
that a ``dependencies=[...]`` passed to ``app.include_router(...)``
or to an ``APIRouter(...)`` never gets folded into the original
route's own ``.dependant`` (that one is built once, at ``@router.get
(...)`` decoration time, before any ``include_router`` call exists to
contribute to it). It only lands in the separate ``Dependant``
FastAPI builds for the mounted ``_EffectiveRouteContext`` -- the same
object ``effective_candidates()`` yields and the one actually used to
handle a real request -- accumulated from every level (nested
``include_router`` calls' and ``APIRouter(...)``'s ``dependencies=``,
plus the route's own) via ``_RouterIncludeContext.combine()``. So
:func:`_route_declaration` reads that context's ``.dependant`` when
one exists, falling back to the route's own only for a route mounted
directly on ``app`` with no ``effective_candidates()`` wrapper. The
app-level ``Depends(bind_request_scope)`` (``create_app()``'s own
``FastAPI(dependencies=[...])``) rides along in that same merged list
too, but carries no ``__route_access__`` marker, so it never counts
as a declaration.
"""

import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from enum import Enum, auto
from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.dependencies import bind_request_scope, get_db, require_login
from app.models import User
from app.permission_codes import is_permission_code_registered
from app.services.permissions import (
    EffectiveAccess,
    calculate_effective_access,
)


class AccessLevel(Enum):
    """AUT-R18 路由可宣告的存取層級。"""

    PUBLIC = auto()
    LOGIN_REQUIRED = auto()
    ADMIN_REQUIRED = auto()
    PEOPLE_MANAGEMENT_REQUIRED = auto()
    ALL_PROJECTS_MANAGEMENT_REQUIRED = auto()
    TEMPLATE_MANAGEMENT_REQUIRED = auto()
    PROJECT_PERMISSION = auto()
    SELF_OR_ADMIN = auto()
    ADMIN_OR_ANY_PROJECT_PERMISSION = auto()
    PROJECT_PERMISSION_OR_ALL_PROJECTS_MANAGEMENT = auto()
    ANY_PROJECT_MEMBER_OR_TEMPLATE_MANAGEMENT = auto()
    ALL_PROJECTS_MANAGEMENT_OR_ANY_PROJECT_PERMISSION = auto()
    PROJECT_PERMISSION_AND_TEMPLATE_MANAGEMENT = auto()


@dataclass(frozen=True)
class RouteAccessDeclaration:
    """一條路由的存取層級，以及該層級所需的
    權限代碼或識別資料。
    """

    level: AccessLevel
    permission_code: str | None = None
    param_name: str | None = None


def _mark(
    func: Callable[..., Any], declaration: RouteAccessDeclaration
) -> Callable[..., Any]:
    """Attach ``declaration`` to ``func`` as ``__route_access__`` and
    return ``func`` unchanged, so this can wrap a ``def``/``async
    def`` statement's result in one line.
    """
    # Functions accept arbitrary attributes at runtime; pyright
    # cannot see this one on the ``Callable`` type.
    func.__route_access__ = declaration  # type: ignore[attr-defined]
    return func


def _declaration_of(
    call: Callable[..., Any] | None,
) -> RouteAccessDeclaration | None:
    if call is None:
        return None
    declaration = getattr(call, "__route_access__", None)
    if isinstance(declaration, RouteAccessDeclaration):
        return declaration
    return None


def _parse_uuid(raw: object) -> uuid.UUID | None:
    """Parse a path-parameter value as a UUID, or ``None`` if it is
    missing or invalid. This helper does not choose an HTTP response;
    callers map parse failures to their route's error contract.
    """
    if not isinstance(raw, str):
        return None
    try:
        return uuid.UUID(raw)
    except ValueError:
        return None


def permission_gaps(
    access: EffectiveAccess,
    *,
    project_codes: tuple[str, ...] = (),
) -> list[str]:
    """回傳目前固定角色缺少的專案權限代碼；Admin 不缺。"""
    if access.is_admin:
        return []
    return [
        code
        for code in project_codes
        if code not in access.project_permissions
    ]


# -- 公開 (AUT-R18) -----------------------------------------------


def _public_marker(
    _scope: None = Depends(bind_request_scope),  # noqa
) -> None:
    """Declares 公開: depends directly on ``bind_request_scope``
    (not ``require_login``) so a bare ``FastAPI()`` test app -- which
    does not get ``create_app()``'s app-level dependency for free --
    still marks the request scope correctly for a public route.
    FastAPI caches a dependency's result per request by callable
    identity, so on the real application this resolves to the same
    cached run ``create_app()``'s app-level dependency already
    performed, never a second one.
    """
    return None


_mark(_public_marker, RouteAccessDeclaration(level=AccessLevel.PUBLIC))

# Use as ``dependencies=[PUBLIC]`` on a route decorator/router to
# declare the 公開 access level.
PUBLIC: Any = Depends(_public_marker, scope="function")

# AUT-R18/plan.md's risk section: the single, centralized list of
# routes allowed to declare 公開. A new public route must be added
# here too, or AUT-AC16 fails and the addition is visible in review.
PUBLIC_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("GET", "/api/v1/health"),
        ("GET", "/api/v1/version"),
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/logout"),
        # AUT-R57～R61：只憑郵件 token 完成的公開入口。
        ("POST", "/api/v1/auth/password-reset-requests"),
        ("POST", "/api/v1/auth/password-resets"),
        ("POST", "/api/v1/auth/email-verifications"),
        ("POST", "/api/v1/auth/invitation-acceptances"),
        ("GET", "/api/v1/setup/status"),
        ("POST", "/api/v1/setup/admin-password"),
        # SUP-R36：登入前就要用的使用單位部署資訊（API-R16）。
        ("POST", "/api/v1/support/reports"),
        ("GET", "/api/v1/deployment/profile"),
        ("GET", "/api/v1/deployment/logo/{variant}"),
    }
)


# -- 需登入 (AUT-R18) -----------------------------------------------


def require_login_access(
    user: User = Depends(require_login, scope="function"),  # noqa
) -> User:
    """Declares 需登入: a thin, identifiable wrapper around
    ``require_login`` (AUT-R14/AUT-R33) -- it re-checks nothing on
    its own, only forwards the logged-in ``User``.
    """
    return user


_mark(
    require_login_access,
    RouteAccessDeclaration(level=AccessLevel.LOGIN_REQUIRED),
)


# -- 需 Admin (AUT-R20) ---------------------------------------------


def require_admin(
    user: User = Depends(require_login, scope="function"),  # noqa
) -> User:
    """Declares 需 Admin: only ``user.is_admin`` passes, otherwise
    403 ``permission.denied`` (AUT-R20). Layered on ``require_login``
    so AUT-R33's temporary-password gate still applies (AUT-AC43).
    """
    if not user.is_admin:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


_mark(require_admin, RouteAccessDeclaration(level=AccessLevel.ADMIN_REQUIRED))


def require_people_management(
    user: User = Depends(require_login, scope="function"),  # noqa
) -> User:
    """依 AUT-R20 放行 Admin 或具 P2 人員管理權者。"""
    if not user.is_admin and not user.can_manage_people:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


_mark(
    require_people_management,
    RouteAccessDeclaration(level=AccessLevel.PEOPLE_MANAGEMENT_REQUIRED),
)


def require_all_projects_management(
    user: User = Depends(require_login, scope="function"),  # noqa
) -> User:
    """放行 Admin 或跨專案管理權者；管理權不含專案內容（DOM-R60）。"""
    if not user.is_admin and not user.can_manage_all_projects:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


_mark(
    require_all_projects_management,
    RouteAccessDeclaration(level=AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED),
)


def require_template_management(
    user: User = Depends(require_login, scope="function"),  # noqa
) -> User:
    """放行 Admin 或範本管理權者（TPL-R09）。"""
    if not user.is_admin and not user.can_manage_templates:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


_mark(
    require_template_management,
    RouteAccessDeclaration(level=AccessLevel.TEMPLATE_MANAGEMENT_REQUIRED),
)


def require_any_project_member_or_template_management(
    user: User = Depends(require_login, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> User:
    """範本讀取（TPL-R09）：任一專案的成員，或範本管理權者、Admin。

    只有人員／跨專案管理權而沒有專案身分者不能讀範本庫。
    """
    access = calculate_effective_access(db, user_id=user.id)
    if not (access.has_template_management or access.is_member_of_any_project):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


_mark(
    require_any_project_member_or_template_management,
    RouteAccessDeclaration(
        level=AccessLevel.ANY_PROJECT_MEMBER_OR_TEMPLATE_MANAGEMENT
    ),
)


def require_all_projects_management_or_any_project_permission(
    permission_code: str,
) -> Callable[..., User]:
    """跨專案管理台入口：Admin、跨專案管理權者，或在任一專案的固定
    角色持有 ``permission_code`` 者。具體專案範圍由 Service 再收斂
    （ADM-R06），管理權不帶出專案內容。
    """
    if not is_permission_code_registered(permission_code):
        raise ValueError(f"unregistered permission code: {permission_code}")

    def _check(
        user: User = Depends(require_login, scope="function"),  # noqa
        db: Session = Depends(get_db, scope="function"),  # noqa
    ) -> User:
        access = calculate_effective_access(db, user_id=user.id)
        if access.has_all_projects_management or any(
            permission_code in codes
            for codes in access.project_permissions_by_project.values()
        ):
            return user
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)

    level = AccessLevel.ALL_PROJECTS_MANAGEMENT_OR_ANY_PROJECT_PERMISSION
    return _mark(
        _check,
        RouteAccessDeclaration(
            level=level,
            permission_code=permission_code,
        ),
    )


def require_admin_or_any_project_permission(
    permission_code: str,
) -> Callable[..., User]:
    """Allow Admin or a user holding a permission in any project.

    給「跨專案入口」用（例如現場 Task 清單
    GET /field/inspection-tasks）：不指定專案，只要在任一專案的固定
    角色持有該代碼即放行；具體專案內的動作仍由各專案端點另行檢查。
    """
    if not is_permission_code_registered(permission_code):
        raise ValueError(f"unregistered permission code: {permission_code}")

    def _check(
        user: User = Depends(require_login, scope="function"),  # noqa
        db: Session = Depends(get_db, scope="function"),  # noqa
    ) -> User:
        if user.is_admin:
            return user
        access = calculate_effective_access(db, user_id=user.id)
        if not any(
            permission_code in codes
            for codes in access.project_permissions_by_project.values()
        ):
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.ADMIN_OR_ANY_PROJECT_PERMISSION,
            permission_code=permission_code,
        ),
    )


# -- 需專案權限 (AUT-R19) --------------------------------------------


def require_project_permission(
    code: str,
    *,
    param_name: str = "project_id",
    uuid_path_params: tuple[str, ...] = (),
) -> Callable[..., User]:
    """宣告 AUT-R19 專案權限檢查，
    從 ``param_name`` 取得專案識別碼。

    Admin 通過 UUID 格式檢查後放行；非 Admin 必須在該專案的唯一固定
    角色持有 ``code``（逐層包含，DOM-R19）。管理權不構成專案內容權限。
    每次請求依 DOM-R69 重新計算，不跨請求快取；
    未登記代碼在宣告時立即拒絕。
    """
    if not is_permission_code_registered(code):
        raise ValueError(
            f"require_project_permission: {code!r} is not a "
            "registered permission code (DOM-R35)"
        )

    def _check(
        request: Request,
        user: User = Depends(require_login, scope="function"),  # noqa
        db: Session = Depends(get_db, scope="function"),  # noqa
    ) -> User:
        # 宣告為 UUID 的其他路徑參數也在授權前先驗格式，格式錯誤
        # 一律 422（含 Admin），避免先回 403／404 洩漏資源是否存在，
        # 也讓畸形 id 的回應一致（#472）。
        for name in uuid_path_params:
            raw_value = request.path_params.get(name)
            if raw_value is not None and _parse_uuid(raw_value) is None:
                raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        project_id = _parse_uuid(request.path_params.get(param_name))
        if project_id is None:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        access = calculate_effective_access(
            db, user_id=user.id, project_id=project_id
        )
        if permission_gaps(access, project_codes=(code,)):
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.PROJECT_PERMISSION,
            permission_code=code,
            param_name=param_name,
        ),
    )


BUILTIN_ADMIN_MESSAGE = (
    "請用你本人的帳號操作；需要系統管理員權限請建立具名管理員帳號"
)


def require_named_project_permission(
    code: str,
    *,
    param_name: str = "project_id",
) -> Callable[..., User]:
    """專案權限檢查再加「必須是具名帳號」（負責人裁定 8）。

    內建 admin（系統帳號，沒有具名人員）不得核發或作廢報告：它即使是
    Admin 也回 403 ``report.builtin_admin_not_allowed`` 與白話訊息，
    請改用具名 Admin 或該專案經理操作。其餘規則同
    :func:`require_project_permission`。
    """
    inner = require_project_permission(code, param_name=param_name)

    def _check(
        user: User = Depends(inner, scope="function"),  # noqa
    ) -> User:
        if user.is_system:
            raise APIError(
                ErrorCode.REPORT_BUILTIN_ADMIN_NOT_ALLOWED,
                403,
                details=[BUILTIN_ADMIN_MESSAGE],
            )
        return user

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.PROJECT_PERMISSION,
            permission_code=code,
            param_name=param_name,
        ),
    )


def require_project_permission_and_template_management(
    code: str,
    *,
    param_name: str = "project_id",
) -> Callable[..., User]:
    """兩個條件都要成立：該專案的固定角色持有 ``code``，且持有範本
    管理權（Admin 兩者皆放行）。

    用於把專案內容存回範本庫：範本管理權本身不讀專案內容（DOM-R60），
    所以非成員的範本管理者不能複製任何專案的查核項目。
    """
    inner = require_project_permission(code, param_name=param_name)

    def _check(
        user: User = Depends(inner, scope="function"),  # noqa
    ) -> User:
        if not user.is_admin and not user.can_manage_templates:
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.PROJECT_PERMISSION_AND_TEMPLATE_MANAGEMENT,
            permission_code=code,
            param_name=param_name,
        ),
    )


def require_project_permission_or_all_projects_management(
    code: str,
    *,
    param_name: str = "project_id",
) -> Callable[..., User]:
    """兩條路徑任一成立即放行：專案固定角色持有 ``code``，或 Admin／
    跨專案管理權（例如結案、封存與恢復專案：專案經理、跨專案管理或
    Admin 皆可，DOM-R94）。

    兩條路徑互不帶出內容權限：跨專案管理權只放行這個動作本身，不使
    持有者成為成員（DOM-R60）。
    """
    if not is_permission_code_registered(code):
        raise ValueError(
            f"require_project_permission_or_all_projects_management: "
            f"{code!r} is not a registered permission code (DOM-R35)"
        )

    def _check(
        request: Request,
        user: User = Depends(require_login, scope="function"),  # noqa
        db: Session = Depends(get_db, scope="function"),  # noqa
    ) -> User:
        project_id = _parse_uuid(request.path_params.get(param_name))
        if project_id is None:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        access = calculate_effective_access(
            db, user_id=user.id, project_id=project_id
        )
        if access.has_all_projects_management or not permission_gaps(
            access, project_codes=(code,)
        ):
            return user
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.PROJECT_PERMISSION_OR_ALL_PROJECTS_MANAGEMENT,
            permission_code=code,
            param_name=param_name,
        ),
    )


# -- 本人或 Admin (AUT-R21) ------------------------------------------


def require_self_or_admin(
    *, param_name: str = "user_id"
) -> Callable[..., User]:
    """Build a dependency declaring 本人或 Admin, read from the path
    parameter named ``param_name`` (default ``user_id``): the target
    path parameter is parsed as a UUID *first*, before any Admin
    check -- missing or not a valid UUID fails closed with 403
    ``permission.denied`` regardless of ``user.is_admin``, so Admin
    can never bypass a malformed request to reach the identity check
    (AUT-R21). Once parsed, it passes when the logged-in user's own
    id equals the target id, or when ``user.is_admin``; otherwise 403
    ``permission.denied``.
    """

    def _check(
        request: Request,
        user: User = Depends(require_login, scope="function"),  # noqa
    ) -> User:
        target_id = _parse_uuid(request.path_params.get(param_name))
        if target_id is None:
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        if user.is_admin:
            return user
        if target_id != user.id:
            raise APIError(ErrorCode.PERMISSION_DENIED, 403)
        return user

    return _mark(
        _check,
        RouteAccessDeclaration(
            level=AccessLevel.SELF_OR_ADMIN, param_name=param_name
        ),
    )


# -- Listing and checking declarations (AUT-AC16) -------------------


def _iter_business_routes(
    app: FastAPI,
) -> Iterator[tuple[APIRoute, str, list[Any]]]:
    """Yield every business ``APIRoute`` mounted on ``app`` together
    with its effective, fully-prefixed path and its *effective*
    top-level dependencies -- the ones that actually run for a real
    request, after any ``include_router(...)``/``APIRouter(...)``
    level ``dependencies=[...]`` have been folded in (see this
    module's docstring: those never reach the original route's own
    ``.dependant``).

    Deliberately the same duck-typed ``effective_candidates()``
    traversal ``tests/contract/test_route_conventions.py``'s helper
    of the same name uses for API-AC01 (see that module's docstring
    for why: an included router's routes are grouped behind an
    internal node on ``app.routes`` rather than flattened onto it).
    Kept as a separate copy here rather than imported from the tests
    package -- production code must not import from ``tests/``.
    """
    for route in app.routes:
        if isinstance(route, APIRoute):
            yield route, route.path, route.dependant.dependencies
            continue
        effective_candidates = getattr(route, "effective_candidates", None)
        if not callable(effective_candidates):
            continue
        candidates: Any = effective_candidates()
        for context in candidates:
            original_route = getattr(context, "original_route", None)
            path = getattr(context, "path", None)
            if isinstance(original_route, APIRoute) and isinstance(path, str):
                effective_dependant = (
                    getattr(context, "dependant", None)
                    or original_route.dependant
                )
                yield (
                    original_route,
                    path,
                    effective_dependant.dependencies,
                )


@dataclass(frozen=True)
class RouteAccessInfo:
    """One (method, path) business route together with whichever
    single :class:`RouteAccessDeclaration` its top-level dependency
    tree carries -- ``None`` when zero or more than one were found
    (AUT-R18: both count as "not declared").
    """

    method: str
    path: str
    declaration: RouteAccessDeclaration | None


def _route_declaration(
    dependencies: list[Any],
) -> RouteAccessDeclaration | None:
    """Find the single access-level declaration among a route's
    effective top-level ``dependencies`` (see this module's and
    :func:`_iter_business_routes`'s docstrings for why that list is
    not simply the original route's own ``.dependant.dependencies``)
    -- ``None`` when zero or more than one were found, both of which
    AUT-R18 counts as "not declared".
    """
    found = [
        declaration
        for dependant in dependencies
        if (declaration := _declaration_of(dependant.call)) is not None
    ]
    if len(found) == 1:
        return found[0]
    return None


def iter_route_access(app: FastAPI) -> Iterator[RouteAccessInfo]:
    """Yield a :class:`RouteAccessInfo` for every (method, path) pair
    across every business route mounted on ``app`` (AUT-AC16's
    "程式介面：列出所有路由宣告的方式").
    """
    for route, path, dependencies in _iter_business_routes(app):
        declaration = _route_declaration(dependencies)
        for method in sorted(route.methods or set()):
            yield RouteAccessInfo(
                method=method, path=path, declaration=declaration
            )


def undeclared_routes(app: FastAPI) -> list[str]:
    """``"METHOD path"`` for every business route on ``app`` that
    does not carry exactly one access-level declaration (AUT-AC16).
    Empty means every route is properly declared.
    """
    return [
        f"{info.method} {info.path}"
        for info in iter_route_access(app)
        if info.declaration is None
    ]


def declared_public_routes(app: FastAPI) -> frozenset[tuple[str, str]]:
    """The (method, path) pairs on ``app`` whose declaration is 公開
    -- compared against :data:`PUBLIC_ROUTES` by AUT-AC16.
    """
    return frozenset(
        (info.method, info.path)
        for info in iter_route_access(app)
        if info.declaration is not None
        and info.declaration.level is AccessLevel.PUBLIC
    )
