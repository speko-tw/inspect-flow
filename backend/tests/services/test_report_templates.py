"""RPT-AC06：樣板版本、欄位目錄、Storage 與 adapter 契約。"""

from collections.abc import Generator, Sequence
from io import BytesIO
from typing import cast
from uuid import UUID, uuid4

import pytest
from docx import Document
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import Table, create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.errors import register_error_handlers
from app.api.v1.report_templates import create_report_template_router
from app.db.base import Base
from app.models.reports import ReportTemplate, ReportTemplateVersion
from app.services.report_templates import (
    ReportTemplateError,
    activate_template_version,
    create_template_version,
    field_catalog,
    list_global_template_versions,
    list_global_templates,
    read_global_template_docx,
)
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


@pytest.fixture
def db() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        engine,
        tables=cast(
            Sequence[Table],
            [ReportTemplate.__table__, ReportTemplateVersion.__table__],
        ),
    )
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
    first_mapping = first.mapping_json
    first_bytes = read_global_template_docx(
        db,
        storage,
        template_id=template.id,
        version_id=first.id,
    )

    changed = Document(BytesIO(_FIXTURE))
    result_cell = changed.tables[0].cell(0, 0)
    result_cell.text = result_cell.text.replace("{{結果}}", "結果：")
    changed.add_paragraph("結果說明：{{結果}}")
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
    Base.metadata.create_all(
        engine,
        tables=cast(
            Sequence[Table],
            [ReportTemplate.__table__, ReportTemplateVersion.__table__],
        ),
    )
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
