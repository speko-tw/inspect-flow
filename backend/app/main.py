"""FastAPI application factory."""

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

import app.services.reference_tracking  # noqa: F401
from app.api.errors import register_error_handlers
from app.api.no_store import NoStoreMiddleware
from app.api.origin_checks import OriginChecksMiddleware
from app.api.project_lifecycle import (
    guard_project_write,
    guard_task_visibility,
)
from app.api.v1.account_mail import router as account_mail_router
from app.api.v1.admin_dashboard import router as admin_dashboard_router
from app.api.v1.audit_logs import router as audit_logs_router
from app.api.v1.auth import router as auth_router
from app.api.v1.companies import router as companies_router
from app.api.v1.company_vendor import router as company_vendor_router
from app.api.v1.completion_validation import (
    router as completion_validation_router,
)
from app.api.v1.deployment import router as deployment_router
from app.api.v1.evidence import router as evidence_router
from app.api.v1.evidence_follow_up import router as evidence_follow_up_router
from app.api.v1.evidence_office import router as evidence_office_router
from app.api.v1.evidence_read import router as evidence_read_router
from app.api.v1.health import router as health_router
from app.api.v1.inspection_batches import router as inspection_batches_router
from app.api.v1.inspection_planning_common import (
    router as inspection_planning_router,
)
from app.api.v1.inspection_planning_open import router as sheets_open_router
from app.api.v1.inspection_results import router as inspection_results_router
from app.api.v1.inspection_sheets_actions import (
    router as sheet_actions_router,
)
from app.api.v1.inspection_sheets_open import router as sheets_extra_router
from app.api.v1.invitations import router as invitations_router
from app.api.v1.mail import router as mail_router
from app.api.v1.mail_notifications import (
    admin_router as mail_notification_admin_router,
)
from app.api.v1.mail_notifications import router as mail_preference_router
from app.api.v1.me import router as me_router
from app.api.v1.project_companies import router as project_companies_router
from app.api.v1.project_company_roles import (
    router as project_company_roles_router,
)
from app.api.v1.project_inspection_items import (
    router as project_inspection_items_router,
)
from app.api.v1.project_lifecycle import router as project_lifecycle_router
from app.api.v1.projects import router as projects_router
from app.api.v1.report_defaults import router as report_defaults_router
from app.api.v1.report_events import router as report_events_router
from app.api.v1.report_generation import router as report_generation_router
from app.api.v1.report_issuance import router as report_issuance_router
from app.api.v1.report_preview import router as report_preview_router
from app.api.v1.report_records import router as report_records_router
from app.api.v1.report_template_routes import (
    initialize_report_template_routes,
)
from app.api.v1.report_template_routes import (
    router as report_template_router,
)
from app.api.v1.result_corrections import router as result_corrections_router
from app.api.v1.result_deficiencies import router as result_deficiencies_router
from app.api.v1.result_deficiency_core import router as deficiencies_router
from app.api.v1.setup import router as setup_router
from app.api.v1.sheet_views import router as sheet_views_router
from app.api.v1.support_reports import router as support_reports_router
from app.api.v1.template_library import (
    category_router,
    system_router,
    template_router,
)
from app.api.v1.template_suggestions import (
    router as template_suggestions_router,
)
from app.api.v1.users import (
    access_router,
    management_rights_router,
    participating_projects_router,
)
from app.api.v1.users import (
    admin_lifecycle_router as admin_user_lifecycle_router,
)
from app.api.v1.users import (
    admin_router as admin_users_router,
)
from app.api.v1.users import (
    router as users_router,
)
from app.api.v1.version import router as version_router
from app.auth.dependencies import bind_request_scope
from app.auth.settings import validate_auth_settings
from app.deployment_config import load_deployment_config
from app.logging_config import configure_application_logging
from app.mail.overdue_scheduler import OverdueDigestScheduler
from app.mail.service import MailWorker
from app.mail.settings import get_mail_settings
from app.mail.support_settings import get_support_settings
from app.services.permission_cutover_state import (
    warn_if_permission_cutover_pending,
)
from app.services.report_references import register_report_references
from app.static_files import mount_frontend
from app.storage.lock import restore_start_guard
from app.version import release_identity

logger = logging.getLogger(__name__)


# 共用 router 的註冊順序沿用拆檔前順序；避免路由被漏掛。
# isort: off
import app.api.v1.project_zones  # noqa: F401, E402
import app.api.v1.inspection_planning_tasks  # noqa: F401, E402
import app.api.v1.project_inspection_items_write  # noqa: F401, E402
# isort: on


def create_app() -> FastAPI:
    """Build and configure the FastAPI application.

    Every route runs with ``Depends(bind_request_scope)`` applied at
    the app level (rather than each router/route declaring it), so a
    route that forgets to depend on it -- directly or through
    ``require_login`` -- cannot happen: T5's ``get_current_operator``
    would otherwise treat such a route as "not a request" and fall
    back to the built-in ``admin`` instead of rejecting an
    unauthenticated write (AUT-R09).
    """
    configure_application_logging()
    validate_auth_settings()
    register_report_references()
    mail_settings = get_mail_settings()
    get_support_settings()

    @asynccontextmanager
    async def _run_services(_app: FastAPI) -> AsyncIterator[None]:
        initialize_report_template_routes()
        logger.info("%s", release_identity())
        warn_if_permission_cutover_pending()
        worker = MailWorker(
            mail_settings,
            unit_name=_app.state.deployment.config.identity.display_name,
        )
        worker.start()
        scheduler = OverdueDigestScheduler(mail_settings)
        scheduler.start()
        try:
            yield
        finally:
            scheduler.stop()
            worker.stop()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        with restore_start_guard("app"):
            async with _run_services(_app):
                yield

    enable_api_docs = (
        os.environ.get("INSPECTFLOW_ENABLE_API_DOCS", "").lower() == "true"
    )
    app = FastAPI(
        dependencies=[Depends(bind_request_scope)],
        lifespan=lifespan,
        docs_url="/docs" if enable_api_docs else None,
        redoc_url="/redoc" if enable_api_docs else None,
        openapi_url="/openapi.json" if enable_api_docs else None,
    )
    # SUP-R31：設定檔內容有誤只降級，不會讓啟動失敗。
    app.state.deployment = load_deployment_config()
    register_error_handlers(app)
    app.add_middleware(OriginChecksMiddleware)
    app.add_middleware(NoStoreMiddleware)
    app.include_router(project_lifecycle_router, prefix="/api/v1")
    app.include_router(health_router, prefix="/api/v1")
    app.include_router(version_router, prefix="/api/v1")
    app.include_router(deployment_router, prefix="/api/v1")
    app.include_router(auth_router, prefix="/api/v1")
    app.include_router(admin_dashboard_router, prefix="/api/v1")
    app.include_router(audit_logs_router, prefix="/api/v1")
    app.include_router(mail_router, prefix="/api/v1")
    app.include_router(support_reports_router, prefix="/api/v1")
    app.include_router(account_mail_router, prefix="/api/v1")
    app.include_router(invitations_router, prefix="/api/v1")
    app.include_router(mail_notification_admin_router, prefix="/api/v1")
    app.include_router(mail_preference_router, prefix="/api/v1")
    app.include_router(me_router, prefix="/api/v1")
    app.include_router(
        projects_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_generation_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_records_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_issuance_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_events_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_defaults_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(report_template_router, prefix="/api/v1")
    app.include_router(
        project_companies_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(project_company_roles_router, prefix="/api/v1")
    app.include_router(
        project_inspection_items_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        sheets_extra_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        sheet_views_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        sheet_actions_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        inspection_batches_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        sheets_open_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        inspection_planning_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        inspection_results_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        result_corrections_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        evidence_follow_up_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        deficiencies_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        result_deficiencies_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        report_preview_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        completion_validation_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        evidence_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        evidence_office_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    app.include_router(
        evidence_read_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_task_visibility, scope="function")],
    )
    app.include_router(setup_router, prefix="/api/v1")
    app.include_router(users_router, prefix="/api/v1")
    app.include_router(admin_user_lifecycle_router, prefix="/api/v1")
    app.include_router(management_rights_router, prefix="/api/v1")
    app.include_router(participating_projects_router, prefix="/api/v1")
    app.include_router(admin_users_router, prefix="/api/v1")
    app.include_router(access_router, prefix="/api/v1")
    app.include_router(companies_router, prefix="/api/v1")
    app.include_router(company_vendor_router, prefix="/api/v1")
    app.include_router(category_router, prefix="/api/v1")
    app.include_router(system_router, prefix="/api/v1")
    app.include_router(template_router, prefix="/api/v1")
    app.include_router(
        template_suggestions_router,
        prefix="/api/v1",
        dependencies=[Depends(guard_project_write, scope="function")],
    )
    mount_frontend(app)
    return app


app = create_app()
