"""TPL-R06：數值標準新增 `>`、`<` 的 CHECK 與升降版（#1226）。"""

import uuid
from collections.abc import Generator
from pathlib import Path

import pytest
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from app import models as app_models
from app.db.engine import create_engine_from_settings, dispose_engine
from app.models import (
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.historical_models import (
    bind_historical_models,
    restore_model_names,
)
from tests.db.test_inspection_planning import (
    _audit,
    _item,
    _project,
    _task,
)

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"
_PREVIOUS = "b1213d0a1e01"
_TARGET = "c1226a1b2c3d"
_TABLES = (
    "template_numeric_standards",
    "project_numeric_standards",
    "task_snapshot_numeric_standards",
)


@pytest.fixture
def session(db_url: str) -> Generator[Session, None, None]:
    command.upgrade(Config(str(_CONFIG)), "head")
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as result:
            yield result
    finally:
        engine.dispose()
        dispose_engine()


@pytest.fixture
def actor(session: Session):
    result = create_root_user_with_company(session, "STRICT1226")
    session.commit()
    return result


def _condition_sql(engine, table: str) -> str:
    checks = inspect(engine).get_check_constraints(table)
    return " ".join(
        check["sqltext"] for check in checks if "condition" in check["sqltext"]
    )


def _snapshot_standard(session: Session, actor, condition: str):
    project = _project(session, actor, "STRICT")
    task = _task(session, actor, project)
    item = _item(session, actor, project, "間距")
    link = TaskInspectionItem(
        task_id=task.id,
        project_id=project.id,
        project_inspection_item_id=item.id,
        **_audit(actor),
    )
    session.add(link)
    session.flush()
    snapshot = TaskRequirementSnapshot(
        task_inspection_item_id=link.id,
        revision=1,
        source_standard_revision=1,
        title="間距",
        instruction="量測",
        source_template_name="示範範本",
        **_audit(actor),
    )
    session.add(snapshot)
    session.flush()
    point = TaskSnapshotPoint(
        snapshot_id=snapshot.id,
        source_point_id=uuid.uuid4(),
        sequence=1,
        title="間距",
        instruction="量測",
        **_audit(actor),
    )
    session.add(point)
    session.flush()
    field = TaskSnapshotMeasurementField(
        point_id=point.id,
        source_field_id=uuid.uuid4(),
        name="間距",
        field_type="number",
        unit="m",
        **_audit(actor),
    )
    session.add(field)
    session.flush()
    standard = TaskSnapshotNumericStandard(
        point_id=point.id,
        value="1",
        condition=condition,
        unit="m",
        source_measurement_field_id=field.source_field_id,
        measurement_field_unit="m",
        **_audit(actor),
    )
    session.add(standard)
    session.commit()
    return standard


def _historical_models(engine):
    namespace = {
        name: getattr(app_models, name)
        for name in (
            "InspectionTask",
            "Project",
            "ProjectInspectionItem",
            "TaskInspectionItem",
            "TaskRequirementSnapshot",
            "TaskSnapshotMeasurementField",
            "TaskSnapshotNumericStandard",
            "TaskSnapshotPoint",
        )
    }
    namespace["InspectionPlan"] = None
    bind_historical_models(namespace, engine)
    return namespace


def _seed_historical_standard(session: Session, models, condition: str):
    actor = create_root_user_with_company(session, "STRICT1226H")
    audit = {"created_by": actor.id, "updated_by": actor.id}
    project = models["Project"](
        project_code="STRICT1226H",
        name="歷史數值標準",
        client_name="示範業主",
        site_location="示範工地",
        **audit,
    )
    session.add(project)
    session.flush()
    plan = models["InspectionPlan"](
        project_id=project.id, name="歷史計畫", **audit
    )
    session.add(plan)
    session.flush()
    task = models["InspectionTask"](
        project_id=project.id,
        plan_id=plan.id,
        name="歷史任務",
        **audit,
    )
    item = models["ProjectInspectionItem"](
        project_id=project.id,
        sequence=1,
        title="間距",
        instruction="量測",
        source_template_name="示範範本",
        applied_at=project.created_at,
        **audit,
    )
    session.add_all([task, item])
    session.flush()
    link = models["TaskInspectionItem"](
        task_id=task.id,
        project_id=project.id,
        project_inspection_item_id=item.id,
        **audit,
    )
    session.add(link)
    session.flush()
    snapshot = models["TaskRequirementSnapshot"](
        is_current=True,
        task_inspection_item_id=link.id,
        revision=1,
        source_standard_revision=1,
        title="間距",
        instruction="量測",
        source_template_name="示範範本",
        **audit,
    )
    session.add(snapshot)
    session.flush()
    point = models["TaskSnapshotPoint"](
        snapshot_id=snapshot.id,
        source_point_id=uuid.uuid4(),
        sequence=1,
        title="間距",
        instruction="量測",
        **audit,
    )
    session.add(point)
    session.flush()
    field = models["TaskSnapshotMeasurementField"](
        point_id=point.id,
        source_field_id=uuid.uuid4(),
        name="間距",
        field_type="number",
        unit="m",
        sort_order=0,
        **audit,
    )
    session.add(field)
    session.flush()
    standard = models["TaskSnapshotNumericStandard"](
        point_id=point.id,
        value="1",
        condition=condition,
        unit="m",
        tolerance=None,
        source_measurement_field_id=field.source_field_id,
        measurement_field_type="number",
        measurement_field_unit="m",
        **audit,
    )
    session.add(standard)
    session.commit()
    return standard


@pytest.mark.parametrize("condition", ["<=", ">=", "<", ">", "=", "range"])
def test_snapshot_check_accepts_every_condition(session, actor, condition):
    standard = _snapshot_standard(session, actor, condition)
    assert standard.condition == condition


def test_snapshot_check_still_rejects_unknown_conditions(session, actor):
    standard = _snapshot_standard(session, actor, ">")
    standard.condition = "!="
    with pytest.raises(IntegrityError):
        session.flush()
    session.rollback()


def test_upgrade_adds_strict_conditions_and_downgrade_removes_them(db_url):
    """只往返 c1226 數值 migration，不降入 M1／M2 任務域重置。"""
    config = Config(str(_CONFIG))
    command.upgrade(config, _PREVIOUS)
    engine = create_engine_from_settings(db_url)
    try:
        for table in _TABLES:
            sql = _condition_sql(engine, table)
            assert "'<'" not in sql and "'>'" not in sql, table

        command.upgrade(config, _TARGET)
        for table in _TABLES:
            sql = _condition_sql(engine, table)
            assert "'<'" in sql and "'>'" in sql, table

        command.downgrade(config, _PREVIOUS)
        historical = _historical_models(engine)
        assert (
            "condition"
            in historical["TaskSnapshotNumericStandard"].__table__.c
        )
        for table in _TABLES:
            sql = _condition_sql(engine, table)
            assert "'<'" not in sql and "'>'" not in sql, table
            assert "'<='" in sql and "'range'" in sql, table

        command.upgrade(config, _TARGET)
        for table in _TABLES:
            assert "'>'" in _condition_sql(engine, table), table
    finally:
        engine.dispose()


def test_downgrade_refuses_to_rewrite_existing_strict_standards(
    db_url,
    monkeypatch: pytest.MonkeyPatch,
    historical_user_schema,
):
    """降版不得把 `>` 默默改成 `>=`，那會改變判定意思。"""
    config = Config(str(_CONFIG))
    command.upgrade(config, _TARGET)
    engine = create_engine_from_settings(db_url)
    try:
        with restore_model_names(globals()):
            models = _historical_models(engine)
            with Session(engine) as session:
                _seed_historical_standard(session, models, ">")

        with pytest.raises(
            RuntimeError, match="task_snapshot_numeric_standards"
        ):
            command.downgrade(config, _PREVIOUS)

        assert "'>'" in _condition_sql(
            engine, "task_snapshot_numeric_standards"
        )
        with engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE task_snapshot_numeric_standards "
                    "SET condition = '>=' WHERE condition = '>'"
                )
            )
        command.downgrade(config, _PREVIOUS)
        assert "'>'" not in _condition_sql(
            engine, "task_snapshot_numeric_standards"
        )
        command.upgrade(config, _TARGET)
        assert "'>'" in _condition_sql(
            engine, "task_snapshot_numeric_standards"
        )
    finally:
        engine.dispose()
