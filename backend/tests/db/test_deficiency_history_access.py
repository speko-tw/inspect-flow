"""失效結果的改善紀錄不能繞過歷史權限（CMV-R16、A1 發現 2）。"""

import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.auth.dependencies import acting_as
from app.db.clock import utc_now
from app.models import (
    DeficiencyFollowUp,
    Evidence,
    EvidencePointLink,
    InspectionResult,
    InspectionTask,
    ProjectMember,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    User,
)
from app.services.inspection_planning_open import create_sheets
from app.services.result_deficiency_core import read_deficiencies
from tests.db.conftest import create_root_user_with_company
from tests.db.test_sheets_open_core import (
    _request,
)
from tests.db.test_sheets_open_core import (
    engine as engine,
)
from tests.db.test_sheets_open_core import (
    migrated_url as migrated_url,
)
from tests.db.test_sheets_open_core import (
    operator as operator,
)
from tests.db.test_sheets_open_core import (
    session as session,
)
from tests.db.test_sheets_open_core import (
    setup_open as setup_open,
)
from tests.fixed_roles import min_role_for


def _deficiency(session, operator, setup_open, *, voided=False):
    """建立真實新單、失敗結果與缺失，供歷史與改善驗收共用。"""
    project, source, _ = setup_open
    opened, _ = create_sheets(
        session,
        project_id=project,
        request=_request(source),
        idempotency_key=uuid.uuid4(),
    )
    task_id = uuid.UUID(opened["items"][0]["sheet"]["id"])
    task = session.get(InspectionTask, task_id)
    task.status = "COMPLETED"
    item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task_id)
    )
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == item.id
        )
    )
    point = session.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == snapshot.id
        )
    )
    result = InspectionResult(
        project_id=project,
        task_id=task_id,
        task_inspection_item_id=item.id,
        source_point_id=point.source_point_id,
        snapshot_revision=1,
        outcome="FAIL",
        severity="MODERATE",
        comment="DEMO failure",
        filled_by_snapshot={},
        judged_by_snapshot={},
        voided_at=utc_now() if voided else None,
        void_reason="STANDARD_CHANGED" if voided else None,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(result)
    session.flush()
    deficiency = ResultDeficiency(
        project_id=project,
        task_id=task_id,
        result_id=result.id,
        source_point_id=point.source_point_id,
        seq=1,
        description="DEMO deficiency",
        severity="MODERATE",
        origin="AUTO",
        created_by_snapshot={},
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(deficiency)
    session.flush()
    return project, task_id, deficiency


@pytest.mark.parametrize("history", [False, True])
@pytest.mark.parametrize("voided", [False, True])
def test_deficiency_history_is_filtered_for_viewer(
    session,
    operator,
    setup_open,
    history,
    voided,
):
    """四格實際角色／結果狀態，省略歷史識別也不能 fallback 到舊資料。"""
    project, task_id, deficiency = _deficiency(
        session, operator, setup_open, voided=voided
    )
    session.add(
        DeficiencyFollowUp(
            deficiency_id=deficiency.id,
            state="IMPROVING",
            note="DEMO history",
            upload_key=uuid.uuid4(),
            request_fingerprint="1" * 64,
            response={"note": "DEMO history"},
            created_by_snapshot={},
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    viewer = create_root_user_with_company(session, "DEMO-READER")
    session.add(
        ProjectMember(
            project_id=project,
            user_id=viewer.id,
            role=min_role_for(
                {
                    "inspection_result.read_history"
                    if history
                    else "inspection_result.read"
                }
            ),
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.flush()
    response = read_deficiencies(session, task_id, viewer)
    expected = 1 if not voided or history else 0
    assert len(response["items"]) == expected
    if expected:
        assert response["items"][0]["follow_ups"] == [{"note": "DEMO history"}]

    from fastapi.testclient import TestClient

    from app.auth.sessions import SESSION_COOKIE_NAME, create_session
    from app.main import create_app

    token = create_session(session, viewer)[1]
    session.commit()
    with TestClient(create_app()) as client:
        client.cookies.set(SESSION_COOKIE_NAME, token)
        path = f"/api/v1/inspection-tasks/{task_id}"
        received = client.get(f"{path}/deficiencies")
        assert received.status_code == 200, received.text
        assert len(received.json()["items"]) == expected
        withdrawn = client.get(
            f"{path}/results/{deficiency.source_point_id}/follow-ups",
            params={"result_id": str(deficiency.result_id)},
        )
        assert withdrawn.status_code == 404, withdrawn.text

    for statement in (
        "UPDATE deficiency_follow_ups SET note = 'DEMO changed'",
        "DELETE FROM deficiency_follow_ups",
    ):
        with pytest.raises(DBAPIError, match="append-only"):
            with session.begin_nested():
                session.execute(text(statement))


def test_follow_up_validation_replay_and_photo_binding(
    session, operator, setup_open
):
    """SHT-AC74：新改善端點核心驗證、回放與缺失照片歸屬。"""
    from app.api.errors import APIError
    from app.models import Evidence
    from app.services.result_deficiency_core import register_follow_up

    _, task_id, deficiency = _deficiency(session, operator, setup_open)
    key = uuid.uuid4()
    for body in (
        {"state": "IMPROVING"},
        {"state": "IMPROVED", "note": "DEMO"},
        {"state": "IMPROVING", "note": "DEMO", "method": "RETURN"},
    ):
        with pytest.raises(APIError):
            register_follow_up(
                session, task_id, deficiency.id, operator, body, uuid.uuid4()
            )
    body = {"state": "IMPROVING", "note": "DEMO improving"}
    first, replay = register_follow_up(
        session, task_id, deficiency.id, operator, body, key
    )
    assert not replay
    second, replay = register_follow_up(
        session, task_id, deficiency.id, operator, body, key
    )
    assert replay and first == second
    with pytest.raises(APIError) as caught:
        register_follow_up(
            session,
            task_id,
            deficiency.id,
            operator,
            {**body, "note": "DEMO changed"},
            key,
        )
    assert caught.value.status_code == 409
    result = session.get(InspectionResult, deficiency.result_id)
    photo = Evidence(
        project_id=deficiency.project_id,
        task_id=task_id,
        task_inspection_item_id=result.task_inspection_item_id,
        result_id=result.id,
        deficiency_id=deficiency.id,
        snapshot_revision=1,
        upload_key=uuid.uuid4(),
        request_fingerprint="2" * 64,
        is_overview=False,
        capture_source="camera",
        uploader_snapshot={},
        label_source={},
        label_layer={},
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(photo)
    session.flush()
    improved, replay = register_follow_up(
        session,
        task_id,
        deficiency.id,
        operator,
        {
            "state": "IMPROVED",
            "note": "DEMO improved",
            "photo_ids": [str(photo.id)],
        },
        uuid.uuid4(),
    )
    assert not replay and photo.follow_up_id == uuid.UUID(improved["id"])
    with pytest.raises(APIError):
        register_follow_up(
            session,
            task_id,
            deficiency.id,
            operator,
            {
                "state": "IMPROVED",
                "note": "DEMO already bound",
                "photo_ids": [str(photo.id)],
            },
            uuid.uuid4(),
        )


def _completion_ready(session, operator, setup_open):
    """補齊 SHT-R67 照片覆蓋，讓完成測試真正走到自動建立缺失。"""
    from app.services.completion_validation import check_completion

    project, task_id, deficiency = _deficiency(session, operator, setup_open)
    result = session.get(InspectionResult, deficiency.result_id)
    session.delete(deficiency)
    task = session.get(InspectionTask, task_id)
    task.status = "IN_PROGRESS"
    photo = Evidence(
        project_id=project,
        task_id=task_id,
        task_inspection_item_id=result.task_inspection_item_id,
        snapshot_revision=result.snapshot_revision,
        upload_key=uuid.uuid4(),
        request_fingerprint="3" * 64,
        is_overview=False,
        capture_source="camera",
        uploader_snapshot={},
        label_source={},
        label_layer={},
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(photo)
    session.flush()
    session.add(
        EvidencePointLink(
            evidence_id=photo.id,
            source_point_id=result.source_point_id,
            created_by=operator.id,
            updated_by=operator.id,
        )
    )
    session.flush()
    checked = check_completion(session, task)
    assert checked["ready"], checked["problems"]
    return task, result


def test_completion_creates_failure_deficiency(session, operator, setup_open):
    """完成時每個有效 FAIL 自動建立一筆嚴重度與說明快照。"""
    from app.services.completion_validation import complete_task

    task, result = _completion_ready(session, operator, setup_open)
    task_id = task.id
    completed = complete_task(session, task)
    created = session.scalars(
        select(ResultDeficiency).where(ResultDeficiency.task_id == task_id)
    ).all()
    assert completed.status == "COMPLETED"
    assert completed.inspection_date is not None
    assert len(created) == 1
    assert created[0].result_id == result.id
    assert created[0].seq == 1 and created[0].origin == "AUTO"
    assert created[0].severity == result.severity
    assert created[0].description == result.comment


def test_concurrent_completion_creates_deficiency_once(
    session, engine, operator, setup_open
):
    """兩條真連線完成同單只成功一次，不可重複建立AUTO缺失。"""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from sqlalchemy.orm import Session

    from app.services.completion_validation import complete_task
    from app.services.planning_common import PlanningError

    task, _ = _completion_ready(session, operator, setup_open)
    task_id = task.id
    operator_id = operator.id
    session.commit()
    start = Barrier(2)

    def complete():
        with Session(engine) as worker:
            actor = worker.get(User, operator_id)
            assert actor is not None
            # ContextVar 不會傳到執行緒，須以該連線載入的本人綁定。
            with acting_as(actor):
                start.wait(timeout=10)
                row = worker.get(InspectionTask, task_id)
                assert row is not None
                try:
                    complete_task(worker, row)
                    worker.commit()
                    return "COMPLETED"
                except PlanningError as error:
                    worker.rollback()
                    return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        states = list(pool.map(lambda _: complete(), range(2)))
    assert sorted(states) == [
        "COMPLETED",
        "inspection_task.invalid_transition",
    ]
    assert (
        len(
            session.scalars(
                select(ResultDeficiency).where(
                    ResultDeficiency.task_id == task_id
                )
            ).all()
        )
        == 1
    )


def test_follow_up_concurrency_serializes_replay_and_photo_binding(
    session, engine, operator, setup_open
):
    """SQLite 與 PostgreSQL 都序列化同鍵重送及同照片競用。"""
    from app.api.errors import APIError
    from app.services.result_deficiency_core import register_follow_up

    project_id, task_id, deficiency = _deficiency(
        session, operator, setup_open
    )
    result = session.get(InspectionResult, deficiency.result_id)
    assert result is not None
    photo = Evidence(
        project_id=project_id,
        task_id=task_id,
        task_inspection_item_id=result.task_inspection_item_id,
        result_id=result.id,
        deficiency_id=deficiency.id,
        snapshot_revision=1,
        upload_key=uuid.uuid4(),
        request_fingerprint="3" * 64,
        is_overview=False,
        capture_source="library",
        uploader_snapshot={},
        label_source={},
        label_layer={},
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(photo)
    session.commit()
    # 執行緒內不可碰共用 session 的物件：commit 後取值會重新讀取，
    # 兩個執行緒同時讀同一個 session 會出錯，另一個就等到逾時。
    operator_id, deficiency_id = operator.id, deficiency.id

    def run_together(body, keys):
        barrier = Barrier(2)

        def register(key):
            with Session(engine) as worker:
                actor = worker.get(User, operator_id)
                assert actor is not None
                barrier.wait(timeout=10)
                try:
                    response, replay = register_follow_up(
                        worker,
                        task_id,
                        deficiency_id,
                        actor,
                        body,
                        key,
                    )
                    worker.commit()
                    return ("ok", response, replay)
                except APIError as error:
                    worker.rollback()
                    return ("error", error.status_code, False)

        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(register, keys))

    improving_key = uuid.uuid4()
    same_key = run_together(
        {"state": "IMPROVING", "note": "DEMO concurrent"},
        [improving_key, improving_key],
    )
    assert [item[0] for item in same_key] == ["ok", "ok"]
    assert sorted(item[2] for item in same_key) == [False, True]
    assert (
        len(
            session.scalars(
                select(DeficiencyFollowUp).where(
                    DeficiencyFollowUp.deficiency_id == deficiency.id
                )
            ).all()
        )
        == 1
    )

    distinct = run_together(
        {"state": "IMPROVING", "note": "DEMO additional note"},
        [uuid.uuid4(), uuid.uuid4()],
    )
    assert [item[0] for item in distinct] == ["ok", "ok"]
    assert not any(item[2] for item in distinct)

    different_keys = run_together(
        {
            "state": "IMPROVED",
            "note": "DEMO shared photo",
            "photo_ids": [str(photo.id)],
        },
        [uuid.uuid4(), uuid.uuid4()],
    )
    assert sorted(item[0] for item in different_keys) == ["error", "ok"]
    rejected = next(item for item in different_keys if item[0] == "error")
    assert rejected[1] == 422
    session.expire_all()
    bound = session.get(Evidence, photo.id)
    assert bound is not None and bound.follow_up_id is not None
    assert (
        len(
            session.scalars(
                select(DeficiencyFollowUp).where(
                    DeficiencyFollowUp.deficiency_id == deficiency.id
                )
            ).all()
        )
        == 4
    )


def test_concurrent_manual_deficiencies_keep_unique_sequence(
    session, engine, operator, setup_open
):
    """SHT-R74：同項同時新增兩處，序號各異且保留各自嚴重度。"""
    from app.models import AuditLog
    from app.services.result_deficiencies import create_deficiency

    _, task_id, deficiency = _deficiency(session, operator, setup_open)
    point_id, operator_id = deficiency.source_point_id, operator.id
    session.commit()
    barrier = Barrier(2)

    def register(severity):
        with Session(engine) as worker:
            actor = worker.get(User, operator_id)
            assert actor is not None
            with acting_as(actor):
                barrier.wait(timeout=10)
                response, replay = create_deficiency(
                    worker,
                    task_id,
                    point_id,
                    actor,
                    {"description": "DEMO 另一處", "severity": severity},
                    uuid.uuid4(),
                )
                assert replay is False
                worker.commit()
                return response

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(register, ["MINOR", "SEVERE"]))
    assert sorted(row["seq"] for row in responses) == [2, 3]
    assert {row["severity"] for row in responses} == {"MINOR", "SEVERE"}
    assert len({row["id"] for row in responses}) == 2
    assert (
        len(
            session.scalars(
                select(ResultDeficiency).where(
                    ResultDeficiency.task_id == task_id
                )
            ).all()
        )
        == 3
    )
    assert (
        len(
            session.scalars(
                select(AuditLog).where(
                    AuditLog.task_id == task_id,
                    AuditLog.event_type
                    == "inspection_result.deficiency_registered",
                )
            ).all()
        )
        == 2
    )
