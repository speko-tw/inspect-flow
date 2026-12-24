"""唯讀資料完整性報告（DPL-R14）：證明「資料完整、照片沒缺」。

在 backend 執行 ``uv run --locked python -m app.cli.integrity_report``；
容器內：

    docker compose exec -T app python -m app.cli.integrity_report

對指定的資料庫（正式或備份副本）與照片目錄做檢查：``integrity_check``、
``foreign_key_check``、Alembic revision、各表筆數，以及「資料庫引用的
檔案是否存在、大小與雜湊是否相符」和孤兒檔清單。資料庫一律以
``mode=ro`` 開啟，不寫入、不刪除任何東西。

結束碼：0 沒有錯誤（警告不影響，除非加 ``--strict``）；1 發現資料問題；
2 指令無法執行（參數錯誤、找不到資料庫等）。
"""

import argparse
import json
import os
import sys
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.cli.ops_common import (
    BACKUP_DATABASE,
    BACKUP_UPLOADS,
    DATABASE_ERROR,
    DB_ERRORS,
    MANIFEST_KIND,
    MANIFEST_NAME,
    OpsError,
    alembic_heads,
    human_bytes,
    iso_utc,
    open_readonly,
    resolve_database_path,
    resolve_uploads_root,
    sha256_file,
    utc_now,
)
from app.version import get_commit, get_version

REPORT_SCHEMA = 1
# 輸出明細的上限：資料嚴重損壞時報告仍要讀得動；總數照實計算。
_DETAIL_LIMIT = 200


@dataclass(frozen=True)
class _Ref:
    """資料庫中一筆「指向照片儲存區檔案」的引用。"""

    table: str
    column: str
    row_id: str
    key: str
    size: int | None
    sha256: str | None
    # False 表示照片已刪除或作廢：缺檔只記資訊（#955 部署端討論）。
    active: bool


class _Findings:
    """蒐集檢查結果；level 為 error、warning 或 info。"""

    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

    def add(self, level: str, check: str, message: str, **detail: Any) -> None:
        item: dict[str, Any] = {
            "level": level,
            "check": check,
            "message": message,
        }
        if detail:
            item["detail"] = detail
        self.items.append(item)

    def count(self, level: str) -> int:
        return sum(1 for item in self.items if item["level"] == level)


def _tables(connection: Any) -> list[str]:
    rows = connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' "
        "AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    return [row[0] for row in rows]


def _columns(connection: Any, table: str) -> set[str]:
    # 表名只來自本檔常數；這類指令不能用參數綁定。
    # db-dependency: sqlite
    rows = connection.execute(f'PRAGMA table_info("{table}")')
    return {row[1] for row in rows}


def _canonical_key(raw: object) -> str | None:
    """SQLite 的 Uuid 欄位存 32 碼十六進位，檔名是帶連字號的 UUID。"""
    try:
        return str(uuid.UUID(str(raw)))
    except ValueError:
        return None


def _evidence_refs(connection: Any) -> list[tuple]:
    columns = _columns(connection, "evidence_variants")
    if not {"id", "storage_key"} <= columns:
        return []
    size = "v.byte_size" if "byte_size" in columns else "NULL"
    digest = "v.sha256" if "sha256" in columns else "NULL"
    evidence = _columns(connection, "evidence")
    inactive = (
        "(e.deleted_at IS NOT NULL OR e.voided_at IS NOT NULL)"
        if {"deleted_at", "voided_at"} <= evidence
        else "0"
    )
    rows = connection.execute(
        f"SELECT v.id, v.storage_key, {size}, {digest}, {inactive} "
        "FROM evidence_variants v "
        "LEFT JOIN evidence e ON e.id = v.evidence_id"
    )
    return [
        ("evidence_variants", "storage_key", r[0], r[1], r[2], r[3], not r[4])
        for r in rows
    ]


def _simple_refs(
    connection: Any,
    table: str,
    column: str,
    digest_column: str | None = None,
    *,
    size_column: str | None = None,
    nullable: bool = True,
    where_clause: str | None = None,
) -> list[tuple]:
    columns = _columns(connection, table)
    if not {"id", column} <= columns:
        return []
    size = size_column if size_column and size_column in columns else None
    digest = (
        digest_column if digest_column and digest_column in columns else None
    )
    size_value = size or "NULL"
    digest_value = digest or "NULL"
    predicates = []
    if nullable:
        predicates.append(f"{column} IS NOT NULL")
    if where_clause is not None and where_clause in {"removed_at IS NULL"}:
        predicates.append(where_clause)
    where = f" WHERE {' AND '.join(predicates)}" if predicates else ""
    rows = connection.execute(
        f"SELECT id, {column}, {size_value}, {digest_value} "
        f"FROM {table}{where}"
    )
    return [(table, column, r[0], r[1], r[2], r[3], True) for r in rows]


def _collect_references(
    connection: Any,
) -> tuple[list[_Ref], list[dict[str, Any]]]:
    """蒐集所有指向儲存區的引用；無法解析成 UUID 的鍵另外回報。"""
    raw: list[tuple] = []
    raw += _evidence_refs(connection)
    raw += _simple_refs(connection, "companies", "logo_key", "logo_digest")
    for prefix in ("preview_docx", "preview_pdf", "issued_docx", "issued_pdf"):
        raw += _simple_refs(
            connection,
            "reports",
            f"{prefix}_storage_key",
            f"{prefix}_sha256",
            size_column=f"{prefix}_byte_size",
        )
    raw += _simple_refs(
        connection,
        "report_template_versions",
        "docx_storage_key",
        nullable=False,
        where_clause="removed_at IS NULL",
    )
    raw += _simple_refs(
        connection,
        "report_photo_blobs",
        "storage_key",
        "sha256",
        size_column="byte_size",
        nullable=False,
    )
    raw += _simple_refs(
        connection,
        "report_photo_references",
        "report_storage_key",
        "source_sha256",
    )
    refs: list[_Ref] = []
    invalid: list[dict[str, Any]] = []
    for table, column, row_id, key, size, digest, active in raw:
        canonical = _canonical_key(key)
        if canonical is None:
            invalid.append(
                {
                    "table": table,
                    "column": column,
                    "row_id": str(row_id),
                    "key": str(key),
                }
            )
            continue
        refs.append(
            _Ref(
                table,
                column,
                str(row_id),
                canonical,
                size,
                digest.lower() if isinstance(digest, str) else None,
                bool(active),
            )
        )
    return refs, invalid


def _scan_uploads(root: Path) -> tuple[dict[str, int], list[str], int]:
    """列出儲存區：UUID 檔名→大小、非預期項目、總位元組。"""
    files: dict[str, int] = {}
    unexpected: list[str] = []
    total = 0
    if not root.is_dir():
        return files, unexpected, total
    for entry in os.scandir(root):
        key = _canonical_key(entry.name)
        if (
            key is None
            or key != entry.name
            or entry.is_symlink()
            or not entry.is_file()
        ):
            unexpected.append(entry.name)
            continue
        size = entry.stat().st_size
        files[key] = size
        total += size
    return files, sorted(unexpected), total


def _check_references(
    refs: list[_Ref],
    invalid: list[dict[str, Any]],
    root: Path,
    files: dict[str, int],
    *,
    check_hash: bool,
    findings: _Findings,
    check_deadline: Callable[[], None],
) -> dict[str, Any]:
    """逐筆比對引用與實際檔案；每個檔案最多只算一次雜湊。"""
    hashes: dict[str, str] = {}
    missing: list[dict[str, Any]] = []
    mismatched: list[dict[str, Any]] = []

    def digest(key: str) -> str:
        check_deadline()
        if key not in hashes:
            hashes[key] = sha256_file(root / key, check_deadline)
        return hashes[key]

    for ref in refs:
        where = {
            "table": ref.table,
            "column": ref.column,
            "row_id": ref.row_id,
            "key": ref.key,
        }
        level = "error" if ref.active else "info"
        actual = files.get(ref.key)
        if actual is None:
            missing.append({**where, "level": level})
            continue
        if ref.size is not None and ref.size != actual:
            mismatched.append(
                {
                    **where,
                    "level": level,
                    "reason": "size",
                    "expected": ref.size,
                    "actual": actual,
                }
            )
        elif check_hash and ref.sha256 and digest(ref.key) != ref.sha256:
            mismatched.append(
                {
                    **where,
                    "level": level,
                    "reason": "sha256",
                    "expected": ref.sha256,
                    "actual": digest(ref.key),
                }
            )
    errors = [r for r in missing + mismatched if r["level"] == "error"]
    infos = [r for r in missing + mismatched if r["level"] == "info"]
    if errors:
        findings.add(
            "error",
            "references",
            f"資料庫引用的檔案有 {len(errors)} 項缺漏或不符",
            count=len(errors),
        )
    if infos:
        findings.add(
            "info",
            "references",
            f"已刪除或作廢的照片有 {len(infos)} 項缺檔或不符（只記資訊）",
            count=len(infos),
        )
    if invalid:
        findings.add(
            "error",
            "references",
            f"有 {len(invalid)} 個儲存鍵不是有效的 UUID",
            count=len(invalid),
        )
    return {
        "checked": len(refs),
        "missing_count": sum(1 for r in missing if r["level"] == "error"),
        "mismatched_count": sum(
            1 for r in mismatched if r["level"] == "error"
        ),
        "missing": missing[:_DETAIL_LIMIT],
        "mismatched": mismatched[:_DETAIL_LIMIT],
        "invalid_keys": invalid[:_DETAIL_LIMIT],
        "truncated": len(missing) > _DETAIL_LIMIT
        or len(mismatched) > _DETAIL_LIMIT
        or len(invalid) > _DETAIL_LIMIT,
    }


def _check_manifest(
    manifest: Mapping[str, Any],
    *,
    db_path: Path,
    verify_database_file: bool,
    root: Path,
    files: dict[str, int],
    counts: Mapping[str, int],
    check_hash: bool,
    findings: _Findings,
    check_deadline: Callable[[], None],
) -> dict[str, Any]:
    """比對備份 manifest：資料庫檔、各表筆數與每個照片檔。"""
    problems = 0
    database = manifest.get("database", {})
    if verify_database_file and not manifest.get("image", {}).get("digest"):
        # 沒有 image digest 就無法確認可還原到哪個版本，不計為有效備份。
        problems += 1
        findings.add(
            "error", "manifest", "manifest 缺少 image digest，備份無效"
        )
    if verify_database_file:
        if sha256_file(db_path, check_deadline) != database.get("sha256"):
            problems += 1
            findings.add(
                "error", "manifest", "資料庫檔的 sha256 與 manifest 不符"
            )
    for table, expected in dict(manifest.get("tables", {})).items():
        if counts.get(table) != expected:
            problems += 1
            findings.add(
                "error",
                "manifest",
                f"資料表 {table} 筆數 {counts.get(table)}，"
                f"manifest 記錄 {expected}",
            )
    bad_files = 0
    for entry in manifest.get("uploads", {}).get("files", []):
        name = Path(entry["path"]).name
        actual = files.get(name)
        if actual is None or actual != entry["size"]:
            bad_files += 1
        elif (
            check_hash
            and sha256_file(root / name, check_deadline) != entry["sha256"]
        ):
            bad_files += 1
    if bad_files:
        problems += bad_files
        findings.add(
            "error",
            "manifest",
            f"有 {bad_files} 個照片檔缺漏、大小或雜湊與 manifest 不符",
            count=bad_files,
        )
    return {
        "app_version": manifest.get("app", {}).get("version"),
        "problems": problems,
    }


def _no_deadline() -> None:
    """沒有時限時的預設檢查：什麼都不做。"""


def _arm_deadline(connection: Any, check: Callable[[], None]) -> None:
    """讓長時間的 SQLite 查詢（如 integrity_check）也能被時限中斷。"""

    def interrupt() -> int:
        try:
            check()
        except Exception:
            return 1  # 非零：SQLite 中止目前的查詢。
        return 0

    connection.driver_connection.set_progress_handler(interrupt, 20000)


def expected_hashes(db_path: Path) -> dict[str, str]:
    """資料庫記錄的檔案雜湊（儲存鍵→sha256）；沒有雜湊欄位的引用不在內。"""
    connection = open_readonly(db_path)
    try:
        refs, _invalid = _collect_references(connection)
    finally:
        connection.close()
    return {ref.key: ref.sha256 for ref in refs if ref.sha256}


def build_report(
    db_path: Path,
    uploads_root: Path,
    *,
    expect_revision: Sequence[str] | None = None,
    check_revision: bool = True,
    check_hash: bool = True,
    manifest: Mapping[str, Any] | None = None,
    verify_database_file: bool = False,
    check_deadline: Callable[[], None] | None = None,
) -> dict[str, Any]:
    """對資料庫與照片目錄做唯讀檢查，回傳可轉成 JSON 的報告。

    不盲信任何呼叫端提供的雜湊：每個被檢查的檔案都由本函式重新計算。
    ``check_deadline`` 讓呼叫端（備份指令）在各階段與逐檔、以及資料庫
    查詢進行中（SQLite 進度回呼）檢查整體時限；它丟出的例外會直接往外傳，
    不被當成資料問題。``check_revision=False`` 供備份使用：備份只記錄
    revision，不因為它不是 head 而失敗。
    """
    findings = _Findings()
    check = check_deadline or _no_deadline
    started = utc_now()
    report: dict[str, Any] = {
        "schema": REPORT_SCHEMA,
        "generated_at": iso_utc(started),
        "app": {"version": get_version(), "commit": get_commit()},
        "database": {
            "path": str(db_path),
            "size_bytes": db_path.stat().st_size,
        },
    }
    try:
        connection = open_readonly(db_path)
    except DB_ERRORS as error:
        raise OpsError(f"cannot open database read-only: {error}") from error
    files, unexpected, total_bytes = _scan_uploads(uploads_root)
    report["uploads"] = {
        "root": str(uploads_root),
        "file_count": len(files),
        "total_bytes": total_bytes,
    }
    try:
        _arm_deadline(connection, check)
        _inspect_database(
            connection,
            report,
            findings,
            db_path=db_path,
            uploads_root=uploads_root,
            files=files,
            unexpected=unexpected,
            total_bytes=total_bytes,
            expect_revision=expect_revision,
            check_revision=check_revision,
            check_hash=check_hash,
            manifest=manifest,
            verify_database_file=verify_database_file,
            check_deadline=check,
        )
    except DATABASE_ERROR as error:
        check()  # 查詢是被時限中斷的：以逾時處理，不算資料問題。
        # 資料庫損毀到連查詢都失敗：仍要產出報告與非零結束碼。
        findings.add("error", "database", f"資料庫無法讀取：{error}")
    finally:
        connection.close()
    report["findings"] = findings.items
    errors, warnings = findings.count("error"), findings.count("warning")
    report["summary"] = {
        "errors": errors,
        "warnings": warnings,
        "infos": findings.count("info"),
        "status": "fail" if errors else ("warn" if warnings else "ok"),
    }
    return report


def _inspect_database(
    connection: Any,
    report: dict[str, Any],
    findings: _Findings,
    *,
    db_path: Path,
    uploads_root: Path,
    files: dict[str, int],
    unexpected: list[str],
    total_bytes: int,
    expect_revision: Sequence[str] | None,
    check_revision: bool,
    check_hash: bool,
    manifest: Mapping[str, Any] | None,
    verify_database_file: bool,
    check_deadline: Callable[[], None],
) -> None:
    check = check_deadline
    tables = _tables(connection)

    # 1. Alembic revision：預設與程式碼內的 head 比對。
    revisions: list[str] = []
    if "alembic_version" in tables:
        revisions = sorted(
            row[0]
            for row in connection.execute(
                "SELECT version_num FROM alembic_version"
            )
        )
    expected: list[str] | None = None
    if check_revision:
        if expect_revision is not None:
            expected = sorted(expect_revision)
        elif manifest is not None:
            recorded = manifest.get("alembic", {}).get("revision")
            expected = [recorded] if recorded else None
        else:
            expected = list(alembic_heads())
    report["alembic"] = {
        "revisions": revisions,
        "expected": expected,
        "ok": None if expected is None else revisions == expected,
    }
    if expected is not None and revisions != expected:
        findings.add(
            "error",
            "alembic",
            f"資料庫 revision {revisions or '（無）'}，預期 {expected}",
        )

    check()
    # 2. SQLite 自身的一致性檢查。
    # db-dependency: sqlite
    messages = [r[0] for r in connection.execute("PRAGMA integrity_check")]
    integrity_ok = messages == ["ok"]
    report["integrity_check"] = {
        "ok": integrity_ok,
        "messages": messages[:_DETAIL_LIMIT],
    }
    if not integrity_ok:
        findings.add("error", "integrity_check", "integrity_check 未通過")
    violations = [
        {"table": r[0], "rowid": r[1], "parent": r[2], "fk_index": r[3]}
        # db-dependency: sqlite
        for r in connection.execute("PRAGMA foreign_key_check")
    ]
    report["foreign_key_check"] = {
        "ok": not violations,
        "count": len(violations),
        "violations": violations[:_DETAIL_LIMIT],
    }
    if violations:
        findings.add(
            "error",
            "foreign_key_check",
            f"foreign_key_check 有 {len(violations)} 筆違規",
            count=len(violations),
        )

    check()
    # 3. 各表筆數。
    counts = {
        name: connection.execute(f'SELECT count(*) FROM "{name}"').fetchone()[
            0
        ]
        for name in tables
    }
    report["tables"] = counts

    check()
    # 4. 照片：數量、引用完整性與孤兒檔。
    variants = (
        connection.execute(
            "SELECT count(*), coalesce(sum(byte_size), 0) "
            "FROM evidence_variants"
        ).fetchone()
        if "evidence_variants" in tables
        and "byte_size" in _columns(connection, "evidence_variants")
        else (0, 0)
    )
    report["photos"] = {
        "variant_count": variants[0],
        "variant_bytes": variants[1],
    }
    refs, invalid = _collect_references(connection)
    if not uploads_root.is_dir():
        findings.add(
            "error" if refs else "warning",
            "uploads",
            f"照片目錄不存在：{uploads_root}",
        )
    report["references"] = _check_references(
        refs,
        invalid,
        uploads_root,
        files,
        check_hash=check_hash,
        check_deadline=check,
        findings=findings,
    )
    referenced = {ref.key for ref in refs}
    orphans = sorted(key for key in files if key not in referenced)
    report["orphans"] = {
        "count": len(orphans),
        "files": [{"key": k, "size": files[k]} for k in orphans][
            :_DETAIL_LIMIT
        ],
        "unexpected_entries": unexpected[:_DETAIL_LIMIT],
    }
    if orphans:
        findings.add(
            "warning",
            "orphans",
            f"有 {len(orphans)} 個孤兒檔（有檔案、資料庫沒有引用）",
            count=len(orphans),
        )
    if unexpected:
        findings.add(
            "warning",
            "orphans",
            f"照片目錄有 {len(unexpected)} 個非預期的項目",
            count=len(unexpected),
        )

    if manifest is not None:
        report["manifest"] = _check_manifest(
            manifest,
            db_path=db_path,
            verify_database_file=verify_database_file,
            root=uploads_root,
            files=files,
            counts=counts,
            check_hash=check_hash,
            findings=findings,
            check_deadline=check,
        )


def exit_code(report: Mapping[str, Any], *, strict: bool = False) -> int:
    """0＝沒有錯誤；1＝有錯誤，或 ``strict`` 時有警告。"""
    summary = report["summary"]
    if summary["errors"] or (strict and summary["warnings"]):
        return 1
    return 0


def render_text(report: Mapping[str, Any]) -> str:
    """給人看的摘要；完整明細在 JSON。

    資料庫損毀等情況會讓部分檢查沒有執行（報告裡沒有該欄位），
    這些項目顯示「未執行」，原因見下方列出的錯誤。
    """
    lines = ["InspectFlow 資料完整性報告"]
    app = report.get("app", {})
    lines.append(
        f"  版本：{app.get('version')}（{app.get('commit') or '無 commit'}）"
    )
    database = report.get("database", {})
    size = human_bytes(database.get("size_bytes", 0))
    lines.append(f"  資料庫：{database.get('path')}（{size}）")
    uploads = report.get("uploads")
    if uploads:
        lines.append(
            f"  照片目錄：{uploads['root']}"
            f"（{uploads['file_count']} 個檔案，"
            f"{human_bytes(uploads['total_bytes'])}）"
        )
    alembic = report.get("alembic")
    if alembic is None:
        lines.append("  [未執行] revision")
    elif alembic["expected"] is None:
        lines.append(f"  [略過] revision：{', '.join(alembic['revisions'])}")
    else:
        mark = "OK" if alembic["ok"] else "錯誤"
        found = ", ".join(alembic["revisions"]) or "（無）"
        want = ", ".join(alembic["expected"])
        lines.append(f"  [{mark}] revision：{found}（預期 {want}）")
    integrity = report.get("integrity_check")
    if integrity is None:
        lines.append("  [未執行] integrity_check")
    else:
        lines.append(
            f"  [{'OK' if integrity['ok'] else '錯誤'}] integrity_check："
            + (
                "ok"
                if integrity["ok"]
                else "；".join(integrity["messages"][:3])
            )
        )
    fk = report.get("foreign_key_check")
    if fk is None:
        lines.append("  [未執行] foreign_key_check")
    else:
        lines.append(
            f"  [{'OK' if fk['ok'] else '錯誤'}] foreign_key_check："
            f"{fk['count']} 筆違規"
        )
    counts = report.get("tables")
    if counts is None:
        lines.append("  [未執行] 資料表筆數")
    else:
        lines.append(
            f"  [OK] 資料表：{len(counts)} 張，共 {sum(counts.values())} 筆"
        )
    references = report.get("references")
    if references is None:
        lines.append("  [未執行] 檔案引用")
    else:
        bad = references["missing_count"] + references["mismatched_count"]
        lines.append(
            f"  [{'錯誤' if bad else 'OK'}] 檔案引用：檢查 "
            f"{references['checked']} 項，缺檔 {references['missing_count']}、"
            f"大小或雜湊不符 {references['mismatched_count']}"
        )
    orphans = report.get("orphans")
    if orphans is None:
        lines.append("  [未執行] 孤兒檔")
    else:
        lines.append(
            f"  [{'警告' if orphans['count'] else 'OK'}] 孤兒檔："
            f"{orphans['count']} 個（不影響結束碼）"
        )
    for item in report["findings"]:
        if item["level"] != "info":
            tag = "錯誤" if item["level"] == "error" else "警告"
            lines.append(f"    - [{tag}] {item['message']}")
    if references is not None:
        for entry in (references["missing"] + references["mismatched"])[:10]:
            if entry["level"] == "error":
                reason = (
                    f"（{entry['reason']}）"
                    if "reason" in entry
                    else "（缺檔）"
                )
                lines.append(
                    f"    * {entry['table']}.{entry['column']} "
                    f"{entry['row_id']} → {entry['key']}{reason}"
                )
    summary = report["summary"]
    verdict = {"ok": "通過", "warn": "通過（有警告）", "fail": "失敗"}
    lines.append(
        f"結果：{verdict[summary['status']]}"
        f"（{summary['errors']} 個錯誤、{summary['warnings']} 個警告）"
    )
    return "\n".join(lines)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.integrity_report",
        description="唯讀檢查資料庫與照片目錄的完整性。",
    )
    parser.add_argument(
        "--database", help="SQLite 檔；預設用 INSPECTFLOW_DATABASE_URL"
    )
    parser.add_argument(
        "--uploads",
        help="照片目錄；預設用 INSPECTFLOW_EVIDENCE_STORAGE_ROOT",
    )
    parser.add_argument(
        "--backup",
        metavar="DIR",
        help="檢查一份備份：資料庫、照片與 manifest 都取自該目錄",
    )
    parser.add_argument(
        "--manifest",
        metavar="FILE",
        help="另以備份 manifest 比對筆數與照片檔（還原後驗證用）",
    )
    parser.add_argument(
        "--expect-revision",
        action="append",
        metavar="REV",
        help="預期的 Alembic revision；預設為 head（有 manifest 則用其記錄）",
    )
    parser.add_argument(
        "--no-hash",
        action="store_true",
        help="只比對大小，不重算 sha256（快速檢查）",
    )
    parser.add_argument("--strict", action="store_true", help="警告也視為失敗")
    parser.add_argument(
        "--json", action="store_true", help="stdout 輸出 JSON 而非摘要"
    )
    parser.add_argument(
        "--json-out", metavar="FILE", help="另將 JSON 報告寫入檔案（0600）"
    )
    return parser


def _load_manifest(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise OpsError(f"cannot read manifest {path}: {error}") from error
    if not isinstance(data, dict) or data.get("kind") != MANIFEST_KIND:
        raise OpsError(f"not an InspectFlow backup manifest: {path}")
    return data


def _write_json_file(path: Path, report: Mapping[str, Any]) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        json.dump(report, target, ensure_ascii=False, indent=2)
        target.write("\n")


def main(argv: Sequence[str] | None = None) -> int:
    """指令入口；回傳結束碼（見模組說明）。"""
    args = _parser().parse_args(argv)
    try:
        manifest: dict[str, Any] | None = None
        verify_file = False
        if args.backup:
            backup = Path(args.backup).resolve()
            manifest = _load_manifest(backup / MANIFEST_NAME)
            database = backup / BACKUP_DATABASE
            uploads = backup / BACKUP_UPLOADS
            if not database.is_file():
                raise OpsError(f"database file not found: {database}")
            verify_file = True
        else:
            if args.manifest:
                manifest = _load_manifest(Path(args.manifest))
            database = resolve_database_path(args.database)
            uploads = resolve_uploads_root(args.uploads)
        report = build_report(
            database,
            uploads,
            expect_revision=args.expect_revision,
            check_hash=not args.no_hash,
            manifest=manifest,
            verify_database_file=verify_file,
        )
        if args.json_out:
            _write_json_file(Path(args.json_out), report)
    except OpsError as error:
        print(f"integrity_report: {error}", file=sys.stderr)
        return 2
    if args.json:
        json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
        print()
    else:
        print(render_text(report))
    return exit_code(report, strict=args.strict)


if __name__ == "__main__":
    raise SystemExit(main())
