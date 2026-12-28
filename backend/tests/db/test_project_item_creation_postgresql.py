"""IP-AC32～36：同一真 API 契約在 SQLite 與 PostgreSQL 實跑。"""

from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import (
    create_engine_from_settings,
    dispose_engine,
    get_engine,
)
from app.main import create_app
from app.models import (
    ProjectInspectionItem,
    TemplateCategory,
    TemplateItem,
    TemplateSystem,
)
from tests.api.test_inspection_planning_api import (
    _patch_item_from_open_version,
)
from tests.api.test_project_item_creation import (
    creation_world,
    item_body,
    test_audit_failure_rolls_back_item_all_children_and_event,
    test_duplicate_names_include_inactive_and_unicode_casefold,
    test_null_source_can_be_saved_proposed_and_approved,
    test_office_can_create_complete_item_and_task,
)
from tests.db.test_project_item_edit_concurrency import _LockGate


@pytest.fixture(autouse=True)
def clear_cached_engine() -> Generator[None, None, None]:
    dispose_engine()
    try:
        yield
    finally:
        dispose_engine()


@pytest.fixture
def engine(db_url, request):
    cfg = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    command.upgrade(cfg, "head")
    engine = create_engine_from_settings(db_url)
    assert engine.dialect.name == request.config.getoption("--db-backend")
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture
def db_session(engine):
    with Session(engine) as db:
        yield db


@pytest.fixture
def make_client(engine):
    return lambda: TestClient(create_app(), base_url="https://testserver")


@pytest.fixture
def world(db_session, make_client):
    return creation_world(db_session, make_client)


# 匯入上方測試函式供 pytest 於此模組重新收集，不能只測 SQL 方言編譯。
__all__ = [
    "test_audit_failure_rolls_back_item_all_children_and_event",
    "test_duplicate_names_include_inactive_and_unicode_casefold",
    "test_null_source_can_be_saved_proposed_and_approved",
    "test_office_can_create_complete_item_and_task",
]


@pytest.fixture
def postgres_world(engine, db_session, make_client):
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL advisory locks and lock-wait probe")
    return creation_world(db_session, make_client)


@pytest.mark.parametrize("other_action", ["create", "rename", "apply"])
@pytest.mark.parametrize("first_action", ["create", "other"])
@pytest.mark.parametrize("same_name", [True, False])
def test_direct_creation_serializes_with_other_name_writers(
    postgres_world, db_session, other_action, first_action, same_name
):
    """固定交錯並確認 pg_stat_activity 等鎖，涵蓋配號與名稱競爭。"""
    world = postgres_world
    url = f"/api/v1/projects/{world.project_id}/inspection-items"
    seed = world.admin.post(url, json=item_body("可改名的來源"))
    assert seed.status_code == 201, seed.text
    other_name = " TARGET NAME " if same_name else "Other name"
    category = TemplateCategory(
        name="並行建立1065",
        created_by=world.admin_id,
        updated_by=world.admin_id,
    )
    db_session.add(category)
    db_session.flush()
    system = TemplateSystem(
        category_id=category.id,
        name="並行來源系統",
        created_by=world.admin_id,
        updated_by=world.admin_id,
    )
    db_session.add(system)
    db_session.flush()
    template = TemplateItem(
        system_id=system.id,
        title=other_name,
        instruction="",
        sequence=11,
        created_by=world.admin_id,
        updated_by=world.admin_id,
    )
    db_session.add(template)
    db_session.commit()
    template_id = str(template.id)

    def call(action):
        if action == "create":
            return world.office.post(url, json=item_body(" target name "))
        if other_action == "create":
            return world.admin.post(url, json=item_body(other_name))
        if other_action == "rename":
            return _patch_item_from_open_version(
                world.admin,
                f"{url}/{seed.json()['id']}",
                json={"title": other_name},
            )
        return world.admin.post(
            url + ":apply-template", json={"template_id": template_id}
        )

    second_action = "other" if first_action == "create" else "create"
    with _LockGate(
        get_engine(), lambda sql: "pg_advisory_xact_lock(" in sql
    ) as gate:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(call, first_action)
            try:
                assert gate.acquired.wait(timeout=10)
                second = pool.submit(call, second_action)
                gate.wait_until_waiter_blocked()
            finally:
                gate.release.set()
            results = [first.result(timeout=15), second.result(timeout=15)]
    assert results[0].status_code in (200, 201), results[0].text
    if same_name:
        assert results[1].status_code == 409, results[1].text
        assert (
            results[1].json()["error"]["code"]
            == "project_inspection_item.duplicate_name"
        )
    else:
        assert results[1].status_code in (200, 201), results[1].text
    db_session.expire_all()
    rows = db_session.execute(
        select(
            ProjectInspectionItem.title, ProjectInspectionItem.sequence
        ).where(ProjectInspectionItem.project_id == world.project_id)
    ).all()
    assert (
        sum(title.strip().casefold() == "target name" for title, _ in rows)
        == 1
    )
    # TPL-R08 套用保留範本序號；IP-R34 只有直接建立取當下最大值加一。
    # 範本刻意用 11，驗證先套用再建立會配 12，而非只計算資料筆數。
    expected_sequences = [1]
    for action, response in zip(
        (first_action, second_action), results, strict=True
    ):
        if response.status_code not in (200, 201):
            continue
        if action == "other" and other_action == "rename":
            continue
        if action == "other" and other_action == "apply":
            expected_sequences.append(11)
        else:
            expected = max(expected_sequences) + 1
            # 現行回應不公開內部配號；同一 id 的 DB 列仍須精確驗證。
            stored = db_session.get(
                ProjectInspectionItem, UUID(response.json()["id"])
            )
            assert stored is not None and stored.sequence == expected
            expected_sequences.append(expected)
    assert sorted(sequence for _, sequence in rows) == sorted(
        expected_sequences
    )
