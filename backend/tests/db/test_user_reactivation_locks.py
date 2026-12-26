"""帳號恢復與報告收尾的單／專案鎖必須同序，避免互相等待。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event, local
from time import monotonic

import pytest
from sqlalchemy import event, text
from sqlalchemy.orm import Session

from app.db.clock import utc_now
from app.models import InspectionTask, ProjectMember, User
from app.services.report_generation import _lock_source_for_completion
from app.services.report_state import _lock_project
from app.services.user_lifecycle import reactivate_user
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import create_project
from tests.services.conftest import engine as engine
from tests.services.conftest import migrated_url as migrated_url
from tests.services.conftest import operator as operator
from tests.services.conftest import session as session
from tests.sheet_fixtures import make_sheet_task


@pytest.mark.parametrize("first", ["restore", "report"])
def test_reactivation_and_report_completion_use_one_lock_order(
    engine, session, operator, first, capsys
):
    """雙向交錯真實恢復與報告來源鎖；PG 額外驗證真正的 blocker。"""
    target = create_root_user_with_company(session, "DEMO-RESTORE")
    target.is_active = False
    target.account_activation = "ready"
    project = create_project(
        session,
        project_code="DEMO-RESTORE",
        name="DEMO 恢復",
        client_name="示範公司",
        site_location="DEMO",
    )
    session.flush()
    audit = {"created_by": operator.id, "updated_by": operator.id}
    session.add(
        ProjectMember(
            project_id=project.id, user_id=target.id, role="manager", **audit
        )
    )
    task = make_sheet_task(
        project_id=project.id,
        name="DEMO 待填",
        status="PENDING",
        assignee_id=target.id,
        dispatched_at=utc_now(),
        **audit,
    )
    session.add(task)
    session.flush()
    target_id, project_id, task_id = target.id, project.id, task.id
    session.commit()
    held, competing, release = Event(), Event(), Event()
    role = local()
    trace = {}

    def lock_sql(statement):
        sql = statement.lstrip()
        if engine.dialect.name == "postgresql":
            return sql.startswith("SELECT inspection_tasks.") and (
                "FOR UPDATE" in sql or "FOR SHARE" in sql
            )
        table = "inspection_tasks" if first == "restore" else "projects"
        return sql.startswith(f"UPDATE {table} SET ")

    def before(conn, cursor, statement, _params, _context, _many):
        if (
            held.is_set()
            and getattr(role, "name", None) != first
            and (
                lock_sql(statement)
                if engine.dialect.name == "postgresql"
                else statement.lstrip().startswith("UPDATE ")
            )
        ):
            if engine.dialect.name == "postgresql":
                trace["waiter"] = cursor.connection.info.backend_pid
                trace["sql"] = statement
            competing.set()

    def after(conn, cursor, statement, _params, _context, _many):
        if getattr(role, "name", None) == first and lock_sql(statement):
            if held.is_set():
                return
            if engine.dialect.name == "postgresql":
                trace["holder"] = cursor.connection.info.backend_pid
            held.set()
            assert release.wait(20), "未啟動競爭流程"

    def run(name):
        role.name = name
        with Session(engine) as transaction:
            if name == "restore":
                reactivate_user(
                    transaction,
                    user_id=target_id,
                    project_ids=[project_id],
                    task_ids=[],
                )
            else:
                # 使用報告收尾正式共用鎖入口，不在測試另造一套鎖序。
                _lock_source_for_completion(transaction, project_id)
                _lock_project(transaction, project_id)
            transaction.commit()

    event.listen(engine, "before_cursor_execute", before)
    event.listen(engine, "after_cursor_execute", after)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(run, first)
            assert held.wait(10), "首流程未取得實際資料列鎖"
            trail = pool.submit(
                run, "report" if first == "restore" else "restore"
            )
            try:
                assert competing.wait(10), "未觀察到競爭 SQL"
                if engine.dialect.name == "postgresql":
                    deadline = monotonic() + 10
                    observed = None
                    with engine.connect().execution_options(
                        isolation_level="AUTOCOMMIT"
                    ) as probe:
                        assert probe.exec_driver_sql(
                            "SELECT current_database()"
                        ).scalar()
                        while monotonic() < deadline:
                            observed = probe.execute(
                                text(
                                    "SELECT wait_event_type, query, "
                                    "pg_blocking_pids(pid) AS blockers "
                                    "FROM pg_stat_activity WHERE pid=:pid"
                                ),
                                {"pid": trace["waiter"]},
                            ).one_or_none()
                            if (
                                observed is not None
                                and observed.wait_event_type == "Lock"
                                and trace["holder"] in observed.blockers
                                and trace["sql"].startswith(observed.query)
                            ):
                                break
                            release.wait(0.01)
                        else:
                            raise AssertionError(
                                f"未驗到 PG 單鎖等待：{observed}"
                            )
                        with capsys.disabled():
                            print(
                                f"DEMO {first}: PostgreSQL task lock verified"
                            )
            finally:
                release.set()
            lead.result(20)
            trail.result(20)
    finally:
        release.set()
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "after_cursor_execute", after)
    with Session(engine) as verify:
        restored = verify.get(User, target_id)
        saved = verify.get(InspectionTask, task_id)
        assert restored is not None and restored.is_active
        assert saved is not None and saved.assignee_id is None
        assert saved.status == "PENDING"
