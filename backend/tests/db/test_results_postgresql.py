"""CMV T2／T4：重用 HTTP 案例，讓既有 DB gate 驗證 SQLite／PostgreSQL。"""

import pytest

from tests.api.test_inspection_results import (
    test_fill_routes_return_shared_frontend_contract,
)
from tests.api.test_results_query_counts import (
    test_results_reads_batch_points_and_measurements,
)
from tests.api.test_results_read import (
    test_legacy_completed_is_not_backfilled_or_changed,
    test_office_draft_snapshot_requires_office_role,
    test_office_permission_safe_projection_and_snapshot_trace,
    test_revoked_or_read_only_roles_remain_closed,
    test_voided_results_are_separate_and_cursor_has_no_gaps,
)
from tests.api.test_results_voiding import (
    test_cancelled_sheet_ignores_checklist_changes_and_restore_keeps_records,
    test_changed_item_must_be_refilled_before_completion,
    test_completed_source_change_preserves_results_photos_and_identity,
    test_failure_rolls_back_source_results_photos_and_snapshots,
    test_has_result_and_pending_reinspection_use_real_records,
    test_impact_and_standard_update_batch_results_across_tasks,
    test_legacy_completed_without_results_is_not_reopened,
    test_restore_after_checklist_changes_does_not_touch_results,
    test_standard_and_result_overlap_voids_committed_old_point,
    test_text_correction_retains_measurements_and_rejects_structure_edits,
)
from tests.api.test_results_write import (
    test_all_failure_severities_and_full_replacement,
    test_archive_permissions_and_reinspection_completion,
    test_concurrent_create_and_update_have_one_winner,
    test_matrix_errors_are_safe_and_atomic,
    test_measurement_limits_use_trimmed_value,
    test_measurement_matrix_precision_limits_and_ownership,
    test_non_assignee_updates_actual_actor_without_replacing_creator,
    test_one_point_has_no_defaults_and_records_actual_actor,
    test_optional_text_normalizes_before_storage_and_limits,
    test_revision_conflict_returns_current_without_overwriting,
    test_standard_edit_and_result_write_serialize_in_both_orders,
    test_standard_replacement_rejects_old_point_and_wrong_task,
    test_status_matrix_and_draft_hiding,
)
from tests.db.test_checklist_sheet_apply import (
    test_standard_change_action_uses_locked_task_status,
    test_standard_change_omits_draft_deleted_before_lock,
)
from tests.db.test_checklist_sheet_apply import (
    world as world,
)
from tests.db.test_evidence_office_postgresql import (
    migrated_url,
)
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
)

# CMV-AC34：API suite 固定 SQLite；此入口套用現有隔離 schema fixture，
# 由 make check-postgres 以真 PostgreSQL 重跑相同 HTTP 行為及鎖順序。
__all__ = [
    "test_cancelled_sheet_ignores_checklist_changes_and_restore_keeps_records",
    "test_changed_item_must_be_refilled_before_completion",
    "test_fill_routes_return_shared_frontend_contract",
    "test_completed_source_change_preserves_results_photos_and_identity",
    "test_failure_rolls_back_source_results_photos_and_snapshots",
    "test_has_result_and_pending_reinspection_use_real_records",
    "test_impact_and_standard_update_batch_results_across_tasks",
    "test_legacy_completed_without_results_is_not_reopened",
    "test_restore_after_checklist_changes_does_not_touch_results",
    "test_standard_change_action_uses_locked_task_status",
    "test_standard_change_omits_draft_deleted_before_lock",
    "test_standard_and_result_overlap_voids_committed_old_point",
    "test_text_correction_retains_measurements_and_rejects_structure_edits",
    "test_one_point_has_no_defaults_and_records_actual_actor",
    "test_matrix_errors_are_safe_and_atomic",
    "test_measurement_limits_use_trimmed_value",
    "test_non_assignee_updates_actual_actor_without_replacing_creator",
    "test_optional_text_normalizes_before_storage_and_limits",
    "test_office_draft_snapshot_requires_office_role",
    "test_revision_conflict_returns_current_without_overwriting",
    "test_all_failure_severities_and_full_replacement",
    "test_measurement_matrix_precision_limits_and_ownership",
    "test_status_matrix_and_draft_hiding",
    "test_archive_permissions_and_reinspection_completion",
    "test_concurrent_create_and_update_have_one_winner",
    "test_standard_replacement_rejects_old_point_and_wrong_task",
    "test_standard_edit_and_result_write_serialize_in_both_orders",
    "test_office_permission_safe_projection_and_snapshot_trace",
    "test_voided_results_are_separate_and_cursor_has_no_gaps",
    "test_revoked_or_read_only_roles_remain_closed",
    "test_legacy_completed_is_not_backfilled_or_changed",
    "test_results_reads_batch_points_and_measurements",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


@pytest.fixture(autouse=True)
def _show_new_postgresql_cases(request, capsys, engine):
    """CI 保留新案例名稱，避免僅有模組點數而無法核對實際收集範圍。"""
    if engine.dialect.name == "postgresql" and request.node.originalname in {
        "test_cancelled_sheet_ignores_checklist_changes_and_restore_keeps_records",
        "test_changed_item_must_be_refilled_before_completion",
        "test_fill_routes_return_shared_frontend_contract",
        "test_completed_source_change_preserves_results_photos_and_identity",
        "test_failure_rolls_back_source_results_photos_and_snapshots",
        "test_has_result_and_pending_reinspection_use_real_records",
        "test_impact_and_standard_update_batch_results_across_tasks",
        "test_legacy_completed_without_results_is_not_reopened",
        "test_restore_after_checklist_changes_does_not_touch_results",
        "test_standard_change_action_uses_locked_task_status",
        "test_standard_change_omits_draft_deleted_before_lock",
        "test_standard_and_result_overlap_voids_committed_old_point",
        "test_text_correction_retains_measurements_and_rejects_structure_edits",
        "test_optional_text_normalizes_before_storage_and_limits",
        "test_measurement_limits_use_trimmed_value",
        "test_non_assignee_updates_actual_actor_without_replacing_creator",
        "test_office_draft_snapshot_requires_office_role",
        "test_standard_edit_and_result_write_serialize_in_both_orders",
    }:
        with capsys.disabled():
            print(f"PostgreSQL CMV case: {request.node.nodeid}", flush=True)
