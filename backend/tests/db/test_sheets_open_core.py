"""真實單與快照的核心開單、冪等與稽核原子性（SHT-AC20～22、31、59）。"""

import uuid

import pytest
from sqlalchemy import func, select

from app.models import (
    AuditLog,
    IdempotencyRequest,
    InspectionTask,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectMember,
)
from app.services.inspection_planning_open import create_sheets
from app.services.planning_common import PlanningError
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import create_project, min_role_for
from tests.services.conftest import (
    engine as engine,
)
from tests.services.conftest import (
    migrated_url as migrated_url,
)
from tests.services.conftest import (
    operator as operator,
)
from tests.services.conftest import (
    session as session,
)


@pytest.fixture
def setup_open(session, operator):
    """準備保留域檢查表與具名可指派成員，不透過已撤回的計畫。"""
    project = create_project(
        session,
        project_code="DEMO",
        name="示範工程",
        client_name="示範業主",
        site_location="示範工地",
    )
    source = ProjectInspectionItem(
        project_id=project.id,
        sequence=1,
        title="示範檢查表",
        instruction="示範檢查",
        created_by=operator.id,
        updated_by=operator.id,
        inspection_type="TEST",
    )
    session.add(source)
    session.flush()
    session.add(
        ProjectInspectionPoint(
            project_inspection_item_id=source.id,
            sequence=1,
            title="示範檢查點",
            instruction="確認示範狀況",
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    assignee = create_root_user_with_company(session, "DEMO-ASSIGNEE")
    assignee.account_activation = "ready"
    session.add(
        ProjectMember(
            project_id=project.id,
            user_id=assignee.id,
            role=min_role_for({"inspection_task.inspect"}),
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.commit()
    return project.id, source.id, assignee.id


def _request(source, assignee=None):
    row = {
        "name": "  示範分項  ",
        "inspection_type": "TEST",
        "system": {"name": "示範系統"},
        "checklist_id": str(source),
        "locations": [{"zone_id": None}],
    }
    if assignee:
        row["assignee_id"] = str(assignee)
    return {"mode": "DISPATCH" if assignee else "DRAFT", "rows": [row]}


def test_open_replay_does_not_revalidate_deleted_reference(
    session,
    operator,
    setup_open,
):
    """同鍵相同內容先回放，檢查表停用後也不改原始回應。"""
    project, source, _ = setup_open
    key = uuid.uuid4()
    request = _request(source)
    first, replay = create_sheets(
        session, project_id=project, request=request, idempotency_key=key
    )
    assert not replay
    assert first["items"][0]["sheet"]["name"] == "示範分項"
    assert first["items"][0]["sheet"]["progress"]["point_count"] == 1
    assert first["items"][0]["sheet"]["checklist"]["id"] == str(source)
    session.get(ProjectInspectionItem, source).is_active = False
    session.flush()
    second, replay = create_sheets(
        session, project_id=project, request=request, idempotency_key=key
    )
    assert replay and second == first
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 1
    )
    request["rows"][0]["name"] = "不同內容"
    with pytest.raises(PlanningError, match="idempotency_conflict"):
        create_sheets(
            session, project_id=project, request=request, idempotency_key=key
        )


def test_dispatch_records_three_events_with_task_key(
    session,
    operator,
    setup_open,
):
    """派出所需三事件與單在同一交易，全部可依 task_id 查到。"""
    project, source, assignee = setup_open
    response, _ = create_sheets(
        session,
        project_id=project,
        request=_request(source, assignee),
        idempotency_key=uuid.uuid4(),
    )
    sheet = response["items"][0]["sheet"]
    assert sheet["status"] == "PENDING"
    events = session.scalars(
        select(AuditLog).where(AuditLog.task_id == uuid.UUID(sheet["id"]))
    ).all()
    assert {entry.event_type for entry in events} == {
        "inspection_task.created",
        "inspection_task.dispatched",
        "inspection_task.assigned",
    }
    assert all(
        entry.after["creation_group_id"] == response["creation_group_id"]
        for entry in events
    )


def test_purposes_are_independent(session, operator, setup_open):
    """SHT-AC59：報告用途占用同鍵不影響開單用途。"""
    project, source, _ = setup_open
    key = uuid.uuid4()
    session.add(
        IdempotencyRequest(
            project_id=project,
            purpose="REPORT_BATCH_CREATE",
            idempotency_key=key,
            request_fingerprint="0" * 64,
            response={"report": "DEMO"},
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.flush()
    result, replay = create_sheets(
        session,
        project_id=project,
        request=_request(source),
        idempotency_key=key,
    )
    assert result["count"] == 1 and not replay
    assert (
        session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 2
    )


def test_audit_failure_rolls_back_all_sheets(
    session,
    operator,
    setup_open,
    monkeypatch,
):
    """稽核寫入失敗時，單、快照與冪等占位皆回滾。"""
    project, source, _ = setup_open

    def fail(*args, **kwargs):
        raise RuntimeError("DEMO audit failure")

    monkeypatch.setattr(
        "app.services.inspection_planning_open.record_audit_event", fail
    )
    with pytest.raises(RuntimeError, match="DEMO audit failure"):
        create_sheets(
            session,
            project_id=project,
            request=_request(source),
            idempotency_key=uuid.uuid4(),
        )
    session.rollback()
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 0
    )
    assert (
        session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 0
    )


def test_concurrent_same_key_has_one_creation(engine, session, setup_open):
    """SHT-R22/R50：兩條真實連線同鍵只建立一次，其餘原樣回放。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from fastapi import Response
    from sqlalchemy.orm import Session

    from app.api.v1.inspection_planning_open import open_sheets

    project, source, _ = setup_open
    session.rollback()
    key = uuid.uuid4()
    start = Barrier(2)

    def send():
        with Session(engine) as worker:
            response = Response(status_code=201)
            start.wait(timeout=10)
            result = open_sheets(
                project, _request(source), response, key, worker
            )
            worker.commit()
            return response.status_code, result

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: send(), range(2)))
    assert sorted(status for status, _ in responses) == [200, 201]
    assert responses[0][1] == responses[1][1]
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 1
    )
    assert (
        session.scalar(select(func.count()).select_from(IdempotencyRequest))
        == 1
    )


def test_selected_zone_then_project_take_shared_locks(
    session, operator, setup_open, monkeypatch
):
    """開單末端先鎖所選位置，再對專案取共享鎖，兩DB共用實際取鎖器。"""
    from app.models import ProjectZone
    from app.services import inspection_planning_open as opening

    project, source, _ = setup_open
    zone = ProjectZone(
        project_id=project,
        name="DEMO selected",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(zone)
    session.commit()
    request = _request(source)
    request["rows"][0]["locations"] = [{"zone_id": str(zone.id)}]
    actual_lock = opening.lock_rows
    trace = []

    def probe(db, model, identities, *, shared=False):
        identities = list(identities)
        if identities:
            trace.append((model.__tablename__, shared))
        return actual_lock(db, model, identities, shared=shared)

    monkeypatch.setattr(opening, "lock_rows", probe)
    response, replay = create_sheets(
        session,
        project_id=project,
        request=request,
        idempotency_key=uuid.uuid4(),
    )
    assert response["count"] == 1 and not replay
    assert trace == [
        ("project_inspection_items", False),
        ("project_zones", True),
        ("projects", True),
    ]


def test_fifty_sheets_open_and_fifty_one_is_atomic_rejection(
    session, operator, setup_open
):
    """SHT-AC20：兩列各25位置成功，超過上限不新增任何單或快照。"""
    from app.models import ProjectZone, TaskRequirementSnapshot

    project, source, _ = setup_open
    zones = [
        ProjectZone(
            project_id=project,
            name=f"DEMO {index}",
            created_by=operator.id,
            updated_by=operator.id,
        )
        for index in range(25)
    ]
    session.add_all(zones)
    session.commit()
    row = _request(source)["rows"][0]
    row["locations"] = [{"zone_id": str(zone.id)} for zone in zones]
    body = {"mode": "DRAFT", "rows": [row, dict(row)]}
    created, replay = create_sheets(
        session,
        project_id=project,
        request=body,
        idempotency_key=uuid.uuid4(),
    )
    assert created["count"] == len(created["items"]) == 50 and not replay
    assert (
        session.scalar(
            select(func.count()).select_from(TaskRequirementSnapshot)
        )
        == 50
    )
    body["rows"].append({**row, "locations": [row["locations"][0]]})
    with pytest.raises(PlanningError, match="inspection_task.batch_too_large"):
        create_sheets(
            session,
            project_id=project,
            request=body,
            idempotency_key=uuid.uuid4(),
        )
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 50
    )


def test_fifty_row_open_system_scan_cost(
    session, operator, setup_open, monkeypatch
):
    """五十列開單量測共用候選查詢次數與整體耗時。"""
    from time import perf_counter

    from app.services import inspection_planning_open as service

    project, source, _ = setup_open
    original = service.system_options
    calls = []

    def counted(*args, **kwargs):
        calls.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(service, "system_options", counted)
    request = _request(source)
    request["rows"] *= 50
    started = perf_counter()
    result, _ = create_sheets(
        session,
        project_id=project,
        request=request,
        idempotency_key=uuid.uuid4(),
    )
    elapsed = perf_counter() - started
    assert len(calls) == 1
    assert result["count"] == 50
    print(f"FIFTY_ROWS seconds={elapsed:.6f} system_scans={len(calls)}")


def test_same_request_rows_share_first_system_spelling_and_code(
    session, operator, setup_open
):
    """快取不能改變同請求後列沿用前列快照的行為。"""
    project, source, _ = setup_open
    request = _request(source)
    request["rows"][0]["system"] = {"name": "DEMO System", "code": "DEMO"}
    request["rows"].append(
        {
            **request["rows"][0],
            "system": {"name": "demo system"},
        }
    )
    result, _ = create_sheets(
        session,
        project_id=project,
        request=request,
        idempotency_key=uuid.uuid4(),
    )
    assert [item["sheet"]["system"] for item in result["items"]] == [
        {"name": "DEMO System", "code": "DEMO"},
        {"name": "DEMO System", "code": "DEMO"},
    ]
