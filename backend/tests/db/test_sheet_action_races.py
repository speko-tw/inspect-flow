"""查驗單動作的實際鎖競爭（SHT-R50、R51、AC49、AC56）。

每個案例讓第一個請求在取得真正的鎖之後停住（`LockRace` 在 SQL 層設鎖點，
不用睡眠），第二個請求被阻擋；放行後驗證：沒有死結、結果只有兩種合理
順序之一、輸家的狀態碼與錯誤碼正確、現場已填內容沒有靜默消失、稽核筆數
與最後的資料一致。PostgreSQL 另驗被阻擋者的 PID；SQLite 驗寫入呼叫在
持鎖期間無法返回。
"""

from collections.abc import Callable, Generator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import get_ident
from typing import Any
from uuid import UUID

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from alembic import command
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.engine import (
    create_engine_from_settings,
    dispose_engine,
    get_engine,
)
from app.main import create_app
from app.models import AuditLog, InspectionResult, InspectionTask, ResultDraft
from tests.api.test_completion_validation import _ready
from tests.api.test_inspection_planning_api import (
    _dispatched_field_task,
    _planning_world,
)
from tests.api.test_results_write import _result_world
from tests.db.sheet_open_race_probe import LockRace

_BACKEND_DIR = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def dispose_shared_engine() -> Generator[None, None, None]:
    dispose_engine()
    try:
        yield
    finally:
        dispose_engine()


@pytest.fixture
def engine(db_url: str) -> Generator[Engine, None, None]:
    command.upgrade(Config(str(_BACKEND_DIR / "alembic.ini")), "head")
    db_engine = create_engine_from_settings(db_url)
    try:
        yield db_engine
    finally:
        db_engine.dispose()
        dispose_engine()


@pytest.fixture
def db_session(engine: Engine) -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session


@pytest.fixture
def make_client() -> Callable[[], TestClient]:
    def create_client() -> TestClient:
        return TestClient(create_app(), base_url="https://testserver")

    return create_client


# --------------------------------------------------------------------
# 共用
# --------------------------------------------------------------------


def _task_lock(dialect: str):
    """單列鎖的實際 SQL：PostgreSQL `FOR UPDATE`，SQLite 的 no-op UPDATE。"""

    def match(sql: str) -> bool:
        if dialect == "sqlite":
            return sql.lstrip().startswith("UPDATE inspection_tasks SET ")
        return "FROM inspection_tasks" in sql and "FOR UPDATE" in sql

    return match


def _lifecycle_lock(dialect: str):
    """專案生命週期鎖：PostgreSQL advisory lock，SQLite no-op UPDATE。"""

    def match(sql: str) -> bool:
        if dialect == "sqlite":
            return sql.lstrip().startswith(
                "UPDATE projects SET lifecycle_revision"
            )
        return "pg_advisory_xact_lock" in sql

    return match


def _as(make_client, db_session, user) -> TestClient:
    """每個執行緒自己的客戶端與登入。"""
    _, token = create_session(db_session, user)
    db_session.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


class _ArrivalRace(LockRace):
    """先到的請求持鎖，後到的被擋。

    API 請求在 TestClient 與執行緒池的別的執行緒裡跑，沒辦法像直接呼叫服務層
    那樣用執行緒區域變數標角色；改成「第一個執行到鎖的 SQL 的執行緒」就是
    先到者，由測試控制誰先送出請求。
    """

    def __init__(self, engine, lead_match, trail_match):
        super().__init__(engine, None, lead_match, trail_match)
        self.lead_thread = None

    def before(self, conn, cursor, sql, params, context, many):
        if (
            self.held.is_set()
            and get_ident() != self.lead_thread
            and not self.competing.is_set()
            and (
                self.trail_sql(sql)
                if self.engine.dialect.name == "postgresql"
                else sql.lstrip().startswith(("UPDATE ", "DELETE ", "INSERT "))
            )
        ):
            self.trace["sql"] = sql
            if self.engine.dialect.name == "postgresql":
                self.trace["waiter"] = cursor.connection.info.backend_pid
            self.competing.set()

    def after(self, conn, cursor, sql, params, context, many):
        if not self.held.is_set() and self.lead_sql(sql):
            self.lead_thread = get_ident()
            if self.engine.dialect.name == "postgresql":
                self.trace["holder"] = cursor.connection.info.backend_pid
            self.held.set()
            assert self.release.wait(30), "第一個請求未被釋放"
        elif (
            self.held.is_set()
            and get_ident() != self.lead_thread
            and sql == self.trace.get("sql")
        ):
            self.returned.set()


def _race(engine, first, ops, *, locks, capsys) -> dict[str, Any]:
    """先到的請求持鎖停住，後到的被阻擋，放行後回傳兩邊的結果。

    `ops` 是 `{名稱: 無參數函式}`，恰好兩個；`first` 是先送出的名稱。
    """
    second = next(name for name in ops if name != first)
    app_engine = get_engine()
    dialect = app_engine.dialect.name
    if callable(locks):
        lead_match = trail_match = locks(dialect)
    else:
        lead_match, trail_match = locks[first](dialect), locks[second](dialect)
    with _ArrivalRace(app_engine, lead_match, trail_match) as race:
        with ThreadPoolExecutor(max_workers=2) as pool:
            lead = pool.submit(ops[first])
            try:
                assert race.held.wait(20), "第一個請求沒有取得鎖"
                trail = pool.submit(ops[second])
                with capsys.disabled():
                    race.confirm_wait()
            finally:
                race.release.set()
            return {first: lead.result(60), second: trail.result(60)}


def _codes(response) -> str | None:
    body = response.json() if response.content else {}
    return (body.get("error") or {}).get("code")


def _events(db: Session, task_id: UUID, event_type: str) -> int:
    db.expire_all()
    return (
        db.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.task_id == task_id,
                AuditLog.event_type == event_type,
            )
        )
        or 0
    )


def _task(db: Session, task_id: UUID) -> InspectionTask | None:
    db.expire_all()
    return db.get(InspectionTask, task_id)


def _must(db: Session, task_id: UUID) -> InspectionTask:
    task = _task(db, task_id)
    assert task is not None
    return task


def _count(db: Session, model, task_id: UUID) -> int:
    db.expire_all()
    return (
        db.scalar(
            select(func.count())
            .select_from(model)
            .where(model.task_id == task_id)
        )
        or 0
    )


ORDERS = pytest.mark.parametrize("first", [0, 1])


# --------------------------------------------------------------------
# 完成 vs 作廢
# --------------------------------------------------------------------


@ORDERS
def test_complete_vs_cancel(
    engine, db_session, make_client, monkeypatch, tmp_path, capsys, first
):
    world = _result_world(db_session, make_client)
    _ready(world, monkeypatch, tmp_path)
    task_id = UUID(world["task_id"])
    path = f"/api/v1/inspection-tasks/{task_id}"
    inspector = _as(make_client, db_session, world["field_user"])
    manager = _as(make_client, db_session, world["admin_user"])
    ops = {
        "complete": lambda: inspector.post(path + ":complete"),
        "cancel": lambda: manager.post(
            path + ":cancel", json={"reason": "DEMO 競爭"}
        ),
    }
    order = ("complete", "cancel")[first], ("complete", "cancel")[1 - first]
    results = _race(engine, order[0], ops, locks=_task_lock, capsys=capsys)
    done, voided = results["complete"], results["cancel"]
    task = _must(db_session, task_id)
    assert task is not None and task.status == "CANCELLED"
    assert voided.status_code == 200, voided.text
    if order[0] == "complete":
        # 先完成再作廢（已完成的單由經理作廢）：兩個都生效，順序一致。
        assert done.status_code == 200, done.text
        assert task.cancelled_from_status == "COMPLETED"
        assert task.completed_at is not None
    else:
        # 先作廢：完成被擋，單上不會留下完成資料。
        assert done.status_code == 409, done.text
        assert _codes(done) == "inspection_task.invalid_transition"
        assert task.cancelled_from_status == "IN_PROGRESS"
        assert task.completed_at is None and task.completed_by is None
    # 現場已填的結果完整保留，作廢事件剛好一筆。
    assert _count(db_session, InspectionResult, task_id) == 3
    assert _events(db_session, task_id, "inspection_task.cancelled") == 1


# --------------------------------------------------------------------
# 開始 vs 改派
# --------------------------------------------------------------------


@ORDERS
def test_start_vs_assign(engine, db_session, make_client, capsys, first):
    world = _planning_world(db_session, make_client)
    _, task_id_text = _dispatched_field_task(
        world, "DEMO 競爭", world["field_user"].id
    )
    task_id = UUID(task_id_text)
    path = f"/api/v1/inspection-tasks/{task_id}"
    inspector = _as(make_client, db_session, world["field_user"])
    manager = _as(make_client, db_session, world["admin_user"])
    before = _must(db_session, task_id).row_version
    ops = {
        "start": lambda: inspector.post(path + ":start"),
        "assign": lambda: manager.post(
            path + ":assign",
            json={"assignee_id": str(world["field_user_two"].id)},
        ),
    }
    names = ("start", "assign")
    results = _race(engine, names[first], ops, locks=_task_lock, capsys=capsys)
    # 改派在待填與進行中都允許，所以兩個順序都兩邊成功，沒有遺失更新。
    assert results["start"].status_code == 200, results["start"].text
    assert results["assign"].status_code == 200, results["assign"].text
    task = _must(db_session, task_id)
    assert task.status == "IN_PROGRESS"
    assert task.assignee_id == world["field_user_two"].id
    # 實際開始的人是按下開始的人，不是被改派的人（SHT-R57）。
    assert task.started_by == world["field_user"].id
    assert task.row_version >= before + 1
    assert _events(db_session, task_id, "inspection_task.assigned") == 1


# --------------------------------------------------------------------
# 存草稿 vs 刪除
# --------------------------------------------------------------------


@ORDERS
def test_draft_save_vs_delete(engine, db_session, make_client, capsys, first):
    world = _result_world(db_session, make_client)
    task_id = UUID(world["task_id"])
    point = world["points"][0].source_point_id
    inspector = _as(make_client, db_session, world["field_user"])
    manager = _as(make_client, db_session, world["admin_user"])
    ops = {
        "draft": lambda: inspector.put(
            f"/api/v1/inspection-tasks/{task_id}/result-drafts/{point}",
            json={"expected_version": None, "comment": "DEMO 現場暫存"},
        ),
        "delete": lambda: manager.delete(
            f"/api/v1/inspection-tasks/{task_id}"
        ),
    }
    names = ("draft", "delete")
    results = _race(engine, names[first], ops, locks=_task_lock, capsys=capsys)
    drafts = _count(db_session, ResultDraft, task_id)
    if names[first] == "draft":
        # 暫存先到：刪除看到紀錄而拒絕，現場內容原封不動。
        assert results["draft"].status_code == 201, results["draft"].text
        assert results["delete"].status_code == 409
        assert _codes(results["delete"]) == "inspection_task.has_record"
        assert results["delete"].json()["error"]["details"]["drafts"] == 1
        assert _task(db_session, task_id) is not None and drafts == 1
        assert _events(db_session, task_id, "inspection_task.deleted") == 0
    else:
        # 刪除先到：暫存找不到單，沒有孤兒草稿。
        assert results["delete"].status_code == 204, results["delete"].text
        assert results["draft"].status_code == 404
        assert _codes(results["draft"]) == "resource.not_found"
        assert _task(db_session, task_id) is None and drafts == 0
        assert _events(db_session, task_id, "inspection_task.deleted") == 1


# --------------------------------------------------------------------
# 存草稿 vs PATCH、兩人同時 PATCH
# --------------------------------------------------------------------


@ORDERS
def test_draft_save_vs_patch(engine, db_session, make_client, capsys, first):
    world = _result_world(db_session, make_client)
    task_id = UUID(world["task_id"])
    path = f"/api/v1/inspection-tasks/{task_id}"
    point = world["points"][0].source_point_id
    inspector = _as(make_client, db_session, world["field_user"])
    manager = _as(make_client, db_session, world["admin_user"])
    version = _must(db_session, task_id).row_version
    ops = {
        "draft": lambda: inspector.put(
            f"{path}/result-drafts/{point}",
            json={"expected_version": None, "comment": "DEMO 現場暫存"},
        ),
        "patch": lambda: manager.patch(
            path, json={"expected_row_version": version, "name": "DEMO 內業改"}
        ),
    }
    names = ("draft", "patch")
    results = _race(engine, names[first], ops, locks=_task_lock, capsys=capsys)
    task = _must(db_session, task_id)
    # 現場的暫存不論順序都保留。
    assert results["draft"].status_code == 201, results["draft"].text
    assert _count(db_session, ResultDraft, task_id) == 1
    if names[first] == "draft":
        # 暫存推進了版本：內業的修改被擋，回目前內容供一鍵重送。
        loser = results["patch"]
        assert loser.status_code == 409
        assert _codes(loser) == "inspection_task.version_conflict"
        assert loser.json()["current"]["row_version"] > version
        assert task.name != "DEMO 內業改"
        assert _events(db_session, task_id, "inspection_task.updated") == 0
    else:
        assert results["patch"].status_code == 200, results["patch"].text
        assert task.name == "DEMO 內業改"
        assert _events(db_session, task_id, "inspection_task.updated") == 1


@ORDERS
def test_two_patches_at_the_same_version(
    engine, db_session, make_client, capsys, first
):
    world = _planning_world(db_session, make_client)
    _, task_id_text = _dispatched_field_task(
        world, "DEMO 雙改", world["field_user"].id
    )
    task_id = UUID(task_id_text)
    path = f"/api/v1/inspection-tasks/{task_id}"
    one = _as(make_client, db_session, world["admin_user"])
    two = _as(make_client, db_session, world["admin_user"])
    version = _must(db_session, task_id).row_version
    ops = {
        "one": lambda: one.patch(
            path, json={"expected_row_version": version, "name": "DEMO 甲"}
        ),
        "two": lambda: two.patch(
            path, json={"expected_row_version": version, "name": "DEMO 乙"}
        ),
    }
    names = ("one", "two")
    results = _race(engine, names[first], ops, locks=_task_lock, capsys=capsys)
    winner, loser = names[first], names[1 - first]
    assert results[winner].status_code == 200, results[winner].text
    assert results[loser].status_code == 409
    assert _codes(results[loser]) == "inspection_task.version_conflict"
    task = _must(db_session, task_id)
    assert task.name == ("DEMO 甲" if winner == "one" else "DEMO 乙")
    assert task.row_version == version + 1
    # 輸家拿到贏家的內容，可直接帶新版重送。
    assert results[loser].json()["current"]["name"] == task.name
    assert _events(db_session, task_id, "inspection_task.updated") == 1


# --------------------------------------------------------------------
# 專案結案 vs 改派
# --------------------------------------------------------------------


@ORDERS
def test_project_close_vs_assign(
    engine, db_session, make_client, capsys, first
):
    world = _planning_world(db_session, make_client)
    _, task_id_text = _dispatched_field_task(
        world, "DEMO 結案", world["field_user"].id
    )
    task_id = UUID(task_id_text)
    project_id = world["project"].id
    manager = _as(make_client, db_session, world["admin_user"])
    closer = _as(make_client, db_session, world["admin_user"])
    revision = closer.get(f"/api/v1/projects/{project_id}/lifecycle").json()[
        "revision"
    ]
    ops = {
        "assign": lambda: manager.post(
            f"/api/v1/inspection-tasks/{task_id}:assign",
            json={"assignee_id": str(world["field_user_two"].id)},
        ),
        "close": lambda: closer.post(
            f"/api/v1/projects/{project_id}/lifecycle",
            json={"state": "CLOSED", "expected_revision": revision},
        ),
    }
    names = ("assign", "close")
    results = _race(
        engine, names[first], ops, locks=_lifecycle_lock, capsys=capsys
    )
    task = _must(db_session, task_id)
    if names[first] == "assign":
        # 改派先到：兩個都成功，結案看到的是改派後的資料。
        assert results["assign"].status_code == 200, results["assign"].text
        assert results["close"].status_code == 200, results["close"].text
        assert task.assignee_id == world["field_user_two"].id
        assert _events(db_session, task_id, "inspection_task.assigned") == 1
    else:
        # 結案先到：改派被唯讀擋下，資料與稽核都不動。
        assert results["close"].status_code == 200, results["close"].text
        assert results["assign"].status_code == 409
        assert _codes(results["assign"]) == "project.closed"
        assert task.assignee_id == world["field_user"].id
        assert _events(db_session, task_id, "inspection_task.assigned") == 0


# --------------------------------------------------------------------
# 恢復 vs 刪除
# --------------------------------------------------------------------


@ORDERS
def test_restore_vs_delete(engine, db_session, make_client, capsys, first):
    world = _planning_world(db_session, make_client)
    _, task_id_text = _dispatched_field_task(
        world, "DEMO 恢復", world["field_user"].id
    )
    task_id = UUID(task_id_text)
    path = f"/api/v1/inspection-tasks/{task_id}"
    setup = _as(make_client, db_session, world["admin_user"])
    cancelled = setup.post(path + ":cancel", json={"reason": "DEMO"})
    assert cancelled.status_code == 200, cancelled.text
    restorer = _as(make_client, db_session, world["admin_user"])
    deleter = _as(make_client, db_session, world["admin_user"])
    ops = {
        "restore": lambda: restorer.post(path + ":restore"),
        "delete": lambda: deleter.delete(path),
    }
    names = ("restore", "delete")
    results = _race(engine, names[first], ops, locks=_task_lock, capsys=capsys)
    assert results["delete"].status_code == 204, results["delete"].text
    assert _task(db_session, task_id) is None
    assert _events(db_session, task_id, "inspection_task.deleted") == 1
    if names[first] == "restore":
        # 先恢復成待填（沒有紀錄、可刪），再被刪除。
        assert results["restore"].status_code == 200, results["restore"].text
        assert _events(db_session, task_id, "inspection_task.restored") == 1
    else:
        # 先刪除：恢復找不到單，沒有半套資料。
        assert results["restore"].status_code == 404
        assert _codes(results["restore"]) == "resource.not_found"
        assert _events(db_session, task_id, "inspection_task.restored") == 0


# --------------------------------------------------------------------
# 作廢 vs 報告收錄（SHT-R45、RPT-R42；審查必修 1）
# --------------------------------------------------------------------


def _report_lock(dialect: str):
    def match(sql: str) -> bool:
        if dialect == "sqlite":
            return sql.lstrip().startswith("UPDATE reports SET ")
        return "FROM reports" in sql and "FOR UPDATE" in sql

    return match


def _project_write(dialect: str):
    """專案列的寫入鎖（建立報告用）。"""

    def match(sql: str) -> bool:
        return sql.lstrip().startswith("UPDATE projects SET updated_at")

    return match


def _project_share(dialect: str):
    """作廢鎖單之後共享鎖專案列。"""

    def match(sql: str) -> bool:
        if dialect == "sqlite":
            return sql.lstrip().startswith("UPDATE projects SET updated_at")
        return "FROM projects" in sql and "FOR SHARE" in sql

    return match


def _report_world(db_session, make_client):
    from tests.services.test_report_selection import _world as report_world

    admin = _planning_world(db_session, make_client)["admin_user"]
    data = report_world(db_session, admin)
    db_session.commit()
    task = data["task"]
    return data, task, admin


def _item_selection(data) -> list[dict]:
    return [
        {
            "selection_type": "inspection_item",
            "source_record_id": str(data["task_item"].id),
            "selected": True,
        }
    ]


def _selected(db: Session, report_id: UUID) -> int:
    from app.models import ReportSelection

    db.expire_all()
    return (
        db.scalar(
            select(func.count())
            .select_from(ReportSelection)
            .where(
                ReportSelection.report_id == report_id,
                ReportSelection.selected.is_(True),
            )
        )
        or 0
    )


@ORDERS
def test_cancel_vs_report_selection(
    engine, db_session, make_client, capsys, first
):
    """作廢與「把這張單收進既有報告」搶同一份報告：只有一方生效。"""
    data, task, admin = _report_world(db_session, make_client)
    report_id = data["report"].id
    project_id = data["project"].id
    base = f"/api/v1/projects/{project_id}/reports/{report_id}"
    cancel_client = _as(make_client, db_session, admin)
    report_client = _as(make_client, db_session, admin)
    revision = report_client.get(base).json()["form_revision"]
    ops = {
        "cancel": lambda: cancel_client.post(
            f"/api/v1/inspection-tasks/{task.id}:cancel",
            json={"reason": "DEMO 競爭"},
        ),
        "select": lambda: report_client.put(
            base + "/selections",
            json={
                "expected_form_revision": revision,
                "selections": _item_selection(data),
            },
        ),
    }
    names = ("cancel", "select")
    results = _race(
        engine, names[first], ops, locks=_report_lock, capsys=capsys
    )
    current = _must(db_session, task.id)
    if names[first] == "cancel":
        # 作廢先到：單作廢成功，報告晚到的收錄被擋（單已不可選）。
        assert results["cancel"].status_code == 200, results["cancel"].text
        assert current.status == "CANCELLED"
        assert results["select"].status_code == 422, results["select"].text
        assert _selected(db_session, report_id) == 0
    else:
        # 收錄先到：作廢看到收錄而回 409，單維持已完成，收錄保留。
        assert results["select"].status_code == 200, results["select"].text
        assert results["cancel"].status_code == 409, results["cancel"].text
        assert _codes(results["cancel"]) == "inspection_task.in_issued_report"
        assert current.status == "COMPLETED"
        assert _selected(db_session, report_id) == 1
    # 沒有「單已作廢、報告仍收著」的情況；作廢事件與結果一致。
    cancelled = _events(db_session, task.id, "inspection_task.cancelled")
    assert cancelled == (1 if current.status == "CANCELLED" else 0)
    assert not (
        current.status == "CANCELLED" and _selected(db_session, report_id)
    )


@ORDERS
def test_cancel_vs_report_created_from_a_selection(
    engine, db_session, make_client, capsys, first
):
    """作廢與「從挑選範圍直接建立新報告」：新報告不在作廢先鎖的集合內，要靠
    專案列的鎖互斥。"""
    data, task, admin = _report_world(db_session, make_client)
    project_id = data["project"].id
    cancel_client = _as(make_client, db_session, admin)
    report_client = _as(make_client, db_session, admin)
    ops = {
        "cancel": lambda: cancel_client.post(
            f"/api/v1/inspection-tasks/{task.id}:cancel",
            json={"reason": "DEMO 競爭"},
        ),
        "create": lambda: report_client.post(
            f"/api/v1/projects/{project_id}/reports",
            json={
                "template_version_id": str(data["report"].template_version_id),
                "selections": _item_selection(data),
            },
        ),
    }
    names = ("cancel", "create")
    results = _race(
        engine,
        names[first],
        ops,
        locks={"cancel": _project_share, "create": _project_write},
        capsys=capsys,
    )
    current = _must(db_session, task.id)
    from app.models import ReportSelection

    db_session.expire_all()
    included = db_session.scalar(
        select(func.count())
        .select_from(ReportSelection)
        .where(
            ReportSelection.source_record_id == data["task_item"].id,
            ReportSelection.selected.is_(True),
        )
    )
    if names[first] == "cancel":
        assert results["cancel"].status_code == 200, results["cancel"].text
        assert current.status == "CANCELLED"
        assert results["create"].status_code in (409, 422), results[
            "create"
        ].text
        assert included == 0
    else:
        assert results["create"].status_code == 201, results["create"].text
        assert results["cancel"].status_code == 409, results["cancel"].text
        assert _codes(results["cancel"]) == "inspection_task.in_issued_report"
        assert current.status == "COMPLETED" and included == 1
