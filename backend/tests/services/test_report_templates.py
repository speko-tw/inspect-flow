"""RPT-AC06：樣板版本、欄位目錄、Storage 與 adapter 契約。"""

from collections.abc import Generator, Sequence
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from io import BytesIO
from types import SimpleNamespace
from typing import cast
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from docx import Document
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import Engine, Table, create_engine, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.errors import register_error_handlers
from app.api.v1.report_templates import create_report_template_router
from app.db.base import Base
from app.models import (
    Company,
    EvidenceVariant,
    ReportPhotoBlob,
    ReportPhotoReference,
    User,
)
from app.models.audit_log import AuditLog
from app.models.reports import (
    Report,
    ReportGenerationAttempt,
    ReportTemplate,
    ReportTemplateLease,
    ReportTemplateVersion,
)
from app.services.report_template_preview import render_template_preview
from app.services.report_templates import (
    ReportTemplateError,
    acquire_template_lease,
    activate_template_version,
    create_template_version,
    field_catalog,
    list_global_template_versions,
    list_global_templates,
    read_global_template_docx,
    release_template_lease,
    remove_template_version,
    update_global_template,
)
from app.services.storage_cleanup import PendingFile
from app.storage.base import Storage

_FIXTURE = (
    __import__("pathlib").Path(__file__).parents[1]
    / "fixtures/report_templates/demo.docx"
).read_bytes()
_ACTOR = uuid4()


class MemoryStorage(Storage):
    """測試用不可覆寫記憶體儲存。"""

    def __init__(self) -> None:
        self.files: dict[UUID, bytes] = {}

    def save(self, source) -> UUID:
        key = uuid4()
        self.files[key] = source.read()
        return key

    def open(self, key: UUID):
        return BytesIO(self.files[key])

    def delete(self, key: UUID) -> None:
        self.files.pop(key, None)

    def iter_keys(self):
        return iter(self.files)

    def restore(self, key: UUID, source) -> None:
        if key in self.files:
            raise FileExistsError(key)
        self.files[key] = source.read()


def _create_template_schema(engine: Engine) -> None:
    """提供真實稽核操作者，讓正式引用追蹤與局部樣板測試共用。"""
    Base.metadata.create_all(
        engine,
        tables=cast(
            Sequence[Table],
            [
                Company.__table__,
                User.__table__,
                ReportTemplate.__table__,
                ReportTemplateVersion.__table__,
                ReportTemplateLease.__table__,
                Report.__table__,
                ReportGenerationAttempt.__table__,
                AuditLog.__table__,
                # 共用清理確認引用時會查這些表。
                ReportPhotoBlob.__table__,
                ReportPhotoReference.__table__,
                EvidenceVariant.__table__,
            ],
        ),
    )
    with Session(engine) as session:
        session.add(
            User(
                id=_ACTOR,
                username="admin",
                is_system=True,
                is_admin=True,
                is_external_collaborator=False,
                company_id=None,
                employee_no=None,
                department=None,
                location=None,
                name_en=None,
                name_zh=None,
                email=None,
                created_by=_ACTOR,
                updated_by=_ACTOR,
            )
        )
        session.commit()


@pytest.fixture
def db() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    _create_template_schema(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def test_version_mapping_activation_and_docx_readback(db):
    storage = MemoryStorage()
    template, first = create_template_version(
        db,
        storage,
        name="DEMO inspection form",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    _, second = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        actor_id=_ACTOR,
    )
    assert second.version == 2
    assert second.mapping_json["schema"] == "report-template-mapping-v1"
    assert all("source_path" in item for item in second.mapping_json["fields"])
    assert (
        read_global_template_docx(
            db,
            storage,
            template_id=template.id,
            version_id=first.id,
        )
        == _FIXTURE
    )
    versions = list_global_template_versions(db, template_id=template.id)
    assert [item["version"] for item in versions] == [1, 2]
    activate_template_version(
        db,
        template_id=template.id,
        version_id=second.id,
        actor_id=_ACTOR,
    )
    db.commit()
    assert list_global_templates(db)[0]["active_version_id"] == second.id
    assert len(field_catalog()) >= 40


def test_template_check_and_editable_metadata_api_contract(db):
    """檢查與樣板 metadata 編輯不建立報告，也不需先上傳版本。"""
    storage = MemoryStorage()
    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=lambda: None,
            db_dependency=lambda: db,
            storage_dependency=lambda: storage,
            actor_id_dependency=lambda: _ACTOR,
        )
    )
    register_error_handlers(app)
    client = TestClient(app)
    checked = client.post(
        "/reports/templates:check",
        files={"file": ("demo.docx", _FIXTURE, "application/docx")},
    )
    assert checked.status_code == 200
    assert checked.json()["mapping"]["fields"]
    assert checked.json()["mapping"]["blocks"] is not None
    assert db.query(ReportTemplate).count() == 0
    assert storage.files == {}

    uploaded = client.post(
        "/reports/templates",
        data={"name": "DEMO editable", "description": "Initial"},
        files={"file": ("demo.docx", _FIXTURE, "application/docx")},
    )
    assert uploaded.status_code == 201, uploaded.text
    template_id = uploaded.json()["template_id"]
    row = db.get(ReportTemplate, UUID(template_id))
    assert row is not None
    row.is_builtin = True
    db.commit()
    changed = client.patch(
        f"/reports/templates/{template_id}",
        json={
            "name": "DEMO renamed",
            "description": "Updated",
            "expected_revision": 1,
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["name"] == "DEMO renamed"
    assert changed.json()["description"] == "Updated"
    assert changed.json()["is_builtin"] is True
    listed = client.get("/reports/templates")
    assert listed.status_code == 200, listed.text
    assert (
        next(
            item
            for item in listed.json()["items"]
            if item["id"] == template_id
        )["is_builtin"]
        is True
    )


def test_removed_version_keeps_tombstone_and_removes_blob(db):
    """刪除未啟用版本只移除 blob，版次與 mapping 保持可盤點。"""
    storage = MemoryStorage()
    template, first = create_template_version(
        db, storage, name="DEMO lifecycle", content=_FIXTURE, actor_id=_ACTOR
    )
    db.commit()
    _, second = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        actor_id=_ACTOR,
    )
    activate_template_version(
        db,
        template_id=template.id,
        version_id=second.id,
        actor_id=_ACTOR,
    )
    db.commit()
    first_key = UUID(first.docx_storage_key)
    with pytest.raises(ReportTemplateError) as stale_impact:
        remove_template_version(
            db,
            storage,
            template_id=template.id,
            version_id=first.id,
            actor_id=_ACTOR,
            expected_pending_report_count=2,
            expected_replacement_version=2,
        )
    assert stale_impact.value.code == "TEMPLATE_VERSION_IMPACT_CHANGED"
    db.rollback()
    result = remove_template_version(
        db,
        storage,
        template_id=template.id,
        version_id=first.id,
        actor_id=_ACTOR,
    )
    db.commit()
    assert result["version"] == 1
    assert first_key not in storage.files
    assert db.get(ReportTemplateVersion, first.id).removed_at is not None
    assert [
        item["version"]
        for item in list_global_template_versions(db, template_id=template.id)
    ] == [1, 2]
    with pytest.raises(ReportTemplateError) as error:
        read_global_template_docx(
            db, storage, template_id=template.id, version_id=first.id
        )
    assert error.value.code == "TEMPLATE_VERSION_REMOVED"


def test_unused_first_version_can_be_removed_without_replacement(db):
    """未啟用且無報告引用的第一版可移除，不需先啟用替代版。"""
    storage = MemoryStorage()
    template, version = create_template_version(
        db,
        storage,
        name="DEMO first removal",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    key = UUID(version.docx_storage_key)
    result = remove_template_version(
        db,
        storage,
        template_id=template.id,
        version_id=version.id,
        actor_id=_ACTOR,
        expected_pending_report_count=0,
        expected_replacement_version_provided=True,
        expected_replacement_version=None,
    )
    db.commit()
    assert result["replacement_version_id"] is None
    assert key not in storage.files
    assert db.get(ReportTemplateVersion, version.id).removed_at is not None


def test_upload_request_id_is_idempotent_and_content_bound(db):
    """網路重試回同一版次，重用 key 上傳其他內容則拒絕。"""
    storage = MemoryStorage()
    template, first = create_template_version(
        db, storage, name="DEMO idempotent", content=_FIXTURE, actor_id=_ACTOR
    )
    db.commit()
    request_id = uuid4()
    _, second = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        upload_request_id=request_id,
        actor_id=_ACTOR,
    )
    _, retry = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        upload_request_id=request_id,
        actor_id=_ACTOR,
    )
    assert retry.id == second.id
    assert retry.version == 2
    changed = Document(BytesIO(_FIXTURE))
    changed.add_paragraph("DEMO idempotency collision")
    content = BytesIO()
    changed.save(content)
    with pytest.raises(ReportTemplateError) as error:
        create_template_version(
            db,
            storage,
            name=template.name,
            content=content.getvalue(),
            template_id=template.id,
            upload_request_id=request_id,
            actor_id=_ACTOR,
        )
    assert error.value.code == "IDEMPOTENCY_KEY_REUSED"
    assert db.get(ReportTemplateVersion, first.id) is not None
    assert len(list_global_template_versions(db, template_id=template.id)) == 2


def test_live_reader_lease_blocks_removal_until_released(db):
    """讀取中的版本不會被移除；短租約釋放後可安全移除。"""
    storage = MemoryStorage()
    template, old = create_template_version(
        db, storage, name="DEMO leased", content=_FIXTURE, actor_id=_ACTOR
    )
    db.commit()
    _, active = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        actor_id=_ACTOR,
    )
    activate_template_version(
        db,
        template_id=template.id,
        version_id=active.id,
        actor_id=_ACTOR,
    )
    db.commit()
    lease_id = acquire_template_lease(db, old.id)
    with pytest.raises(ReportTemplateError) as error:
        remove_template_version(
            db,
            storage,
            template_id=template.id,
            version_id=old.id,
            actor_id=_ACTOR,
        )
    assert error.value.code == "TEMPLATE_VERSION_BUSY"
    assert UUID(old.docx_storage_key) in storage.files
    db.rollback()
    release_template_lease(db, lease_id)
    remove_template_version(
        db,
        storage,
        template_id=template.id,
        version_id=old.id,
        actor_id=_ACTOR,
    )
    db.commit()
    assert UUID(old.docx_storage_key) not in storage.files


def test_renamed_builtin_keeps_manager_selected_active_version(db):
    """改名後的內建樣板沿用管理者啟用版本，不重建或自動降版。"""
    from app.services.report_generation import _demo_template

    storage = MemoryStorage()
    template, first = create_template_version(
        db,
        storage,
        name="DEMO builtin original",
        content=_FIXTURE,
        is_builtin=True,
        actor_id=_ACTOR,
    )
    activate_template_version(
        db,
        template_id=template.id,
        version_id=first.id,
        actor_id=_ACTOR,
    )
    db.commit()
    update_global_template(
        db,
        template_id=template.id,
        name="DEMO builtin renamed",
        description="DEMO description",
        expected_revision=template.metadata_revision,
        actor_id=_ACTOR,
    )
    db.commit()
    _, second = create_template_version(
        db,
        storage,
        name=template.name,
        content=_FIXTURE,
        template_id=template.id,
        actor_id=_ACTOR,
    )
    activate_template_version(
        db,
        template_id=template.id,
        version_id=second.id,
        actor_id=_ACTOR,
    )
    db.commit()
    assert _demo_template(db, storage, _ACTOR).id == second.id
    assert (
        db.scalar(
            select(func.count())
            .select_from(ReportTemplate)
            .where(ReportTemplate.is_builtin.is_(True))
        )
        == 1
    )


def test_parallel_builtin_initialization_is_serialized(tmp_path, monkeypatch):
    """兩個同時啟動 worker 不會建立重複內建樣板或鎖住 SQLite。"""
    from app.api.v1 import report_template_routes as routes
    from app.db.unit_of_work import unit_of_work

    engine = create_engine(f"sqlite+pysqlite:///{tmp_path / 'startup.db'}")
    _create_template_schema(engine)
    sessions = sessionmaker(bind=engine)
    monkeypatch.setattr(
        routes, "unit_of_work", lambda: unit_of_work(session_factory=sessions)
    )
    monkeypatch.setattr(
        routes,
        "get_current_operator",
        lambda session: session.get(User, _ACTOR),
    )
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(tmp_path / "storage")
    )

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(
            executor.map(lambda _: routes._ensure_builtin_template(), range(2))
        )
    assert results == [None, None]
    with sessions() as session:
        builtins = session.scalars(
            select(ReportTemplate).where(ReportTemplate.is_builtin.is_(True))
        ).all()
        assert len(builtins) == 1
        assert builtins[0].active_version_id is not None
    engine.dispose()


def test_create_app_custom_lifespan_calls_template_initializer(monkeypatch):
    """正式 create_app 的自訂 lifespan 會執行樣板初始化接線。"""
    from types import SimpleNamespace

    calls: list[bool] = []
    monkeypatch.setenv("SECRET_KEY", "test-secret-for-lifespan")
    from app import main

    monkeypatch.setattr(
        main,
        "initialize_report_template_routes",
        lambda: calls.append(True),
    )
    monkeypatch.setattr(
        main,
        "load_deployment_config",
        lambda: SimpleNamespace(
            config=SimpleNamespace(
                identity=SimpleNamespace(display_name="Test")
            )
        ),
    )
    with TestClient(main.create_app()) as client:
        assert client.get("/api/v1/health").status_code == 200
    assert calls == [True]


def test_synthetic_preview_preserves_runs_and_inline_picture():
    """合成值跨 runs 替換時仍保留同段樣式與圖片。"""
    document = Document()
    paragraph = document.add_paragraph()
    label = paragraph.add_run("粗體標籤 ")
    label.bold = True
    paragraph.add_run("{{工程")
    image = BytesIO()
    Image.new("RGB", (8, 8), "navy").save(image, format="PNG")
    paragraph.add_run().add_picture(BytesIO(image.getvalue()))
    paragraph.add_run("名稱}}")
    document.add_paragraph("{{文件編號}}")
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    controls = cell.paragraphs[0]
    controls.add_run("{{ ")
    controls.add_run("#照片")
    controls.add_run(" }}照片 {{ 照片編號 }} {{ 照片註記 }}{{ ")
    controls.add_run("/照片")
    controls.add_run(" }}")
    source = BytesIO()
    document.save(source)

    preview = Document(BytesIO(render_template_preview(source.getvalue())))

    result = preview.paragraphs[0]
    assert "DEMO 工程" in result.text
    assert any(run.bold and "粗體標籤" in run.text for run in result.runs)
    assert len(result._p.xpath(".//w:drawing")) == 1
    rows = [row.cells[0].text for row in preview.tables[0].rows]
    assert rows[:2] == ["照片 1 施作區域全景", "照片 2 塗膜厚度量測"]
    assert len(rows) == 3
    text = " ".join(
        [paragraph.text for paragraph in preview.paragraphs] + rows
    )
    assert "{{" not in text and "}}" not in text
    package = preview.part.package
    assert package is not None
    assert len(package.image_parts) == 1


def test_preview_uses_synthetic_data_only(db, monkeypatch):
    """合成預覽沿用樣板排版，不讀取任何專案報告。"""
    from app.api.v1 import report_templates as api

    storage = MemoryStorage()
    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=lambda: None,
            db_dependency=lambda: db,
            storage_dependency=lambda: storage,
            actor_id_dependency=lambda: _ACTOR,
        )
    )
    register_error_handlers(app)
    seen: list[bytes] = []

    def pdf_stub(docx: bytes, *, preview: bool) -> bytes:
        assert preview is True
        seen.append(docx)
        return b"%PDF-DEMO"

    monkeypatch.setattr(api, "convert_docx_to_pdf", pdf_stub)
    client = TestClient(app)
    source_docx = Document(BytesIO(_FIXTURE))
    photo_row = source_docx.add_table(rows=1, cols=2).rows[0]
    photo_row.cells[0].text = "{{#照片}}照片 {{照片編號}}"
    photo_row.cells[1].text = "{{/照片}}"
    source_buffer = BytesIO()
    source_docx.save(source_buffer)
    uploaded = client.post(
        "/reports/templates",
        data={"name": "DEMO preview"},
        files={
            "file": (
                "demo.docx",
                source_buffer.getvalue(),
                "application/docx",
            )
        },
    )
    template_id = uploaded.json()["template_id"]
    version_id = uploaded.json()["version_id"]
    response = client.get(
        f"/reports/templates/{template_id}/versions/{version_id}/preview"
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("application/pdf")
    assert response.content == b"%PDF-DEMO"
    preview_docx = Document(BytesIO(seen[0]))
    preview_text = " ".join(p.text for p in preview_docx.paragraphs)
    assert "DEMO 工程" in preview_text
    assert "{{工程名稱}}" not in preview_text
    all_text = preview_text + " ".join(
        cell.text
        for table in preview_docx.tables
        for row in table.rows
        for cell in row.cells
    )
    assert "照片 1" in all_text and "照片 3" in all_text
    assert "{{" not in all_text
    assert "{{/照片}}" not in all_text


def test_distinct_mapping_locations_preserve_earlier_version(db):
    storage = MemoryStorage()
    template, first = create_template_version(
        db,
        storage,
        name="DEMO mapping locations",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    first_mapping = deepcopy(first.mapping_json)
    first_bytes = read_global_template_docx(
        db,
        storage,
        template_id=template.id,
        version_id=first.id,
    )

    changed = Document(BytesIO(_FIXTURE))
    result_cell = changed.tables[0].cell(0, 0)
    result_cell.text = result_cell.text.replace("{{結果}}", "結果：")
    closing_cell = changed.tables[0].cell(0, 1)
    closing_cell.text = "結果說明：{{結果}}" + closing_cell.text
    changed_bytes = BytesIO()
    changed.save(changed_bytes)
    _, second = create_template_version(
        db,
        storage,
        name=template.name,
        content=changed_bytes.getvalue(),
        template_id=template.id,
        actor_id=_ACTOR,
    )

    def result_location(mapping):
        return next(
            item["location"]
            for item in mapping["fields"]
            if item["name"] == "結果"
        )

    assert result_location(first_mapping) != result_location(
        second.mapping_json
    )
    db.refresh(first)
    assert first.mapping_json == first_mapping
    assert (
        read_global_template_docx(
            db,
            storage,
            template_id=template.id,
            version_id=first.id,
        )
        == first_bytes
        == _FIXTURE
    )


def test_api_import_commit_read_activate_and_fresh_session(tmp_path):
    storage = MemoryStorage()
    engine = create_engine(f"sqlite+pysqlite:///{tmp_path / 'templates.db'}")
    _create_template_schema(engine)
    sessions = sessionmaker(bind=engine)

    def db_dependency():
        session = sessions()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def allowed():
        return None

    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=allowed,
            db_dependency=db_dependency,
            storage_dependency=lambda: storage,
            actor_id_dependency=lambda: _ACTOR,
        )
    )
    register_error_handlers(app)
    with TestClient(app) as client:
        uploaded = client.post(
            "/reports/templates",
            data={"name": "DEMO API roundtrip"},
            files={"file": ("demo.docx", _FIXTURE, "application/docx")},
        )
        assert uploaded.status_code == 201, uploaded.text
        template_id = uploaded.json()["template_id"]
        version_id = uploaded.json()["version_id"]

        listed = client.get("/reports/templates")
        assert listed.status_code == 200
        assert listed.json()["items"][0]["id"] == template_id
        versions = client.get(f"/reports/templates/{template_id}/versions")
        assert versions.status_code == 200
        assert versions.json()["items"][0]["mapping"]["schema"] == (
            "report-template-mapping-v1"
        )
        downloaded = client.get(
            f"/reports/templates/{template_id}/versions/{version_id}/docx"
        )
        assert downloaded.status_code == 200
        assert downloaded.content == _FIXTURE
        activated = client.post(
            f"/reports/templates/{template_id}/versions/{version_id}:activate"
        )
        assert activated.status_code == 200

    with sessions() as fresh:
        row = fresh.get(ReportTemplate, UUID(template_id))
        assert row is not None
        assert str(row.active_version_id) == version_id
        assert (
            read_global_template_docx(
                fresh,
                storage,
                template_id=UUID(template_id),
                version_id=UUID(version_id),
            )
            == _FIXTURE
        )
    engine.dispose()


def test_rollback_removes_docx_blob(db):
    storage = MemoryStorage()
    _, version = create_template_version(
        db,
        storage,
        name="DEMO rollback",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    key = UUID(version.docx_storage_key)
    assert key in storage.files
    db.rollback()
    assert key not in storage.files


def test_name_conflict_rolls_back_and_removes_new_blob(db):
    storage = MemoryStorage()
    create_template_version(
        db,
        storage,
        name="DEMO unique",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    before = set(storage.files)
    with pytest.raises(ReportTemplateError) as error:
        create_template_version(
            db,
            storage,
            name="DEMO unique",
            content=_FIXTURE,
            actor_id=_ACTOR,
        )
    assert error.value.code == "TEMPLATE_NAME_CONFLICT"
    assert set(storage.files) == before
    assert len(list_global_templates(db)) == 1


def test_metadata_name_race_rolls_back_before_conflict_lookup(db):
    """unique flush 失敗後先 rollback，仍回衝突且 Session 可用。"""
    storage = MemoryStorage()
    first, _ = create_template_version(
        db,
        storage,
        name="DEMO metadata first",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    second, _ = create_template_version(
        db,
        storage,
        name="DEMO metadata second",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()

    with pytest.raises(ReportTemplateError) as error:
        update_global_template(
            db,
            template_id=first.id,
            name=second.name,
            description="updated description",
            expected_revision=first.metadata_revision,
            actor_id=_ACTOR,
        )

    assert error.value.code == "TEMPLATE_NAME_CONFLICT"
    assert db.scalar(select(func.count()).select_from(ReportTemplate)) == 2


def test_template_metadata_audit_records_only_changed_fields(db):
    """單欄位更新不記錄未變欄位，noop不新增稽核列。"""
    storage = MemoryStorage()
    template, _ = create_template_version(
        db,
        storage,
        name="DEMO audit before",
        description="before description",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()

    update_global_template(
        db,
        template_id=template.id,
        name="DEMO audit name only",
        description="before description",
        expected_revision=template.metadata_revision,
        actor_id=_ACTOR,
    )
    db.commit()
    first = db.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "report.template_updated",
            AuditLog.entity_id == template.id,
        )
    )
    assert first is not None
    assert first.before == {"name": "DEMO audit before"}
    assert first.after == {
        "name": "DEMO audit name only",
        "changed_fields": ["name"],
    }

    update_global_template(
        db,
        template_id=template.id,
        name="DEMO audit name only",
        description="description only",
        expected_revision=template.metadata_revision,
        actor_id=_ACTOR,
    )
    db.commit()
    events = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.event_type == "report.template_updated",
            AuditLog.entity_id == template.id,
        )
        .order_by(AuditLog.created_at, AuditLog.id)
    ).all()
    assert events[1].before == {"description": "before description"}
    assert events[1].after == {
        "description": "description only",
        "changed_fields": ["description"],
    }

    update_global_template(
        db,
        template_id=template.id,
        name="DEMO audit both",
        description="both changed",
        expected_revision=template.metadata_revision,
        actor_id=_ACTOR,
    )
    db.commit()
    events = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.event_type == "report.template_updated",
            AuditLog.entity_id == template.id,
        )
        .order_by(AuditLog.created_at, AuditLog.id)
    ).all()
    assert events[2].before == {
        "name": "DEMO audit name only",
        "description": "description only",
    }
    assert events[2].after == {
        "name": "DEMO audit both",
        "description": "both changed",
        "changed_fields": ["description", "name"],
    }

    update_global_template(
        db,
        template_id=template.id,
        name="DEMO audit both",
        description="both changed",
        expected_revision=template.metadata_revision,
        actor_id=_ACTOR,
    )
    db.commit()
    assert (
        db.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.event_type == "report.template_updated",
                AuditLog.entity_id == template.id,
            )
        )
        == 3
    )


def test_wrong_template_owner_is_rejected(db):
    storage = MemoryStorage()
    template, version = create_template_version(
        db,
        storage,
        name="DEMO owner",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    other, _ = create_template_version(
        db,
        storage,
        name="DEMO other",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    with pytest.raises(ReportTemplateError) as error:
        activate_template_version(
            db,
            template_id=other.id,
            version_id=version.id,
            actor_id=_ACTOR,
        )
    assert error.value.code == "VERSION_OWNER_MISMATCH"
    assert template.active_version_id is None


def test_api_adapter_requires_auth_and_returns_validation_location(db):
    storage = MemoryStorage()

    def denied():
        raise HTTPException(403)

    def db_dependency():
        yield db

    def storage_dependency():
        return storage

    def actor_dependency():
        return _ACTOR

    with pytest.raises(
        ValueError, match="REPORT_TEMPLATE_AUTH_DEPENDENCY_REQUIRED"
    ):
        create_report_template_router(
            require_template_manage=None,
            db_dependency=db_dependency,
            storage_dependency=storage_dependency,
            actor_id_dependency=actor_dependency,
        )

    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=denied,
            db_dependency=db_dependency,
            storage_dependency=storage_dependency,
            actor_id_dependency=actor_dependency,
        )
    )
    register_error_handlers(app)
    client = TestClient(app)
    assert client.get("/reports/templates/fields").status_code == 403

    def allowed():
        return None

    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=allowed,
            db_dependency=db_dependency,
            storage_dependency=storage_dependency,
            actor_id_dependency=actor_dependency,
        )
    )
    register_error_handlers(app)
    client = TestClient(app)
    invalid = BytesIO()
    from docx import Document

    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}} {{不存在欄位}}")
    document.save(invalid)
    response = client.post(
        "/reports/templates",
        data={"name": "DEMO bad"},
        files={
            "file": (
                "demo.docx",
                invalid.getvalue(),
                "application/vnd.openxmlformats-officedocument."
                "wordprocessingml.document",
            )
        },
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["details"]["code"] == "UNKNOWN_FIELD"
    assert "段落" in error["details"]["location"]
    assert storage.files == {}


def test_nested_savepoint_does_not_forget_outer_storage_cleanup(db):
    storage = MemoryStorage()
    _, version = create_template_version(
        db,
        storage,
        name="DEMO savepoint",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    key = UUID(version.docx_storage_key)
    nested = db.begin_nested()
    nested.commit()
    db.rollback()
    assert key not in storage.files


def test_import_rejects_nested_transaction(db):
    storage = MemoryStorage()
    db.begin_nested()
    with pytest.raises(ReportTemplateError) as error:
        create_template_version(
            db,
            storage,
            name="DEMO nested",
            content=_FIXTURE,
            actor_id=_ACTOR,
        )
    assert error.value.code == "NESTED_TRANSACTION_UNSUPPORTED"
    assert storage.files == {}
    db.rollback()


@pytest.fixture
def template_client(db):
    storage = MemoryStorage()

    def dependency():
        yield db

    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=lambda: None,
            db_dependency=dependency,
            storage_dependency=lambda: storage,
            actor_id_dependency=lambda: _ACTOR,
        )
    )
    register_error_handlers(app)
    with TestClient(app) as client:
        yield client, storage


@pytest.mark.parametrize("kind", ["file", "length", "stream", "lying_length"])
def test_api_upload_size_gate_rejects_before_storage(template_client, kind):
    from app.report_template_syntax import MAX_TEMPLATE_BYTES

    client, storage = template_client
    if kind == "file":
        response = client.post(
            "/reports/templates",
            data={"name": "DEMO large"},
            files={"file": ("large.docx", b"x" * (MAX_TEMPLATE_BYTES + 1))},
        )
    else:
        chunks = []

        def stream():
            for i in range(180):
                chunks.append(i)
                yield b"x" * (64 * 1024)

        headers = {"content-type": "multipart/form-data; boundary=demo"}
        if kind == "length":
            headers["content-length"] = str(MAX_TEMPLATE_BYTES + 65537)
        elif kind == "lying_length":
            headers["content-length"] = "1"
        response = client.post(
            "/reports/templates",
            headers=headers,
            content=stream(),
        )
        if kind == "length":
            assert chunks == []
    assert response.status_code == 413, response.text
    assert response.json()["error"]["details"]["code"] == "TEMPLATE_TOO_LARGE"
    assert storage.files == {}


def test_upload_receive_stops_at_limit_without_parsing():
    import asyncio

    from app.report_template_syntax import MAX_TEMPLATE_BYTES

    app = FastAPI()
    app.include_router(
        create_report_template_router(
            require_template_manage=lambda: pytest.fail("parser reached"),
            db_dependency=lambda: None,
            storage_dependency=lambda: None,
            actor_id_dependency=lambda: _ACTOR,
        )
    )
    register_error_handlers(app)
    reads = 0
    messages = []

    async def receive():
        nonlocal reads
        reads += 1
        assert reads <= 162
        return {
            "type": "http.request",
            "body": b"x" * 65536,
            "more_body": True,
        }

    async def send(message):
        messages.append(message)

    asyncio.run(
        app(
            {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "POST",
                "scheme": "http",
                "path": "/reports/templates",
                "raw_path": b"/reports/templates",
                "query_string": b"",
                "root_path": "",
                "headers": [
                    (b"content-type", b"multipart/form-data; boundary=demo")
                ],
                "server": ("testserver", 80),
                "client": ("client", 1234),
            },
            receive,
            send,
        )
    )
    assert reads == (MAX_TEMPLATE_BYTES + 65536) // 65536 + 1
    assert messages[0]["status"] == 413


@pytest.mark.parametrize(
    "operation", ["versions", "docx", "activate", "import"]
)
def test_api_missing_resources_use_404(template_client, operation):
    client, storage = template_client
    template_id, version_id = uuid4(), uuid4()
    url = f"/reports/templates/{template_id}/versions"
    if operation == "versions":
        response = client.get(url)
    elif operation == "docx":
        response = client.get(f"{url}/{version_id}/docx")
    elif operation == "activate":
        response = client.post(f"{url}/{version_id}:activate")
    else:
        response = client.post(
            "/reports/templates",
            data={"name": "DEMO missing", "template_id": str(template_id)},
            files={"file": ("demo.docx", _FIXTURE)},
        )
    assert response.status_code == 404, response.text
    assert response.json()["error"]["code"] == "resource.not_found"
    assert storage.files == {}


def test_lease_lookup_distinguishes_missing_wrong_owner_and_removed(
    template_client, db
):
    client, storage = template_client
    template, version = create_template_version(
        db,
        storage,
        name="DEMO lease lookup states",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    base = f"/reports/templates/{template.id}/versions"

    missing = client.get(f"{base}/{uuid4()}/docx")
    wrong_owner = client.get(
        f"/reports/templates/{uuid4()}/versions/{version.id}/docx"
    )
    assert missing.status_code == 404, missing.text
    assert missing.json()["error"]["code"] == "resource.not_found"
    assert wrong_owner.status_code == 404, wrong_owner.text
    assert wrong_owner.json()["error"]["code"] == "resource.not_found"

    remove_template_version(
        db,
        storage,
        template_id=template.id,
        version_id=version.id,
        actor_id=_ACTOR,
    )
    db.commit()
    removed = client.get(f"{base}/{version.id}/docx")
    assert removed.status_code == 409, removed.text
    assert removed.json()["error"]["details"]["code"] == (
        "TEMPLATE_VERSION_REMOVED"
    )


def test_api_missing_blob_is_controlled(template_client, db, monkeypatch):
    client, storage = template_client
    template, version = create_template_version(
        db,
        storage,
        name="DEMO missing blob",
        content=_FIXTURE,
        actor_id=_ACTOR,
    )
    db.commit()
    monkeypatch.setattr(storage, "open", Mock(side_effect=FileNotFoundError))
    response = client.get(
        f"/reports/templates/{template.id}/versions/{version.id}/docx"
    )
    assert response.status_code == 404
    assert response.json()["error"]["details"]["code"] == (
        "TEMPLATE_STORAGE_FILE_NOT_FOUND"
    )


def test_cleanup_failure_preserves_original_and_continues(db, caplog):
    from app.services.report_templates import _cleanup_storage

    broken, healthy = MemoryStorage(), MemoryStorage()
    key1, key2 = broken.save(BytesIO(b"one")), healthy.save(BytesIO(b"two"))
    broken.delete = Mock(side_effect=OSError("delete failed"))
    db.info["report_template_storage_cleanup"] = [
        PendingFile(broken, key1, (ReportTemplate, uuid4())),
        PendingFile(healthy, key2, (ReportTemplate, uuid4())),
    ]
    _cleanup_storage(db)
    assert key2 not in healthy.files
    assert "新檔清理未完成" in caplog.text


def test_cleanup_failure_does_not_replace_import_error(db, monkeypatch):
    storage = MemoryStorage()
    monkeypatch.setattr(storage, "delete", Mock(side_effect=OSError))
    with pytest.raises(ReportTemplateError) as error:
        create_template_version(
            db,
            storage,
            name="DEMO original",
            content=_FIXTURE,
            template_id=uuid4(),
            actor_id=_ACTOR,
        )
    assert error.value.code == "TEMPLATE_NOT_FOUND"


@pytest.mark.parametrize(
    ("constraint", "expected"),
    [
        ("uq_report_templates_global_name", "TEMPLATE_NAME_CONFLICT"),
        (
            "uq_report_template_versions_template_id",
            "TEMPLATE_VERSION_CONFLICT",
        ),
        ("uq_report_template_versions_docx_storage_key", None),
        (None, None),
    ],
)
def test_integrity_classification_uses_constraint_name(
    db, monkeypatch, constraint, expected
):
    class DatabaseError(Exception):
        diag = SimpleNamespace(constraint_name=constraint)

    failure = IntegrityError(
        "insert", {}, DatabaseError("report_templates.name unrelated error")
    )
    monkeypatch.setattr(db, "flush", Mock(side_effect=failure))
    storage = MemoryStorage()
    if expected:
        with pytest.raises(ReportTemplateError) as error:
            create_template_version(
                db,
                storage,
                name="DEMO integrity",
                content=_FIXTURE,
                actor_id=_ACTOR,
            )
        assert error.value.code == expected
    else:
        with pytest.raises(IntegrityError) as error:
            create_template_version(
                db,
                storage,
                name="DEMO integrity",
                content=_FIXTURE,
                actor_id=_ACTOR,
            )
        assert error.value is failure
    assert storage.files == {}


def test_api_invalid_package_preserves_error_code(template_client):
    client, _ = template_client
    response = client.post(
        "/reports/templates",
        data={"name": "DEMO invalid package"},
        files={"file": ("demo.docx", b"not a zip")},
    )
    assert response.status_code == 422
    assert (
        response.json()["error"]["details"]["code"] == "INVALID_DOCX_PACKAGE"
    )


@pytest.mark.parametrize("kind", ["syntax", "package", "service"])
def test_api_errors_expose_repair_hint(kind):
    from app.api.v1.report_templates import _api_error
    from app.report_template_syntax import (
        TemplateLocation,
        TemplatePackageError,
        TemplateSyntaxError,
    )

    errors = {
        "syntax": TemplateSyntaxError(
            "UNKNOWN_FIELD", TemplateLocation("主文件", None, None, 1, "未知")
        ),
        "package": TemplatePackageError("INVALID_DOCX_PACKAGE"),
        "service": ReportTemplateError("INVALID_TEMPLATE_NAME"),
    }
    error = _api_error(errors[kind])
    assert isinstance(error.details, dict)
    hint = error.details["hint"]
    assert isinstance(hint, str) and "請" in hint


@pytest.mark.parametrize(
    "code",
    [
        "INVALID_TEMPLATE_NAME",
        "NESTED_TRANSACTION_UNSUPPORTED",
        "TEMPLATE_NOT_FOUND",
        "TEMPLATE_VERSION_NOT_FOUND",
        "VERSION_OWNER_MISMATCH",
        "TEMPLATE_NAME_CONFLICT",
        "TEMPLATE_VERSION_CONFLICT",
        "TEMPLATE_STORAGE_KEY_INVALID",
        "TEMPLATE_STORAGE_FILE_NOT_FOUND",
    ],
)
def test_every_service_error_has_actionable_hint(code):
    error = ReportTemplateError(code)
    assert "請" in error.hint
    assert error.hint in str(error)
