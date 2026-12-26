"""DOM-AC82：有計畫、任務與快照的資料庫升降版保留既有紀錄。"""

from datetime import date

import pytest
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.orm import Session

from alembic import command
from app.models import (
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.test_migrations import _alembic_config

pytestmark = pytest.mark.usefixtures("historical_user_schema")


def test_plan_date_round_trip_preserves_children(
    db_url, monkeypatch: pytest.MonkeyPatch
):
    # 0.8.0 M1 的保護閘門：這個測試刻意在有查驗資料的資料庫上升到 head。
    monkeypatch.setenv("INSPECTFLOW_ALLOW_DOMAIN_RESET", "1")
    config = _alembic_config()
    command.upgrade(config, "c873a1b2c3d4")
    engine = create_engine(db_url)
    try:
        with Session(engine, expire_on_commit=False) as db:
            actor = create_root_user_with_company(db, "PLAN-DATE-MIG")
            audit = {"created_by": actor.id, "updated_by": actor.id}
            project = Project(
                project_code="DATE",
                name="工程",
                client_name="業主",
                site_location="現場",
                **audit,
            )
            db.add(project)
            db.flush()
            plan = InspectionPlan(project_id=project.id, name="計畫", **audit)
            db.add(plan)
            db.flush()
            task = InspectionTask(
                project_id=project.id, plan_id=plan.id, name="任務", **audit
            )
            item = ProjectInspectionItem(
                project_id=project.id,
                sequence=1,
                title="項目",
                instruction="檢查",
                source_template_name="範本",
                applied_at=actor.created_at,
                **audit,
            )
            db.add_all([task, item])
            db.flush()
            association = TaskInspectionItem(
                task_id=task.id,
                project_id=project.id,
                project_inspection_item_id=item.id,
                **audit,
            )
            db.add(association)
            db.flush()
            db.add(
                TaskRequirementSnapshot(
                    task_inspection_item_id=association.id,
                    revision=1,
                    source_standard_revision=1,
                    title="需求",
                    instruction="檢查",
                    source_template_name="範本",
                    **audit,
                )
            )
            db.commit()
            plan_id = plan.id
        tables = (
            "inspection_tasks",
            "task_inspection_items",
            "task_requirement_snapshots",
        )
        with engine.connect() as conn:
            results = {
                name: conn.execute(text(f"SELECT * FROM {name}"))
                for name in tables
            }
            # 只比對當時已存在的欄位；之後 migration 新增的欄位預設為空。
            columns_before = {n: list(r.keys()) for n, r in results.items()}
            before = {name: r.all() for name, r in results.items()}
        command.upgrade(config, "head")
        columns = {
            c["name"]: c
            for c in inspect(engine).get_columns("inspection_plans")
        }
        assert columns["planned_completion_date"]["nullable"] is True
        with Session(engine) as db:
            plan = db.get(InspectionPlan, plan_id)
            assert plan is not None
            assert plan.planned_completion_date is None
            plan.planned_completion_date = date(2026, 11, 29)
            db.commit()
            assert db.scalar(
                select(InspectionPlan.planned_completion_date)
            ) == (date(2026, 11, 29))
        command.downgrade(config, "c873a1b2c3d4")
        assert "planned_completion_date" not in {
            c["name"] for c in inspect(engine).get_columns("inspection_plans")
        }
        command.upgrade(config, "head")
        with engine.connect() as conn:
            for name in tables:
                names = ", ".join(columns_before[name])
                assert (
                    conn.execute(text(f"SELECT {names} FROM {name}")).all()
                    == (before[name])
                )
            assert (
                conn.execute(
                    text(
                        "SELECT planned_completion_date FROM inspection_plans"
                    )
                ).scalar_one()
                is None
            )
    finally:
        engine.dispose()
