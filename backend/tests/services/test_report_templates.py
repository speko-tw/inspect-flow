"""RPT-AC06：樣板版本、欄位目錄、Storage 與 adapter 契約。"""

from collections.abc import Generator, Sequence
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
from sqlalchemy import Engine, Table, create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.errors import register_error_handlers
from app.api.v1.report_templates import create_report_template_router
from app.db.base import Base
from app.models import Company, User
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
        (broken, key1),
        (healthy, key2),
    ]
    _cleanup_storage(db)
    assert key2 not in healthy.files
    assert "樣板檔案清理失敗" in caplog.text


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
