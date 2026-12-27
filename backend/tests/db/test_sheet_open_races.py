"""T8 復原／寫入及批次引用／刪除的雙向實際鎖競爭。"""

from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4

import pytest
from fastapi import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError
from app.api.v1.inspection_planning_open import open_sheets
from app.api.v1.inspection_sheets_open import call_operation
from app.db.clock import utc_now
from app.models import InspectionBatch, InspectionTask, ResultDraft
from app.services import inspection_sheets_open as service
from app.services.inspection_planning_locks import _lock_task
from app.services.planning_common import PlanningError
from app.services.project_lifecycle import LifecycleError
from tests.db.sheet_open_race_probe import LockRace
from tests.db.test_inspection_sheets_open import _ids, _open
from tests.db.test_sheets_open_core import _request
from tests.db.test_sheets_open_core import setup_open as setup_open
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session


def _task_lock(engine, sql):
    if engine.dialect.name == "sqlite":
        return sql.lstrip().startswith("UPDATE inspection_tasks SET ")
    return "FROM inspection_tasks" in sql and "FOR UPDATE" in sql


@pytest.mark.parametrize("writer_first", [True, False])
@pytest.mark.parametrize("kind", ["start", "draft"])
def test_undo_and_writer_really_wait_on_each_other(
    engine,
    session,
    operator,
    setup_open,
    writer_first,
    kind,
    capsys,
):
    """先寫則復原全拒、先刪則寫入404；實際觀察DBAPI與PG阻擋PID。"""
    opened = _open(session, setup_open, dispatch=True)
    identity = _ids(opened)[0]
    project, actor = setup_open[0], operator.id
    group = UUID(opened["creation_group_id"])
    session.rollback()
    first = "writer" if writer_first else "undo"
    with LockRace(
        engine,
        first,
        lambda sql: _task_lock(engine, sql),
        lambda sql: _task_lock(engine, sql),
    ) as race:

        def run(name):
            race.role.name = name
            with Session(engine) as db:
                try:
                    if name == "undo":
                        call_operation(
                            db, service.undo_creation_group, project, group
                        )
                    else:
                        task = _lock_task(db, identity)
                        task.status = "IN_PROGRESS"
                        task.started_by, task.started_at = actor, utc_now()
                        if kind == "draft":
                            db.add(
                                ResultDraft(
                                    project_id=project,
                                    task_id=identity,
                                    source_point_id=uuid4(),
                                    saved_by=actor,
                                    saved_by_snapshot={},
                                    created_by=actor,
                                    updated_by=actor,
                                )
                            )
                    db.commit()
                    return "undone" if name == "undo" else "written"
                except APIError as error:
                    db.rollback()
                    assert error.status_code == 409
                    assert error.code == "inspection_task.undo_blocked"
                    return "blocked"
                except (PlanningError, LifecycleError) as error:
                    db.rollback()
                    assert error.code in {
                        "inspection_task.not_found",
                        "resource.not_found",
                    }
                    return "missing"

        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(run, first)
            try:
                assert race.held.wait(10), "第一交易未取得鎖"
                trail = pool.submit(run, "undo" if writer_first else "writer")
                with capsys.disabled():
                    race.confirm_wait()
            finally:
                race.release.set()
            assert (lead.result(20), trail.result(20)) == (
                ("written", "blocked")
                if writer_first
                else ("undone", "missing")
            )
    session.expire_all()
    assert session.scalar(
        select(func.count()).select_from(InspectionTask)
    ) == (2 if writer_first else 0)
    assert session.scalar(select(func.count()).select_from(ResultDraft)) == (
        1 if writer_first and kind == "draft" else 0
    )


@pytest.mark.parametrize("create_first", [True, False])
def test_batch_reference_and_delete_have_no_orphans(
    engine,
    session,
    operator,
    setup_open,
    create_first,
    capsys,
):
    """刪除先鎖batch、FK RESTRICT兜底：先引用409、先刪除422且無局部單。"""
    project, source, _ = setup_open
    batch = service.save_batch(session, project, "DEMO race")
    batch_id = batch["id"]
    session.commit()
    request = _request(source)
    request["rows"][0]["batch_id"] = str(batch_id)
    session.rollback()
    first = "create" if create_first else "delete"

    def create_sql(sql):
        return sql.lstrip().startswith("INSERT INTO inspection_tasks ")

    def delete_sql(sql):
        return sql.lstrip().startswith("DELETE FROM inspection_batches ")

    def delete_lock_sql(sql):
        # 刪除端先以 FOR UPDATE 鎖住批次，引用端持有外鍵共享鎖時在此等待。
        return "FROM inspection_batches" in sql and "FOR UPDATE" in sql

    with LockRace(
        engine,
        first,
        create_sql if create_first else delete_sql,
        delete_lock_sql if create_first else create_sql,
    ) as race:

        def run(name):
            race.role.name = name
            with Session(engine) as db:
                try:
                    if name == "create":
                        response = Response(status_code=201)
                        open_sheets(project, request, response, uuid4(), db)
                        status = response.status_code
                    else:
                        call_operation(
                            db, service.delete_batch, project, batch_id
                        )
                        status = 204
                    db.commit()
                    return status
                except APIError as error:
                    db.rollback()
                    assert error.code == (
                        "inspection_batch.in_use"
                        if name == "delete"
                        else "inspection_task.invalid_batch"
                        if engine.dialect.name == "sqlite"
                        else "request.validation_failed"
                    )
                    return error.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(run, first)
            try:
                assert race.held.wait(10)
                trail = pool.submit(
                    run, "delete" if create_first else "create"
                )
                with capsys.disabled():
                    race.confirm_wait()
            finally:
                race.release.set()
            assert (lead.result(20), trail.result(20)) == (
                (201, 409) if create_first else (204, 422)
            )
    session.expire_all()
    assert session.scalar(
        select(func.count()).select_from(InspectionTask)
    ) == (1 if create_first else 0)
    assert session.scalar(
        select(func.count()).select_from(InspectionBatch)
    ) == (1 if create_first else 0)
