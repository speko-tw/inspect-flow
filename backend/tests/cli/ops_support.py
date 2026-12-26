"""備份與完整性報告測試共用：建立有照片引用的最小資料。"""

import hashlib
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.models import (
    Company,
    Evidence,
    EvidenceVariant,
    InspectionTask,
    Project,
    ProjectInspectionItem,
    Report,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportSeries,
    ReportTemplate,
    ReportTemplateVersion,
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
        item = ProjectInspectionItem(
            project_id=project.id,
            sequence=1,
            title="項目",
            instruction="說明",
            source_template_name="範本",
            applied_at=project.created_at,
            **audit,
        )
        session.add(item)
        session.flush()
        task = InspectionTask(
            project_id=project.id,
            name="任務",
            inspection_type="TEST",
            system_name="DEMO",
            creation_group_id=uuid4(),
            **audit,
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


def add_shared_report_photo_references(
    world: World, photos: list[Photo]
) -> UUID:
    """建立兩筆報告照片引用共用一個專案 UUID blob 的 CLI fixture。"""
    if len(photos) < 2 or len({photo.sha256 for photo in photos}) != 1:
        raise ValueError("photos must contain matching content twice")
    blob_key = uuid4()
    content = photos[0].content
    (world.uploads / str(blob_key)).write_bytes(content)
    template_key = uuid4()
    (world.uploads / str(template_key)).write_bytes(b"synthetic template")
    audit = {"created_by": world.actor_id, "updated_by": world.actor_id}
    with world.session_factory() as session:
        template = ReportTemplate(name=f"CLI 示範樣板 {uuid4().hex}", **audit)
        session.add(template)
        session.flush()
        version = ReportTemplateVersion(
            template_id=template.id,
            version=1,
            docx_storage_key=str(template_key),
            mapping_json={},
            **audit,
        )
        session.add(version)
        session.flush()
        template.active_version_id = version.id
        series = ReportSeries(
            project_id=world.project_id,
            document_number=f"CLI-{uuid4().hex[:16]}",
            **audit,
        )
        session.add(series)
        session.flush()
        report = Report(
            series_id=series.id,
            project_id=world.project_id,
            revision=1,
            template_version_id=version.id,
            **audit,
        )
        session.add(report)
        session.flush()
        evidence_ids = [
            session.scalar(
                select(EvidenceVariant.evidence_id).where(
                    EvidenceVariant.storage_key == photo.key
                )
            )
            for photo in photos
        ]
        blob = ReportPhotoBlob(
            project_id=world.project_id,
            sha256=photos[0].sha256,
            storage_key=blob_key,
            byte_size=len(content),
            **audit,
        )
        session.add(blob)
        session.flush()
        session.add_all(
            ReportPhotoReference(
                report_id=report.id,
                evidence_id=evidence_id,
                source_sha256=photos[0].sha256,
                blob_id=blob.id,
                report_storage_key=str(blob_key),
                issued=False,
                **audit,
            )
            for evidence_id in evidence_ids
        )
        session.commit()
    return blob_key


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
