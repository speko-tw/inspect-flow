"""TPL-AC62：SQLite 與 PostgreSQL 的代碼併發唯一性及回滾。"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from alembic.config import Config
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from alembic import command
from app.api.errors import APIError
from app.api.v1.template_library import template_write_call
from app.auth.dependencies import acting_as
from app.db.engine import create_engine_from_settings
from app.models import AuditLog, TemplateCategory, TemplateSystem
from app.services.template_library import create_system, rename_system
from tests.db.conftest import create_root_user_with_company


@pytest.mark.parametrize("operation", ["create", "update"])
def test_concurrent_system_codes_commit_once(db_url, operation):
    """兩個請求競爭同一代碼，只成功一次並只留下成功的操作紀錄。"""
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    command.upgrade(config, "head")
    engine = create_engine_from_settings(db_url)
    try:
        with Session(engine) as db:
            actor = create_root_user_with_company(db, "DEMO-CODE")
            category = TemplateCategory(
                name="示範分類", created_by=actor.id, updated_by=actor.id
            )
            db.add(category)
            db.flush()
            with acting_as(actor):
                systems = [
                    create_system(db, category, f"示範系統 {index}")
                    for index in range(2)
                ]
            db.commit()
            # 物件先載入並脫離連線，競爭點前不持有讀取交易。
            category_id = category.id
            system_ids = [system.id for system in systems]
            db.refresh(actor)
            db.expunge(actor)
        ready = Barrier(2)

        def write(index):
            with Session(engine) as db:
                category = db.get(TemplateCategory, category_id)
                system = db.get(TemplateSystem, system_ids[index])
                assert category is not None and system is not None
                db.commit()
                # expire_on_commit 關閉可避免讀取舊快照後升級 SQLite 鎖。
                db.expire_on_commit = False
                db.refresh(category)
                db.refresh(system)
                db.expunge_all()
                db.rollback()
                ready.wait(timeout=10)
                try:
                    with acting_as(actor):
                        if operation == "create":
                            template_write_call(
                                create_system,
                                db,
                                category,
                                f"示範新增 {index}",
                                ["PIPE", "pipe"][index],
                            )
                        else:
                            db.add(system)
                            template_write_call(
                                rename_system,
                                db,
                                system,
                                f"示範修改 {index}",
                                ["PIPE", "pipe"][index],
                                True,
                            )
                    db.commit()
                    return "committed"
                except APIError as exc:
                    db.rollback()
                    assert exc.status_code == 409
                    return exc.code.value

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(write, range(2)))
        assert sorted(results) == [
            "committed",
            "template_system.code_conflict",
        ]
        with Session(engine) as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(TemplateSystem)
                    .where(TemplateSystem.code.is_not(None))
                )
                == 1
            )
            suffix = "created" if operation == "create" else "updated"
            event_type = f"template_system.{suffix}"
            events = db.scalars(
                select(AuditLog).where(AuditLog.event_type == event_type)
            ).all()
            changed = [
                event
                for event in events
                if isinstance(event.after, dict) and event.after.get("code")
            ]
            assert len(changed) == 1
            if operation == "update":
                assert len(events) == 1
                assert (
                    db.scalar(
                        select(func.count())
                        .select_from(TemplateSystem)
                        .where(TemplateSystem.name.like("示範系統%"))
                    )
                    == 1
                )
    finally:
        engine.dispose()
