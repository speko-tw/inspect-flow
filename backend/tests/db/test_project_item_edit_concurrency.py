"""PostgreSQL concurrency coverage for concurrent project item edits."""

from collections.abc import Callable, Generator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event, Lock
from time import monotonic
from uuid import UUID, uuid4

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, select, text
from sqlalchemy.orm import Session

from alembic import command
from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db.engine import (
    create_engine_from_settings,
    dispose_engine,
    get_engine,
)
from app.main import create_app
from app.models import (
    AuditLog,
    ProjectEvidenceRequirement,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ProjectInspectionPoint,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TemplateCategory,
    TemplateItem,
    TemplateSystem,
)
from tests.api.test_inspection_planning_api import (
    _create_sheet,
    _planning_world,
)

_BACKEND_DIR = Path(__file__).resolve().parents[2]


def _content_version_for_patch(client: TestClient, item_url: str) -> str:
    """從既有清單契約讀取指定檢查表的開啟版本。"""
    list_url = item_url.rsplit("/", 1)[0]
    response = client.get(list_url, params={"include": "points"})
    assert response.status_code == 200, response.text
    item_id = item_url.rsplit("/", 1)[1]
    item = next(
        row for row in response.json()["items"] if row["id"] == item_id
    )
    return item["content_version"]


def _token_for_patch(
    client: TestClient, item_url: str, body: dict[str, object]
) -> str:
    """只為成功預覽補入開啟版本，負向請求仍由呼叫端明確提供。"""
    body.setdefault(
        "content_version", _content_version_for_patch(client, item_url)
    )
    preview = client.post(item_url + ":preview-change", json=body)
    assert preview.status_code == 200, preview.text
    return preview.json()["preview_token"]


def test_project_item_patch_can_swap_point_sequences_on_postgresql(
    engine: Engine,
    db_session: Session,
    make_client: Callable[[], TestClient],
) -> None:
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL immediate unique constraints")

    world = _planning_world(db_session, make_client)
    item = world["item"]
    project = world["project"]
    admin = world["admin"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    initial_body: dict[str, object] = {
        "content_version": _content_version_for_patch(admin, item_url),
        "inspection_points": [
            {
                "sequence": sequence,
                "title": f"點位 {sequence}",
                "instruction": "初始說明",
                "text_standard": {"text": "初始標準"},
                "measurement_fields": [],
                "evidence_requirements": [{"min_count": 1}],
            }
            for sequence in (1, 2)
        ],
    }
    preview = world["admin"].post(
        item_url + ":preview-change", json=initial_body
    )
    assert preview.status_code == 200, preview.text
    initial_body["preview_token"] = preview.json()["preview_token"]
    initial = admin.patch(item_url, json=initial_body)
    assert initial.status_code == 200, initial.text
    points = initial.json()["inspection_points"]

    swapped_body: dict[str, object] = {
        "content_version": initial.json()["content_version"],
        "inspection_points": [
            {
                "id": point["id"],
                "sequence": 3 - point["sequence"],
                "title": point["title"],
                "instruction": point["instruction"],
                "text_standard": point["text_standard"],
                "numeric_standard": None,
                "measurement_fields": [],
                "evidence_requirements": [{"min_count": 1}],
            }
            for point in points
        ],
    }
    preview = world["admin"].post(
        item_url + ":preview-change", json=swapped_body
    )
    assert preview.status_code == 200, preview.text
    swapped_body["preview_token"] = preview.json()["preview_token"]
    swapped = admin.patch(item_url, json=swapped_body)
    assert swapped.status_code == 200, swapped.text
    assert {
        point["id"]: point["sequence"]
        for point in swapped.json()["inspection_points"]
    } == {point["id"]: 3 - point["sequence"] for point in points}
    stored_sequences = dict(
        db_session.execute(
            select(
                ProjectInspectionPoint.id, ProjectInspectionPoint.sequence
            ).where(
                ProjectInspectionPoint.project_inspection_item_id == item.id
            )
        ).all()
    )
    assert stored_sequences == {
        UUID(point["id"]): 3 - point["sequence"] for point in points
    }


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


def _open_sheet(client, project_id, item_id, name):
    return client.post(
        f"/api/v1/projects/{project_id}/inspection-tasks:create-batch",
        json={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": name,
                    "inspection_type": "TEST",
                    "system": {"name": "DEMO"},
                    "checklist_id": str(item_id),
                    "locations": [{"zone_id": None}],
                }
            ],
        },
        headers={"Idempotency-Key": str(uuid4())},
    )


def test_concurrent_project_item_patches_preserve_revision_history(
    engine: Engine,
    db_session: Session,
    make_client: Callable[[], TestClient],
) -> None:
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row-level SELECT FOR UPDATE")

    world = _planning_world(db_session, make_client)
    item = world["item"]
    project = world["project"]
    _create_sheet(
        world,
        "並行修改任務",
        checklist_id=item.id,
    )

    _, first_token = create_session(db_session, world["admin_user"])
    _, second_token = create_session(db_session, world["admin_user"])
    db_session.commit()
    clients = [make_client(), make_client()]
    for client, token in zip(
        clients, (first_token, second_token), strict=True
    ):
        client.cookies.set(SESSION_COOKIE_NAME, token)

    barrier = Barrier(2)
    app_engine = get_engine()
    second_lock_attempted = Event()
    event_lock = Lock()
    lock_events: list[str] = []
    item_lock_connection_ids: set[int] = set()
    first_connection_id: int | None = None
    second_connection_id: int | None = None
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    content_version = _content_version_for_patch(world["admin"], item_url)
    preview = world["admin"].post(
        item_url + ":preview-change",
        json={"title": "並行修改甲", "content_version": content_version},
    )
    preview_token = preview.json()["preview_token"]

    def is_item_lock(statement: str) -> bool:
        # #435 名稱檢查鎖先於來源項目鎖，仍驗證後到交易等待先到者提交。
        return "pg_advisory_xact_lock(" in statement.lower()

    def before_cursor_execute(
        connection, cursor, statement, parameters, context, executemany
    ) -> None:
        nonlocal first_connection_id, second_connection_id
        if not is_item_lock(statement):
            return
        connection_id = id(connection)
        with event_lock:
            item_lock_connection_ids.add(connection_id)
            if first_connection_id is None:
                first_connection_id = connection_id
            elif second_connection_id is None:
                second_connection_id = connection_id
                assert second_connection_id != first_connection_id
                lock_events.append("second_lock_attempted")
                second_lock_attempted.set()
            else:
                assert connection_id == second_connection_id

    def after_cursor_execute(
        connection, cursor, statement, parameters, context, executemany
    ) -> None:
        if not is_item_lock(statement):
            return
        connection_id = id(connection)
        if connection_id == first_connection_id:
            with event_lock:
                lock_events.append("first_lock_acquired")
            assert second_lock_attempted.wait(timeout=10)
            return
        assert connection_id == second_connection_id
        with event_lock:
            lock_events.append("second_lock_acquired")

    def on_commit(connection) -> None:
        connection_id = id(connection)
        if connection_id == first_connection_id:
            with event_lock:
                lock_events.append("first_transaction_commit")

    def patch(client: TestClient, title: str):
        barrier.wait(timeout=10)
        return client.patch(
            item_url,
            json={
                "title": title,
                "content_version": content_version,
                "reinspect": False,
                "apply_to_open_sheets": True,
                "preview_token": preview_token,
            },
        )

    event.listen(app_engine, "before_cursor_execute", before_cursor_execute)
    event.listen(app_engine, "after_cursor_execute", after_cursor_execute)
    event.listen(app_engine, "commit", on_commit)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(
                executor.map(
                    lambda args: patch(*args),
                    zip(clients, ("並行修改甲", "並行修改甲"), strict=True),
                )
            )
    finally:
        event.remove(
            app_engine, "before_cursor_execute", before_cursor_execute
        )
        event.remove(app_engine, "after_cursor_execute", after_cursor_execute)
        event.remove(app_engine, "commit", on_commit)

    assert sorted(response.status_code for response in responses) == [
        200,
        409,
    ], [response.text for response in responses]
    assert len(item_lock_connection_ids) == 2
    assert first_connection_id != second_connection_id
    second_attempt = lock_events.index("second_lock_attempted")
    first_commit = lock_events.index("first_transaction_commit")
    second_acquire = lock_events.index("second_lock_acquired")
    assert second_attempt < first_commit < second_acquire

    db_session.expire_all()
    stored_item = db_session.get(ProjectInspectionItem, item.id)
    assert stored_item is not None
    assert stored_item.standard_revision == 2
    assert stored_item.title == "並行修改甲"
    conflict = next(
        response for response in responses if response.status_code == 409
    )
    assert conflict.json()["error"]["code"] == (
        "project_inspection_item.changed"
    )

    changes = db_session.scalars(
        select(ProjectInspectionItemChange)
        .where(
            ProjectInspectionItemChange.project_inspection_item_id == item.id
        )
        .order_by(ProjectInspectionItemChange.after_revision)
    ).all()
    assert [
        (change.before_revision, change.after_revision) for change in changes
    ] == [(1, 2)]

    task_item = db_session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.project_inspection_item_id == item.id
        )
    )
    assert task_item is not None
    snapshot = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert snapshot is not None
    assert snapshot.title == stored_item.title
    assert snapshot.source_standard_revision == 2

    events = db_session.scalars(
        select(AuditLog).where(
            AuditLog.event_type == "project_inspection_item.updated",
            AuditLog.entity_id == item.id,
        )
    ).all()
    assert len(events) == 1
    event_titles = set()
    for audit_event in events:
        assert isinstance(audit_event.after, dict)
        event_titles.add(audit_event.after["title"])
    assert event_titles in ({"並行修改甲"}, {"並行修改乙"})


@pytest.mark.parametrize("first_writer", ["task_create", "item_patch"])
def test_task_creation_and_item_patch_serialize_snapshot_sources(
    engine: Engine,
    db_session: Session,
    make_client: Callable[[], TestClient],
    first_writer: str,
) -> None:
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row-level locks")

    world = _planning_world(db_session, make_client)
    item = world["item"]
    project = world["project"]
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    content_version = _content_version_for_patch(world["admin"], item_url)
    preview = world["admin"].post(
        item_url + ":preview-change",
        json={"title": "並行後標準", "content_version": content_version},
    )
    preview_token = preview.json()["preview_token"]

    _, patch_token = create_session(db_session, world["admin_user"])
    _, create_token = create_session(db_session, world["admin_user"])
    db_session.commit()
    patch_client, create_client = make_client(), make_client()
    patch_client.cookies.set(SESSION_COOKIE_NAME, patch_token)
    create_client.cookies.set(SESSION_COOKIE_NAME, create_token)
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    create_lock_acquired = Event()
    create_lock_attempted = Event()
    patch_lock_attempted = Event()
    patch_lock_acquired = Event()
    lock_wait_confirmed = Event()
    release_first_writer = Event()
    events_lock = Lock()
    observed: list[str] = []
    request_connection_ids: dict[int, str] = {}
    request_backend_pids: dict[str, int] = {}
    request_kinds: dict[int, str] = {}
    app_engine = get_engine()

    def is_source_item_lock(statement: str, parameters: object) -> bool:
        normalized = " ".join(statement.lower().split())
        return (
            "project_inspection_items" in normalized
            and "project_inspection_items.id in (" in normalized
            and (
                " for update" in normalized
                or " for no key update" in normalized
            )
            and str(item.id) in str(parameters)
        )

    def is_patch_name_lock(statement: str) -> bool:
        return "pg_advisory_xact_lock(" in statement.lower()

    def wait_for_lock_wait(backend_pid: int, blocker_pid: int) -> None:
        deadline = monotonic() + 10
        with app_engine.connect() as probe_connection:
            while monotonic() < deadline:
                probe_connection.execute(
                    text("SELECT pg_stat_clear_snapshot()")
                )
                activity = probe_connection.execute(
                    text(
                        "SELECT wait_event_type, pg_blocking_pids(pid) "
                        "FROM pg_stat_activity "
                        "WHERE pid = :backend_pid"
                    ),
                    {"backend_pid": backend_pid},
                ).one_or_none()
                if (
                    activity is not None
                    and activity.wait_event_type == "Lock"
                    and blocker_pid in activity.pg_blocking_pids
                ):
                    lock_wait_confirmed.set()
                    with events_lock:
                        observed.append("lock_wait_confirmed")
                    return
        raise AssertionError(
            f"PostgreSQL backend {backend_pid} did not wait on a lock"
        )

    def wait_for_blocked_request(request_name: str, blocker_name: str) -> None:
        attempted = (
            patch_lock_attempted
            if request_name == "item_patch"
            else create_lock_attempted
        )
        assert attempted.wait(timeout=10)
        with events_lock:
            backend_pid = request_backend_pids.get(request_name)
            blocker_pid = request_backend_pids.get(blocker_name)
        assert backend_pid is not None
        assert blocker_pid is not None
        wait_for_lock_wait(backend_pid, blocker_pid)

    def before_cursor_execute(
        connection, cursor, statement, parameters, context, executemany
    ) -> None:
        connection_id = id(connection)
        if is_patch_name_lock(statement):
            request_kinds[connection_id] = "item_patch"
        if is_source_item_lock(statement, parameters):
            backend_pid = (
                connection.connection.driver_connection.info.backend_pid
            )
            request_name = request_kinds.get(connection_id, "task_create")
            with events_lock:
                observed.append(f"{request_name}_lock_attempted")
                request_backend_pids[request_name] = backend_pid
            if request_name == "item_patch":
                patch_lock_attempted.set()
            else:
                create_lock_attempted.set()

    def after_cursor_execute(
        connection, cursor, statement, parameters, context, executemany
    ) -> None:
        if is_source_item_lock(statement, parameters):
            request_name = request_kinds.get(id(connection), "task_create")
            with events_lock:
                observed.append(f"{request_name}_lock_acquired")
                request_connection_ids[id(connection)] = request_name
            if request_name == "item_patch":
                patch_lock_acquired.set()
            else:
                create_lock_acquired.set()
            if first_writer == request_name:
                assert release_first_writer.wait(timeout=30)

    def on_commit(connection) -> None:
        with events_lock:
            request = request_connection_ids.get(id(connection))
            if request is not None:
                observed.append(f"{request}_commit")

    def create_task():
        return _open_sheet(create_client, project.id, item.id, "並行建立任務")

    def patch_item():
        return patch_client.patch(
            item_url,
            json={
                "title": "並行後標準",
                "content_version": content_version,
                "reinspect": False,
                "apply_to_open_sheets": True,
                "preview_token": preview_token,
            },
        )

    event.listen(app_engine, "before_cursor_execute", before_cursor_execute)
    event.listen(app_engine, "after_cursor_execute", after_cursor_execute)
    event.listen(app_engine, "commit", on_commit)
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            try:
                if first_writer == "task_create":
                    create_future = executor.submit(create_task)
                    assert create_lock_acquired.wait(timeout=10)
                    patch_future = executor.submit(patch_item)
                    wait_for_blocked_request("item_patch", "task_create")
                    release_first_writer.set()
                else:
                    patch_future = executor.submit(patch_item)
                    assert patch_lock_acquired.wait(timeout=10)
                    create_future = executor.submit(create_task)
                    wait_for_blocked_request("task_create", "item_patch")
                    release_first_writer.set()

                create_response = create_future.result(timeout=20)
                patch_response = patch_future.result(timeout=20)
            finally:
                release_first_writer.set()
    finally:
        event.remove(
            app_engine, "before_cursor_execute", before_cursor_execute
        )
        event.remove(app_engine, "after_cursor_execute", after_cursor_execute)
        event.remove(app_engine, "commit", on_commit)

    assert create_response.status_code == 201, create_response.text
    expected_patch_status = 409 if first_writer == "task_create" else 200
    assert patch_response.status_code == expected_patch_status, (
        patch_response.text
    )
    if first_writer == "task_create":
        assert patch_response.json()["error"]["code"] == (
            "project_inspection_item.preview_stale"
        )
    assert create_lock_acquired.is_set()
    assert patch_lock_acquired.is_set()
    assert lock_wait_confirmed.is_set()
    if first_writer == "task_create":
        assert observed.index("task_create_lock_acquired") < observed.index(
            "item_patch_lock_attempted"
        )
    else:
        assert observed.index("item_patch_lock_acquired") < observed.index(
            "task_create_lock_attempted"
        )
    expected_commits = (
        ["task_create_commit"]
        if first_writer == "task_create"
        else [
            "item_patch_commit",
            "task_create_commit",
        ]
    )
    commits = [event for event in observed if event.endswith("_commit")]
    assert commits == expected_commits

    task_id = create_response.json()["items"][0]["sheet"]["id"]
    task_item = db_session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task_id)
    )
    assert task_item is not None
    snapshot = db_session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    db_session.expire_all()
    stored_item = db_session.get(ProjectInspectionItem, item.id)
    assert snapshot is not None
    assert stored_item is not None
    expected_revision = 1 if first_writer == "task_create" else 2
    expected_title = (
        item.title if first_writer == "task_create" else "並行後標準"
    )
    assert stored_item.standard_revision == expected_revision
    assert stored_item.title == expected_title
    assert snapshot.source_standard_revision == stored_item.standard_revision
    assert snapshot.title == stored_item.title


def test_concurrent_project_item_patches_serialize_on_sqlite_session_touch(
    engine: Engine,
    db_session: Session,
    make_client: Callable[[], TestClient],
) -> None:
    if engine.dialect.name != "sqlite":
        pytest.skip("covers SQLite request serialization")

    world = _planning_world(db_session, make_client)
    item = world["item"]
    project = world["project"]
    token = world["admin"].cookies.get(SESSION_COOKIE_NAME)
    assert token
    clients = [make_client(), make_client()]
    for client in clients:
        client.cookies.set(SESSION_COOKIE_NAME, token)

    barrier = Barrier(2)
    item_url = f"/api/v1/projects/{project.id}/inspection-items/{item.id}"
    preview_token = _token_for_patch(
        world["admin"], item_url, {"title": "SQLite 並行修改"}
    )
    content_version = _content_version_for_patch(world["admin"], item_url)

    def patch(client: TestClient, title: str):
        barrier.wait(timeout=10)
        return client.patch(
            item_url,
            json={
                "title": "SQLite 並行修改",
                "content_version": content_version,
                "reinspect": False,
                "preview_token": preview_token,
            },
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(
            executor.map(
                lambda args: patch(*args),
                zip(clients, ("SQLite 並行甲", "SQLite 並行乙"), strict=True),
            )
        )

    assert sorted(response.status_code for response in responses) == [
        200,
        409,
    ], [response.text for response in responses]
    db_session.expire_all()
    stored_item = db_session.get(ProjectInspectionItem, item.id)
    assert stored_item is not None
    assert stored_item.standard_revision == 2


class _LockGate:
    """讓先取得指定鎖的請求暫停持鎖，確認後到者真的在等鎖才放行。

    比照 #555 的作法，用 SQLAlchemy 事件與 pg_stat_activity 固定
    交錯順序，而不是靠 sleep 賭時序：先完成鎖定語句的連線是持鎖者，
    另一條連線只要也送出鎖定語句就會被 PostgreSQL 擋住。
    """

    def __init__(
        self,
        engine: Engine,
        matches: Callable[[str], bool],
        *,
        pause_waiter: bool = False,
    ):
        self._engine = engine
        self._matches = matches
        self._mutex = Lock()
        self._backend_pids: dict[int, int] = {}
        self._holder: int | None = None
        self.acquired = Event()
        self.waiter_acquired = Event()
        self.waiter_attempted = Event()
        self.release = Event()
        self.release_waiter = Event()
        self.commits: list[str] = []
        self._pause_waiter = pause_waiter

    def _before(
        self, connection, cursor, statement, parameters, context, executemany
    ) -> None:
        if not self._matches(statement.lower()):
            return
        pid = connection.connection.driver_connection.info.backend_pid
        with self._mutex:
            self._backend_pids[id(connection)] = pid
            others = [c for c in self._backend_pids if c != self._holder]
            if self._holder is not None and others:
                self.waiter_attempted.set()

    def _after(
        self, connection, cursor, statement, parameters, context, executemany
    ) -> None:
        if not self._matches(statement.lower()):
            return
        with self._mutex:
            if self._holder is None:
                self._holder = id(connection)
            is_holder = self._holder == id(connection)
        if is_holder:
            self.acquired.set()
            assert self.release.wait(timeout=30)
        elif self._pause_waiter:
            self.waiter_acquired.set()
            assert self.release_waiter.wait(timeout=30)

    def _commit(self, connection) -> None:
        with self._mutex:
            if id(connection) in self._backend_pids:
                role = "holder" if id(connection) == self._holder else "waiter"
                self.commits.append(role)

    def __enter__(self) -> "_LockGate":
        event.listen(self._engine, "before_cursor_execute", self._before)
        event.listen(self._engine, "after_cursor_execute", self._after)
        event.listen(self._engine, "commit", self._commit)
        return self

    def __exit__(self, *exc_info) -> None:
        self.release.set()
        self.release_waiter.set()
        event.remove(self._engine, "before_cursor_execute", self._before)
        event.remove(self._engine, "after_cursor_execute", self._after)
        event.remove(self._engine, "commit", self._commit)

    def wait_until_waiter_blocked(self) -> None:
        """等到另一條連線確實被持鎖者擋在 PostgreSQL 的鎖等待上。"""
        assert self.acquired.is_set()
        deadline = monotonic() + 10
        while monotonic() < deadline:
            with self._mutex:
                holder = self._holder
                holder_pid = self._backend_pids.get(holder or 0)
                waiter_pids = [
                    pid
                    for conn, pid in self._backend_pids.items()
                    if conn != holder
                ]
            if holder_pid is not None and waiter_pids:
                with self._engine.connect() as probe:
                    probe.execute(text("SELECT pg_stat_clear_snapshot()"))
                    blocked = probe.execute(
                        text(
                            "SELECT 1 FROM pg_stat_activity "
                            "WHERE pid = :waiter "
                            "AND wait_event_type = 'Lock' "
                            "AND :holder = ANY(pg_blocking_pids(pid))"
                        ),
                        {"waiter": waiter_pids[0], "holder": holder_pid},
                    ).first()
                if blocked is not None:
                    return
        raise AssertionError("second request never waited on the held lock")


def _two_admin_clients(
    db_session: Session,
    world,
    make_client: Callable[[], TestClient],
) -> list[TestClient]:
    tokens = [
        create_session(db_session, world["admin_user"])[1] for _ in range(2)
    ]
    db_session.commit()
    clients = [make_client(), make_client()]
    for client, token in zip(clients, tokens, strict=True):
        client.cookies.set(SESSION_COOKIE_NAME, token)
    return clients


def _world_with_draft_task(db_session, make_client, name):
    world = _planning_world(db_session, make_client)
    task = _create_sheet(
        world,
        f"{name}任務",
        checklist_id=world["item"].id,
    )
    return world, task["id"]


@pytest.mark.parametrize("first_action", ["delete", "create"])
def test_delete_and_task_creation_serialize_item_reference(
    engine, db_session, make_client, first_action
):
    """#435：固定交錯，確認引用檢查與 Task 快照互斥。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    item_id = world["item"].id
    clients = _two_admin_clients(db_session, world, make_client)

    def call(action, client):
        if action == "delete":
            return client.delete(
                f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
            )
        return _open_sheet(client, project_id, item_id, "並行任務")

    def matches(statement):
        return "project_inspection_items" in statement and (
            "for update" in statement or "for share" in statement
        )

    other = "create" if first_action == "delete" else "delete"
    with _LockGate(get_engine(), matches) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            responses = [first.result(timeout=15), second.result(timeout=15)]
    expected = [204, 422] if first_action == "delete" else [201, 409]
    assert [r.status_code for r in responses] == expected, [
        r.text for r in responses
    ]
    db_session.expire_all()
    if first_action == "delete":
        assert db_session.get(ProjectInspectionItem, item_id) is None
        assert db_session.scalar(select(TaskInspectionItem)) is None
    else:
        assert db_session.get(ProjectInspectionItem, item_id) is not None
        assert db_session.scalar(select(TaskInspectionItem)) is not None


@pytest.mark.parametrize("other_action", ["rename", "apply"])
@pytest.mark.parametrize("first_action", ["rename", "other"])
def test_concurrent_item_name_writes_reject_duplicate(
    engine, db_session, make_client, other_action, first_action
):
    """#435：改名與套用共用名稱鎖，名稱檢查不能同時通過。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL advisory locks")
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    operator_id = world["admin_user"].id
    category = TemplateCategory(
        name="並行分類", created_by=operator_id, updated_by=operator_id
    )
    db_session.add(category)
    db_session.flush()
    system = TemplateSystem(
        category_id=category.id,
        name="並行系統",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(system)
    db_session.flush()
    template = TemplateItem(
        system_id=system.id,
        sequence=1,
        title=" Target Name ",
        instruction="並行名稱",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(template)
    db_session.commit()
    template_id = template.id
    item_id = world["item"].id
    other_id = world["item_two"].id
    clients = _two_admin_clients(db_session, world, make_client)
    content_versions = {
        target_id: _content_version_for_patch(
            clients[0],
            f"/api/v1/projects/{project_id}/inspection-items/{target_id}",
        )
        for target_id in (item_id, other_id)
    }
    preview_tokens = {
        target_id: _token_for_patch(
            clients[0],
            f"/api/v1/projects/{project_id}/inspection-items/{target_id}",
            {
                "title": "target NAME",
                "content_version": content_versions[target_id],
            },
        )
        for target_id in (item_id, other_id)
    }

    def call(action, client):
        if action == "other" and other_action == "apply":
            return client.post(
                f"/api/v1/projects/{project_id}/inspection-items:"
                "apply-template",
                json={"template_id": str(template_id)},
            )
        target_id = item_id if action == "rename" else other_id
        return client.patch(
            f"/api/v1/projects/{project_id}/inspection-items/{target_id}",
            json={
                "title": "target NAME",
                "content_version": content_versions[target_id],
                "preview_token": preview_tokens[target_id],
            },
        )

    other = "other" if first_action == "rename" else "rename"
    with _LockGate(
        get_engine(), lambda stmt: "pg_advisory_xact_lock(" in stmt
    ) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            responses = [first.result(timeout=15), second.result(timeout=15)]
    assert responses[0].status_code in (200, 201), responses[0].text
    assert responses[1].status_code == 409, responses[1].text
    assert responses[1].json()["error"]["code"] == (
        "project_inspection_item.duplicate_name"
    )
    titles = db_session.scalars(
        select(ProjectInspectionItem.title).where(
            ProjectInspectionItem.project_id == project_id
        )
    ).all()
    assert (
        sum(title.strip().casefold() == "target name" for title in titles) == 1
    )


@pytest.mark.parametrize("first_action", ["save", "delete"])
def test_save_template_and_item_deletion_serialize_source(
    engine, db_session, make_client, first_action
):
    """#435：完整複製先於刪除；刪除先到則存為範本回 404。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL source row locks")
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    item_id = world["item"].id
    operator_id = world["admin_user"].id
    point = db_session.scalar(
        select(ProjectInspectionPoint).where(
            ProjectInspectionPoint.project_inspection_item_id == item_id
        )
    )
    assert point is not None
    source_point_title = point.title
    db_session.add(
        ProjectEvidenceRequirement(
            project_inspection_item_id=item_id,
            inspection_point_id=point.id,
            min_count=1,
            created_by=operator_id,
            updated_by=operator_id,
        )
    )
    category = TemplateCategory(
        name="來源讀取鎖",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(category)
    db_session.flush()
    system = TemplateSystem(
        category_id=category.id,
        name="存為範本與刪除",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(system)
    db_session.commit()
    system_id = system.id
    clients = _two_admin_clients(db_session, world, make_client)

    def call(action, client):
        if action == "delete":
            return client.delete(
                f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
            )
        return client.post(
            f"/api/v1/projects/{project_id}/templates",
            json={
                "project_inspection_item_id": str(item_id),
                "system_id": str(system_id),
                "name": "競態存成範本",
            },
        )

    def matches(statement):
        return "from project_inspection_items" in statement and (
            "for update" in statement or "for share" in statement
        )

    other = "delete" if first_action == "save" else "save"
    with _LockGate(get_engine(), matches) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            responses = [first.result(timeout=15), second.result(timeout=15)]
    expected = [201, 204] if first_action == "save" else [204, 404]
    assert [r.status_code for r in responses] == expected, [
        r.text for r in responses
    ]
    db_session.expire_all()
    assert db_session.get(ProjectInspectionItem, item_id) is None
    templates = db_session.scalars(
        select(TemplateItem).where(TemplateItem.system_id == system_id)
    ).all()
    if first_action == "save":
        assert len(templates) == 1
        saved = responses[0].json()
        assert saved["instruction"] == "確認表面狀況"
        assert len(saved["inspection_points"]) == 1
        assert saved["inspection_points"][0]["title"] == source_point_title
        assert (
            saved["inspection_points"][0]["evidence_requirements"][0][
                "min_count"
            ]
            == 1
        )
    else:
        assert templates == []
        assert responses[1].json()["error"]["code"] == "resource.not_found"


@pytest.mark.parametrize("first_action", ["deactivate", "task"])
def test_deactivation_serializes_new_task_selections(
    engine, db_session, make_client, first_action
):
    """IP-R24：獨立連線確定等鎖後，禁止新選已先停用的來源。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    world, task_id = _world_with_draft_task(
        db_session, make_client, "停用併發"
    )
    project_id = world["project"].id
    source_id = world["item_two"].id
    task_url = f"/api/v1/inspection-tasks/{task_id}"
    before = world["admin"].get(task_url)
    assert before.status_code == 200, before.text
    clients = _two_admin_clients(db_session, world, make_client)

    def snapshot_state(identity: str) -> tuple[object, ...]:
        task_item = db_session.scalar(
            select(TaskInspectionItem).where(
                TaskInspectionItem.task_id == UUID(identity),
                TaskInspectionItem.project_inspection_item_id == source_id,
            )
        )
        assert task_item is not None
        snapshots = db_session.scalars(
            select(TaskRequirementSnapshot).where(
                TaskRequirementSnapshot.task_inspection_item_id == task_item.id
            )
        ).all()
        return (
            task_item.project_inspection_item_id,
            task_item.needs_reinspection,
            tuple(
                (
                    snapshot.id,
                    snapshot.revision,
                    snapshot.source_standard_revision,
                    snapshot.is_current,
                    snapshot.title,
                    snapshot.instruction,
                )
                for snapshot in snapshots
            ),
        )

    def call(action, client):
        if action == "deactivate":
            return client.post(
                f"/api/v1/projects/{project_id}/inspection-items/"
                f"{source_id}:deactivate"
            )
        return _open_sheet(client, project_id, source_id, "併發新增")

    def matches(statement):
        normalized = " ".join(statement.lower().split())
        return (
            "from project_inspection_items" in normalized
            and "for update" in normalized
        )

    other = "task" if first_action == "deactivate" else "deactivate"
    baseline: dict[str, object] | None = None
    baseline_snapshot: tuple[object, ...] | None = None
    with _LockGate(
        get_engine(), matches, pause_waiter=first_action == "task"
    ) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                # 查 pg_stat_activity 與 pg_blocking_pids 確認兩個 PID
                # 有真實等待關係，不能用 sleep 推定序列化。
                gate.wait_until_waiter_blocked()
                if first_action == "task":
                    gate.release.set()
                    created = first.result(timeout=15)
                    assert created.status_code == 201, created.text
                    created_sheet = created.json()["items"][0]["sheet"]
                    created_url = (
                        f"/api/v1/inspection-tasks/{created_sheet['id']}"
                    )
                    created_before = world["admin"].get(created_url)
                    assert created_before.status_code == 200, (
                        created_before.text
                    )
                    baseline = created_before.json()
                    db_session.expire_all()
                    baseline_snapshot = snapshot_state(created_sheet["id"])
                    assert gate.waiter_acquired.wait(timeout=10)
                    gate.release_waiter.set()
                    deactivated = second.result(timeout=15)
                    responses = [created, deactivated]
                else:
                    baseline = None
                    baseline_snapshot = None
                    gate.release.set()
                    responses = [
                        first.result(timeout=15),
                        second.result(timeout=15),
                    ]
            finally:
                gate.release.set()
                gate.release_waiter.set()
    expected = [200, 409] if first_action == "deactivate" else [201, 200]
    assert [r.status_code for r in responses] == expected, [
        r.text for r in responses
    ]
    db_session.expire_all()
    source = db_session.get(ProjectInspectionItem, source_id)
    assert source is not None and source.is_active is False
    linked = db_session.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.project_inspection_item_id == source_id
        )
    ).all()
    if first_action == "deactivate":
        assert responses[1].json()["error"]["code"] == (
            "project_inspection_item.inactive"
        )
        assert not linked
        assert world["admin"].get(task_url).json() == before.json()
    else:
        # 先建成的任務變成既有引用，後續停用不得改動它的快照。
        assert len(linked) == 1
        result = responses[0].json()["items"][0]["sheet"]
        stored = world["admin"].get(f"/api/v1/inspection-tasks/{result['id']}")
        assert stored.status_code == 200, stored.text
        assert baseline is not None
        assert baseline_snapshot is not None
        assert stored.json() == baseline
        db_session.expire_all()
        assert snapshot_state(result["id"]) == baseline_snapshot
    assert gate.commits[0] == "holder"


def _source_lock(statement: str) -> bool:
    """項目停用、PATCH 與存為範本共用的來源列鎖。"""
    return "from project_inspection_items" in statement and (
        " for update" in statement
        or " for no key update" in statement
        or " for share" in statement
    )


@pytest.mark.parametrize("first_action", ["deactivate", "patch"])
def test_deactivation_and_item_patch_serialize_source(
    engine, db_session, make_client, first_action
):
    """IP-R23：停用與項目 PATCH 搶同一來源鎖，後到者依先到結果判定。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    item_id = world["item"].id
    original_instruction = world["item"].instruction
    clients = _two_admin_clients(db_session, world, make_client)
    item_url = f"/api/v1/projects/{project_id}/inspection-items/{item_id}"
    patch_token = _token_for_patch(
        clients[0], item_url, {"instruction": "並行後說明"}
    )
    content_version = _content_version_for_patch(clients[0], item_url)

    def call(action, client):
        if action == "deactivate":
            return client.post(f"{item_url}:deactivate")
        return client.patch(
            item_url,
            json={
                "instruction": "並行後說明",
                "content_version": content_version,
                "reinspect": False,
                "preview_token": patch_token,
            },
        )

    other = "patch" if first_action == "deactivate" else "deactivate"
    with _LockGate(get_engine(), _source_lock) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                # 以 pg_blocking_pids 確認後到者真的在等鎖，不靠 sleep。
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            responses = [first.result(timeout=15), second.result(timeout=15)]
    expected = [200, 409] if first_action == "deactivate" else [200, 200]
    assert [r.status_code for r in responses] == expected, [
        r.text for r in responses
    ]
    assert gate.commits[0] == "holder"
    db_session.expire_all()
    stored = db_session.get(ProjectInspectionItem, item_id)
    assert stored is not None and stored.is_active is False
    if first_action == "deactivate":
        # 先停用：PATCH 等鎖後看到停用，不得改動內容。
        assert responses[1].json()["error"]["code"] == (
            "project_inspection_item.changed"
        )
        assert (
            responses[1].json()["error"]["details"]["content_version"]
            == (responses[0].json()["content_version"])
        )
        assert stored.instruction == original_instruction
    else:
        # 先修改：停用等 PATCH 提交後才生效，修改內容保留。
        assert stored.instruction == "並行後說明"


@pytest.mark.parametrize("first_action", ["deactivate", "save"])
def test_deactivation_and_save_template_serialize_source(
    engine, db_session, make_client, first_action
):
    """TPL-R28：停用與存為範本互斥，不會從已停用來源建出範本。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL row locks")
    world = _planning_world(db_session, make_client)
    project_id = world["project"].id
    item_id = world["item"].id
    operator_id = world["admin_user"].id
    point = db_session.scalar(
        select(ProjectInspectionPoint).where(
            ProjectInspectionPoint.project_inspection_item_id == item_id
        )
    )
    assert point is not None
    # 存為範本要求每個項次至少一項照片需求，種子項目沒有。
    db_session.add(
        ProjectEvidenceRequirement(
            project_inspection_item_id=item_id,
            inspection_point_id=point.id,
            min_count=1,
            created_by=operator_id,
            updated_by=operator_id,
        )
    )
    category = TemplateCategory(
        name="停用與存為範本",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(category)
    db_session.flush()
    system = TemplateSystem(
        category_id=category.id,
        name="停用併發系統",
        created_by=operator_id,
        updated_by=operator_id,
    )
    db_session.add(system)
    db_session.commit()
    system_id = system.id
    clients = _two_admin_clients(db_session, world, make_client)

    def call(action, client):
        if action == "deactivate":
            return client.post(
                f"/api/v1/projects/{project_id}/inspection-items/"
                f"{item_id}:deactivate"
            )
        return client.post(
            f"/api/v1/projects/{project_id}/templates",
            json={
                "project_inspection_item_id": str(item_id),
                "system_id": str(system_id),
                "name": "停用競態範本",
            },
        )

    other = "save" if first_action == "deactivate" else "deactivate"
    with _LockGate(get_engine(), _source_lock) as gate:
        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(call, first_action, clients[0])
            try:
                assert gate.acquired.wait(timeout=10)
                second = executor.submit(call, other, clients[1])
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            responses = [first.result(timeout=15), second.result(timeout=15)]
    expected = [200, 409] if first_action == "deactivate" else [201, 200]
    assert [r.status_code for r in responses] == expected, [
        r.text for r in responses
    ]
    assert gate.commits[0] == "holder"
    db_session.expire_all()
    stored = db_session.get(ProjectInspectionItem, item_id)
    assert stored is not None and stored.is_active is False
    templates = db_session.scalars(
        select(TemplateItem).where(TemplateItem.system_id == system_id)
    ).all()
    if first_action == "deactivate":
        # 先停用：存為範本等鎖後被拒，且不建立任何範本。
        assert responses[1].json()["error"]["code"] == (
            "project_inspection_item.inactive_name"
        )
        assert templates == []
    else:
        # 先存：完整複製後才輪到停用，範本內容不受影響。
        assert len(templates) == 1
