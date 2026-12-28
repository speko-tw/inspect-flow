"""B4：相同 HTTP 與快照案例在真正 PostgreSQL 上執行。"""

import pytest

from tests.api.test_report_form_rules import (
    test_builtin_form_hints_and_source_phase_are_printed,
    test_custom_mvp_page_options_preserve_its_own_body,
)
from tests.api.test_report_optional_pages import (
    source_env,
    test_optional_pages_change_expires_preview_without_rewriting_snapshot,
    test_optional_pages_defaults_patch_noop_and_snapshot,
    test_optional_pages_reject_invalid_without_mutation,
)
from tests.api.test_report_print_v2 import (
    test_company_roles_candidate_scope_and_empty_full_name,
    test_company_roles_prefill_and_report_only_overrides,
)
from tests.api.test_report_snapshot_format import (
    pending,
    test_format_one_formal_downloads_keep_frozen_bytes,
)
from tests.api.test_report_source_drift import env as env
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)
from tests.services.test_report_print_sources import (
    test_format_two_sheet_and_excluded_fields,
    test_latest_defect_and_company_changes_are_scoped,
)
from tests.services.test_report_snapshot_format import (
    test_snapshot_content_and_hash_input_match_the_recorded_format,
)

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "migrated_url",
    "make_client",
    "source_env",
    "env",
    "test_builtin_form_hints_and_source_phase_are_printed",
    "test_custom_mvp_page_options_preserve_its_own_body",
    "pending",
    "test_format_one_formal_downloads_keep_frozen_bytes",
    "test_format_two_sheet_and_excluded_fields",
    "test_latest_defect_and_company_changes_are_scoped",
    "test_snapshot_content_and_hash_input_match_the_recorded_format",
    "test_optional_pages_defaults_patch_noop_and_snapshot",
    "test_optional_pages_change_expires_preview_without_rewriting_snapshot",
    "test_optional_pages_reject_invalid_without_mutation",
    "test_company_roles_candidate_scope_and_empty_full_name",
    "test_company_roles_prefill_and_report_only_overrides",
]


@pytest.fixture
def session(db_session):
    """服務案例使用同一個真實資料庫 session。"""
    return db_session


@pytest.fixture
def operator(session):
    """沿用服務案例的系統操作者，保留真實外鍵與約束。"""
    from tests.db.conftest import (
        create_root_user_with_company,
        make_system_admin,
    )

    user = create_root_user_with_company(session, "DEMOPRINTPG")
    make_system_admin(user)
    session.flush()
    return user
