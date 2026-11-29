"""CMV-AC23、R02、R22：以真實資料庫驗證約束、追溯與身分快照。"""

from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import Table, insert, select
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app.db.engine import create_engine_from_settings
from app.models import (
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ResultMeasurement,
    Role,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from app.models.evidence import UploaderSnapshot
from app.services.default_permissions import ensure_default_permissions
from tests.db.conftest import create_root_user_with_company

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"


@pytest.fixture
def world(db_url):
    command.upgrade(Config(str(_CONFIG)), "head")
    engine = create_engine_from_settings(db_url)
    with Session(engine) as session:
        actor = create_root_user_with_company(session, "CMV876")
        audit = dict(created_by=actor.id, updated_by=actor.id)
        project = Project(
            project_code="CMV876",
            name="工程",
            client_name="業主",
            site_location="工地",
            **audit,
        )
        session.add(project)
        session.flush()
        plan = InspectionPlan(project_id=project.id, name="計畫", **audit)
        item = ProjectInspectionItem(
            project_id=project.id,
            sequence=1,
            title="項目",
            instruction="說明",
            source_template_name="範本",
            applied_at=project.created_at,
            **audit,
        )
        session.add_all([plan, item])
        session.flush()
        task = InspectionTask(
            project_id=project.id, plan_id=plan.id, name="任務", **audit
        )
        session.add(task)
        session.flush()
        detail = TaskInspectionItem(
            project_id=project.id,
            task_id=task.id,
            project_inspection_item_id=item.id,
            **audit,
        )
        session.add(detail)
        session.flush()
        snapshot = TaskRequirementSnapshot(
            task_inspection_item_id=detail.id,
            revision=1,
            source_standard_revision=1,
            title="拍攝時標題",
            instruction="說明",
            source_template_name="範本",
            **audit,
        )
        session.add(snapshot)
        session.flush()
        point = TaskSnapshotPoint(
            snapshot_id=snapshot.id,
            source_point_id=uuid4(),
            sequence=1,
            title="項次",
            instruction="檢查",
            **audit,
        )
        session.add(point)
        session.commit()
        yield session, actor, project, plan, task, detail, snapshot, point
    engine.dispose()


def _result(world, **overrides):
    session, actor, project, _, task, detail, _, point = world
    values = dict(
        project_id=project.id,
        task_id=task.id,
        task_inspection_item_id=detail.id,
        source_point_id=point.source_point_id,
        snapshot_revision=1,
        outcome="PASS",
        recorded_by_snapshot=dict(
            name_zh=actor.name_zh,
            company_name="作答當下單位",
            department=actor.department,
            is_external_collaborator=False,
        ),
        created_by=actor.id,
        updated_by=actor.id,
    )
    values.update(overrides)
    result = InspectionResult(**values)
    session.add(result)
    session.flush()
    return result


@pytest.mark.parametrize(
    "fields",
    [
        {},
        {"outcome": "FAIL", "severity": "MINOR", "comment": "缺失"},
        {"outcome": "FAIL", "severity": "MODERATE", "comment": "缺失"},
        {"outcome": "FAIL", "severity": "SEVERE", "comment": "缺失"},
        {"outcome": "NA", "na_reason": "本處不適用"},
    ],
)
def test_valid_outcomes_are_saved_without_default_judgment(world, fields):
    session, *_ = world
    result = _result(world, **fields)
    session.commit()
    session.expire_all()
    saved = session.get(InspectionResult, result.id)
    assert saved is not None
    assert saved.outcome == fields.get("outcome", "PASS")
    assert saved.revision == 1
    assert InspectionResult.__table__.c.outcome.default is None
    assert InspectionResult.__table__.c.outcome.server_default is None


@pytest.mark.parametrize(
    "fields",
    [
        {"outcome": "BAD"},
        {"outcome": None},
        {"outcome": "FAIL", "comment": "缺失"},
        {"outcome": "FAIL", "severity": "MINOR"},
        {"outcome": "FAIL", "severity": "MINOR", "comment": "   "},
        {"outcome": "FAIL", "severity": "BAD", "comment": "缺失"},
        {"severity": "MINOR"},
        {"severity": ""},
        {"na_reason": ""},
        {"outcome": "NA"},
        {"outcome": "NA", "na_reason": "   "},
        {"outcome": "NA", "na_reason": "x" * 501},
        pytest.param(
            {"outcome": "NA", "na_reason": " " * 500 + "x"},
            id="whitespace-overflow",
        ),
        {"comment": "x" * 1001},
        {"revision": 0},
        {"snapshot_revision": 0},
        {"snapshot_revision": 2},
        {"project_id": uuid4()},
        {"task_id": uuid4()},
        {"task_inspection_item_id": uuid4()},
        {"created_by": uuid4()},
        {"updated_by": uuid4()},
        {"recorded_by_snapshot": None},
        {"void_reason": "STANDARD_CHANGED"},
        {"voided_at": datetime(2026, 11, 29, tzinfo=UTC)},
        {
            "voided_at": datetime(2026, 11, 29, tzinfo=UTC),
            "void_reason": "OTHER",
        },
    ],
)
def test_database_rejects_invalid_results(world, fields):
    session, *_ = world
    # 用 Core INSERT 繞過 ORM validator，證明約束真的由 DB 拒絕。
    valid = _result(world)
    session.flush()
    values = {
        c.name: getattr(valid, c.name)
        for c in InspectionResult.__table__.columns
    }
    values["id"] = uuid4()
    values["source_point_id"] = uuid4()
    values.update(fields)
    table = InspectionResult.__table__
    assert isinstance(table, Table)
    with pytest.raises((IntegrityError, DataError)), session.begin_nested():
        session.execute(insert(table).values(**values))


def test_one_active_result_and_multiple_voided_rows_per_task_point(world):
    session, *_ = world
    original = _result(world)
    original.voided_at = datetime(2026, 11, 29, tzinfo=UTC)
    original.void_reason = "STANDARD_CHANGED"
    session.flush()
    second = _result(world)
    second.voided_at = original.voided_at
    second.void_reason = original.void_reason
    session.flush()
    current = _result(world)
    with pytest.raises((IntegrityError, DataError)), session.begin_nested():
        _result(world)
    session.commit()
    saved = session.scalars(select(InspectionResult)).all()
    assert len(saved) == 3
    assert [r.id for r in saved if r.voided_at is None] == [current.id]


def test_measurement_precision_identity_and_snapshot_survive_user_edits(world):
    session, actor, project, plan, task, detail, snapshot, point = world
    result = _result(world)
    field_id = uuid4()
    audit = dict(created_by=actor.id, updated_by=actor.id)
    measurement = ResultMeasurement(
        result_id=result.id,
        source_field_id=field_id,
        value="001.2300",
        unit="mm",
        **audit,
    )
    session.add(measurement)
    session.commit()
    original_snapshot = dict(result.recorded_by_snapshot)
    actor.name_zh = "改名後"
    actor.department = "新部門"
    session.commit()
    session.expire_all()
    assert result.recorded_by_snapshot == original_snapshot
    assert measurement.value == "001.2300"
    assert measurement.unit == "mm"
    # CMV-AC23：從結果可追到作答時的需求修訂、明細、Task、Plan、Project。
    chain = session.execute(
        select(InspectionResult, TaskRequirementSnapshot, InspectionPlan)
        .join(
            TaskRequirementSnapshot,
            (
                TaskRequirementSnapshot.task_inspection_item_id
                == InspectionResult.task_inspection_item_id
            )
            & (
                TaskRequirementSnapshot.revision
                == InspectionResult.snapshot_revision
            ),
        )
        .join(InspectionTask, InspectionTask.id == InspectionResult.task_id)
        .join(InspectionPlan, InspectionPlan.id == InspectionTask.plan_id)
        .where(InspectionResult.id == result.id)
    ).one()
    assert chain[1].id == snapshot.id
    assert chain[2].id == plan.id
    assert chain[2].project_id == project.id
    assert result.task_id == task.id
    assert result.task_inspection_item_id == detail.id
    assert result.source_point_id == point.source_point_id
    with pytest.raises((IntegrityError, DataError)), session.begin_nested():
        session.add(
            ResultMeasurement(
                result_id=result.id,
                source_field_id=field_id,
                value="2.00",
                unit="mm",
                **audit,
            )
        )
        session.flush()
    with pytest.raises((IntegrityError, DataError)), session.begin_nested():
        session.delete(result)
        session.flush()


@pytest.mark.parametrize(
    "value",
    [
        None,
        "",
        "   ",
        "x" * 501,
        pytest.param(" " * 500 + "x", id="whitespace-overflow"),
    ],
)
def test_measurement_value_constraints(world, value):
    session, actor, *_ = world
    result = _result(world)
    table = ResultMeasurement.__table__
    assert isinstance(table, Table)
    with pytest.raises((IntegrityError, DataError)), session.begin_nested():
        session.execute(
            insert(table).values(
                result_id=result.id,
                source_field_id=uuid4(),
                value=value,
                created_by=actor.id,
                updated_by=actor.id,
            )
        )


def test_cmv_default_roles_preserve_existing_customizations(world):
    session, actor, *_ = world
    ensure_default_permissions(session, actor_id=actor.id)
    session.commit()
    roles = {r.name: r for r in session.scalars(select(Role))}
    codes = {
        name: {p.code for p in role.permission_codes}
        for name, role in roles.items()
    }
    assert {
        "inspection_result.read",
        "inspection_result.follow_up",
        "inspection_task.correct",
    } <= codes["專案工程師"]
    assert "inspection_task.correct" in codes["現場工程師"]
    assert "inspection_result.read" not in codes["現場工程師"]
    assert "inspection_result.follow_up" not in codes["現場工程師"]
    assert "inspection_result.read" in codes["專案查閱人員"]
    assert "inspection_task.correct" not in codes["專案查閱人員"]
    assert "inspection_result.follow_up" not in codes["專案查閱人員"]
    role = roles["專案工程師"]
    role.permission_codes = [
        p for p in role.permission_codes if p.code == "project.read"
    ]
    session.commit()
    ensure_default_permissions(session, actor_id=actor.id)
    session.commit()
    assert {p.code for p in role.permission_codes} == {"project.read"}


def test_same_source_point_can_be_answered_in_another_task(world):
    session, actor, project, plan, _, detail, snapshot, point = world
    _result(world)
    audit = dict(created_by=actor.id, updated_by=actor.id)
    other_task = InspectionTask(
        project_id=project.id,
        plan_id=plan.id,
        name="另一任務",
        **audit,
    )
    session.add(other_task)
    session.flush()
    other_detail = TaskInspectionItem(
        project_id=project.id,
        task_id=other_task.id,
        project_inspection_item_id=detail.project_inspection_item_id,
        **audit,
    )
    session.add(other_detail)
    session.flush()
    session.add(
        TaskRequirementSnapshot(
            task_inspection_item_id=other_detail.id,
            revision=1,
            source_standard_revision=1,
            title=snapshot.title,
            instruction=snapshot.instruction,
            source_template_name=snapshot.source_template_name,
            **audit,
        )
    )
    session.flush()
    result = _result(
        world,
        task_id=other_task.id,
        task_inspection_item_id=other_detail.id,
    )
    session.commit()
    assert result.source_point_id == point.source_point_id
    assert len(session.scalars(select(InspectionResult)).all()) == 2


def test_measurement_cannot_reference_an_absent_result(world):
    session, actor, *_ = world
    with pytest.raises(IntegrityError), session.begin_nested():
        session.add(
            ResultMeasurement(
                result_id=uuid4(),
                source_field_id=uuid4(),
                value="1",
                created_by=actor.id,
                updated_by=actor.id,
            )
        )
        session.flush()


def test_result_writer_snapshot_keys_match_uploader_snapshot(world):
    """CMV-R22：用照片既有身分契約偵測結果快照欄位漂移。"""
    session, *_ = world
    result = _result(world)
    session.commit()
    session.expire_all()
    assert set(result.recorded_by_snapshot) == set(
        UploaderSnapshot.__annotations__
    )
