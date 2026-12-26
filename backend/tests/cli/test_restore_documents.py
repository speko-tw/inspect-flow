"""PDP-AC21：整組還原已核發雙檔、照片副本及檔案樣板。"""

import json
import os
import sqlite3
from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from docx import Document
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.cli import backup, integrity_report, restore
from app.cli.ops_common import sha256_file
from app.models import (
    Report,
    ReportPhotoReference,
    ReportSnapshot,
    ReportTemplateVersion,
)
from app.services.report_state import (
    VerifiedReportFiles,
    issue_verified_report,
)
from tests.cli.ops_support import (
    World,
    add_photo,
    add_shared_report_photo_references,
    build_world,
)

_IMAGE = "registry.example/inspectflow"
_DIGEST = "sha256:" + "cd" * 32


def _docx_bytes(text: str) -> bytes:
    """產生可讀的最小 DOCX fixture，不依賴 Office 轉換程序。"""
    document = Document()
    document.add_paragraph(text)
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _blank_pdf() -> bytes:
    """建立單頁 PDF fixture，驗證保存位元組而非執行報告渲染器。"""
    objects = (
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
    )
    data = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for number, content in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{number} 0 obj\n".encode() + content + b"\nendobj\n")
    start = len(data)
    data.extend(b"xref\n0 4\n0000000000 65535 f \n")
    for offset in offsets[1:]:
        data.extend(f"{offset:010d} 00000 n \n".encode())
    data.extend(
        (
            f"trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n"
        ).encode()
    )
    return bytes(data)


def _issued_dataset(world: World) -> tuple[dict[str, bytes], UUID, UUID]:
    """用合法 snapshot 與核發狀態轉移建立專用資料，不改共用 fixture。"""
    image = BytesIO()
    with Image.new("RGB", (800, 600), "white") as photo:
        photo.save(image, format="JPEG")
    photos = [add_photo(world, content=image.getvalue()) for _ in range(2)]
    blob_key = add_shared_report_photo_references(world, photos)
    docx_key, pdf_key = str(uuid4()), str(uuid4())
    docx, pdf = _docx_bytes("DEMO issued report"), _blank_pdf()
    (world.uploads / docx_key).write_bytes(docx)
    (world.uploads / pdf_key).write_bytes(pdf)
    now = datetime(2026, 12, 24, tzinfo=UTC)
    with world.session_factory() as session:
        report = session.scalar(
            select(Report).where(Report.project_id == world.project_id)
        )
        assert report is not None
        template_key = report.template_version_id
        template = session.get(ReportTemplateVersion, template_key)
        assert template is not None
        (world.uploads / template.docx_storage_key).write_bytes(
            _docx_bytes("DEMO template")
        )
        snapshot_data = {"fixture": "DEMO issued report"}
        snapshot = ReportSnapshot(
            report_id=report.id,
            form_revision=report.form_revision,
            source_revision_hash="d" * 64,
            snapshot_sha256=sha256(
                json.dumps(snapshot_data, sort_keys=True).encode()
            ).hexdigest(),
            data_snapshot_json=snapshot_data,
            created_by=world.actor_id,
            updated_by=world.actor_id,
        )
        session.add(snapshot)
        session.flush()
        report.snapshot_id = snapshot.id
        report.status = "PENDING_ISSUE"
        report.preview_stale = False
        refs = list(
            session.scalars(
                select(ReportPhotoReference).where(
                    ReportPhotoReference.report_id == report.id
                )
            )
        )
        assert len(refs) == 2
        for reference in refs:
            reference.issued = True
        issue_verified_report(
            report,
            snapshot,
            VerifiedReportFiles(
                docx_key,
                pdf_key,
                sha256(docx).hexdigest(),
                sha256(pdf).hexdigest(),
                len(docx),
                len(pdf),
            ),
            source_revision_hash="d" * 64,
            actor_id=world.actor_id,
            now=now,
        )
        report.series.released_at = now
        session.commit()
        assert report.status == "ISSUED" and report.issued_at is not None
        report_id = report.id
    content = {
        path.name: path.read_bytes() for path in world.uploads.iterdir()
    }
    assert len(content) == 6
    return content, report_id, blob_key


def test_main_restores_issued_documents_photo_copies_and_template(
    migrated_url: str,
    session_factory: sessionmaker[Session],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """真正 SQLite/檔案做整組備份還原；僅外部 OS gates 用 unit adapter。"""
    monkeypatch.setattr(restore, "_open_file_probe", lambda _paths: None)
    monkeypatch.setattr(restore, "_mount_points", lambda: set())
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", migrated_url)
    source_uploads = tmp_path / "source-uploads"
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(source_uploads)
    )
    world = build_world(session_factory, source_uploads)
    content, report_id, blob_key = _issued_dataset(world)
    source_hashes = {
        key: sha256(data).hexdigest() for key, data in content.items()
    }
    output = tmp_path / "backups"
    assert (
        backup.main(
            [
                "--output",
                str(output),
                "--image",
                _IMAGE,
                "--image-digest",
                _DIGEST,
                "--keep-forever",
            ]
        )
        == 0
    )
    source_backup = next(output.glob("inspectflow-backup-*-keep"))
    manifest = json.loads((source_backup / "manifest.json").read_text())
    assert {
        Path(item["path"]).name for item in manifest["uploads"]["files"]
    } == set(content)
    before_backup = {
        str(path.relative_to(source_backup)): sha256_file(path)
        for path in source_backup.rglob("*")
        if path.is_file()
    }
    target_data = tmp_path / "restored-data"
    target_data.mkdir()
    target_uploads = tmp_path / "restored-uploads"
    target_uploads.mkdir()
    database = target_data / "inspectflow.db"
    monkeypatch.setenv("INSPECTFLOW_DATABASE_URL", f"sqlite:///{database}")
    args = [
        "--backup",
        str(source_backup),
        "--database",
        str(database),
        "--uploads",
        str(target_uploads),
        "--current-image-ref",
        f"{_IMAGE}@{_DIGEST}",
        "--runtime-owner",
        f"{os.geteuid()}:{os.getegid()}",
    ]
    assert restore.main(args) == 0
    assert not database.exists()
    assert restore.main([*args, "--confirm"]) == 0
    assert {
        path.name: path.read_bytes() for path in target_uploads.iterdir()
    } == content
    assert {
        key: sha256_file(target_uploads / key) for key in content
    } == source_hashes
    assert {
        key: sha256_file(source_uploads / key) for key in content
    } == source_hashes
    assert sha256_file(database) == before_backup["database/inspectflow.db"]
    assert before_backup == {
        str(path.relative_to(source_backup)): sha256_file(path)
        for path in source_backup.rglob("*")
        if path.is_file()
    }
    connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True)
    try:
        row = connection.execute(
            "SELECT status, issued_at, issued_by, snapshot_id, "
            "issued_docx_storage_key, issued_pdf_storage_key, "
            "issued_docx_sha256, issued_pdf_sha256 FROM reports WHERE id=?",
            (report_id.hex,),
        ).fetchone()
        assert row is not None and row[0] == "ISSUED"
        assert all(row[index] is not None for index in (1, 2, 3))
        assert row[2].replace("-", "") == world.actor_id.hex
        assert row[6:8] == (source_hashes[row[4]], source_hashes[row[5]])
        assert (
            Document(BytesIO(content[row[4]])).paragraphs[0].text
            == "DEMO issued report"
        )
        assert content[row[5]].startswith(b"%PDF-")
        assert content[row[5]].endswith(b"%%EOF\n")
        references = connection.execute(
            "SELECT report_storage_key, issued FROM report_photo_references"
        ).fetchall()
        assert references == [(str(blob_key), 1), (str(blob_key), 1)]
        blob = connection.execute(
            "SELECT storage_key, sha256, byte_size FROM report_photo_blobs"
        ).fetchone()
        assert blob is not None and UUID(blob[0]) == blob_key
        assert blob[1:] == (
            source_hashes[str(blob_key)],
            len(content[str(blob_key)]),
        )
        assert connection.execute(
            "SELECT count(*) FROM report_snapshots"
        ).fetchone() == (1,)
        template = connection.execute(
            "SELECT docx_storage_key FROM report_template_versions"
        ).fetchone()
        assert template is not None and template[0] in content
        assert (
            Document(BytesIO(content[template[0]])).paragraphs[0].text
            == "DEMO template"
        )
    finally:
        connection.close()
    capsys.readouterr()
    assert (
        integrity_report.main(
            [
                "--database",
                str(database),
                "--uploads",
                str(target_uploads),
                "--strict",
                "--json",
            ]
        )
        == 0
    )
    report = json.loads(capsys.readouterr().out)
    assert report["summary"]["errors"] == report["summary"]["warnings"] == 0
