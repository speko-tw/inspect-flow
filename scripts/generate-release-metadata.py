"""產生每次發版附上的機器可讀 ``release.json``（issue #1032）。

部署端升級腳本讀這份檔案，取代人工查 image digest、alembic head、
新表與預期筆數、compose 硬化差異。比較對象是「前一版 tag」與
「本版 ref」，兩邊都經 ``git archive`` 取出，不動工作目錄。

必須用後端虛擬環境執行（要匯入 SQLAlchemy 與 Alembic），例如::

    cd backend && uv run --locked python \\
        ../scripts/generate-release-metadata.py

Compose 差異靠 ``docker compose config`` 正規化，需要 Docker CLI。
"""

from __future__ import annotations

import argparse
import ast
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_PATH = ROOT / "release/release.schema.json"
# 這兩個檔隨版本演進，必須從被比較的 ref 取出，不能讀目前 checkout。
AUDIT_CONTRACT_FILE = "release/audit-events.json"
OVERRIDES_FILE = "release/overrides.json"
DEFAULT_IMAGE_NAME = "ghcr.io/speko-tw/inspect-flow"
STABLE_TAG = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
# 與 compose.yaml 的 ${INSPECTFLOW_IMAGE_TAG:-…} 對應；固定值讓兩邊的
# image 欄位只在映像名稱改變時才有差異。
COMPOSE_IMAGE_TAG = "TAG"
# #1128 從 v0.7.3 首支 revision 起檢查資料異動宣告。
ROW_CHANGE_DECLARATION_BASELINE = "a64b82e1f309"
# 要從 git 取出的路徑；缺的路徑（舊 tag 沒有 compose.yaml）會被略過。
EXPORT_PATHS = (
    "VERSION",
    "compose.yaml",
    "backend/app",
    "backend/alembic",
    AUDIT_CONTRACT_FILE,
    OVERRIDES_FILE,
    "release/outbound-calls.json",
)
ROW_CHANGE_SQL = re.compile(
    r"\b(?:UPDATE\s+|INSERT\s+INTO\s+|DELETE\s+FROM\s+)"
    r"(?:[\"`\[]?[a-z_][a-z0-9_$]*[\"`\]]?)"
    r"(?:\s*\.\s*(?:[\"`\[]?[a-z_][a-z0-9_$]*[\"`\]]?))*",
    re.IGNORECASE,
)
# 新表預期筆數的三種明寫形式，一次只能用一種。
ROW_FORMS = ("expected_rows", "expected_rows_from", "expected_rows_check")
TABLES_SCRIPT = (
    "import json\n"
    "import app.models\n"
    "from app.db.base import Base\n"
    "print(json.dumps(sorted(Base.metadata.tables)))\n"
)


class ReleaseMetadataError(Exception):
    """輸入不足或內容不一致，無法產生正確的 release.json。"""


def git(*args: str) -> bytes:
    """在 repo 根目錄執行 git，失敗時轉成可讀的錯誤。"""
    result = subprocess.run(
        ["git", *args],
        cwd=ROOT,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        detail = result.stderr.decode(errors="replace").strip()
        raise ReleaseMetadataError(f"git {' '.join(args)} failed: {detail}")
    return result.stdout


def resolve_commit(ref: str) -> str:
    """把 ref 解成完整 commit SHA（tag 會剝到 commit）。"""
    return git("rev-parse", "--verify", f"{ref}^{{commit}}").decode().strip()


def export_tree(commit: str, dest: Path) -> None:
    """把 ``EXPORT_PATHS`` 中存在的路徑從 commit 取出到 dest。"""
    listed = git("ls-tree", "--name-only", commit, "--", *EXPORT_PATHS)
    present = [line for line in listed.decode().splitlines() if line]
    if "VERSION" not in present:
        raise ReleaseMetadataError(f"{commit[:7]} has no VERSION file")
    archive = git("archive", "--format=tar", commit, "--", *present)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(dest, filter="data")


def read_version(tree: Path) -> str:
    """讀樹內的 ``VERSION``。"""
    return (tree / "VERSION").read_text(encoding="utf-8").strip()


def alembic_state(tree: Path) -> tuple[str, set[str]]:
    """回傳（唯一的 head, 所有 revision）；多個 head 視為錯誤。"""
    from alembic.script import ScriptDirectory

    script = ScriptDirectory(str(tree / "backend/alembic"))
    heads = script.get_heads()
    if len(heads) != 1:
        raise ReleaseMetadataError(
            f"expected exactly one alembic head, found {sorted(heads)}"
        )
    revisions = {rev.revision for rev in script.walk_revisions()}
    return heads[0], revisions


def table_names(tree: Path) -> list[str]:
    """匯入該版 ``app.models``，回傳 SQLAlchemy metadata 的表名。

    用子行程隔離：兩個版本的 ``app`` 套件不能共存於同一行程。
    """
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("INSPECTFLOW_")
    }
    env["PYTHONPATH"] = str(tree / "backend")
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    result = subprocess.run(
        [sys.executable, "-c", TABLES_SCRIPT],
        cwd=tree / "backend",
        env=env,
        capture_output=True,
        check=False,
        text=True,
    )
    if result.returncode != 0:
        raise ReleaseMetadataError(
            f"cannot load models from {tree}: {result.stderr.strip()}"
        )
    return json.loads(result.stdout)


def render_compose(tree: Path) -> dict[str, Any]:
    """用 ``docker compose config`` 取得正規化後的 services。

    沒有 compose.yaml 的舊版回傳空 dict。環境中的 INSPECTFLOW_／
    COMPOSE_ 變數會被濾掉，避免呼叫端的設定污染結果。
    """
    compose_file = tree / "compose.yaml"
    if not compose_file.exists():
        return {}
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("INSPECTFLOW_", "COMPOSE_"))
    }
    env["INSPECTFLOW_IMAGE_TAG"] = COMPOSE_IMAGE_TAG
    try:
        result = subprocess.run(
            [
                "docker",
                "compose",
                "-f",
                str(compose_file),
                "config",
                "--format",
                "json",
            ],
            cwd=tree,
            env=env,
            capture_output=True,
            check=False,
            text=True,
        )
    except FileNotFoundError as exc:
        raise ReleaseMetadataError(
            "docker CLI is required to render compose.yaml"
        ) from exc
    if result.returncode != 0:
        raise ReleaseMetadataError(
            f"docker compose config failed: {result.stderr.strip()}"
        )
    return json.loads(result.stdout)["services"]


def summarize_service(service: dict[str, Any]) -> dict[str, Any]:
    """只留部署端在意的硬化欄位；環境變數只留名稱，不含值。

    bind mount 的來源路徑依機器而異（compose 會展開成絕對路徑），
    因此只記命名 volume 的名稱。
    """
    mounts = []
    for mount in service.get("volumes", []):
        entry: dict[str, Any] = {
            "type": mount["type"],
            "target": mount["target"],
            "read_only": bool(mount.get("read_only", False)),
        }
        if mount["type"] == "volume":
            entry["source"] = mount.get("source", "")
        mounts.append(entry)
    mounts.sort(key=lambda item: item["target"])
    return {
        "image": service.get("image", ""),
        "read_only": bool(service.get("read_only", False)),
        "tmpfs": sorted(service.get("tmpfs", [])),
        "cap_drop": sorted(service.get("cap_drop", [])),
        "security_opt": sorted(service.get("security_opt", [])),
        "mounts": mounts,
        "environment_names": sorted(service.get("environment", {})),
    }


def diff_service(
    before: dict[str, Any], after: dict[str, Any]
) -> dict[str, Any]:
    """比較兩個 :func:`summarize_service` 結果，只回傳有差異的欄位。"""
    changes: dict[str, Any] = {}
    for key in ("image", "read_only"):
        if before[key] != after[key]:
            changes[key] = {"before": before[key], "after": after[key]}
    for key in ("tmpfs", "cap_drop", "security_opt", "environment_names"):
        added = [item for item in after[key] if item not in before[key]]
        removed = [item for item in before[key] if item not in after[key]]
        if added or removed:
            changes[key] = {"added": added, "removed": removed}
    added_mounts = [m for m in after["mounts"] if m not in before["mounts"]]
    removed_mounts = [m for m in before["mounts"] if m not in after["mounts"]]
    if added_mounts or removed_mounts:
        changes["mounts"] = {"added": added_mounts, "removed": removed_mounts}
    return changes


def compare_compose(
    previous: dict[str, Any], current: dict[str, Any]
) -> dict[str, Any]:
    """產生 compose 差異摘要與本版的硬化欄位快照。"""
    before = {name: summarize_service(s) for name, s in previous.items()}
    after = {name: summarize_service(s) for name, s in current.items()}
    changed = {
        name: diff
        for name in sorted(before.keys() & after.keys())
        if (diff := diff_service(before[name], after[name]))
    }
    added = sorted(after.keys() - before.keys())
    removed = sorted(before.keys() - after.keys())
    return {
        "has_changes": bool(changed or added or removed),
        "services_added": added,
        "services_removed": removed,
        "services_changed": changed,
        "services": after,
    }


def compare_tables(
    previous: list[str],
    current: list[str],
    overrides: dict[str, Any],
    migration_changes: list[dict[str, str]],
) -> dict[str, Any]:
    """新增表、移除表，以及可能改變既有表筆數的表。

    新表的預期筆數預設 0；migration 會寫入種子資料或回填時，在
    ``release/overrides.json`` 補上，且必須明寫下列三種形式之一
    （PDP-R16）：

    - ``expected_rows``：固定整數。
    - ``expected_rows_from``：升級前的來源表名，意思是「升級後筆數等於
      升級前該表的筆數」，部署端自行 ``COUNT(*)`` 核對。
    - ``expected_rows_check: "manual"``：條件或聚合型回填，沒有機器
      可核對的值，改由 ``reason`` 與 Release Notes 寫明查詢與推算。

    ``expected_rows_from`` 與 ``manual`` 必須附非空 ``reason``。新表若
    同時出現在 ``may_change_rows``（migration 會寫入它）卻沒有明寫，
    視為漏填而失敗，避免部署端拿預設 0 去核對。覆寫指到不存在的新表、
    來源表在前一版不存在，也都視為錯誤，避免版本之間留下過期的設定。
    """
    new_names = sorted(set(current) - set(previous))
    table_overrides = overrides.get("new_table_rows", {})
    unknown = sorted(set(table_overrides) - set(new_names))
    if unknown:
        raise ReleaseMetadataError(
            f"overrides name tables that are not new: {unknown}"
        )
    by_table: dict[str, set[str]] = {}
    for item in migration_changes:
        by_table.setdefault(item["table"], set()).add(item["reason"])
    for item in overrides.get("may_change_rows", []):
        by_table[item["table"]] = {item["reason"]}
    new_tables = []
    for name in new_names:
        entry = table_overrides.get(name, {})
        forms = [key for key in ROW_FORMS if key in entry]
        if len(forms) > 1:
            raise ReleaseMetadataError(
                f"overrides for {name} set {forms}; use only one of "
                f"{list(ROW_FORMS)}"
            )
        if not forms and name in by_table:
            raise ReleaseMetadataError(
                f"new table {name} is written by a migration; declare "
                f"one of {list(ROW_FORMS)} in new_table_rows"
            )
        reason = entry.get("reason", "")
        row: dict[str, Any] = {"name": name}
        if not forms or forms[0] == "expected_rows":
            row["expected_rows"] = entry.get("expected_rows", 0)
        else:
            if not reason.strip():
                raise ReleaseMetadataError(
                    f"{forms[0]} for {name} needs a non-empty reason"
                )
            if forms[0] == "expected_rows_from":
                source = entry["expected_rows_from"]
                # 來源必須是升級前就存在的表，部署端才查得到筆數。
                if source not in previous:
                    raise ReleaseMetadataError(
                        f"expected_rows_from for {name} names {source!r}, "
                        "which is not a table in the previous version"
                    )
                row["expected_rows_from"] = source
            else:
                if entry["expected_rows_check"] != "manual":
                    raise ReleaseMetadataError(
                        f"expected_rows_check for {name} must be 'manual'"
                    )
                row["expected_rows_check"] = "manual"
        row["reason"] = reason
        new_tables.append(row)
    may_change = [
        {"table": table, "reason": "; ".join(sorted(reasons))}
        for table, reasons in sorted(by_table.items())
    ]
    removed_tables = set(previous) - set(current)
    unknown_existing = sorted(
        item["table"]
        for item in may_change
        if item["table"] not in current and item["table"] not in removed_tables
    )
    if unknown_existing:
        raise ReleaseMetadataError(
            f"overrides name tables that do not exist: {unknown_existing}"
        )
    return {
        "new": new_tables,
        "removed": sorted(set(previous) - set(current)),
        "may_change_rows": may_change,
    }


def _has_row_change_operation(tree: ast.Module) -> bool:
    """判斷 migration 是否含需明確說明的資料操作。"""
    sql_literals = [
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    ]
    if any(ROW_CHANGE_SQL.search(value) for value in sql_literals):
        return True
    dml_prefix = re.compile(
        r"\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b", re.IGNORECASE
    )
    for node in ast.walk(tree):
        if not isinstance(node, ast.JoinedStr):
            continue
        if not any(
            isinstance(value, ast.FormattedValue) for value in node.values
        ):
            continue
        fixed = "".join(
            value.value
            for value in node.values
            if isinstance(value, ast.Constant) and isinstance(value.value, str)
        )
        if dml_prefix.search(fixed):
            return True
    dml_names = {"bulk_insert"}
    for node in ast.walk(tree):
        if not isinstance(node, ast.ImportFrom):
            continue
        if node.module != "sqlalchemy" and not (node.module or "").startswith(
            "sqlalchemy."
        ):
            continue
        for alias in node.names:
            if alias.name in {"update", "insert", "delete"}:
                dml_names.add(alias.asname or alias.name)
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        function = node.func
        if isinstance(function, ast.Name) and function.id in dml_names:
            return True
        if isinstance(function, ast.Attribute):
            if function.attr in {"bulk_insert", "delete", "insert", "update"}:
                return True
            if (
                function.attr == "execute"
                and isinstance(function.value, ast.Name)
                and function.value.id == "op"
            ):
                return True
    return False


def _unknown_sql_table_line(tree: ast.Module) -> int | None:
    """回傳表名經插值且無法靜態解析之 SQL 的行號。"""
    dml_prefix = re.compile(
        r"\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b", re.IGNORECASE
    )
    for node in ast.walk(tree):
        if not isinstance(node, ast.JoinedStr):
            continue
        if not any(
            isinstance(value, ast.FormattedValue) for value in node.values
        ):
            continue
        fixed = "".join(
            value.value
            for value in node.values
            if isinstance(value, ast.Constant) and isinstance(value.value, str)
        )
        if dml_prefix.search(fixed):
            return node.lineno
    return None


def migration_row_changes(
    path: Path, *, require_declaration: bool = True
) -> list[dict[str, str]]:
    """讀取 migration 的模組常數，不執行 migration 程式碼。"""
    source = path.read_text(encoding="utf-8")
    try:
        tree = ast.parse(source, filename=str(path))
    except SyntaxError as exc:
        raise ReleaseMetadataError(
            f"cannot parse migration {path}: {exc}"
        ) from exc
    declaration = None
    found_declaration = False
    for node in tree.body:
        targets = []
        if isinstance(node, ast.Assign):
            targets = node.targets
            value = node.value
        elif isinstance(node, ast.AnnAssign):
            targets = [node.target]
            value = node.value
        else:
            continue
        if any(
            isinstance(target, ast.Name) and target.id == "MAY_CHANGE_ROWS"
            for target in targets
        ):
            if found_declaration:
                raise ReleaseMetadataError(
                    f"{path}: duplicate MAY_CHANGE_ROWS declaration"
                )
            found_declaration = True
            try:
                declaration = ast.literal_eval(value)
            except (ValueError, TypeError) as exc:
                raise ReleaseMetadataError(
                    f"{path}: MAY_CHANGE_ROWS must be a literal list"
                ) from exc
    if not found_declaration:
        unknown_sql_line = _unknown_sql_table_line(tree)
        if require_declaration and unknown_sql_line is not None:
            raise ReleaseMetadataError(
                f"{path}:{unknown_sql_line}: SQL table is unknown; "
                "cannot be "
                "statically resolved; manually declare MAY_CHANGE_ROWS"
            )
        if require_declaration and _has_row_change_operation(tree):
            raise ReleaseMetadataError(
                f"{path}: row-changing migration must declare MAY_CHANGE_ROWS "
                "(manually declare tables for SQL with interpolated "
                "table names)"
            )
        return []
    if not isinstance(declaration, list):
        raise ReleaseMetadataError(f"{path}: MAY_CHANGE_ROWS must be a list")
    for item in declaration:
        if (
            not isinstance(item, dict)
            or set(item) != {"table", "reason"}
            or not isinstance(item["table"], str)
            or not isinstance(item["reason"], str)
            or not item["table"]
            or not item["reason"].strip()
        ):
            raise ReleaseMetadataError(
                f"{path}: each MAY_CHANGE_ROWS entry needs table and reason"
            )
    return declaration


def collect_migration_row_changes(
    tree: Path, revisions: set[str]
) -> list[dict[str, str]]:
    """彙整新增 revisions，並檢查政策基準 revision 以後的宣告。"""
    paths: dict[str, Path] = {}
    parents: dict[str, tuple[str, ...]] = {}
    for path in sorted((tree / "backend/alembic/versions").glob("*.py")):
        source = path.read_text(encoding="utf-8")
        try:
            module = ast.parse(source, filename=str(path))
        except SyntaxError as exc:
            raise ReleaseMetadataError(
                f"cannot parse migration {path}: {exc}"
            ) from exc
        revision = None
        down_revision = None
        for node in module.body:
            if isinstance(node, ast.Assign):
                targets = node.targets
                value = node.value
            elif isinstance(node, ast.AnnAssign):
                targets = [node.target]
                value = node.value
            else:
                continue
            names = {
                target.id for target in targets if isinstance(target, ast.Name)
            }
            if "revision" in names:
                try:
                    revision = ast.literal_eval(value)
                except (ValueError, TypeError):
                    revision = None
            if "down_revision" in names:
                try:
                    down_revision = ast.literal_eval(value)
                except (ValueError, TypeError):
                    down_revision = None
        if isinstance(revision, str):
            if revision in paths:
                raise ReleaseMetadataError(
                    f"duplicate migration revision {revision}"
                )
            paths[revision] = path
            if down_revision is None:
                parents[revision] = ()
            elif isinstance(down_revision, str):
                parents[revision] = (down_revision,)
            elif isinstance(down_revision, (list, tuple)) and all(
                isinstance(parent, str) for parent in down_revision
            ):
                parents[revision] = tuple(down_revision)
            else:
                raise ReleaseMetadataError(
                    f"{path}: down_revision must be a literal revision or list"
                )

    def has_baseline(revision: str, visited: set[str]) -> bool:
        if revision == ROW_CHANGE_DECLARATION_BASELINE:
            return True
        if revision in visited:
            return False
        visited.add(revision)
        return any(
            has_baseline(parent, visited)
            for parent in parents.get(revision, ())
        )

    changes = []
    for revision in sorted(revisions):
        path = paths.get(revision)
        if path is None:
            raise ReleaseMetadataError(
                f"cannot locate migration file for revision {revision}"
            )
        require_declaration = has_baseline(revision, set())
        changes.extend(
            migration_row_changes(
                path, require_declaration=require_declaration
            )
        )
    return changes


def previous_stable_tag(version: str) -> str:
    """找版號小於 ``version`` 的最大穩定 tag（``v0.X.Y``）。"""
    current = tuple(int(part) for part in version.split("."))
    candidates = []
    for tag in git("tag", "--list", "v*").decode().split():
        match = STABLE_TAG.fullmatch(tag)
        if match:
            parsed = tuple(int(part) for part in match.groups())
            if parsed < current:
                candidates.append((parsed, tag))
    if not candidates:
        raise ReleaseMetadataError(
            f"no stable tag older than {version}; pass --previous-tag"
        )
    return max(candidates)[1]


def read_ref_contract(tree: Path, version: str) -> tuple[Any, list, str]:
    """從取出的 ref 讀稽核事件契約與該版的筆數覆寫。

    #1032 之前的版本（例如 v0.7.0 以前）沒有這兩個檔：契約回空陣列並
    標 ``audit_events_source`` 為 ``absent``，覆寫視為空。部署端據此
    分辨「該版沒有契約」與「契約為空」，不會把目前 checkout 的契約
    錯當成歷史版本的內容。
    """
    contract_path = tree / AUDIT_CONTRACT_FILE
    if contract_path.exists():
        events = load_json(contract_path)["events"]
        source = "ref"
    else:
        events, source = [], "absent"
    overrides_path = tree / OVERRIDES_FILE
    overrides = load_json(overrides_path) if overrides_path.exists() else {}
    return events, overrides.get(version, {}), source


def load_json(path: Path) -> Any:
    """讀 repo 內的 JSON 設定；缺檔給明確訊息。"""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ReleaseMetadataError(f"cannot read {path}: {exc}") from exc


def json_type_matches(value: Any, expected: str) -> bool:
    """JSON Schema 的 type 檢查；bool 不算 integer。"""
    if expected == "null":
        return value is None
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "string":
        return isinstance(value, str)
    if expected == "array":
        return isinstance(value, list)
    if expected == "object":
        return isinstance(value, dict)
    raise ValueError(f"unsupported schema type: {expected}")


def _passes(instance: Any, schema: dict[str, Any], path: str) -> bool:
    """子 schema 是否通過；供 ``oneOf``／``anyOf`` 計數。"""
    try:
        validate(instance, schema, path)
    except ReleaseMetadataError:
        return False
    return True


def validate(instance: Any, schema: dict[str, Any], path: str = "$") -> None:
    """最小的 JSON Schema 檢查，涵蓋 ``release.schema.json`` 用到的子集。

    專案沒有 jsonschema 套件且不新增依賴，所以只實作 type、enum、
    const、pattern、minimum、required、properties、
    additionalProperties、items、minItems、allOf、anyOf、oneOf。
    """
    expected = schema.get("type")
    if expected is not None:
        types = [expected] if isinstance(expected, str) else expected
        if not any(json_type_matches(instance, t) for t in types):
            raise ReleaseMetadataError(f"{path}: expected type {expected}")
    if "const" in schema and instance != schema["const"]:
        raise ReleaseMetadataError(f"{path}: expected {schema['const']!r}")
    if "enum" in schema and instance not in schema["enum"]:
        raise ReleaseMetadataError(f"{path}: not one of {schema['enum']}")
    if (
        isinstance(instance, str)
        and "pattern" in schema
        and not re.search(schema["pattern"], instance)
    ):
        raise ReleaseMetadataError(
            f"{path}: does not match {schema['pattern']}"
        )
    if (
        isinstance(instance, int)
        and not isinstance(instance, bool)
        and "minimum" in schema
        and instance < schema["minimum"]
    ):
        raise ReleaseMetadataError(f"{path}: below {schema['minimum']}")
    if isinstance(instance, dict):
        for key in schema.get("required", []):
            if key not in instance:
                raise ReleaseMetadataError(f"{path}: missing {key!r}")
        properties = schema.get("properties", {})
        extra = schema.get("additionalProperties", True)
        for key, value in instance.items():
            if key in properties:
                validate(value, properties[key], f"{path}.{key}")
            elif extra is False:
                raise ReleaseMetadataError(f"{path}: unexpected {key!r}")
            elif isinstance(extra, dict):
                validate(value, extra, f"{path}.{key}")
    for sub in schema.get("allOf", []):
        validate(instance, sub, path)
    if "oneOf" in schema:
        count = sum(_passes(instance, sub, path) for sub in schema["oneOf"])
        if count != 1:
            raise ReleaseMetadataError(
                f"{path}: must match exactly one of oneOf (matched {count})"
            )
    if "anyOf" in schema and not any(
        _passes(instance, sub, path) for sub in schema["anyOf"]
    ):
        raise ReleaseMetadataError(f"{path}: must match one of anyOf")
    if isinstance(instance, list):
        if len(instance) < schema.get("minItems", 0):
            raise ReleaseMetadataError(f"{path}: too few items")
        if "items" in schema:
            for index, value in enumerate(instance):
                validate(value, schema["items"], f"{path}[{index}]")


def compare_outbound_calls(previous: Path, current: Path) -> dict[str, Any]:
    """PDP-R36：從兩個 ref 比對外呼用途，空清單明確表示無新增。"""

    def read(tree: Path) -> list[dict[str, str]]:
        path = tree / "release/outbound-calls.json"
        if not path.exists():
            return []
        rows = load_json(path)
        if not isinstance(rows, list):
            raise ReleaseMetadataError("outbound-calls must be an array")
        names = set()
        for row in rows:
            if not isinstance(row, dict) or set(row) != {
                "name",
                "purpose",
                "transport",
                "protection",
            }:
                raise ReleaseMetadataError("invalid outbound call declaration")
            if any(
                not isinstance(v, str) or not v.strip() for v in row.values()
            ):
                raise ReleaseMetadataError("empty outbound call declaration")
            if row["name"] in names:
                raise ReleaseMetadataError("duplicate outbound call name")
            names.add(row["name"])
        return rows

    old_names = {row["name"] for row in read(previous)}
    added = sorted(
        (row for row in read(current) if row["name"] not in old_names),
        key=lambda row: row["name"],
    )
    return {"declaration": "added" if added else "none", "new": added}


def build_metadata(
    *,
    previous_tag: str,
    current_ref: str,
    image_name: str,
    image_tag: str | None,
    image_digest: str | None,
) -> dict[str, Any]:
    """比較兩個 ref 並組出 release.json 內容（尚未驗證 schema）。"""
    previous_commit = resolve_commit(previous_tag)
    current_commit = resolve_commit(current_ref)
    with tempfile.TemporaryDirectory() as workdir:
        previous_tree = Path(workdir) / "previous"
        current_tree = Path(workdir) / "current"
        export_tree(previous_commit, previous_tree)
        export_tree(current_commit, current_tree)
        version = read_version(current_tree)
        previous_head, previous_revisions = alembic_state(previous_tree)
        head, revisions = alembic_state(current_tree)
        new_revisions = revisions - previous_revisions
        migration_changes = collect_migration_row_changes(
            current_tree, new_revisions
        )
        audit_events, overrides, audit_source = read_ref_contract(
            current_tree, version
        )
        tables = compare_tables(
            table_names(previous_tree),
            table_names(current_tree),
            overrides,
            migration_changes,
        )
        outbound = compare_outbound_calls(previous_tree, current_tree)
        compose = compare_compose(
            render_compose(previous_tree), render_compose(current_tree)
        )
    return {
        "schema_version": 1,
        "version": version,
        "commit": current_commit,
        "previous": {
            "tag": previous_tag,
            "version": previous_tag.removeprefix("v"),
            "commit": previous_commit,
        },
        "image": {
            "name": image_name,
            "tag": image_tag or version,
            "digest": image_digest,
        },
        "alembic": {
            "head": head,
            "previous_head": previous_head,
            "has_migration": head != previous_head,
            "new_revisions": sorted(new_revisions),
        },
        "tables": tables,
        "compose": compose,
        "audit_events": audit_events,
        "audit_events_source": audit_source,
        "outbound_calls": outbound,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--previous-tag",
        help="前一版 tag；省略時取版號小於本版的最大穩定 tag",
    )
    parser.add_argument(
        "--current-ref",
        default="HEAD",
        help="本版的 git ref（預設 HEAD；發版 workflow 在 tag 上執行）",
    )
    parser.add_argument("--image-name", default=DEFAULT_IMAGE_NAME)
    parser.add_argument("--image-tag", help="預設為本版 VERSION")
    parser.add_argument(
        "--image-digest",
        help="push 後取得的 sha256:… digest；本機試算可省略",
    )
    parser.add_argument(
        "--require-digest",
        action="store_true",
        help="沒有 --image-digest 時失敗（發版 workflow 使用）",
    )
    parser.add_argument("--output", type=Path, help="省略時印到 stdout")
    args = parser.parse_args()
    try:
        if args.require_digest and not args.image_digest:
            raise ReleaseMetadataError("--image-digest is required")
        previous_tag = args.previous_tag
        if previous_tag is None:
            with tempfile.TemporaryDirectory() as workdir:
                export_tree(resolve_commit(args.current_ref), Path(workdir))
                previous_tag = previous_stable_tag(read_version(Path(workdir)))
        metadata = build_metadata(
            previous_tag=previous_tag,
            current_ref=args.current_ref,
            image_name=args.image_name,
            image_tag=args.image_tag,
            image_digest=args.image_digest,
        )
        validate(metadata, load_json(SCHEMA_PATH))
    except ReleaseMetadataError as exc:
        print(f"release metadata failed: {exc}", file=sys.stderr)
        return 1
    text = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
    if args.output:
        args.output.write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
