"""Contract tests for AUT-R18's route access-level declarations
(AUT-AC16) and AUT-R23's shared error-code registry (AUT-AC22).
"""

import pytest
from fastapi import APIRouter, Depends, FastAPI

from app.api.errors import (
    ErrorCode,
    build_error_code_descriptions,
    register_error_handlers,
)
from app.auth.access import (
    PUBLIC,
    PUBLIC_ROUTES,
    AccessLevel,
    declared_public_routes,
    iter_route_access,
    require_admin,
    require_project_permission,
    undeclared_routes,
)
from app.main import create_app
from tests.contract.test_error_envelope import DOT_NAMESPACE_RE
from tests.permission_conversion_fixtures import (
    RETIRED_SHEET_PERMISSION_CODES,
    SHEET_ACTION_MINIMUM_ROLES,
)


def test_aut_ac16_every_business_route_has_exactly_one_declaration() -> None:
    """AUT-AC16: every business route mounted on the real
    application (the same scope API-AC01 walks) carries exactly one
    access-level declaration.
    """
    app = create_app()

    assert undeclared_routes(app) == []


def test_aut_ac16_public_routes_match_the_registered_allowlist() -> None:
    """AUT-AC16: the routes declared 公開 on the real application are
    exactly the registered public health, version, login, logout,
    first-setup, deployment profile/logo and mail-link routes
    (AUT-R57: password reset request/reset, email verification,
    invitation acceptance).
    """
    app = create_app()

    assert declared_public_routes(app) == PUBLIC_ROUTES
    assert PUBLIC_ROUTES == frozenset(
        {
            ("GET", "/api/v1/health"),
            ("GET", "/api/v1/version"),
            ("POST", "/api/v1/auth/login"),
            ("POST", "/api/v1/auth/logout"),
            ("POST", "/api/v1/auth/password-reset-requests"),
            ("POST", "/api/v1/auth/password-resets"),
            ("POST", "/api/v1/auth/email-verifications"),
            ("POST", "/api/v1/auth/invitation-acceptances"),
            ("GET", "/api/v1/setup/status"),
            ("POST", "/api/v1/setup/admin-password"),
            ("POST", "/api/v1/support/reports"),
            ("GET", "/api/v1/deployment/profile"),
            ("GET", "/api/v1/deployment/logo/{variant}"),
        }
    )


def test_aut_ac16_an_undeclared_route_fails_and_names_its_path() -> None:
    """AUT-AC16: a route mounted with no access-level declaration at
    all fails the check, and the failure names that route's method
    and path.
    """
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/api/v1/test/undeclared-probe")
    def undeclared_probe() -> dict[str, bool]:
        return {"ok": True}

    assert undeclared_routes(app) == ["GET /api/v1/test/undeclared-probe"]


def test_aut_ac16_admin_at_include_level_uncovers_declaration() -> None:
    """AUT-AC16 (reviewer regression): a route that declares 公開 at
    the route level, then gets an Admin check pinned on via
    ``app.include_router(..., dependencies=[...])``, must be treated
    as *not* declared -- two access-level markers now apply to the
    same route, even though the original ``APIRoute``'s own
    ``.dependant`` only ever saw the route-level one (the
    include-level one never reaches it; see
    ``app/auth/access.py``'s module docstring).
    """
    router = APIRouter()

    @router.get("/api/v1/test/public-then-admin-gated", dependencies=[PUBLIC])
    def public_then_admin_gated() -> dict[str, bool]:
        return {"ok": True}

    app = FastAPI()
    app.include_router(
        router, dependencies=[Depends(require_admin, scope="function")]
    )

    assert "GET /api/v1/test/public-then-admin-gated" in undeclared_routes(app)
    assert (
        "GET",
        "/api/v1/test/public-then-admin-gated",
    ) not in declared_public_routes(app)


def test_aut_ac16_include_level_dependency_alone_counts_as_declared() -> None:
    """AUT-AC16 (reviewer regression): a route with no dependency of
    its own, mounted via ``app.include_router(..., dependencies=
    [Depends(require_admin)])``, is recognized as declaring 需
    Admin -- a declaration living entirely at the include level still
    counts.
    """
    router = APIRouter()

    @router.get("/api/v1/test/admin-only-via-include")
    def admin_only_via_include() -> dict[str, bool]:
        return {"ok": True}

    app = FastAPI()
    app.include_router(
        router, dependencies=[Depends(require_admin, scope="function")]
    )

    infos = [
        info
        for info in iter_route_access(app)
        if info.path == "/api/v1/test/admin-only-via-include"
    ]
    assert len(infos) == 1
    assert infos[0].declaration is not None
    assert infos[0].declaration.level is AccessLevel.ADMIN_REQUIRED


def test_issue_275_routes_declare_the_specified_access_levels() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith("/api/v1/projects")
    }
    # #922：保留完整路由盤點，另驗公司讀取與修改／候選的不同門檻。
    company_routes = {
        ("GET", "/api/v1/projects/{project_id}/companies"): "project.read",
        ("PUT", "/api/v1/projects/{project_id}/companies"): "project.update",
        (
            "GET",
            "/api/v1/projects/{project_id}/companies/candidates",
        ): "project.update",
    }
    lifecycle_routes = {
        ("GET", "/api/v1/projects/{project_id}/lifecycle"),
        ("POST", "/api/v1/projects/{project_id}/lifecycle"),
    }
    project_update = ("PATCH", "/api/v1/projects/{project_id}")
    create_project = ("POST", "/api/v1/projects")
    cross_project_list = ("GET", "/api/v1/projects")
    planning_project_get = ("GET", "/api/v1/projects/{project_id}")
    workflow_summary = (
        "GET",
        "/api/v1/projects/{project_id}/workflow-summary",
    )
    report_preview_sources = (
        "GET",
        "/api/v1/projects/{project_id}/report-preview/sources",
    )
    report_source_routes = {
        report_preview_sources,
        ("POST", "/api/v1/projects/{project_id}/reports:expand"),
        ("POST", "/api/v1/projects/{project_id}/reports:batch-create"),
    }
    batch_member_roles = (
        "POST",
        "/api/v1/projects/{project_id}/members:batch-roles",
    )
    member_routes = {
        ("POST", "/api/v1/projects/{project_id}/members"),
        (
            "PUT",
            "/api/v1/projects/{project_id}/members/{user_id}/roles",
        ),
        ("DELETE", "/api/v1/projects/{project_id}/members/{user_id}"),
        ("GET", "/api/v1/projects/{project_id}/member-candidates"),
        ("GET", "/api/v1/projects/{project_id}/assignable-roles"),
        ("POST", "/api/v1/projects/{project_id}/manager-transfer"),
    }
    roster_routes = {
        ("GET", "/api/v1/projects/{project_id}/members"),
        ("GET", "/api/v1/projects/{project_id}/roles"),
    }
    manager_assignment = (
        "POST",
        "/api/v1/projects/{project_id}/manager-assignment",
    )
    manager_candidates = ("GET", "/api/v1/projects/manager-candidates")
    apply_template = (
        "POST",
        "/api/v1/projects/{project_id}/inspection-items:apply-template",
    )
    save_template = ("POST", "/api/v1/projects/{project_id}/templates")
    list_inspection_items = (
        "GET",
        "/api/v1/projects/{project_id}/inspection-items",
    )
    report_routes = {
        ("POST", "/api/v1/projects/{project_id}/reports:generate"),
        ("GET", "/api/v1/projects/{project_id}/reports"),
        ("POST", "/api/v1/projects/{project_id}/reports"),
        ("GET", "/api/v1/projects/{project_id}/reports/{report_id}"),
        (
            "POST",
            "/api/v1/projects/{project_id}/reports/{report_id}:discard",
        ),
        (
            "POST",
            "/api/v1/projects/{project_id}/reports/"
            "{report_id}/document-number:default",
        ),
        (
            "GET",
            "/api/v1/projects/{project_id}/reports/"
            "{report_id}/document-number:check",
        ),
        (
            "PUT",
            "/api/v1/projects/{project_id}/reports/{report_id}/selections",
        ),
        (
            "PATCH",
            "/api/v1/projects/{project_id}/reports/{report_id}/form",
        ),
        (
            "PATCH",
            "/api/v1/projects/{project_id}/reports/"
            "{report_id}/document-number",
        ),
        (
            "POST",
            "/api/v1/projects/{project_id}/reports/{report_id}:generate",
        ),
        (
            "GET",
            "/api/v1/projects/{project_id}/reports/{report_id}/preview.docx",
        ),
        (
            "GET",
            "/api/v1/projects/{project_id}/reports/{report_id}/preview.pdf",
        ),
    }
    sheet_open_routes = {
        (
            "GET",
            "/api/v1/projects/{project_id}/inspection-batches",
        ): "inspection_task.read",
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-batches",
        ): "inspection_task.manage",
        (
            "PATCH",
            "/api/v1/projects/{project_id}/inspection-batches/{batch_id}",
        ): "inspection_task.manage",
        (
            "DELETE",
            "/api/v1/projects/{project_id}/inspection-batches/{batch_id}",
        ): "inspection_task.manage",
        (
            "GET",
            "/api/v1/projects/{project_id}/inspection-systems",
        ): "project_inspection_item.read",
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-tasks:check-duplicates",
        ): "inspection_task.create",
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-tasks:dispatch-batch",
        ): "inspection_task.dispatch",
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-tasks:undo-batch",
        ): "inspection_task.delete",
    }
    for route, permission in sheet_open_routes.items():
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == permission
    planning_routes = {
        ("GET", "/api/v1/projects/{project_id}/templates"),
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}:preview-change",
        ),
        ("POST", "/api/v1/projects/{project_id}/zones:batch-create"),
        ("GET", "/api/v1/projects/{project_id}/inspection-batches"),
        ("POST", "/api/v1/projects/{project_id}/inspection-batches"),
        (
            "PATCH",
            "/api/v1/projects/{project_id}/inspection-batches/{batch_id}",
        ),
        (
            "DELETE",
            "/api/v1/projects/{project_id}/inspection-batches/{batch_id}",
        ),
        ("POST", "/api/v1/projects/{project_id}/inspection-items"),
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        ),
        ("GET", "/api/v1/projects/{project_id}/zones"),
        ("POST", "/api/v1/projects/{project_id}/zones"),
        ("PATCH", "/api/v1/projects/{project_id}/zones/{zone_id}"),
        ("DELETE", "/api/v1/projects/{project_id}/zones/{zone_id}"),
        ("GET", "/api/v1/projects/{project_id}/inspection-tasks"),
        (
            "GET",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}/tasks",
        ),
        (
            "GET",
            "/api/v1/projects/{project_id}/inspection-task-assignees",
        ),
        (
            "PATCH",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}",
        ),
        (
            "DELETE",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}",
        ),
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}:deactivate",
        ),
        (
            "POST",
            "/api/v1/projects/{project_id}/inspection-items/"
            "{project_inspection_item_id}:activate",
        ),
    }

    issuance_prefix = "/api/v1/projects/{project_id}/reports/{report_id}"
    issuance_routes = {
        ("POST", issuance_prefix + ":issue"): "report.issue",
        ("POST", issuance_prefix + ":revise"): "report.issue",
        ("GET", issuance_prefix + "/history"): "report.read_history",
        ("GET", issuance_prefix + "/issued.{extension}"): "report.read",
        ("POST", issuance_prefix + "/events"): "report.issue",
        ("POST", issuance_prefix + "/events/{event_id}:void"): "report.issue",
        ("GET", issuance_prefix + "/events"): "report.read_history",
        (
            "GET",
            "/api/v1/projects/{project_id}/report-defaults",
        ): "report.generate",
        (
            "PATCH",
            "/api/v1/projects/{project_id}/report-defaults",
        ): "report.issue",
    }
    assert (
        set(routes)
        == member_routes
        | set(company_routes)
        | lifecycle_routes
        | roster_routes
        | report_routes
        | set(issuance_routes)
        | {
            manager_assignment,
            manager_candidates,
            project_update,
            create_project,
            cross_project_list,
            planning_project_get,
            workflow_summary,
            report_preview_sources,
            batch_member_roles,
            apply_template,
            save_template,
            list_inspection_items,
            ("POST", "/api/v1/projects/{project_id}/template-suggestions"),
            # T14：清單統計與進貨數量（進貨數量由處理函式限定經理與查閱）。
            ("GET", "/api/v1/projects/{project_id}/inspection-task-stats"),
            ("GET", "/api/v1/projects/{project_id}/intake-quantities"),
        }
        | planning_routes
        | set(sheet_open_routes)
        | report_source_routes
    )
    for route, code in company_routes.items():
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == code
    for route in lifecycle_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is (
            AccessLevel.PROJECT_PERMISSION_OR_ALL_PROJECTS_MANAGEMENT
        )
        assert declaration.permission_code == "project_member.manage"
    # B4／RPT-R24：產製與編輯限工程師以上；草稿與歷史讀取限查核人員
    # 以上。
    report_read_routes = {
        ("GET", "/api/v1/projects/{project_id}/reports"),
        ("GET", "/api/v1/projects/{project_id}/reports/{report_id}"),
        (
            "GET",
            "/api/v1/projects/{project_id}/reports/{report_id}/preview.docx",
        ),
        (
            "GET",
            "/api/v1/projects/{project_id}/reports/{report_id}/preview.pdf",
        ),
    }
    for route in report_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == (
            "report.read"
            if route
            in {
                ("GET", "/api/v1/projects/{project_id}/reports"),
                ("GET", "/api/v1/projects/{project_id}/reports/{report_id}"),
            }
            else "report.read_history"
            if route in report_read_routes
            else "report.generate"
        )
    # RPT-R24：新公開端點逐一對照最低權限；仍保留完整路由集合相等。
    for route, permission in issuance_routes.items():
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == permission
    declaration = routes[project_update]
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == "project.update"
    declaration = routes[create_project]
    assert declaration is not None
    # DOM-R65：開專案限 Admin 或跨專案管理權。
    assert declaration.level is AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED
    declaration = routes[manager_assignment]
    assert declaration is not None
    assert declaration.level is AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED
    for route in roster_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == "project.read"
    declaration = routes[cross_project_list]
    assert declaration is not None
    assert declaration.level is AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED
    declaration = routes[planning_project_get]
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == "project.read"
    declaration = routes[workflow_summary]
    assert declaration is not None
    assert declaration.level is AccessLevel.LOGIN_REQUIRED
    for route in report_source_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == "report.generate"
    # ADM-R13 adds batch role replacement under the same project access
    # requirement as individual member role changes.
    declaration = routes[batch_member_roles]
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == "project_member.manage"
    for route in member_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.PROJECT_PERMISSION
        assert declaration.permission_code == "project_member.manage"
    declaration = routes[apply_template]
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == "template.apply"
    declaration = routes[save_template]
    assert declaration is not None
    # 存為範本：專案成員（讀得到查核項目）且持有範本管理權。
    assert (
        declaration.level
        is AccessLevel.PROJECT_PERMISSION_AND_TEMPLATE_MANAGEMENT
    )
    assert declaration.permission_code == "project_inspection_item.read"
    declaration = routes[list_inspection_items]
    assert declaration is not None
    assert declaration.level is AccessLevel.LOGIN_REQUIRED
    for route in planning_routes:
        declaration = routes[route]
        assert declaration is not None
        if route[1].endswith("/inspection-tasks:create-batch"):
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "inspection_task.create"
        elif route[0] in {"POST", "PATCH", "DELETE"} and "/zones" in route[1]:
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "project_zone.manage"
        elif route == ("GET", "/api/v1/projects/{project_id}/templates"):
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "template.apply"
        elif "/inspection-batches" in route[1]:
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == (
                "inspection_task.read"
                if route[0] == "GET"
                else "inspection_task.manage"
            )
        elif route == ("GET", "/api/v1/projects/{project_id}/zones"):
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "project_zone.read"
        elif route in {
            ("GET", "/api/v1/projects/{project_id}/inspection-tasks"),
            ("GET", "/api/v1/projects/{project_id}/inspection-task-stats"),
        }:
            # T14：清單與統計在路由層就擋掉沒有讀取權限的人。
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "inspection_task.read"
        elif route[0] == "GET" and "/inspection-items/" in route[1]:
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert (
                declaration.permission_code == "project_inspection_item.read"
            )
        elif route[0] in {"POST", "PATCH", "DELETE"} and (
            "/inspection-items/" in route[1]
            or route[1].endswith("/inspection-items")
        ):
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert (
                declaration.permission_code == "project_inspection_item.edit"
            )
        elif route == (
            "POST",
            "/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        ):
            assert declaration.level is AccessLevel.PROJECT_PERMISSION
            assert declaration.permission_code == "inspection_task.create"
        else:
            assert declaration.level is AccessLevel.LOGIN_REQUIRED


def test_issue_361_task_routes_declare_login_access() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if "/inspection-tasks/" in info.path
    }
    assert routes
    for declaration in routes.values():
        assert declaration is not None
        assert declaration.level is AccessLevel.LOGIN_REQUIRED


def test_task_routes_only_expose_declared_results_and_no_manual_reopen() -> (
    None
):
    app = create_app()
    routes = {
        (info.method, info.path)
        for info in iter_route_access(app)
        if "inspection-task" in info.path
    }
    assert routes
    # CMV T5 另開完成後更正；仍禁止手動重開與未宣告端點。
    prefix = "/api/v1/inspection-tasks/{task_id}/photos"
    allowed_photos = {
        ("POST", prefix),
        ("GET", prefix),
        ("GET", prefix + "/{photo_id}"),
        ("GET", prefix + "/{photo_id}/image"),
        ("PATCH", prefix + "/{photo_id}"),
        ("DELETE", prefix + "/{photo_id}"),
        ("PUT", prefix + "/{photo_id}/office-version"),
        ("PUT", prefix + "/{photo_id}/caption"),
        ("PUT", prefix + "/{photo_id}/field-version"),
        ("GET", "/api/v1/field/inspection-tasks/{task_id}/photos"),
    }
    assert ("POST", prefix) in routes
    assert (
        "POST",
        "/api/v1/projects/{project_id}/inspection-tasks:create-batch",
    ) in routes
    # CMV T5/T6 新增更正與改善端點；仍無手動重開入口。
    result_prefix = "/api/v1/inspection-tasks/{task_id}"
    allowed_results = {
        ("GET", "/api/v1/field/inspection-tasks/{task_id}/results"),
        ("GET", result_prefix + "/results"),
        ("PUT", result_prefix + "/results/{point_id}"),
        ("POST", result_prefix + "/results:bulk-na"),
        ("PATCH", result_prefix + "/results/{point_id}"),
        ("GET", result_prefix + "/corrections"),
        ("GET", result_prefix + "/voided-results"),
        ("GET", result_prefix + "/deficiencies"),
        (
            "POST",
            result_prefix + "/results/{point_id}/deficiencies",
        ),
        (
            "POST",
            result_prefix + "/deficiencies/{deficiency_id}/follow-ups",
        ),
        (
            "POST",
            result_prefix + "/deficiencies/{deficiency_id}/follow-up-photos",
        ),
    }
    assert allowed_results <= routes
    assert not any(
        ("results" in path and (method, path) not in allowed_results)
        or ":reopen" in path
        or "reopen" in path
        or ("/photos" in path and (method, path) not in allowed_photos)
        for method, path in routes
    )


def test_field_evidence_upload_declares_login_access() -> None:
    """FEV-AC13: register the T2 upload route access contract once."""
    app = create_app()
    route = next(
        info
        for info in iter_route_access(app)
        if info.method == "POST"
        and info.path == "/api/v1/inspection-tasks/{task_id}/photos"
    )
    assert route.declaration is not None
    assert route.declaration.level is AccessLevel.LOGIN_REQUIRED


def test_system_role_assignment_routes_are_removed() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith("/api/v1/system-role-assignments/")
    }
    assert routes == {}


def test_audit_query_route_requires_admin() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith("/api/v1/audit-logs")
    }
    expected_routes = {
        ("GET", "/api/v1/audit-logs"),
        ("GET", "/api/v1/audit-logs/operators"),
    }
    assert set(routes) == expected_routes
    for route in expected_routes:
        declaration = routes[route]
        assert declaration is not None
        assert declaration.level is AccessLevel.ADMIN_REQUIRED


def test_admin_only_user_routes_declare_admin_required() -> None:
    """人員管理權不含重設密碼、變更管理員與停用前檢查（intents 07）；
    重新啟用開放給人員管理者（負責人裁定 9），具管理權者由路由內判斷。
    """
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
    }
    for key in (
        ("POST", "/api/v1/users/{user_id}/temporary-password"),
        ("PUT", "/api/v1/users/{user_id}/admin"),
        ("GET", "/api/v1/users/{user_id}/deactivation-check"),
    ):
        declaration = routes[key]
        assert declaration is not None, key
        assert declaration.level is AccessLevel.ADMIN_REQUIRED, key
    expected_levels = {
        ("GET", "/api/v1/users/{user_id}/reactivation-preview"): (
            AccessLevel.PEOPLE_MANAGEMENT_REQUIRED
        ),
        ("POST", "/api/v1/users/{user_id}:reactivate"): (
            AccessLevel.PEOPLE_MANAGEMENT_REQUIRED
        ),
        ("GET", "/api/v1/admin/projects/unmanaged"): (
            AccessLevel.ALL_PROJECTS_MANAGEMENT_REQUIRED
        ),
    }
    for key, level in expected_levels.items():
        declaration = routes[key]
        assert declaration is not None, key
        assert declaration.level is level, key


def test_template_library_routes_declare_read_and_write_access() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith(
            (
                "/api/v1/template-categories",
                "/api/v1/template-systems",
                "/api/v1/templates",
            )
        )
    }
    assert len(routes) == 15
    for (method, _path), declaration in routes.items():
        assert declaration is not None
        if method == "GET":
            assert (
                declaration.level
                is AccessLevel.ANY_PROJECT_MEMBER_OR_TEMPLATE_MANAGEMENT
            )
        else:
            assert (
                declaration.level is AccessLevel.TEMPLATE_MANAGEMENT_REQUIRED
            )


def test_aut_ac22_error_code_registry_has_the_three_access_codes() -> None:
    """AUT-AC22: ``auth.not_authenticated``,
    ``auth.invalid_credentials`` and ``permission.denied`` are all
    registered in the shared ``ErrorCode`` enum and its generated
    description table, and every code in it follows the
    dot-namespace pattern (API-AC09).
    """
    descriptions = build_error_code_descriptions(ErrorCode)

    for member in (
        ErrorCode.AUTH_NOT_AUTHENTICATED,
        ErrorCode.AUTH_INVALID_CREDENTIALS,
        ErrorCode.PERMISSION_DENIED,
    ):
        assert member.value in descriptions

    for code in descriptions:
        assert DOT_NAMESPACE_RE.match(code)


def test_issue_290_my_projects_route_requires_login() -> None:
    app = create_app()
    declarations = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith("/api/v1/me")
    }

    assert set(declarations) == {
        ("GET", "/api/v1/me/projects"),
        ("GET", "/api/v1/me/template-suggestions"),
        # 個人逾期信偏好只動自己的設定（ADM-R87）。
        ("GET", "/api/v1/me/mail-preferences"),
        ("PUT", "/api/v1/me/mail-preferences"),
    }
    declaration = declarations[("GET", "/api/v1/me/projects")]
    assert declaration is not None
    assert declaration.level is AccessLevel.LOGIN_REQUIRED


def test_issue_559_company_roles_route_requires_login() -> None:
    app = create_app()
    declarations = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if info.path.startswith("/api/v1/project-company-roles")
    }

    assert set(declarations) == {("GET", "/api/v1/project-company-roles")}
    declaration = declarations[("GET", "/api/v1/project-company-roles")]
    assert declaration is not None
    assert declaration.level is AccessLevel.LOGIN_REQUIRED


def test_issue_416_field_routes_declare_their_access_contract() -> None:
    app = create_app()
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(app)
        if "/field/inspection-tasks" in info.path
    }
    listing = routes[("GET", "/api/v1/field/inspection-tasks")]
    detail = routes[("GET", "/api/v1/field/inspection-tasks/{task_id}")]
    assert listing is not None
    assert listing.level is AccessLevel.ADMIN_OR_ANY_PROJECT_PERMISSION
    assert listing.permission_code == "inspection_task.inspect"
    assert detail is not None
    assert detail.level is AccessLevel.LOGIN_REQUIRED


def test_t16_suggestion_routes_have_exact_access_declarations() -> None:
    """TPL-R29、R36：初次提出宣告兩層權限，歷史／撤回不綁來源權限。"""
    routes = {
        (info.method, info.path): info.declaration
        for info in iter_route_access(create_app())
        if "template-suggestions" in info.path
    }
    creation = ("POST", "/api/v1/projects/{project_id}/template-suggestions")
    logged_in = {
        ("GET", "/api/v1/me/template-suggestions"),
        ("GET", "/api/v1/template-suggestions/{suggestion_id}"),
        ("GET", "/api/v1/template-suggestions/{suggestion_id}/revisions"),
        ("POST", "/api/v1/template-suggestions/{suggestion_id}/revisions"),
        ("POST", "/api/v1/template-suggestions/{suggestion_id}:submit"),
        ("POST", "/api/v1/template-suggestions/{suggestion_id}:withdraw"),
    }
    reviewing = {
        ("GET", "/api/v1/template-suggestions"),
        ("GET", "/api/v1/template-suggestions:pending-count"),
        (
            "GET",
            "/api/v1/template-suggestions/{suggestion_id}/revisions:compare",
        ),
        ("POST", "/api/v1/template-suggestions/{suggestion_id}:return"),
        ("POST", "/api/v1/template-suggestions/{suggestion_id}:approve"),
    }
    assert set(routes) == {creation, *logged_in, *reviewing}
    for key in reviewing:
        declaration = routes[key]
        assert declaration is not None
        assert declaration.level is AccessLevel.TEMPLATE_MANAGEMENT_REQUIRED
    declaration = routes[creation]
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == "template.apply"
    for key in logged_in:
        declaration = routes[key]
        assert declaration is not None
        assert declaration.level is AccessLevel.LOGIN_REQUIRED


def test_results_routes_declare_login_and_service_checks_project_access():
    """CMV-R16：登入宣告與 service 的 Task 專案檢查共同保護新端點。"""
    expected = {
        ("GET", "/api/v1/inspection-tasks/{task_id}/result-drafts"),
        ("PUT", "/api/v1/inspection-tasks/{task_id}/result-drafts/{point_id}"),
        (
            "DELETE",
            "/api/v1/inspection-tasks/{task_id}/result-drafts/{point_id}",
        ),
        ("POST", "/api/v1/inspection-tasks/{task_id}/results:bulk-na"),
        ("GET", "/api/v1/field/inspection-tasks/{task_id}/completion-check"),
        ("GET", "/api/v1/field/inspection-tasks/{task_id}/results"),
        ("GET", "/api/v1/inspection-tasks/{task_id}/results"),
        ("GET", "/api/v1/inspection-tasks/{task_id}/voided-results"),
        ("GET", "/api/v1/inspection-tasks/{task_id}/deficiencies"),
        (
            "POST",
            "/api/v1/inspection-tasks/{task_id}/results/{point_id}/deficiencies",
        ),
        ("PUT", "/api/v1/inspection-tasks/{task_id}/results/{point_id}"),
        ("PATCH", "/api/v1/inspection-tasks/{task_id}/results/{point_id}"),
        ("GET", "/api/v1/inspection-tasks/{task_id}/corrections"),
        (
            "POST",
            "/api/v1/inspection-tasks/{task_id}/deficiencies/"
            "{deficiency_id}/follow-ups",
        ),
        (
            "POST",
            "/api/v1/inspection-tasks/{task_id}/deficiencies/"
            "{deficiency_id}/follow-up-photos",
        ),
        (
            "PUT",
            "/api/v1/inspection-tasks/{task_id}/photos/{photo_id}/caption",
        ),
        (
            "PUT",
            "/api/v1/inspection-tasks/{task_id}/photos/{photo_id}/field-version",
        ),
    }
    found = set()
    for route in iter_route_access(create_app()):
        key = (route.method, route.path)
        if key in expected:
            assert route.declaration is not None
            assert route.declaration.level is AccessLevel.LOGIN_REQUIRED
            found.add(key)
    assert found == expected


def test_only_complete_route_can_transition_task_to_completed():
    """CMV-AC25：列舉 Task 寫入入口，新增入口須重新審核完成權限。"""
    prefix = "/api/v1/inspection-tasks/{task_id}"
    routes = {
        (info.method, info.path)
        for info in iter_route_access(create_app())
        if info.method != "GET" and info.path.startswith(prefix)
    }
    assert routes == {
        ("PATCH", prefix),
        ("DELETE", prefix),
        # 完成後更正基本資料：只動基本資料與更正紀錄，狀態仍是已完成。
        ("POST", prefix + ":correct-basics"),
        ("PUT", prefix + "/results/{point_id}"),
        ("POST", prefix + "/results:bulk-na"),
        ("POST", prefix + "/results/{point_id}/deficiencies"),
        ("PUT", prefix + "/result-drafts/{point_id}"),
        ("DELETE", prefix + "/result-drafts/{point_id}"),
        ("PATCH", prefix + "/results/{point_id}"),
        ("POST", prefix + "/photos"),
        ("PATCH", prefix + "/photos/{photo_id}"),
        ("DELETE", prefix + "/photos/{photo_id}"),
        ("PUT", prefix + "/photos/{photo_id}/office-version"),
        ("PUT", prefix + "/photos/{photo_id}/caption"),
        ("PUT", prefix + "/photos/{photo_id}/field-version"),
        (
            "POST",
            prefix + "/deficiencies/{deficiency_id}/follow-ups",
        ),
        (
            "POST",
            prefix + "/deficiencies/{deficiency_id}/follow-up-photos",
        ),
        *(
            ("POST", prefix + ":" + action)
            for action in (
                "assign",
                "dispatch",
                "start",
                "complete",
                "cancel",
                "restore",
            )
        ),
    }
    schema = create_app().openapi()
    # 通用建立與修改無 status 欄位，不能把 COMPLETED 當成輸入。
    body = schema["components"]["schemas"]["SheetPatch"]
    assert body["additionalProperties"] is False
    assert "status" not in body["properties"]
    # SHT-R01：舊建立模型已撤回；開單的狀態由 mode 決定，另驗真實 API。
    assert "TaskCreateBody" not in schema["components"]["schemas"]
    create_path = "/api/v1/projects/{project_id}/inspection-tasks:create-batch"
    request_schema = schema["paths"][create_path]["post"]["requestBody"]
    create_body = request_schema["content"]["application/json"]["schema"]
    # open_sheets currently accepts dict[str, Any], so OpenAPI exposes only
    # this object shape; runtime validation is covered by the API contract.
    assert create_body == {
        "type": "object",
        "additionalProperties": True,
        "title": "Body",
    }
    assert ("POST", prefix + ":complete") in routes


@pytest.mark.parametrize("code", sorted(SHEET_ACTION_MINIMUM_ROLES))
def test_sht_ac44_new_codes_use_existing_route_access_declaration(code):
    """SHT-R44：新碼沿用單一權限守衛與宣告，不另造授權入口。"""
    app = FastAPI()

    @app.delete(
        "/api/v1/projects/{project_id}/sht-permission-probe",
        dependencies=[
            Depends(require_project_permission(code), scope="function")
        ],
    )
    def probe() -> None:
        """只驗證宣告契約，不提供查驗單狀態動作。"""

    routes = list(iter_route_access(app))
    assert len(routes) == 1
    declaration = routes[0].declaration
    assert declaration is not None
    assert declaration.level is AccessLevel.PROJECT_PERMISSION
    assert declaration.permission_code == code
    assert undeclared_routes(app) == []


@pytest.mark.parametrize("code", sorted(RETIRED_SHEET_PERMISSION_CODES))
def test_sht_ac44_retired_codes_cannot_declare_new_routes(code):
    """SHT-R44：宣告時即拒絕撤回碼，避免新端點繼續引用舊契約。"""
    with pytest.raises(ValueError, match="registered permission code"):
        require_project_permission(code)


def test_sht_r01_mounted_routes_do_not_reference_retired_permissions():
    """SHT-R01／R44：實際路由不得殘留已撤回的計畫端點或權限碼。"""
    routes = list(iter_route_access(create_app()))
    assert routes
    for route in routes:
        assert "/inspection-plans" not in route.path
        assert route.declaration is not None
        assert (
            route.declaration.permission_code
            not in RETIRED_SHEET_PERMISSION_CODES
        )


def test_checklist_reference_route_is_mounted_once():
    """SHT-R58：引用清單只掛一次，保留專案讀取權限與草稿過濾。"""
    path = (
        "/api/v1/projects/{project_id}/inspection-items/"
        "{project_inspection_item_id}/tasks"
    )
    routes = [
        route
        for route in iter_route_access(create_app())
        if route.path == path and route.method == "GET"
    ]
    assert len(routes) == 1
    declaration = routes[0].declaration
    assert declaration is not None
    assert declaration.permission_code == "project_inspection_item.read"
