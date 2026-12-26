"""CMV T5：DB gate 在 PostgreSQL 重跑真實更正 HTTP 案例。"""

import pytest

from tests.api.test_result_corrections import (
    test_access_status_and_history_permission_matrix,
    test_caption_conflict_noop_and_report_reference,
    test_completed_cannot_add_delete_cancel_or_correct_missing_result,
    test_concurrent_caption_and_field_version_preserve_both_changes,
    test_concurrent_corrections_one_winner_and_paginated_constant_queries,
    test_concurrent_replacement_idempotency_key_creates_one_correction,
    test_correction_photo_lock_keeps_fev_reason,
    test_member_proxy_original_inspector_is_resolved_at_correction_time,
    test_numbers_reason_matrix_and_partial_field_validation,
    test_original_inspector_follows_completion_identity_key,
    test_partial_result_history_snapshot_actor_and_unchanged,
    test_photo_correction_access_and_state_matrix,
    test_proxied_member_removed_is_not_original_until_added_again,
    test_replace_two_versions_idempotency_source_and_office_reset,
    test_replacement_capture_flag_uses_current_field_upload_time,
    test_replacement_failure_leaves_rows_and_files_unchanged,
    test_replacement_multipart_contract_and_cannot_retarget,
    test_replacement_recreates_missing_variant_files,
    test_replacement_replay_before_mutable_checks_after_authorization,
    test_result_audit_failure_rolls_back_values_version_and_history,
)
from tests.db.historical_models import ROUND_TRIP_HEAD
from tests.db.test_evidence_office_postgresql import migrated_url
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
)

__all__ = [
    "test_replacement_replay_before_mutable_checks_after_authorization",
    "test_member_proxy_original_inspector_is_resolved_at_correction_time",
    "test_original_inspector_follows_completion_identity_key",
    "test_proxied_member_removed_is_not_original_until_added_again",
    "test_photo_correction_access_and_state_matrix",
    "test_replacement_recreates_missing_variant_files",
    "test_concurrent_caption_and_field_version_preserve_both_changes",
    "test_concurrent_replacement_idempotency_key_creates_one_correction",
    "test_correction_photo_lock_keeps_fev_reason",
    "test_replacement_capture_flag_uses_current_field_upload_time",
    "test_partial_result_history_snapshot_actor_and_unchanged",
    "test_numbers_reason_matrix_and_partial_field_validation",
    "test_access_status_and_history_permission_matrix",
    "test_caption_conflict_noop_and_report_reference",
    "test_replace_two_versions_idempotency_source_and_office_reset",
    "test_replacement_failure_leaves_rows_and_files_unchanged",
    "test_result_audit_failure_rolls_back_values_version_and_history",
    "test_concurrent_corrections_one_winner_and_paginated_constant_queries",
    "test_completed_cannot_add_delete_cancel_or_correct_missing_result",
    "test_replacement_multipart_contract_and_cannot_retarget",
    "migrated_url",
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
]


def test_correction_schema_constraints(
    db_session, make_client, monkeypatch, tmp_path
):
    """CMV-R11：資料庫拒絕無理由換圖、未知目標及跨專案歷史。"""
    from uuid import UUID, uuid4

    import pytest
    from sqlalchemy.exc import IntegrityError

    from app.models import TaskCorrection
    from tests.api.test_result_corrections import _world

    w = _world(db_session, make_client, monkeypatch, tmp_path)
    values = dict(
        project_id=w["project"].id,
        task_id=UUID(w["task_id"]),
        target_type="PHOTO_CAPTION",
        target_id=UUID(w["photo"]["id"]),
        before={"caption": "之前"},
        after={"caption": "之後"},
        reason=None,
        corrected_by_snapshot={"name_zh": "更正者"},
        is_original_inspector=True,
        created_by=w["field_user"].id,
        updated_by=w["field_user"].id,
    )
    for overrides in (
        {"target_type": "other"},
        {"reason": " "},
        {"target_type": "PHOTO_FIELD_VERSION"},
        {"project_id": uuid4()},
    ):
        with pytest.raises(IntegrityError), db_session.begin_nested():
            db_session.add(TaskCorrection(**(values | overrides)))
            db_session.flush()
    key = uuid4()
    db_session.add(TaskCorrection(**values, upload_key=key))
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(TaskCorrection(**values, upload_key=key))
        db_session.flush()
    db_session.rollback()


@pytest.mark.parametrize("migrated_url", [ROUND_TRIP_HEAD], indirect=True)
def test_correction_migration_round_trip_preserves_tasks(migrated_url, engine):
    """CMV-R11：同一 migration 可退回 main 前版再升級，任務表不重建。"""
    from pathlib import Path

    from alembic.config import Config
    from alembic.script import ScriptDirectory
    from sqlalchemy import inspect

    from alembic import command

    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    assert len(ScriptDirectory.from_config(config).get_heads()) == 1
    assert "task_corrections" in inspect(engine).get_table_names()
    assert "started_by_snapshot" in {
        c["name"] for c in inspect(engine).get_columns("inspection_tasks")
    }
    # a927 身分鍵與 P2 開始者快照由後續 migration 引入，降版時應移除。
    later = {
        "actual_inspector_identity_type",
        "actual_inspector_project_member_id",
        "actual_inspector_user_id",
        "started_by_snapshot",
    }
    task_columns = [
        c["name"]
        for c in inspect(engine).get_columns("inspection_tasks")
        if c["name"] not in later
    ]
    command.downgrade(config, "e778a1b2c3d4")
    assert "task_corrections" not in inspect(engine).get_table_names()
    assert [
        c["name"] for c in inspect(engine).get_columns("inspection_tasks")
    ] == task_columns
    command.upgrade(config, ROUND_TRIP_HEAD)
    assert "task_corrections" in inspect(engine).get_table_names()
    assert "started_by_snapshot" in {
        c["name"] for c in inspect(engine).get_columns("inspection_tasks")
    }


@pytest.fixture(autouse=True)
def _show_postgresql_cases(request, capsys, engine):
    """CI 明列實際執行的更正案例，避免把僅收集誤當實跑。"""
    if engine.dialect.name == "postgresql":
        with capsys.disabled():
            print(f"PostgreSQL T5 case: {request.node.nodeid}", flush=True)
