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
from app.db.engine import create_engine_from_settings, dispose_engine
from app.models import (
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.test_inspection_planning import (
    _audit,
    _item,
    _plan,
    _project,
    _task,
)

_CONFIG = Path(__file__).resolve().parents[2] / "alembic.ini"
_PREVIOUS = "b1213d0a1e01"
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
    plan = _plan(session, actor, project)
    task = _task(session, actor, plan)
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


def test_upgrade_adds_strict_conditions_and_downgrade_removes_them(
    session, db_url
):
    """既有資料不變；降版後舊值域回來，再升版恢復新值域。"""
    engine = session.get_bind()
    session.close()
    config = Config(str(_CONFIG))
    for table in _TABLES:
        sql = _condition_sql(engine, table)
        assert "'<'" in sql and "'>'" in sql, table

    command.downgrade(config, _PREVIOUS)
    for table in _TABLES:
        sql = _condition_sql(engine, table)
        assert "'<'" not in sql and "'>'" not in sql, table
        assert "'<='" in sql and "'range'" in sql, table

    command.upgrade(config, "head")
    for table in _TABLES:
        assert "'>'" in _condition_sql(engine, table), table


def test_downgrade_refuses_to_rewrite_existing_strict_standards(
    session,
    actor,
    db_url,
    monkeypatch: pytest.MonkeyPatch,
):
    """降版不得把 `>` 默默改成 `>=`，那會改變判定意思。"""
    # 0.8.0 M1 的保護閘門：這個測試刻意在有查驗資料的資料庫上升到 head。
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    _snapshot_standard(session, actor, ">")
    engine = session.get_bind()
    session.close()
    config = Config(str(_CONFIG))

    with pytest.raises(RuntimeError, match="task_snapshot_numeric_standards"):
        command.downgrade(config, _PREVIOUS)

    # 被拒絕時 schema 沒動，移除嚴格條件的資料後即可降版。
    assert "'>'" in _condition_sql(engine, "task_snapshot_numeric_standards")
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
    command.upgrade(config, "head")
