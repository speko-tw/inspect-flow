"""IP-AC37：保留舊來源、外鍵與任務結構，兩種資料庫實跑升降版。"""

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from sqlalchemy import delete, inspect, text
from sqlalchemy.orm import Session, load_only

from alembic import command
from app.db.engine import create_engine_from_settings
from app.models import (
    InspectionTask,
    Project,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
)
from tests.db.conftest import create_root_user_with_company
from tests.db.historical_models import (
    bind_historical_models,
    restore_model_names,
)

InspectionPlan: Any = None


@pytest.fixture(autouse=True)
def _restore_historical_names():
    with restore_model_names(globals()):
        yield


pytestmark = pytest.mark.usefixtures("historical_user_schema")

PARENT = "c204d5e6f7a8"
REVISION = "a1065c0b1d2e"
CFG = str(Path(__file__).resolve().parents[2] / "alembic.ini")


def seed_legacy(engine):
    """父版資料保持非空來源，包含兩張重建表的下游參照。"""
    with Session(engine) as db:
        actor = create_root_user_with_company(db, "MIGRATE1065")
        project = Project(
            project_code="MIGRATE1065",
            name="來源升級驗收",
            client_name="示範業主",
            site_location="示範工地",
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add(project)
        db.flush()
        origin = datetime(2026, 10, 1, 3, 4, 5, 123456, tzinfo=UTC)
        item = ProjectInspectionItem(
            project_id=project.id,
            sequence=7,
            title="既有查核",
            instruction="保留原說明",
            source_template_name="來源範本",
            source_category_name="工程類別",
            source_system_name="來源系統",
            applied_at=origin,
            created_by=actor.id,
            updated_by=actor.id,
        )
        plan = InspectionPlan(
            project_id=project.id,
            name="既有計畫",
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add_all([item, plan])
        db.flush()
        point = ProjectInspectionPoint(
            project_inspection_item_id=item.id,
            sequence=1,
            title="既有項次",
            instruction="保留項次",
            created_by=actor.id,
            updated_by=actor.id,
        )
        task = InspectionTask(
            project_id=project.id,
            plan_id=plan.id,
            name="既有任務",
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add_all([point, task])
        db.flush()
        association = TaskInspectionItem(
            task_id=task.id,
            project_id=project.id,
            project_inspection_item_id=item.id,
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add(association)
        db.flush()
        snapshot = TaskRequirementSnapshot(
            task_inspection_item_id=association.id,
            revision=1,
            source_standard_revision=1,
            title="舊快照",
            instruction="原文",
            source_template_name="來源範本",
            is_current=True,
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add(snapshot)
        db.flush()
        snapshot_point = TaskSnapshotPoint(
            snapshot_id=snapshot.id,
            source_point_id=point.id,
            sequence=1,
            title="舊快照項次",
            instruction="保留",
            created_by=actor.id,
            updated_by=actor.id,
        )
        db.add(snapshot_point)
        db.flush()
        task_id = task.id
        # 提交前保存識別字；歷史 schema 不載入未來新增的專案欄位。
        ids = (
            actor.id,
            project.id,
            item.id,
            task_id,
            association.id,
            snapshot.id,
            point.id,
            snapshot_point.id,
        )
        db.commit()
        return ids


def legacy_state(engine, ids):
    """連資料列時間一併比較，避免重建觸發預設值而悄悄改寫來源。"""
    with Session(engine) as db:
        # 只載入比對的欄位：資料庫停在舊 revision，模型之後新增的欄位
        # （0.8.0 M1 的預設類型等）在那個結構上還不存在。
        item = db.get(
            ProjectInspectionItem,
            ids[2],
            options=[
                load_only(
                    ProjectInspectionItem.id,
                    ProjectInspectionItem.source_template_name,
                    ProjectInspectionItem.source_category_name,
                    ProjectInspectionItem.source_system_name,
                    ProjectInspectionItem.applied_at,
                    ProjectInspectionItem.created_at,
                    ProjectInspectionItem.updated_at,
                )
            ],
        )
        snapshot = db.get(TaskRequirementSnapshot, ids[5])
        association = db.get(TaskInspectionItem, ids[4])
        point = db.get(ProjectInspectionPoint, ids[6])
        snapshot_point = db.get(TaskSnapshotPoint, ids[7])
        assert item is not None and snapshot is not None
        assert association is not None and point is not None
        assert snapshot_point is not None
        assert (
            db.get(
                InspectionTask, ids[3], options=[load_only(InspectionTask.id)]
            )
            is not None
        )
        assert association.project_inspection_item_id == ids[2]
        assert point.project_inspection_item_id == ids[2]
        assert snapshot_point.snapshot_id == ids[5]
        return (
            item.id,
            item.source_template_name,
            item.source_category_name,
            item.source_system_name,
            item.applied_at,
            item.created_at,
            item.updated_at,
            snapshot.id,
            snapshot.source_template_name,
            snapshot.created_at,
            snapshot.updated_at,
        )


def schema_state(engine):
    inspector = inspect(engine)
    return {
        name: (
            {
                (i["name"], tuple(i["column_names"]))
                for i in inspector.get_indexes(name)
            },
            {
                (
                    tuple(f["constrained_columns"]),
                    f["referred_table"],
                    tuple(f["referred_columns"]),
                )
                for f in inspector.get_foreign_keys(name)
            },
        )
        for name in ("project_inspection_items", "task_requirement_snapshots")
    }


def test_source_nullable_upgrade_preserves_rows_and_safe_roundtrip(
    db_url, request
):
    """父版→新版→拒絕有空來源的降級→清除新增測試資料後升降版。"""
    cfg = Config(CFG)
    command.upgrade(cfg, PARENT)
    engine = create_engine_from_settings(db_url)
    bind_historical_models(globals(), engine)
    try:
        assert engine.dialect.name == request.config.getoption("--db-backend")
        ids = seed_legacy(engine)
        before = legacy_state(engine, ids)
        schema = schema_state(engine)
    finally:
        engine.dispose()
    command.upgrade(cfg, REVISION)
    engine = create_engine_from_settings(db_url)
    bind_historical_models(globals(), engine)
    try:
        assert legacy_state(engine, ids) == before
        assert schema_state(engine) == schema
        columns = {
            c["name"]: c
            for c in inspect(engine).get_columns("project_inspection_items")
        }
        assert columns["source_template_name"]["nullable"] is True
        assert columns["applied_at"]["nullable"] is True
        snapshot_columns = {
            c["name"]: c
            for c in inspect(engine).get_columns("task_requirement_snapshots")
        }
        assert snapshot_columns["source_template_name"]["nullable"] is True
        with Session(engine) as db:
            item = ProjectInspectionItem(
                project_id=ids[1],
                sequence=8,
                title="自建",
                instruction="",
                created_by=ids[0],
                updated_by=ids[0],
                source_template_name=None,
                applied_at=None,
            )
            db.add(item)
            db.flush()
            association = TaskInspectionItem(
                task_id=ids[3],
                project_id=ids[1],
                project_inspection_item_id=item.id,
                created_by=ids[0],
                updated_by=ids[0],
            )
            db.add(association)
            db.flush()
            snapshot = TaskRequirementSnapshot(
                task_inspection_item_id=association.id,
                revision=1,
                source_standard_revision=1,
                title="自建快照",
                instruction="",
                source_template_name=None,
                is_current=True,
                created_by=ids[0],
                updated_by=ids[0],
            )
            db.add(snapshot)
            db.flush()
            # 提交前先取主鍵：提交會使物件過期，之後讀屬性會用模型的
            # 全部欄位重新查詢，而這個資料庫停在舊 revision。
            new_ids = item.id, association.id, snapshot.id
            db.commit()
        if engine.dialect.name == "sqlite":
            with engine.connect() as connection:
                assert connection.scalar(text("PRAGMA foreign_keys")) == 1
                assert (
                    connection.execute(text("PRAGMA foreign_key_check")).all()
                    == []
                )
    finally:
        engine.dispose()
    with pytest.raises(RuntimeError, match="空來源"):
        command.downgrade(cfg, PARENT)
    engine = create_engine_from_settings(db_url)
    bind_historical_models(globals(), engine)
    try:
        assert legacy_state(engine, ids) == before
        with Session(engine) as db:
            own_item = db.get(
                ProjectInspectionItem,
                new_ids[0],
                options=[
                    load_only(
                        ProjectInspectionItem.id,
                        ProjectInspectionItem.source_template_name,
                    )
                ],
            )
            own_snapshot = db.get(TaskRequirementSnapshot, new_ids[2])
            assert own_item is not None and own_snapshot is not None
            assert own_item.source_template_name is None
            assert own_snapshot.source_template_name is None
            assert (
                db.scalar(text("SELECT version_num FROM alembic_version"))
                == REVISION
            )
            db.execute(
                delete(TaskInspectionItem).where(
                    TaskInspectionItem.id == new_ids[1]
                )
            )
            db.execute(
                delete(ProjectInspectionItem).where(
                    ProjectInspectionItem.id == new_ids[0]
                )
            )
            db.commit()
    finally:
        engine.dispose()
    command.downgrade(cfg, PARENT)
    command.upgrade(cfg, REVISION)
    engine = create_engine_from_settings(db_url)
    bind_historical_models(globals(), engine)
    try:
        assert legacy_state(engine, ids) == before
        assert schema_state(engine) == schema
    finally:
        engine.dispose()
