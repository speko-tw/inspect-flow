"""DPL-R14／DPL-AC15：唯讀資料完整性報告的正反案例。"""

import hashlib
import json
import sqlite3
import stat
from pathlib import Path

import pytest
from sqlalchemy.orm import Session, sessionmaker

from app.cli import integrity_report
from app.cli.ops_common import alembic_heads, open_readonly
from tests.cli.ops_support import (
    World,
    add_photo,
    add_shared_report_photo_references,
    build_world,
    database_file,
    raw_execute,
    set_logo,
)


@pytest.fixture
def world(
    migrated_url: str,
    session_factory: sessionmaker[Session],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> World:
    uploads = tmp_path / "uploads"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(uploads))
    return build_world(session_factory, uploads)


def _run(capsys: pytest.CaptureFixture[str], *args: str) -> tuple[int, dict]:
    code = integrity_report.main([*args, "--json"])
    return code, json.loads(capsys.readouterr().out)


def _levels(report: dict, check: str) -> list[str]:
    return [f["level"] for f in report["findings"] if f["check"] == check]


def test_dpl_ac15_clean_data_passes_with_full_report(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    add_photo(world)
    add_photo(world)
    set_logo(world, content=b"logo-bytes")
    code, report = _run(capsys)
    assert code == 0
    assert report["summary"]["status"] == "ok"
    assert report["alembic"] == {
        "revisions": list(alembic_heads()),
        "expected": list(alembic_heads()),
        "ok": True,
    }
    assert report["integrity_check"]["ok"] is True
    assert report["foreign_key_check"] == {
        "ok": True,
        "count": 0,
        "violations": [],
    }
    assert report["tables"]["evidence_variants"] == 2
    assert report["tables"]["companies"] == 1
    assert report["photos"]["variant_count"] == 2
    assert report["uploads"]["file_count"] == 3
    # 2 個照片版本＋1 個 Logo，且都有實體檔。
    assert report["references"]["checked"] == 3
    assert report["orphans"]["count"] == 0


def test_report_blob_and_multiple_references_are_verified_once_by_key(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    photos = [
        add_photo(world, content=b"shared-report-photo"),
        add_photo(world, content=b"shared-report-photo"),
    ]
    key = add_shared_report_photo_references(world, photos)

    code, report = _run(capsys)

    assert code == 0
    assert report["summary"]["status"] == "ok"
    assert report["tables"]["report_photo_blobs"] == 1
    assert report["tables"]["report_photo_references"] == 2
    assert report["references"]["checked"] == 6
    assert report["references"]["missing_count"] == 0
    assert report["references"]["mismatched_count"] == 0
    assert (
        sum(
            finding["key"] == str(key)
            for finding in report["references"]["missing"]
        )
        == 0
    )


def test_dpl_ac15_text_summary_is_human_readable(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    add_photo(world)
    assert integrity_report.main([]) == 0
    text = capsys.readouterr().out
    assert "資料完整性報告" in text
    assert "[OK] integrity_check" in text
    assert "結果：通過" in text


def test_dpl_ac15_missing_referenced_file_fails_and_lists_key(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    gone = add_photo(world, write_file=False)
    add_photo(world)
    code, report = _run(capsys)
    assert code == 1
    missing = report["references"]["missing"]
    assert [m["key"] for m in missing] == [str(gone.key)]
    assert missing[0]["table"] == "evidence_variants"
    assert missing[0]["level"] == "error"
    assert report["summary"]["status"] == "fail"


@pytest.mark.parametrize("flag", ["deleted", "voided"])
def test_dpl_ac15_missing_file_of_deleted_or_voided_photo_is_info(
    world: World, capsys: pytest.CaptureFixture[str], flag: str
) -> None:
    add_photo(
        world,
        write_file=False,
        deleted=flag == "deleted",
        voided=flag == "voided",
    )
    code, report = _run(capsys)
    assert code == 0
    assert report["references"]["missing"][0]["level"] == "info"
    assert report["references"]["missing_count"] == 0
    assert "info" in _levels(report, "references")


def test_dpl_ac15_missing_logo_file_fails(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    set_logo(world, content=b"logo", write_file=False)
    code, report = _run(capsys)
    assert code == 1
    assert report["references"]["missing"][0]["table"] == "companies"


def test_dpl_ac15_size_and_hash_mismatch_fail(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    short = add_photo(world, content=b"0123456789")
    same_size = add_photo(world, content=b"abcdefghij")
    (world.uploads / str(short.key)).write_bytes(b"01234")
    (world.uploads / str(same_size.key)).write_bytes(b"ABCDEFGHIJ")
    code, report = _run(capsys)
    assert code == 1
    reasons = {
        m["key"]: m["reason"] for m in report["references"]["mismatched"]
    }
    assert reasons == {
        str(short.key): "size",
        str(same_size.key): "sha256",
    }
    # --no-hash 只比大小：同大小的內容損壞抓不到，但縮水仍會失敗。
    code, report = _run(capsys, "--no-hash")
    assert code == 1
    assert [m["key"] for m in report["references"]["mismatched"]] == [
        str(short.key)
    ]


def test_dpl_ac15_orphan_files_warn_without_failing(
    world: World, capsys: pytest.CaptureFixture[str]
) -> None:
    add_photo(world)
    orphan = world.uploads / "11111111-2222-3333-4444-555555555555"
    orphan.write_bytes(b"stray")
    (world.uploads / "notes.txt").write_bytes(b"x")
    code, report = _run(capsys)
    assert code == 0
    assert report["summary"]["status"] == "warn"
    assert report["orphans"]["count"] == 1
    assert report["orphans"]["files"][0]["key"] == orphan.name
    assert report["orphans"]["unexpected_entries"] == ["notes.txt"]
    code, _ = _run(capsys, "--strict")
    assert code == 1


def test_dpl_ac15_foreign_key_violation_fails(
    world: World,
    migrated_url: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    photo = add_photo(world)
    raw_execute(
        database_file(migrated_url),
        "UPDATE evidence_variants SET evidence_id = ? WHERE storage_key = ?",
        "0" * 32,
        photo.key.hex,
    )
    code, report = _run(capsys)
    assert code == 1
    assert report["foreign_key_check"]["ok"] is False
    assert report["foreign_key_check"]["violations"][0]["table"] == (
        "evidence_variants"
    )


def test_dpl_ac15_revision_mismatch_fails_unless_expected(
    world: World,
    migrated_url: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    raw_execute(
        database_file(migrated_url),
        "UPDATE alembic_version SET version_num = ?",
        "feedfacecafe",
    )
    code, report = _run(capsys)
    assert code == 1
    assert report["alembic"]["ok"] is False
    assert report["alembic"]["revisions"] == ["feedfacecafe"]
    code, report = _run(capsys, "--expect-revision", "feedfacecafe")
    assert code == 0
    assert report["alembic"]["ok"] is True


def test_dpl_ac15_corrupt_database_fails_instead_of_crashing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    broken = tmp_path / "broken.db"
    broken.write_bytes(b"this is not a sqlite database" * 100)
    code, report = _run(
        capsys, "--database", str(broken), "--uploads", str(tmp_path)
    )
    assert code == 1
    assert _levels(report, "database") == ["error"]


def test_dpl_ac15_corrupt_database_text_output_marks_checks_not_run(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """損毀資料庫：預設文字輸出不得拋例外，未完成的檢查顯示「未執行」。"""
    broken = tmp_path / "broken.db"
    broken.write_bytes(b"this is not a sqlite database" * 100)
    code = integrity_report.main(
        ["--database", str(broken), "--uploads", str(tmp_path)]
    )
    text = capsys.readouterr().out
    assert code == 1
    assert "[未執行] integrity_check" in text
    assert "[未執行] 檔案引用" in text
    assert "資料庫無法讀取" in text
    assert "結果：失敗" in text


def test_dpl_ac15_missing_database_is_a_usage_error(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code = integrity_report.main(
        ["--database", str(tmp_path / "nope.db"), "--uploads", str(tmp_path)]
    )
    assert code == 2
    assert "database file not found" in capsys.readouterr().err


def test_dpl_ac15_is_read_only_and_leaves_database_file_untouched(
    world: World,
    migrated_url: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    add_photo(world)
    world.session_factory.kw["bind"].dispose()
    db_file = database_file(migrated_url)
    before = hashlib.sha256(db_file.read_bytes()).hexdigest()
    stat_before = db_file.stat()
    code, _ = _run(capsys)
    assert code == 0
    assert hashlib.sha256(db_file.read_bytes()).hexdigest() == before
    assert db_file.stat().st_mtime_ns == stat_before.st_mtime_ns
    # 連線本身也拒絕任何寫入。
    connection = open_readonly(db_file)
    try:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            connection.execute("CREATE TABLE intruder (id INTEGER)")
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            connection.execute("DELETE FROM alembic_version")
    finally:
        connection.close()


def test_dpl_ac15_read_only_connection_rejects_writes_on_plain_file(
    tmp_path: Path,
) -> None:
    plain = tmp_path / "plain.db"
    writer = sqlite3.connect(plain)
    writer.execute("CREATE TABLE t (x)")
    writer.commit()
    writer.close()
    connection = open_readonly(plain)
    try:
        with pytest.raises(sqlite3.OperationalError):
            connection.execute("INSERT INTO t VALUES (1)")
    finally:
        connection.close()


def test_dpl_ac15_json_out_is_private_and_parseable(
    world: World, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    add_photo(world)
    target = tmp_path / "report.json"
    assert integrity_report.main(["--json-out", str(target)]) == 0
    capsys.readouterr()
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert json.loads(target.read_text(encoding="utf-8"))["schema"] == 1
