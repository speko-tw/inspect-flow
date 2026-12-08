"""CMV T3：由既有 DB gate 在真 PostgreSQL 重跑完成交易案例。"""

from tests.api.test_completion_validation import (
    test_all_four_problem_kinds_are_atomic,
    test_all_photo_and_reinspection_problems_are_returned,
    test_all_severities_complete_and_only_current_active_defects_count,
    test_complete_and_result_write_serialize_in_both_orders,
    test_defensive_matrix_revalidates_current_snapshot,
    test_excluded_photos_never_satisfy_completion,
    test_failure_during_completion_rolls_back_all_metadata,
    test_generic_patch_cannot_complete_task,
    test_missing_current_snapshot_rejects_completion,
    test_missing_results_precheck_and_complete_match_and_are_atomic,
    test_non_proxy_completion_stores_no_proxy_identity,
    test_old_zero_point_snapshot_is_not_backfilled,
    test_photo_minimum_is_snapshot_based_and_matches_fev,
    test_precheck_permissions_draft_module_and_external_fallback,
    test_proxy_errors_do_not_complete,
    test_proxy_external_success_normalizes_and_records_submitter,
    test_proxy_member_from_another_project_or_inactive_is_rejected,
    test_proxy_member_name_must_match_the_member,
    test_proxy_member_success_takes_name_from_member,
    test_ready_completes_plan_and_preserves_actor_snapshot,
)
from tests.api.test_planning_query_counts import (
    test_completion_select_counts_ignore_points_results_and_tasks,
)
from tests.db.test_evidence_office_postgresql import migrated_url
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
)

__all__ = [
    "test_all_four_problem_kinds_are_atomic",
    "test_generic_patch_cannot_complete_task",
    "test_missing_current_snapshot_rejects_completion",
    "test_photo_minimum_is_snapshot_based_and_matches_fev",
    "test_all_severities_complete_and_only_current_active_defects_count",
    "test_completion_select_counts_ignore_points_results_and_tasks",
    "test_complete_and_result_write_serialize_in_both_orders",
    "test_failure_during_completion_rolls_back_all_metadata",
    "test_excluded_photos_never_satisfy_completion",
    "test_precheck_permissions_draft_module_and_external_fallback",
    "test_missing_results_precheck_and_complete_match_and_are_atomic",
    "test_ready_completes_plan_and_preserves_actor_snapshot",
    "test_proxy_errors_do_not_complete",
    "test_non_proxy_completion_stores_no_proxy_identity",
    "test_proxy_external_success_normalizes_and_records_submitter",
    "test_proxy_member_from_another_project_or_inactive_is_rejected",
    "test_proxy_member_name_must_match_the_member",
    "test_proxy_member_success_takes_name_from_member",
    "test_all_photo_and_reinspection_problems_are_returned",
    "test_defensive_matrix_revalidates_current_snapshot",
    "test_old_zero_point_snapshot_is_not_backfilled",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]
