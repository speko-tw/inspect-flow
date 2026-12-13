"""備份與完整性報告測試共用：建立有照片引用的最小資料。"""

import hashlib
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy.orm import Session, sessionmaker

from app.models import (
    Company,
    Evidence,
    EvidenceVariant,
    InspectionPlan,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    TaskInspectionItem,
    TaskRequirementSnapshot,
)
from tests.db.conftest import create_root_user_with_company


@dataclass
class World:
    """最小的專案／任務／項目快照，足以建立合法的 Evidence 列。"""

    session_factory: sessionmaker[Session]
    uploads: Path
    actor_id: UUID
    company_id: UUID
    project_id: UUID
    task_id: UUID
    detail_id: UUID


@dataclass(frozen=True)
class Photo:
    """測試用照片：儲存鍵與寫入的內容。"""

    key: UUID
    content: bytes

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.content).hexdigest()


def build_world(
    session_factory: sessionmaker[Session], uploads: Path
) -> World:
    """建立 FK 完整的最小資料；照片目錄一併建立。"""
    uploads.mkdir(parents=True, exist_ok=True)
    with session_factory() as session:
        actor = create_root_user_with_company(session, "OPS001")
        audit = {"created_by": actor.id, "updated_by": actor.id}
        project = Project(
            project_code="OPS001",
            name="示範工程",
            client_name="示範業主",
            site_location="示範工地",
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
        session.add(
            TaskRequirementSnapshot(
                task_inspection_item_id=detail.id,
                revision=1,
                source_standard_revision=1,
                title="標題",
                instruction="說明",
                source_template_name="範本",
                **audit,
            )
        )
        session.commit()
        assert actor.company_id is not None
        return World(
            session_factory,
            uploads,
            actor.id,
            actor.company_id,
            project.id,
            task.id,
            detail.id,
        )


def add_photo(
    world: World,
    *,
    content: bytes | None = None,
    write_file: bool = True,
    deleted: bool = False,
    voided: bool = False,
) -> Photo:
    """新增一張照片（Evidence＋FIELD 版本）；預設同時寫出儲存檔。"""
    key = uuid4()
    data = content if content is not None else uuid4().bytes * 4
    photo = Photo(key, data)
    if write_file:
        (world.uploads / str(key)).write_bytes(data)
    now = datetime(2026, 12, 1, tzinfo=UTC)
    with world.session_factory() as session:
        audit = {"created_by": world.actor_id, "updated_by": world.actor_id}
        evidence = Evidence(
            project_id=world.project_id,
            task_id=world.task_id,
            task_inspection_item_id=world.detail_id,
            snapshot_revision=1,
            upload_key=uuid4(),
            request_fingerprint="a" * 64,
            is_overview=False,
            uploader_snapshot={"name_zh": "測試"},
            label_source={"project_name": "示範工程"},
            deleted_at=now if deleted else None,
            deleted_by=world.actor_id if deleted else None,
            voided_at=now if voided else None,
            void_reason="STANDARD_CHANGED" if voided else None,
            **audit,
        )
        session.add(evidence)
        session.flush()
        session.add(
            EvidenceVariant(
                evidence_id=evidence.id,
                variant_type="FIELD",
                storage_key=key,
                content_type="image/jpeg",
                byte_size=len(data),
                sha256=photo.sha256,
                width=800,
                height=600,
                **audit,
            )
        )
        session.commit()
    return photo


def set_logo(world: World, *, content: bytes, write_file: bool = True) -> UUID:
    """替公司設定 Logo 引用（companies.logo_key／logo_digest）。"""
    key = uuid4()
    if write_file:
        (world.uploads / str(key)).write_bytes(content)
    with world.session_factory() as session:
        company = session.get(Company, world.company_id)
        assert company is not None
        company.logo_key = key
        company.logo_digest = hashlib.sha256(content).hexdigest()
        session.commit()
    return key


def raw_execute(db_file: Path, sql: str, *args: object) -> None:
    """繞過 ORM 直接改資料（預設不啟用外鍵），製造壞資料。"""
    connection = sqlite3.connect(db_file)
    try:
        connection.execute(sql, args)
        connection.commit()
    finally:
        connection.close()


def database_file(url: str) -> Path:
    """由 ``sqlite:///`` URL 取出檔案路徑。"""
    return Path(url.removeprefix("sqlite:///"))


__all__ = [
    "Photo",
    "World",
    "add_photo",
    "build_world",
    "database_file",
    "raw_execute",
    "set_logo",
]
