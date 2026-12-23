"""DOM-AC106：真 PostgreSQL 驗證生命週期與內容寫入的鎖相容性。"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event
from time import monotonic

import pytest
from alembic.config import Config
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from alembic import command
from app.auth.dependencies import acting_as
from app.db.engine import create_engine_from_settings
from app.models import AuditLog, Project, User
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
    transition_project,
)
from tests.db.conftest import create_root_user_with_company


@pytest.fixture
def lifecycle_world(db_url, request):
    """只使用本案例專屬資料庫，不接正式或示範環境。"""
    if request.config.getoption("--db-backend") != "postgresql":
        pytest.skip("requires PostgreSQL advisory locks")
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    command.upgrade(config, "head")
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as db:
            actor = create_root_user_with_company(db, "LIFECYCLE1108")
            project = Project(
                project_code="DEMO1108",
                name="示範生命週期工程",
                client_name="示範業主",
                site_location="示範工地",
                created_by=actor.id,
                updated_by=actor.id,
            )
            db.add(project)
            db.commit()
            project_id, actor_id = project.id, actor.id
        yield engine, project_id, actor_id
    finally:
        engine.dispose()


def _wait_for_lock(engine, waiter_pid, holder_pid):
    """以資料庫實際等待關係證明鎖定，不用經過時間推論。"""
    deadline = monotonic() + 10
    with engine.connect() as probe:
        assert probe.scalar(text("SELECT pg_backend_pid()")) > 0
        while monotonic() < deadline:
            probe.execute(text("SELECT pg_stat_clear_snapshot()"))
            blockers = probe.scalar(
                text("SELECT pg_blocking_pids(:pid)"), {"pid": waiter_pid}
            )
            if holder_pid in blockers:
                return
    raise AssertionError("未觀察到生命週期交易鎖等待")


def test_content_writers_share_lock_but_close_waits(lifecycle_world):
    """一般寫入可並行；結案必須等既有內容交易完整提交。"""
    engine, project_id, actor_id = lifecycle_world
    ready = Event()
    waiter_pid = []

    def close():
        with Session(engine) as db:
            waiter_pid.append(db.scalar(text("SELECT pg_backend_pid()")))
            actor = db.get(User, actor_id)
            assert actor is not None
            ready.set()
            with acting_as(actor):
                transition_project(
                    db,
                    project_id,
                    state="CLOSED",
                    expected_revision=0,
                    reason=None,
                )
            db.commit()

    with Session(engine) as first, Session(engine) as second:
        first_pid = first.scalar(text("SELECT pg_backend_pid()"))
        first_project = require_project_writable(first, project_id)
        second.execute(text("SET LOCAL lock_timeout = '2s'"))
        # 第二個內容交易必須成功，不能全部塞在專案排他鎖前。
        require_project_writable(second, project_id)
        second.rollback()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(close)
            try:
                assert ready.wait(timeout=10)
                _wait_for_lock(engine, waiter_pid[0], first_pid)
                first_project.name = "示範內容已提交"
                first.commit()
            finally:
                first.rollback()
            future.result(timeout=10)
    with Session(engine) as db:
        saved = db.get(Project, project_id)
        assert saved is not None
        assert saved.name == "示範內容已提交"
        assert saved.lifecycle_state == "CLOSED"


def test_writer_waits_for_close_then_reads_frozen_state(lifecycle_world):
    """轉換持鎖期間後到的寫入必須等待，提交後依最新狀態拒絕。"""
    engine, project_id, actor_id = lifecycle_world
    ready = Event()
    waiter_pid = []

    def write():
        with Session(engine) as db:
            waiter_pid.append(db.scalar(text("SELECT pg_backend_pid()")))
            # 先載入 ACTIVE，證明取得鎖後會重讀而非沿用 identity map。
            project = db.get(Project, project_id)
            assert project is not None
            assert project.lifecycle_state == "ACTIVE"
            ready.set()
            try:
                require_project_writable(db, project_id)
            except LifecycleError as exc:
                return exc.code
            raise AssertionError("結案後仍允許寫入")

    with Session(engine) as holder:
        holder_pid = holder.scalar(text("SELECT pg_backend_pid()"))
        actor = holder.get(User, actor_id)
        assert actor is not None
        with acting_as(actor):
            transition_project(
                holder,
                project_id,
                state="CLOSED",
                expected_revision=0,
                reason=None,
            )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(write)
            try:
                assert ready.wait(timeout=10)
                _wait_for_lock(engine, waiter_pid[0], holder_pid)
                holder.commit()
            finally:
                holder.rollback()
            assert future.result(timeout=10) == "project.closed"


def test_parallel_transitions_keep_one_revision_and_audit(lifecycle_world):
    """相同版本的兩個轉換只能有一個成功與一筆稽核。"""
    engine, project_id, actor_id = lifecycle_world
    barrier = Barrier(2)

    def close():
        with Session(engine) as db:
            actor = db.get(User, actor_id)
            assert actor is not None
            barrier.wait(timeout=10)
            try:
                with acting_as(actor):
                    transition_project(
                        db,
                        project_id,
                        state="CLOSED",
                        expected_revision=0,
                        reason=None,
                    )
                db.commit()
                return "committed"
            except LifecycleError as exc:
                return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: close(), range(2)))
    assert sorted(results) == ["committed", "project.lifecycle_conflict"]
    with Session(engine) as db:
        project = db.get(Project, project_id)
        assert project is not None
        assert project.lifecycle_revision == 1
        assert (
            len(
                db.scalars(
                    select(AuditLog).where(
                        AuditLog.project_id == project_id,
                        AuditLog.event_type == "project.closed",
                    )
                ).all()
            )
            == 1
        )
