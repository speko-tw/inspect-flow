"""T8 承接T6的停用競爭、同鍵實際衝突與來源單複製隔離。"""

from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

import pytest
from fastapi import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError
from app.api.v1 import inspection_planning_open as opening_api
from app.models import (
    AuditLog,
    Evidence,
    IdempotencyRequest,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from app.services.inspection_planning_open import create_sheets
from app.services.project_inspection_items import (
    set_project_inspection_item_active,
)
from app.services.project_lifecycle import require_project_writable
from tests.db.sheet_open_race_probe import LockRace
from tests.db.test_sheets_open_core import _request
from tests.db.test_sheets_open_core import setup_open as setup_open
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session


@pytest.mark.parametrize("deactivate_first", [True, False])
def test_checklist_deactivation_and_open_serialize_both_ways(
    engine,
    session,
    operator,
    setup_open,
    deactivate_first,
    capsys,
):
    """AC32：兩DB都先取真正來源鎖；先停用409，先開單快照永遠保留。"""
    project, source, _ = setup_open
    session.rollback()
    first = "deactivate" if deactivate_first else "open"

    def lock_sql(sql):
        if engine.dialect.name == "sqlite":
            return sql.lstrip().startswith(
                "UPDATE project_inspection_items SET "
            )
        return "FROM project_inspection_items" in sql and "FOR UPDATE" in sql

    with LockRace(engine, first, lock_sql, lock_sql) as race:

        def run(name):
            race.role.name = name
            with Session(engine) as db:
                try:
                    if name == "deactivate":
                        require_project_writable(db, project)
                        set_project_inspection_item_active(
                            db,
                            project_id=project,
                            project_inspection_item_id=source,
                            active=False,
                        )
                        result = 200
                    else:
                        response = Response(status_code=201)
                        opened = opening_api.open_sheets(
                            project,
                            _request(source),
                            response,
                            uuid4(),
                            db,
                        )
                        assert (
                            opened["items"][0]["sheet"]["checklist"]["title"]
                            == "示範檢查表"
                        )
                        result = response.status_code
                    db.commit()
                    return result
                except APIError as error:
                    db.rollback()
                    assert error.code == "project_inspection_item.inactive"
                    return error.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(run, first)
            try:
                assert race.held.wait(10)
                trail = pool.submit(
                    run, "open" if deactivate_first else "deactivate"
                )
                with capsys.disabled():
                    race.confirm_wait()
            finally:
                race.release.set()
            assert (lead.result(20), trail.result(20)) == (
                (200, 409) if deactivate_first else (201, 200)
            )
    session.expire_all()
    assert not session.get(ProjectInspectionItem, source).is_active
    assert session.scalar(
        select(func.count()).select_from(InspectionTask)
    ) == (0 if deactivate_first else 1)
    snapshots = list(session.scalars(select(TaskRequirementSnapshot)))
    assert [row.title for row in snapshots] == (
        [] if deactivate_first else ["示範檢查表"]
    )


def test_same_key_waits_for_unique_index_then_replays(
    engine,
    session,
    operator,
    setup_open,
    monkeypatch,
    capsys,
):
    """AC59：PG真實唯一鍵等待及重試；SQLite先以寫鎖序列化同鍵。"""
    project, source, _ = setup_open
    key = uuid4()
    session.rollback()

    def insert_sql(sql):
        return sql.lstrip().startswith("INSERT INTO idempotency_requests ")

    with LockRace(engine, "lead", insert_sql, insert_sql) as race:
        actual = opening_api.create_sheets
        attempts = {"lead": 0, "trail": 0}

        def counted(db, **kwargs):
            attempts[race.role.name] += 1
            return actual(db, **kwargs)

        monkeypatch.setattr(opening_api, "create_sheets", counted)

        def run(name):
            race.role.name = name
            with Session(engine) as db:
                response = Response(status_code=201)
                result = opening_api.open_sheets(
                    project,
                    _request(source),
                    response,
                    key,
                    db,
                )
                db.commit()
                return (
                    response.status_code,
                    result,
                    response.headers.get("Idempotent-Replay"),
                )

        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(run, "lead")
            try:
                assert race.held.wait(10)
                trail = pool.submit(run, "trail")
                with capsys.disabled():
                    race.confirm_wait()
            finally:
                race.release.set()
            first, second = lead.result(20), trail.result(20)
    assert first[0] == 201 and second[0] == 200
    assert first[1] == second[1] and second[2] == "true"
    assert attempts == {
        "lead": 1,
        "trail": 2 if engine.dialect.name == "postgresql" else 1,
    }
    session.expire_all()
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 1
    )
    assert (
        session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 1
    )


def test_clone_keeps_source_records_and_only_records_its_identity(
    session,
    operator,
    setup_open,
):
    """AC29/30：來源含結果照片缺失，新單無指派與紀錄且預設變更不回改。"""
    project, source, assignee = setup_open
    original, _ = create_sheets(
        session,
        project_id=project,
        request=_request(source, assignee),
        idempotency_key=uuid4(),
    )
    original_id = UUID(original["items"][0]["sheet"]["id"])
    item = session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == original_id
        )
    )
    audit = {"created_by": operator.id, "updated_by": operator.id}
    result = InspectionResult(
        project_id=project,
        task_id=original_id,
        task_inspection_item_id=item.id,
        source_point_id=uuid4(),
        snapshot_revision=1,
        outcome="FAIL",
        comment="DEMO failure",
        severity="MINOR",
        filled_by_snapshot={},
        judged_by_snapshot={},
        **audit,
    )
    session.add(result)
    session.flush()
    session.add_all(
        [
            Evidence(
                project_id=project,
                task_id=original_id,
                task_inspection_item_id=item.id,
                snapshot_revision=1,
                upload_key=uuid4(),
                request_fingerprint="0" * 64,
                uploader_snapshot={},
                label_source={},
                **audit,
            ),
            ResultDeficiency(
                project_id=project,
                task_id=original_id,
                result_id=result.id,
                source_point_id=result.source_point_id,
                seq=1,
                description="DEMO",
                severity="MINOR",
                origin="AUTO",
                created_by_snapshot={},
                **audit,
            ),
        ]
    )
    session.commit()
    body = _request(source)
    body["rows"][0]["from_task_id"] = str(original_id)
    opened, _ = create_sheets(
        session, project_id=project, request=body, idempotency_key=uuid4()
    )
    identity = UUID(opened["items"][0]["sheet"]["id"])
    session.commit()
    saved = session.get(InspectionTask, identity)
    assert saved.assignee_id is None and saved.status == "DRAFT"
    for model in [InspectionResult, Evidence, ResultDeficiency]:
        assert (
            session.scalar(
                select(func.count())
                .select_from(model)
                .where(model.task_id == identity)
            )
            == 0
        )
        assert (
            session.scalar(
                select(func.count())
                .select_from(model)
                .where(model.task_id == original_id)
            )
            == 1
        )
    created = session.scalar(
        select(AuditLog).where(
            AuditLog.entity_id == identity,
            AuditLog.event_type == "inspection_task.created",
        )
    )
    assert created.after["from_task_id"] == str(original_id)
    checklist = session.get(ProjectInspectionItem, source)
    checklist.inspection_type = "INTAKE"
    checklist.default_system_name = "DEMO changed default"
    checklist.title = "DEMO changed title"
    session.commit()
    session.refresh(saved)
    assert saved.inspection_type == "TEST" and saved.system_name == "示範系統"
    copied_item = session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == identity
        )
    )
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == copied_item.id
        )
    )
    assert snapshot.title == "示範檢查表"
