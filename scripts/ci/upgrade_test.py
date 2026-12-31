"""用上一版正式映像建立資料，再驗證拒絕與同意升級兩條路徑。"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import re
import runpy
import select
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
IMAGE = "ghcr.io/speko-tw/inspect-flow"
DEPLOY_PROXY_IMAGE = (
    "nginx@sha256:25a0ee122bb000ec1286aa01f6dd34c8"
    "e01fb1a2c730e723398c513093cdc2c8"
)
DEPLOY_REGISTRY_IMAGE = (
    "registry@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6"
    "a58ace528858a7b332415373"
)
DEPLOY_SCRIPT_NAMES = (
    "restore-functions.sh",
    "backup-before-upgrade.sh",
    "select-restore.sh",
    "return-to-old-site.sh",
    "upgrade-site.sh",
)
STABLE = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
# SQLite 唯讀探針只蒐集 AC09 的預期差額，不修改 schema 或資料。
PROBE = """
import json
import hashlib
import sqlite3
import sys
from pathlib import Path
from sqlalchemy import create_engine, inspect, text
# app 與隔離複本使用同一份查詢；路徑可指定，但 SQLite 始終唯讀。
database = Path(sys.argv[1] if len(sys.argv) > 1 else
                '/tmp/upgrade-data/inspectflow.db')
# 直接交給 sqlite3，避免 URL 再解碼把檔名的 ?／# 當成參數。
uri = database.resolve().as_uri() + '?mode=ro'
engine = create_engine('sqlite://',
                       creator=lambda: sqlite3.connect(uri, uri=True))
with engine.connect() as c:
    tables = set(inspect(c).get_table_names())
    def rows(table):
        return [dict(r) for r in c.execute(
            text('SELECT * FROM "' + table + '"')).mappings()]
    zones = rows('project_zones')
    versions = rows('report_template_versions')
    templates = rows('report_templates')
    print(json.dumps({
        'logical_sha256': hashlib.sha256(json.dumps({
            table: sorted(json.dumps(row, sort_keys=True, default=str)
                          for row in rows(table))
            for table in sorted(tables)
        }, sort_keys=True).encode()).hexdigest(),
        'schema': [tuple(row) for row in c.execute(text(
            'SELECT type, name, tbl_name, sql FROM sqlite_master '
            'WHERE sql IS NOT NULL ORDER BY type, name'))],
        'tables': sorted(tables),
        'projects': [r['id'] for r in rows('projects')],
        'collisions': sum(r['name'] == '跨區／整棟' for r in zones),
        'whole': [r['project_id'] for r in zones
                  if r.get('kind') == 'WHOLE'],
        'sequences': rows('report_sequences'),
        'numbers': rows('report_series') if 'report_series' in tables else [],
        'template_versions': [
            {
                **{key: row[key] for key in (
                    'id', 'template_id', 'version', 'content_sha256',
                    'is_system')},
                'removed': row['removed_at'] is not None,
            }
            for row in versions
        ],
        'templates': [
            {key: row[key] for key in (
                'id', 'is_builtin', 'active_version_id')}
            for row in templates
        ],
    }))
"""


def previous_tag(
    tags: list[str], version: str, nearest: str, at_release: bool = False
) -> str:
    """修補版選同系列前一版；尚未升版的開發分支使用最近正式版。"""
    current = tuple(map(int, version.split(".")))
    stable = {}
    for tag in tags:
        match = STABLE.fullmatch(tag)
        if match:
            stable[tag] = tuple(map(int, match.groups()))
    if at_release and not current[2]:
        candidates = [
            tag for tag, number in stable.items() if number < current
        ]
        if not candidates:
            raise ValueError("找不到上一個穩定 tag")
        return max(candidates, key=lambda tag: stable[tag])
    if current[2] and nearest == f"v{version}" and not at_release:
        return nearest
    if current[2]:
        candidates = [
            tag
            for tag, number in stable.items()
            if number[:2] == current[:2] and number < current
        ]
        if not candidates:
            raise ValueError("找不到同系列的上一個穩定 tag")
        return max(candidates, key=lambda tag: stable[tag])
    if nearest not in stable:
        raise ValueError("最近的 tag 不是穩定版")
    return nearest


# SHT-R12／R13：0.8.0 的第一支 migration 必須保護這麼多張表。固定寫在
# 這裡，閘門和它的宣告一起被刪掉時，升級測試才不會跟著略過。
GATED_REVISION = "b0801c4a7e11"
GATED_TABLE_COUNT = 24
# 跨過 0.8.0 的升級，服務啟動時會登記新版內建報告版面（RPT-R06、
# RPT-AC32）。這不是 migration 寫入，所以不在 MAY_ADD_ROWS；固定寫在這裡，
# 並由 test_upgrade_test.py 核對 release/overrides.json 有同一張表。
STARTUP_ROW_TABLE = "report_template_versions"
STARTUP_ROW_REASON = "服務啟動時登記新版內建報告版面，內建樣板加 1 版並啟用"


def declarations(directory: Path, old_head: str, new_head: str) -> dict:
    """只讀升級鏈的 literal 宣告；閘門義務不依賴閘門實作是否存在。

    _RESET_TABLES 是 M1 的保護範圍；真正清空資料的 migration 須宣告
    RESET_TABLES。MAY_ADD_ROWS 以非負整數或探針欄位宣告精確新增量，
    ``nondecreasing`` 只供高水位表使用，仍逐系列核對高水位。
    """
    revisions = {}
    names = {
        "revision",
        "down_revision",
        "MAY_CHANGE_ROWS",
        "_RESET_TABLES",
        "RESET_TABLES",
        "MAY_ADD_ROWS",
    }
    for path in directory.glob("*.py"):
        values = {}
        for node in ast.parse(path.read_text()).body:
            if isinstance(node, ast.AnnAssign):
                targets, value = [node.target], node.value
            elif isinstance(node, ast.Assign):
                targets, value = node.targets, node.value
            else:
                continue
            for target in targets:
                if isinstance(target, ast.Name) and target.id in names:
                    if value is None:
                        raise ValueError("migration 宣告缺少值")
                    values[target.id] = ast.literal_eval(value)
        if "revision" in values:
            revisions[values["revision"]] = values
    policy = {
        "changes": {},
        "gate_tables": [],
        "reset_tables": [],
        "row_deltas": {},
    }
    seen = set()
    chain = []
    while new_head != old_head:
        if new_head in seen or new_head not in revisions:
            raise ValueError("migration 鏈無法連回上一版 head")
        seen.add(new_head)
        row = revisions[new_head]
        chain.append(row)
        new_head = row["down_revision"]
    policy["domain_tables"] = sorted(
        {
            table
            for row in revisions.values()
            for table in row.get("_RESET_TABLES", [])
        }
    )
    for row in reversed(chain):
        for item in row.get("MAY_CHANGE_ROWS", []):
            if set(item) != {"table", "reason"} or not item["reason"]:
                raise ValueError("無效的 MAY_CHANGE_ROWS 宣告")
            policy["changes"][item["table"]] = item["reason"]
        for field, declaration in (
            ("gate_tables", "_RESET_TABLES"),
            ("reset_tables", "RESET_TABLES"),
        ):
            tables = row.get(declaration, [])
            if not isinstance(tables, (list, tuple)) or not all(
                isinstance(table, str) and re.fullmatch(r"[a-z_]+", table)
                for table in tables
            ):
                raise ValueError(f"無效的 {declaration} 宣告")
            policy[field] = sorted(set(policy[field]) | set(tables))
        for table, delta in row.get("MAY_ADD_ROWS", {}).items():
            if not (
                (type(delta) is int and delta >= 0)
                or delta in ("projects", "collisions", "nondecreasing")
            ):
                raise ValueError("無效的 MAY_ADD_ROWS 宣告")
            if delta == "nondecreasing" and table != "report_sequences":
                raise ValueError("只有高水位表可宣告 nondecreasing")
            policy["row_deltas"].setdefault(table, []).append(delta)
    if not set(policy["row_deltas"]) <= set(policy["changes"]):
        raise ValueError("MAY_ADD_ROWS 缺少 MAY_CHANGE_ROWS 理由")
    if not set(policy["reset_tables"]) <= set(policy["changes"]):
        raise ValueError("RESET_TABLES 缺少 MAY_CHANGE_ROWS 理由")
    if not set(policy["reset_tables"]) <= set(policy["domain_tables"]):
        raise ValueError("RESET_TABLES 超出 migration 宣告的查驗域")
    if GATED_REVISION in seen:
        if len(policy["gate_tables"]) < GATED_TABLE_COUNT:
            raise ValueError("0.8.0 第一支 migration 的保護表宣告不完整")
        # 精確加 1，不是「可增加」；身分另由 builtin_growth_errors 核對。
        policy["changes"][STARTUP_ROW_TABLE] = STARTUP_ROW_REASON
        policy["row_deltas"].setdefault(STARTUP_ROW_TABLE, []).append(1)
        policy["builtin_growth"] = True
    return policy


def builtin_growth_errors(old: dict, new: dict) -> list[str]:
    """啟動登記的新版面必須是剛好一筆、使用中的系統內建版本。

    筆數之外，既有版本的識別與內容雜湊必須原樣還在；只靠筆數會讓
    「舊版被換掉、同時多一筆」的升級被誤判成通過。
    """
    label = STARTUP_ROW_TABLE
    before = {row["id"]: row for row in old.get("template_versions", [])}
    if not before:
        return [f"{label}: 升級基準沒有既有版本，無法核對身分"]
    after = {row["id"]: row for row in new.get("template_versions", [])}
    errors = []
    for key, row in before.items():
        kept = after.get(key)
        if kept is None:
            errors.append(f"{label}: 既有版本 {key} 消失")
        elif (kept["template_id"], kept["version"]) != (
            row["template_id"],
            row["version"],
        ):
            errors.append(f"{label}: 既有版本 {key} 的樣板或版次被改")
        elif row["content_sha256"] not in (None, kept["content_sha256"]):
            # 舊版沒記雜湊的列允許補值，其餘一律不得變。
            errors.append(f"{label}: 既有版本 {key} 的內容雜湊被改")
    added = [row for key, row in after.items() if key not in before]
    if len(added) != 1:
        errors.append(f"{label}: 新增 {len(added)} 筆，預期剛好 1 筆")
        return errors
    row = added[0]
    template = next(
        (t for t in new.get("templates", []) if t["id"] == row["template_id"]),
        None,
    )
    if not row["is_system"] or row["removed"]:
        errors.append(f"{label}: 新增的版本不是使用中的系統版本")
    if template is None or not template["is_builtin"]:
        errors.append(f"{label}: 新增的版本不屬於內建樣板")
    elif template["active_version_id"] != row["id"]:
        errors.append(f"{label}: 新增的版本沒有被啟用")
    siblings = [
        r["version"]
        for r in before.values()
        if r["template_id"] == row["template_id"]
    ]
    if siblings and row["version"] <= max(siblings):
        errors.append(f"{label}: 新增的版本次序沒有接在既有版本之後")
    return errors


def require_baseline(report: dict, probe: dict) -> None:
    """空的比對基準不能讓升級測試空跑成功。"""
    for label, value in (
        ("表清單", report.get("tables")),
        ("探針表清單", probe.get("tables")),
        ("專案", probe.get("projects")),
        ("撞名", probe.get("collisions")),
        ("編號高水位", probe.get("sequences")),
        ("報告編號", probe.get("numbers")),
    ):
        if not value:
            raise ValueError(f"升級基準缺少非空的{label}")
    if set(report["tables"]) != set(probe["tables"]):
        raise ValueError("升級基準表清單不一致")


def needs_gate(policy: dict, report: dict) -> bool:
    """只要宣告的保護表有資料，就必須真的跑未同意升級。"""
    return any(
        report["tables"].get(table, 0) > 0
        for table in set(policy["gate_tables"]) | set(policy["reset_tables"])
    )


def integrity_errors(report: dict) -> list[str]:
    """摘要保留缺檔的實際儲存鍵，方便交接定位。"""
    if not report.get("summary", {}).get("errors", 1):
        return []
    details = ["完整性報告有錯誤（含檔案引用）"]
    refs = report.get("references", {})
    for kind in ("missing", "mismatched", "invalid_keys"):
        for entry in refs.get(kind, []):
            if entry.get("level", "error") == "error":
                details.append(f"{kind}: {entry.get('key', entry)}")
    return details


def compare(
    before: dict, after: dict, allowed: dict, old: dict, new: dict
) -> list[str]:
    """保留表逐表精確比對；AC09 的兩項新增筆數另做精確驗證。"""
    errors = []
    try:
        require_baseline(before, old)
    except ValueError as error:
        errors.append(str(error))
    for report in (before, after):
        if not report.get("tables"):
            errors.append("表清單為空")
    resets = set(allowed["reset_tables"])
    tasks = {
        table
        for table in resets
        if table != "reports" and not table.startswith("report_")
    }
    expected_delta = {}
    nondecreasing = set()
    for table, deltas in allowed["row_deltas"].items():
        if "nondecreasing" in deltas:
            nondecreasing.add(table)
        else:
            expected_delta[table] = sum(
                len(old[delta])
                if isinstance(old.get(delta), list)
                else old[delta]
                if isinstance(delta, str)
                else delta
                for delta in deltas
            )
    for table, count in before["tables"].items():
        actual = after["tables"].get(table)
        if table in resets and actual == 0:
            continue
        if table in resets and table in tasks and actual is None:
            continue
        if actual is None:
            errors.append(f"{table}: 資料表消失")
        elif table in resets:
            errors.append(f"{table}: 重置後仍有 {actual} 筆，預期 0")
        elif table in expected_delta:
            expected = count + expected_delta[table]
            if actual != expected:
                errors.append(f"{table}: {count} → {actual}，預期 {expected}")
        elif table in nondecreasing:
            if actual < count:
                errors.append(f"{table}: {count} → {actual}，高水位列減少")
        elif actual != count:
            errors.append(f"{table}: {count} → {actual}，保留表筆數不符")
    if allowed.get("builtin_growth"):
        errors.extend(builtin_growth_errors(old, new))
    if "project_zones" in expected_delta and (
        sorted(new["whole"]) != sorted(old["projects"])
    ):
        errors.append("既有專案沒有各自恰好一個 WHOLE 位置")
    for report in (before, after):
        for check in ("integrity_check", "foreign_key_check"):
            if not report.get(check, {}).get("ok"):
                errors.append(f"{check} 未通過")
        errors.extend(integrity_errors(report))

    # 高水位可提高但不能倒退；逐系列檢查，不能只核對列數。
    def key(row: dict) -> tuple[str, str]:
        return row["project_id"], row["scope_key"]

    sequences = {key(row): row["last_sequence"] for row in new["sequences"]}
    for row in old["sequences"]:
        if sequences.get(key(row), -1) < row["last_sequence"]:
            errors.append(f"report_sequences: {key(row)} 高水位倒退")
    if "report_series" in resets:
        reference = runpy.run_path(
            str(ROOT / "backend/tests/fixtures/upgrade/report_number_floor.py")
        )
        numbers: dict[str, list[str]] = {}
        for row in old.get("numbers", []):
            numbers.setdefault(row["project_id"], []).append(
                row["document_number"]
            )
        floor = reference["required_high_water"](numbers)
        for scope, minimum in floor.items():
            if sequences.get(scope, -1) < minimum:
                errors.append(
                    f"report_sequences: {scope} 未保留已用序號 {minimum}"
                )
    return errors


def verify_saved_deploy_scripts(save_dir: Path, source_dir: Path) -> None:
    """比對 SAVE 內固定五支部署腳本與本次實際來源。"""
    expected_names = set(DEPLOY_SCRIPT_NAMES)
    saved_dir = save_dir / "scripts/deploy"
    if saved_dir.is_symlink() or not saved_dir.is_dir():
        raise RuntimeError("SAVE 部署腳本目錄不存在或不是一般目錄")
    if {path.name for path in saved_dir.iterdir()} != expected_names:
        raise RuntimeError("SAVE 部署腳本清單與固定五檔不符")

    manifest_path = save_dir / "SHA256SUMS"
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise RuntimeError("SAVE 缺少一般 SHA256SUMS 檔案")
    expected_paths = {f"scripts/deploy/{name}" for name in expected_names}
    manifest_entries: dict[str, list[str]] = {}
    for line in manifest_path.read_text().splitlines():
        fields = line.split(maxsplit=1)
        if len(fields) != 2:
            raise RuntimeError("SAVE SHA256SUMS 含無效項目")
        digest, relative_path = fields
        relative_path = relative_path.removeprefix("*")
        if relative_path in expected_paths:
            manifest_entries.setdefault(relative_path, []).append(digest)

    for name in DEPLOY_SCRIPT_NAMES:
        relative_path = f"scripts/deploy/{name}"
        entries = manifest_entries.get(relative_path, [])
        if len(entries) != 1:
            raise RuntimeError(
                f"SAVE checksum 項目必須恰有一筆：{relative_path}"
            )
        source = source_dir / name
        saved = saved_dir / name
        if source.is_symlink() or not source.is_file():
            raise RuntimeError(f"部署來源不是一般檔案：{name}")
        if saved.is_symlink() or not saved.is_file():
            raise RuntimeError(f"SAVE 缺少一般部署腳本：{name}")
        if saved.stat().st_mode & 0o777 != 0o600:
            raise RuntimeError(f"SAVE 部署腳本權限不是 600：{name}")
        source_bytes = source.read_bytes()
        saved_bytes = saved.read_bytes()
        if source_bytes != saved_bytes:
            raise RuntimeError(f"SAVE 部署腳本與來源 bytes 不同：{name}")
        digest = hashlib.sha256(saved_bytes).hexdigest()
        if entries[0] != digest:
            raise RuntimeError(f"SAVE 部署腳本 checksum 不符：{name}")


class Runner:
    """限制單步與總時間，失敗時仍保留報告並清理自己的資源。"""

    HOST_READY_TIMEOUT = 15.0
    HOST_READY_POLL_INTERVAL = 0.1

    def __init__(
        self,
        output: Path,
        fault: str | None = None,
        resource_prefix: str = "inspectflow-upg1050",
        host_port: int = 6150,
    ) -> None:
        self.fault = fault
        self.output = output.resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.private_output = self.output.parent / (
            f".{self.output.name}-private"
        )
        self.deadline = time.monotonic() + 720
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,48}", resource_prefix):
            raise ValueError("資源前綴只能含小寫字母、數字與連字號")
        if not 1 <= host_port <= 65535:
            raise ValueError("主機埠號必須介於 1 到 65535")
        self.project = resource_prefix
        self.temp = Path(
            tempfile.mkdtemp(prefix=f"{resource_prefix}-")
        ).resolve()
        self.host_port = host_port
        self.old_tree = self.temp / "previous"
        self.deploy_dir = self.temp / "deployment"
        self.proxy_config_path = (
            self.temp / "proxy" / "sites-available" / "site.conf"
        )
        self.proxy_link_path = (
            self.temp / "proxy" / "sites-enabled" / "site.conf"
        )
        self.save_root = Path("/var/lib/inspectflow/config-backups")
        self.save_pointer = Path.home() / ".inspectflow-upgrade-save-path"
        self.saved_deployments: list[Path] = []
        self.saved_recovery_dirs: list[Path] = []
        self.save_root_created = False
        self.proxy_container = f"{self.project}-proxy"
        self.registry_container = f"{self.project}-registry"
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.bind(("127.0.0.1", 0))
            self.registry_port = listener.getsockname()[1]
        self.registry_target_ref: str | None = None
        self.aux_containers: list[str] = []
        self.configs: list[Path] = []
        self.owned = False
        self.stage = "前置檢查"
        self.summary: list[str] = []
        self.images: list[str] = []
        self.new_image = f"{self.project}:candidate"
        self.expected_images: dict[Path, str] = {}
        self.expected_revisions: dict[Path, str] = {}
        self.runtime_index = 0
        self.uid999_temp_may_exist = False
        self.log = self.output / "commands.log"
        self.secrets: list[str] = []

    def run(
        self,
        args: list[str],
        *,
        timeout: int = 180,
        check: bool = True,
        private: bool = False,
        env: dict[str, str] | None = None,
        cwd: Path = ROOT,
    ) -> subprocess.CompletedProcess:
        """使用 argv 與有界 timeout；敏感初始化輸出不寫入 log。"""
        remaining = max(1, int(self.deadline - time.monotonic()))
        if remaining <= 1:
            raise TimeoutError("升級測試超過 720 秒")
        try:
            result = subprocess.run(
                args,
                cwd=cwd,
                text=True,
                capture_output=True,
                env=env,
                timeout=min(timeout, remaining),
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise TimeoutError(f"{args[0]} 超過單步或總時間限制") from None
        if not private:
            with self.log.open("a") as stream:
                stream.write(f"$ {' '.join(args)}\n")
                stream.write(self.redact(result.stdout + result.stderr))
                stream.write(f"\nexit={result.returncode}\n")
        if private and result.returncode:
            message = self.redact(result.stdout + result.stderr)
            with self.log.open("a") as stream:
                stream.write(f"{args[0]} failed, exit={result.returncode}\n")
                stream.write(message)
        if check and result.returncode:
            raise RuntimeError(
                f"{args[0]} 執行失敗（exit={result.returncode}）；"
                "詳見 commands.log"
            )
        return result

    def redact(self, message: str) -> str:
        """所有 artifact 共用同一組機密遮蔽規則。"""
        for secret in self.secrets:
            message = message.replace(secret, "[REDACTED]")
        return re.sub(r"(First-login code:)\s*\S+", r"\1 [REDACTED]", message)

    def compose(self, config: Path, *args: str, **kwargs: Any):
        """所有 compose 操作固定使用本次生成的隔離設定。"""
        if args and args[0] == "down":
            logs = self.compose(config, "logs", "--no-color", private=True)
            clean = self.redact(logs.stdout + logs.stderr)
            with (self.output / f"{config.stem}-compose.log").open(
                "a"
            ) as stream:
                stream.write(clean)
        return self.run(
            [
                "docker",
                "compose",
                "-p",
                self.project,
                "-f",
                str(config),
                *args,
            ],
            **kwargs,
        )

    def config(self, tree: Path, image: str, label: str) -> Path:
        """沿用各版 compose，換上隔離 volume、網路與 loopback port。"""
        config_dir = (
            self.deploy_dir / "config"
            if label == "old"
            else self.temp / "config"
        )
        config_dir.mkdir(parents=True, exist_ok=True)
        backup_root = self.temp / "backups"
        backup_root.mkdir(parents=True, exist_ok=True)
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("INSPECTFLOW_", "COMPOSE_"))
        }
        env.update(
            {
                "INSPECTFLOW_HOST_PORT": str(self.host_port),
                "INSPECTFLOW_CONFIG_DIR": str(config_dir),
                "INSPECTFLOW_MAIL_MODE": "dry-run",
                "INSPECTFLOW_MAIL_ENVIRONMENT": "demo",
                "INSPECTFLOW_PUBLIC_BASE_URL": "https://demo.example.test",
            }
        )
        raw = self.run(
            [
                "docker",
                "compose",
                "--env-file",
                os.devnull,
                "-f",
                str(tree / "compose.yaml"),
                "config",
                "--format",
                "json",
            ],
            env=env,
            timeout=30,
        )
        config = json.loads(raw.stdout)
        config["name"] = self.project
        config["networks"] = {"default": {}}
        for name, volume in config["volumes"].items():
            volume.clear()
            volume["name"] = f"{self.project}-{name}"
        config["services"]["app"].setdefault("volumes", []).append(
            {
                "type": "bind",
                "source": str(backup_root),
                "target": "/backups",
            }
        )
        for service in config["services"].values():
            service["image"] = image
            service.pop("build", None)
            service.pop("container_name", None)
            for mount in service.get("volumes", []):
                if mount["target"] in {"/data", "/uploads"}:
                    target = mount["target"]
                    mount.clear()
                    source = (
                        "inspectflow-data"
                        if target == "/data"
                        else "inspectflow-uploads"
                    )
                    mount.update(type="volume", source=source, target=target)
                elif mount["target"] == "/config":
                    mount["source"] = str(config_dir)
        path = self.temp / f"{label}.json"
        path.write_text(json.dumps(config))
        self.configs.append(path)
        self.expected_images[path] = image
        return path

    def prepare_deploy_fixture(self, old: Path) -> None:
        """建立只供公開部署 CLI 使用的隔離舊站目錄。"""
        self.deploy_dir.mkdir(parents=True, exist_ok=True)
        (self.deploy_dir / "config").mkdir(exist_ok=True)
        backup_root = self.temp / "backups"
        if (
            backup_root.is_symlink()
            or not backup_root.is_dir()
            or any(backup_root.iterdir())
        ):
            raise RuntimeError("本次 /backups bind 不是新建的空目錄")
        for config_path in self.configs:
            config = json.loads(config_path.read_text())
            mounts = [
                item
                for item in config["services"]["app"].get("volumes", [])
                if item.get("target") == "/backups"
            ]
            if len(mounts) != 1 or mounts[0].get("source") != str(backup_root):
                raise RuntimeError("Compose 的 /backups bind 不一致")
        services = json.loads(old.read_text())["services"]
        old_image_ref = self.expected_images[old]
        if not re.fullmatch(r".+@sha256:[0-9a-f]{64}", old_image_ref):
            raise RuntimeError("舊 Compose 未使用完整 repository digest")
        if any(
            item.get("image") != old_image_ref for item in services.values()
        ):
            raise RuntimeError("舊 Compose 的服務 image ref 不一致")
        override = {
            "services": {name: {"image": old_image_ref} for name in services}
        }
        override_path = self.deploy_dir / "compose.upgrade-image.yaml"
        override_path.write_text(json.dumps(override) + "\n")
        override_path.chmod(0o600)
        self.uid999_temp_may_exist = True
        bind = f"type=bind,src={backup_root},dst=/backups"
        self.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--user",
                "0:0",
                "--mount",
                bind,
                "--entrypoint",
                "python",
                self.new_image,
                "-c",
                "import os, stat; p='/backups'; "
                "s=os.lstat(p); assert stat.S_ISDIR(s.st_mode); "
                "os.chown(p,999,999); os.chmod(p,0o750); "
                "s=os.stat(p); assert (s.st_uid,s.st_gid,"
                "stat.S_IMODE(s.st_mode))==(999,999,0o750); "
                "print('backups uid=999 gid=999 mode=0750')",
            ],
            timeout=60,
        )
        self.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--user",
                "999:999",
                "--mount",
                bind,
                "--entrypoint",
                "python",
                self.new_image,
                "-c",
                "import os; assert os.geteuid()==999; "
                "p='/backups/.uid-write-probe'; "
                "fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600); "
                "os.write(fd,b'probe'); os.close(fd); os.unlink(p); "
                "assert not os.listdir('/backups'); "
                "print('uid999 write-delete=ok')",
            ],
            timeout=60,
        )
        env_path = self.deploy_dir / ".env"
        env_path.write_text(
            "COMPOSE_FILE=compose.yaml:compose.upgrade-image.yaml\n"
        )
        env_path.chmod(0o640)
        # 維護者靠群組讀取 .env，回退不能把它變成 root-only 600。
        self.run(
            [
                "sudo",
                "-n",
                "chown",
                f"0:{os.getegid()}",
                str(env_path),
            ]
        )
        (self.deploy_dir / "compose.yaml").write_bytes(old.read_bytes())
        self.proxy_config_path.parent.mkdir(parents=True, mode=0o755)
        self.proxy_link_path.parent.mkdir(mode=0o755)
        self.proxy_link_path.symlink_to("../sites-available/site.conf")
        self.proxy_config_path.write_text(
            "server {\n"
            "  listen 8080;\n"
            "  server_name fixture.example.test;\n"
            '  location / { return 200 "fixture\\n"; }\n'
            "}\n"
        )
        # 模擬 /etc/nginx/conf.d：檔案與父目錄都由 root 管理。
        self.run(
            [
                "sudo",
                "-n",
                "chown",
                "0:0",
                str(self.proxy_config_path.parent),
                str(self.proxy_link_path.parent),
                str(self.proxy_config_path),
            ]
        )
        self.run(
            [
                "sudo",
                "-n",
                "chown",
                "-h",
                "0:0",
                str(self.proxy_link_path),
            ]
        )
        self.run(
            [
                "sudo",
                "-n",
                "chmod",
                "755",
                str(self.proxy_config_path.parent),
                str(self.proxy_link_path.parent),
            ]
        )
        self.run(
            [
                "sudo",
                "-n",
                "chmod",
                "644",
                str(self.proxy_config_path),
            ]
        )
        (self.deploy_dir / "tls").mkdir(exist_ok=True)
        self.verify_deployment_images(old_image_ref)

    def clean_uid999_temp(self) -> None:
        """只用隔離映像清空本次 tmp，避免留下 UID 999 檔案。"""
        if not self.uid999_temp_may_exist:
            return
        if (
            self.temp.is_symlink()
            or not self.temp.is_dir()
            or self.temp.resolve() != self.temp
            or not self.temp.name.startswith(f"{self.project}-")
        ):
            raise RuntimeError("本次 tmp 身分或路徑不符，拒絕遞迴清理")
        cleanup_code = (
            "import os, shutil, stat; p='/owned'; "
            "s=os.lstat(p); assert stat.S_ISDIR(s.st_mode); "
            "assert os.path.realpath(p)==p; "
            "[(shutil.rmtree(e.path) if e.is_dir(follow_symlinks=False) "
            "else os.unlink(e.path)) for e in os.scandir(p)]; "
            "assert not os.listdir(p); print('own tmp children removed')"
        )
        self.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--user",
                "0:0",
                "--mount",
                f"type=bind,src={self.temp},dst=/owned",
                "--entrypoint",
                "python",
                self.new_image,
                "-c",
                cleanup_code,
            ],
            timeout=60,
        )
        if any(self.temp.iterdir()):
            raise RuntimeError("UID 999 清理後本次 tmp 仍有內容")
        self.uid999_temp_may_exist = False

    def deploy_environment(self) -> dict[str, str]:
        """只把本次部署狀態傳給 shell CLI，避免繼承工作站覆寫值。"""
        environment = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("INSPECTFLOW_", "COMPOSE_"))
        }
        environment.update(
            {
                "INSPECTFLOW_NGINX_CONTAINER": self.proxy_container,
                "INSPECTFLOW_NGINX_CONFIG_PATH": str(self.proxy_link_path),
            }
        )
        return environment

    def verify_deployment_images(self, expected_ref: str) -> None:
        """確認部署目錄的三個 Compose service 都使用同一 fullref。"""
        result = self.run(
            [
                "docker",
                "compose",
                "-p",
                self.project,
                "--project-directory",
                str(self.deploy_dir),
                "--env-file",
                str(self.deploy_dir / ".env"),
                "config",
                "--images",
            ],
            env=self.deploy_environment(),
            timeout=30,
            cwd=self.deploy_dir,
        )
        images = [line.strip() for line in result.stdout.splitlines() if line]
        if len(images) != 3 or any(image != expected_ref for image in images):
            raise RuntimeError("部署目錄三個 service 的 effective image 不符")
        self.summary.append("部署目錄三個 service 的 full image ref 已核對")

    def read_aux_container_id(self, cidfile: Path) -> str | None:
        """只讀取本次 Docker run 專用 cidfile 的有效容器 ID。"""
        if cidfile.is_symlink() or not cidfile.is_file():
            return None
        container_id = cidfile.read_text().strip()
        if not re.fullmatch(r"[0-9a-f]{64}", container_id):
            return None
        return container_id

    def register_partial_aux_container(self, name: str, cidfile: Path) -> None:
        """失敗後只登記經名稱與專屬標籤確認的本次容器。"""
        container_id = self.read_aux_container_id(cidfile)
        if container_id is None:
            return
        result = self.run(
            [
                "docker",
                "inspect",
                "--format",
                (
                    "{{.Name}}|{{index .Config.Labels "
                    '"inspectflow.upgrade-test.owner"}}'
                ),
                container_id,
            ],
            timeout=30,
            check=False,
        )
        expected = f"/{name}|{self.project}"
        if result.returncode == 0 and result.stdout.strip() == expected:
            self.aux_containers.append(container_id)

    def start_aux_container(self, name: str, args: list[str]) -> None:
        """只登記成功建立的輔助容器 ID，避免名稱碰撞誤刪。"""
        cidfile = self.temp / f"{name}.cid"
        if cidfile.exists() or cidfile.is_symlink():
            raise RuntimeError("本次輔助容器 cidfile 已存在")
        try:
            self.run(
                [
                    "docker",
                    "run",
                    "--detach",
                    "--cidfile",
                    str(cidfile),
                    *args,
                ],
                timeout=120,
            )
        except (
            OSError,
            RuntimeError,
            subprocess.SubprocessError,
            TimeoutError,
        ):
            try:
                self.register_partial_aux_container(name, cidfile)
            except (
                OSError,
                RuntimeError,
                subprocess.SubprocessError,
                TimeoutError,
            ) as error:
                self.summary.append(
                    f"輔助容器部分建立後無法確認 owner：{type(error).__name__}"
                )
            raise

        container_id = self.read_aux_container_id(cidfile)
        if container_id is None:
            raise RuntimeError("Docker 未留下有效輔助容器 ID")
        self.aux_containers.append(container_id)
        result = self.run(
            [
                "docker",
                "inspect",
                "--format",
                (
                    "{{.Name}}|{{index .Config.Labels "
                    '"inspectflow.upgrade-test.owner"}}'
                ),
                container_id,
            ],
            timeout=30,
            check=False,
        )
        expected = f"/{name}|{self.project}"
        if result.returncode != 0 or result.stdout.strip() != expected:
            raise RuntimeError("輔助容器名稱或 owner 標籤不符")

    def start_proxy_fixture(self) -> None:
        """以固定 digest 執行真正的 Nginx 設定檢查容器。"""
        self.start_aux_container(
            self.proxy_container,
            [
                "--name",
                self.proxy_container,
                "--network",
                "none",
                "--label",
                f"inspectflow.upgrade-test.owner={self.project}",
                "--volume",
                f"{self.deploy_dir / 'tls'}:/etc/nginx/tls:ro",
                "--volume",
                (
                    f"{self.proxy_config_path}:"
                    "/etc/nginx/conf.d/inspectflow.conf:ro"
                ),
                DEPLOY_PROXY_IMAGE,
            ],
        )

    @staticmethod
    def path_access_metadata(path: Path) -> dict[str, Any]:
        """只記錄指定備份路徑的權限 metadata，不讀取檔案內容。"""
        result: dict[str, Any] = {
            "path": str(path),
            "caller_readable": os.access(path, os.R_OK),
            "caller_traversable": os.access(path.parent, os.X_OK),
        }
        try:
            info = path.lstat()
        except OSError as error:
            result["stat_error_type"] = type(error).__name__
            return result
        result.update(
            {
                "uid": info.st_uid,
                "gid": info.st_gid,
                "mode": format(info.st_mode & 0o7777, "04o"),
                "is_directory": stat.S_ISDIR(info.st_mode),
                "is_regular_file": stat.S_ISREG(info.st_mode),
                "is_symlink": stat.S_ISLNK(info.st_mode),
                # 使用已取得的型別，避免額外 stat 在受限父目錄先拋錯。
                "caller_traversable": os.access(
                    path if stat.S_ISDIR(info.st_mode) else path.parent,
                    os.X_OK,
                ),
            }
        )
        return result

    def capture_selector_save_metadata(
        self,
        old_config: Path,
        save_dir: Path,
        save_name: str,
        candidate_ref: str,
    ) -> None:
        """選擇前保存 SAVE 與本次 /backups bind 的安全投影。"""
        expected_root = (self.temp / "backups").resolve()
        compose = json.loads(old_config.read_text())
        mounts = [
            item
            for item in compose["services"]["app"].get("volumes", [])
            if item.get("target") == "/backups"
        ]
        if len(mounts) != 1:
            raise RuntimeError("選擇前診斷找不到唯一 /backups bind")
        bind_source = Path(mounts[0]["source"]).resolve()
        if bind_source != expected_root:
            raise RuntimeError("選擇前診斷拒絕非本次 /backups bind")
        deployment_save = save_dir.resolve()
        if deployment_save.parent != self.save_root.resolve():
            raise RuntimeError("設定 SAVE 路徑離開本次 SAVE 根目錄")
        if not re.fullmatch(
            r"inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?", save_name
        ):
            raise RuntimeError("選擇前診斷拒絕無效 SAVE 名稱")

        # 設定 SAVE 與資料備份分開保存，不可用設定目錄尋找 manifest。
        backup_dir = bind_source / save_name
        if backup_dir.resolve() != backup_dir:
            raise RuntimeError("備份路徑離開本次 /backups bind 或為連結")
        manifest_path = backup_dir / "manifest.json"
        projection = r"""
import json
import os
import stat
import sys

path = sys.argv[1]
item = {"path": path}
try:
    info = os.lstat(path)
    item.update({
        "uid": info.st_uid,
        "gid": info.st_gid,
        "mode": format(stat.S_IMODE(info.st_mode), "04o"),
        "is_regular_file": stat.S_ISREG(info.st_mode),
        "is_symlink": stat.S_ISLNK(info.st_mode),
        "readable": os.access(path, os.R_OK),
        "parent_traversable": os.access(os.path.dirname(path), os.X_OK),
    })
    if item["is_regular_file"] and not item["is_symlink"]:
        with open(path, encoding="utf-8") as stream:
            manifest = json.load(stream)
        if not isinstance(manifest, dict):
            item["manifest_type"] = type(manifest).__name__
            item["read_error_type"] = "ManifestNotObject"
        else:
            item["name"] = manifest.get("name")
            item["created_at"] = manifest.get("created_at")
            app = manifest.get("app")
            image = manifest.get("image")
            item["version"] = (
                app.get("version") if isinstance(app, dict) else None
            )
            item["image_name"] = (
                image.get("name") if isinstance(image, dict) else None
            )
            item["image_digest"] = (
                image.get("digest") if isinstance(image, dict) else None
            )
except (OSError, UnicodeError, ValueError) as error:
    item["read_error_type"] = type(error).__name__
print(json.dumps(item, sort_keys=True))
"""
        container_result = self.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--user",
                "0:0",
                "--mount",
                f"type=bind,src={expected_root},dst=/backups,readonly",
                "--entrypoint",
                "python",
                candidate_ref,
                "-c",
                projection,
                f"/backups/{save_name}/manifest.json",
            ],
            timeout=30,
        )
        manifest = json.loads(container_result.stdout)
        safe_metadata = {
            "save_root": str(bind_source),
            "save_directory": str(backup_dir),
            "deployment_save_directory": str(deployment_save),
            "save_name": save_name,
            "backups_bind_source": str(bind_source),
            "save_parent_matches_bind": backup_dir.parent == bind_source,
            "caller": {
                "uid": os.getuid(),
                "gid": os.getgid(),
                "groups": os.getgroups(),
            },
            "host_paths": {
                "backups_root": self.path_access_metadata(bind_source),
                "save_directory": self.path_access_metadata(backup_dir),
                "deployment_save_directory": self.path_access_metadata(
                    deployment_save
                ),
                "manifest": self.path_access_metadata(manifest_path),
            },
            "readonly_container_manifest": manifest,
        }
        metadata_path = self.output / "selector-save-metadata.json"
        metadata_path.write_text(
            json.dumps(safe_metadata, ensure_ascii=False, indent=2) + "\n"
        )
        metadata_path.chmod(0o600)

    def remember_deployment_save(self) -> tuple[Path, str]:
        """核對預設 SAVE 的擁有權，只登記本輪公開命令產生的快照。"""
        save_dir = Path(self.save_pointer.read_text().strip()).resolve()
        if save_dir.parent != self.save_root.resolve():
            raise RuntimeError("SAVE 指標離開預設根目錄")
        for path in (self.save_root, save_dir):
            info = path.lstat()
            if (
                not stat.S_ISDIR(info.st_mode)
                or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) != 0o700
            ):
                raise RuntimeError("預設 SAVE 非目前非 root 操作者的私有目錄")
        self.saved_deployments.append(save_dir)
        state = self.deploy_dir / ".inspectflow-upgrade-recovery.env"
        overrides = [
            line.partition("=")[2]
            for line in state.read_text().splitlines()
            if line.startswith("RECOVERY_OVERRIDE=")
        ]
        if len(overrides) != 1:
            raise RuntimeError("復原狀態缺少唯一 override")
        recovery = Path(overrides[0]).parent
        if recovery.parent != self.save_root or not recovery.name.startswith(
            ".inspectflow-recovery."
        ):
            raise RuntimeError("復原狀態離開預設 SAVE 根目錄")
        self.saved_recovery_dirs.append(recovery)
        self.summary.append("預設 SAVE 路徑、操作者 UID 與 0700 權限 PASS")
        return save_dir, (save_dir / "upgrade-backup-name").read_text().strip()

    def clean_deployment_saves(self) -> None:
        """只清本輪登記的 SAVE 與指標，不接管既有主機備份。"""
        owned_values = {str(path) for path in self.saved_deployments}
        if not owned_values:
            return
        pointers = [self.save_pointer]
        pointers.extend(
            self.save_pointer.parent.glob(
                self.save_pointer.name + ".previous.*"
            )
        )
        for pointer in pointers:
            if (
                pointer.is_file()
                and not pointer.is_symlink()
                and pointer.read_text().strip() in owned_values
            ):
                pointer.unlink()
        for path in self.saved_deployments + self.saved_recovery_dirs:
            if not path.exists():
                continue
            if (
                path.parent != self.save_root
                or path.is_symlink()
                or path.lstat().st_uid != os.getuid()
            ):
                raise RuntimeError("拒絕清理非本輪 SAVE 子目錄")
            shutil.rmtree(path)
        if self.save_root_created:
            info = self.save_root.lstat()
            if (
                not stat.S_ISDIR(info.st_mode)
                or info.st_uid != os.getuid()
                or any(self.save_root.iterdir())
            ):
                raise RuntimeError(
                    "拒絕移除非本輪私有或仍有內容的 SAVE 根目錄"
                )
            if os.access(self.save_root.parent, os.W_OK | os.X_OK):
                self.save_root.rmdir()
            else:
                # 子目錄由維護者擁有，移除仍需要 root 父目錄的寫入權。
                self.run(["sudo", "-n", "rmdir", str(self.save_root)])
            if self.save_root.exists():
                raise RuntimeError("本輪建立的 SAVE 根目錄未移除")

    def check_repeat_rollback(self) -> None:
        """實際回退兩次，另重現舊工具遺留的維護者 600 設定檔。"""
        expected = (0, 0, 0o644)
        link_inode = self.proxy_link_path.lstat().st_ino
        link_value = os.readlink(self.proxy_link_path)
        evidence = []
        for attempt in range(3):
            if attempt == 2:
                self.run(
                    [
                        "sudo",
                        "-n",
                        "chown",
                        f"{os.geteuid()}:{os.getegid()}",
                        str(self.proxy_config_path),
                    ]
                )
                self.proxy_config_path.chmod(0o600)
                expected = (os.geteuid(), os.getegid(), 0o600)
            if attempt != 1:
                # 首次與舊工具案例必須真的換檔，不能靠相同內容跳過。
                self.run(
                    [
                        "sudo",
                        "-n",
                        "python3",
                        "-c",
                        "import sys; "
                        "open(sys.argv[1], 'a').write('\\n# changed\\n')",
                        str(self.proxy_config_path),
                    ]
                )
            before = self.proxy_config_path.stat()
            if (
                before.st_uid,
                before.st_gid,
                stat.S_IMODE(before.st_mode),
            ) != expected:
                raise RuntimeError("代理設定的回退前權限不符合測試前提")
            if attempt == 0:
                interrupted = self.deploy_script(
                    "upgrade-site.sh",
                    "rollback",
                    "--project-dir",
                    str(self.deploy_dir),
                    fault="rollback-start",
                    check=False,
                    timeout=240,
                )
                if (
                    interrupted.returncode == 0
                    or "injected rollback start" not in interrupted.stderr
                    or "rollback" not in interrupted.stderr
                    or "--resume" in interrupted.stderr
                ):
                    raise RuntimeError("回退中斷未保留正確重跑指令")
            self.deploy_script(
                "upgrade-site.sh",
                "rollback",
                "--project-dir",
                str(self.deploy_dir),
                timeout=240,
            )
            after = self.proxy_config_path.stat()
            if (
                after.st_uid,
                after.st_gid,
                stat.S_IMODE(after.st_mode),
            ) != expected:
                raise RuntimeError(
                    "重複 rollback 改變代理設定 owner/group/mode"
                )
            if attempt == 1 and (before.st_ino, before.st_mtime_ns) != (
                after.st_ino,
                after.st_mtime_ns,
            ):
                raise RuntimeError("rollback 重寫了內容相同的代理設定")
            env_info = (self.deploy_dir / ".env").stat()
            if (
                env_info.st_uid,
                env_info.st_gid,
                stat.S_IMODE(env_info.st_mode),
            ) != (0, os.getegid(), 0o640) or not os.access(
                self.deploy_dir / ".env", os.R_OK
            ):
                raise RuntimeError("rollback 改變 .env 維護群組的讀取權限")
            if (
                not self.proxy_link_path.is_symlink()
                or self.proxy_link_path.lstat().st_ino != link_inode
                or os.readlink(self.proxy_link_path) != link_value
                or self.proxy_link_path.resolve() != self.proxy_config_path
            ):
                raise RuntimeError("rollback 改變 sites-enabled 捷徑")
            evidence.append(
                {
                    "physical": self.path_access_metadata(
                        self.proxy_config_path
                    ),
                    "link": self.path_access_metadata(self.proxy_link_path),
                    "link_value": link_value,
                    "env": self.path_access_metadata(self.deploy_dir / ".env"),
                }
            )
        (self.output / "repeat-rollback-metadata.json").write_text(
            json.dumps(evidence, indent=2) + "\n"
        )
        self.summary.append(
            "中斷重跑、root 644 連續回退兩次、捷徑保留、舊維護者 600 重跑 PASS"
        )

    def failure_path(self, kind: str) -> str:
        """只在測試 child 的 PATH 注入失敗，不修改產品或 Docker 設定。"""
        if kind not in {"baseline", "migration", "verify", "rollback-start"}:
            raise ValueError("未知的部署故障注入")
        docker = shutil.which("docker")
        if docker is None:
            raise RuntimeError("故障注入找不到真正 Docker")
        directory = self.temp / ("fault-" + kind)
        directory.mkdir(mode=0o700, exist_ok=True)
        wrapper = directory / "docker"
        wrapper.write_text(
            "#!/usr/bin/env python3\n"
            "import os, sys\n"
            "args = sys.argv[1:]\n"
            f"kind = {kind!r}\n"
            "if kind == 'baseline' and 'app.cli.integrity_report' in args:\n"
            "    print('{interrupted baseline')\n"
            "    raise SystemExit(73)\n"
            "if kind == 'migration' and 'run' in args "
            "and args[-1] == 'migrate':\n"
            "    print('injected migration exit', file=sys.stderr,"
            " flush=True)\n"
            "    args[-1:-1] = ['--entrypoint', '/bin/false']\n"
            "if kind == 'rollback-start' and 'up' in args:\n"
            "    print('injected rollback start', file=sys.stderr)\n"
            "    raise SystemExit(75)\n"
            "if kind == 'verify' and args[-3:] == ['ps', '-q', 'app']:\n"
            "    print('injected verify exit', file=sys.stderr)\n"
            "    raise SystemExit(74)\n"
            f"os.execv({docker!r}, [{docker!r}, *args])\n"
        )
        wrapper.chmod(0o700)
        return str(directory) + os.pathsep + os.environ.get("PATH", "")

    def start_registry_fixture(self) -> None:
        """以固定 digest 啟動只供本次 candidate push 使用的 registry。"""
        self.start_aux_container(
            self.registry_container,
            [
                "--name",
                self.registry_container,
                "--publish",
                f"127.0.0.1:{self.registry_port}:5000",
                "--label",
                f"inspectflow.upgrade-test.owner={self.project}",
                DEPLOY_REGISTRY_IMAGE,
            ],
        )
        registry_url = f"http://127.0.0.1:{self.registry_port}/v2/"
        deadline = min(self.deadline, time.monotonic() + 30)
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(
                    registry_url, timeout=1
                ) as response:
                    if response.status == 200:
                        return
            except (OSError, urllib.error.URLError):
                time.sleep(0.05)
        raise RuntimeError("固定 digest registry 未在期限內回應 /v2/")

    def publish_candidate(self) -> str:
        """從本次 build 推入隔離 registry，回傳真實 manifest digest。"""
        repository = (
            f"127.0.0.1:{self.registry_port}/{self.project}/inspect-flow"
        )
        tagged_ref = f"{repository}:candidate"
        self.run(["docker", "image", "tag", self.new_image, tagged_ref])
        self.images.append(tagged_ref)
        self.run(["docker", "push", tagged_ref], timeout=240)
        raw = self.run(
            [
                "docker",
                "image",
                "inspect",
                tagged_ref,
                "--format",
                "{{json .RepoDigests}}",
            ]
        ).stdout
        digests = json.loads(raw)
        candidate = next(
            (
                ref
                for ref in digests
                if ref.startswith(f"{repository}@sha256:")
            ),
            None,
        )
        if candidate is None:
            raise RuntimeError("本次 candidate push 未產生真實 RepoDigest")
        self.registry_target_ref = candidate
        self.summary.append(f"本次 candidate manifest：{candidate}")
        return candidate

    def interrupt_backup_after_down(self, old: Path) -> None:
        """在真正 app 容器停止事件後對公開 Bash PID 發送 HUP。"""
        app_id = self.compose(old, "ps", "-q", "app").stdout.strip()
        if not app_id:
            raise RuntimeError("HUP 前找不到隔離舊站 app 容器")
        events = subprocess.Popen(
            [
                "docker",
                "events",
                "--filter",
                "type=container",
                "--filter",
                "event=die",
                "--filter",
                f"container={app_id}",
                "--format",
                "{{json .}}",
            ],
            cwd=ROOT,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        args = [
            "bash",
            str(ROOT / "scripts/deploy/backup-before-upgrade.sh"),
            "--project-dir",
            str(self.deploy_dir),
            "--ack-no-session",
        ]
        process = subprocess.Popen(
            args,
            cwd=ROOT,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=self.deploy_environment(),
        )
        recovery_state = self.deploy_dir / ".inspectflow-upgrade-recovery.env"
        sent = False
        remaining = max(1, int(self.deadline - time.monotonic()))
        try:
            if events.stdout is None:
                raise RuntimeError("無法讀取 Docker 停止事件")
            while remaining > 0 and process.poll() is None:
                ready, _, _ = select.select(
                    [events.stdout], [], [], min(1.0, remaining)
                )
                if not ready:
                    remaining = int(self.deadline - time.monotonic())
                    continue
                line = events.stdout.readline()
                if not line:
                    if events.poll() is not None:
                        break
                    continue
                event = json.loads(line)
                observed_id = event.get("Actor", {}).get("ID")
                if observed_id == app_id:
                    if not recovery_state.is_file():
                        raise RuntimeError(
                            "app die event 前未建立備份 recovery state"
                        )
                    process.send_signal(signal.SIGHUP)
                    sent = True
                    break
            stdout, stderr = process.communicate(
                timeout=max(1, int(self.deadline - time.monotonic()))
            )
            with self.log.open("a") as stream:
                stream.write(f"$ {' '.join(args)} [HUP on app die]\n")
                stream.write(f"observed app die={app_id}; sent HUP={sent}\n")
                stream.write(self.redact(stdout + stderr))
                stream.write(f"\nexit={process.returncode}\n")
            if not sent or process.returncode != 129:
                raise RuntimeError(
                    "backup HUP 未在 app die 事件後送達或未以 exit 129 結束"
                )
            if recovery_state.exists():
                raise RuntimeError("backup HUP 復原後仍保留 recovery state")
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)
            if events.poll() is None:
                events.terminate()
                events.wait(timeout=10)
        self.verify_running_image(old)

    def deploy_script(
        self,
        script: str,
        *arguments: str,
        input_text: str | None = None,
        check: bool = True,
        timeout: int = 180,
        fault: str | None = None,
        extra_env: dict[str, str] | None = None,
    ) -> subprocess.CompletedProcess:
        """以公開 Bash 入口執行部署腳本並記錄脫敏結果。"""
        remaining = max(1, int(self.deadline - time.monotonic()))
        if remaining <= 1:
            raise TimeoutError("升級測試超過 720 秒")
        args = ["bash", str(ROOT / "scripts/deploy" / script), *arguments]
        environment = self.deploy_environment()
        environment.update(extra_env or {})
        if fault is not None:
            environment["PATH"] = self.failure_path(fault)
        result = subprocess.run(
            args,
            cwd=ROOT,
            input=input_text,
            text=True,
            capture_output=True,
            env=environment,
            timeout=min(timeout, remaining),
            check=False,
        )
        with self.log.open("a") as stream:
            stream.write(f"$ {' '.join(args)}\n")
            stream.write(self.redact(result.stdout + result.stderr))
            stream.write(f"\nexit={result.returncode}\n")
        if check and result.returncode:
            raise RuntimeError(
                f"{script} 執行失敗（exit={result.returncode}）；"
                "詳見 commands.log"
            )
        return result

    def readonly(self, *command: str, check: bool = True) -> str:
        """新映像以唯讀方式檢查停機中的資料與檔案 volume。"""
        return self.run(
            [
                "docker",
                "run",
                "--rm",
                "--label",
                f"com.docker.compose.project={self.project}",
                "--read-only",
                "--network",
                "none",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--tmpfs",
                "/tmp",
                "-v",
                f"{self.project}-inspectflow-data:/data:ro",
                "-v",
                f"{self.project}-inspectflow-uploads:/uploads:ro",
                "-e",
                (
                    "INSPECTFLOW_DATABASE_URL="
                    "sqlite:////tmp/upgrade-data/inspectflow.db"
                ),
                self.new_image,
                "python",
                "-c",
                (
                    "import os, shutil, sys; "
                    "shutil.copytree('/data', '/tmp/upgrade-data'); "
                    "os.execvp(sys.argv[1], sys.argv[1:])"
                ),
                *command,
            ],
            check=check,
        ).stdout

    def report(self, name: str, head: str) -> dict:
        """兩次皆用新映像的 integrity_report，保留原始 JSON artifact。"""
        raw = self.readonly(
            "python",
            "-m",
            "app.cli.integrity_report",
            "--uploads",
            "/uploads",
            "--expect-revision",
            head,
            "--json",
            "--json-out",
            "/tmp/report.json",
            check=False,
        )
        (self.output / f"{name}.json").write_text(raw)
        report = json.loads(raw)
        errors = integrity_errors(report)
        if errors:
            raise RuntimeError(f"{name}.json：" + "；".join(errors))
        return report

    def start(self, config: Path) -> None:
        """等待 migration、initialize 成功與 API healthy 才繼續。"""
        self.compose(
            config, "up", "-d", "--wait", "--wait-timeout", "120", private=True
        )
        for service in ("migrate", "initialize"):
            container = self.compose(
                config, "ps", "-a", "-q", service
            ).stdout.strip()
            code = self.run(
                [
                    "docker",
                    "inspect",
                    "--format",
                    "{{.State.ExitCode}}",
                    container,
                ]
            ).stdout.strip()
            if code != "0":
                raise RuntimeError(f"{service} exit={code}")
        self.verify_running_image(config)

    def wait_host_ready(self, base_url: str) -> None:
        """另等宿主機 published port 的 health endpoint 可連。"""
        health_url = f"{base_url.rstrip('/')}/health"
        deadline = min(
            self.deadline,
            time.monotonic() + self.HOST_READY_TIMEOUT,
        )
        last_error = "尚未連線"
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RuntimeError(
                    f"宿主機 health endpoint 未就緒：{health_url}"
                    f"（{last_error}）"
                )
            try:
                with urllib.request.urlopen(
                    health_url,
                    timeout=min(2.0, remaining),
                ) as response:
                    if response.status == 200:
                        self.summary.append(
                            f"宿主機 health endpoint 已回應 HTTP 200："
                            f"{health_url}"
                        )
                        return
                    last_error = f"HTTP {response.status}"
            except (OSError, TimeoutError) as error:
                last_error = type(error).__name__
            remaining = deadline - time.monotonic()
            if remaining > 0:
                time.sleep(min(self.HOST_READY_POLL_INTERVAL, remaining))

    def verify_running_image(self, config: Path) -> None:
        """確認 Compose 實際執行指定 image 與建置 revision。"""
        expected_ref = self.expected_images[config]
        expected_revision = self.expected_revisions[config]
        container = self.compose(config, "ps", "-q", "app").stdout.strip()
        if not container:
            raise RuntimeError("app 容器不存在，無法核對 image 身分")
        image = self.run(
            ["docker", "image", "inspect", expected_ref, "--format", "{{.Id}}"]
        ).stdout.strip()
        details = self.run(
            [
                "docker",
                "inspect",
                "--format",
                "{{.Image}}|{{.Config.Image}}",
                container,
            ]
        ).stdout.strip()
        parts = details.split("|", 1)
        if len(parts) != 2 or parts[0] != image or parts[1] != expected_ref:
            raise RuntimeError("執行中的 app image 與指定 image 不符")
        identity = {
            "container_image_id": parts[0],
            "image_ref": parts[1],
            "repo_digests": self.run(
                [
                    "docker",
                    "image",
                    "inspect",
                    expected_ref,
                    "--format",
                    "{{json .RepoDigests}}",
                ]
            ).stdout.strip(),
            "expected_source_commit": expected_revision,
        }
        path = self.output / f"{config.stem}-runtime-image.json"
        path.write_text(json.dumps(identity, indent=2) + "\n")

    def verify_copy_image(self, config: Path, target_ref: str) -> None:
        """暫時核對複本 image，避免污染後續部署設定期待值。"""
        previous_ref = self.expected_images[config]
        try:
            self.expected_images[config] = target_ref
            self.verify_running_image(config)
        finally:
            self.expected_images[config] = previous_ref

    def execute(self) -> None:
        """依序執行 seed、拒絕升級、舊版重啟與同意升級。"""
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            try:
                probe.bind(("127.0.0.1", self.host_port))
            except OSError as error:
                raise RuntimeError("指定的 loopback 主機埠已被占用") from error
        if os.geteuid() == 0 or self.save_pointer.exists():
            raise RuntimeError("需非 root 操作者與未被占用的預設 SAVE 指標")
        self.save_root_created = not self.save_root.exists()
        self.run(["docker", "info", "--format", "{{.ServerVersion}}"])
        # 先以成功的 Docker 查詢確認空輸出有效；既有資源一律不接管。
        for kind in ("container", "volume", "network"):
            found = self.run(
                [
                    "docker",
                    kind,
                    "ls",
                    "-q",
                    "--filter",
                    f"label=com.docker.compose.project={self.project}",
                ]
            ).stdout.strip()
            if found:
                raise RuntimeError(f"{self.project} 已有 {kind}，拒絕接管")
        tags = self.run(["git", "tag", "--merged", "HEAD"]).stdout.splitlines()
        nearest = self.run(
            [
                "git",
                "describe",
                "--tags",
                "--abbrev=0",
                "--match",
                "v[0-9]*.[0-9]*.[0-9]*",
            ]
        ).stdout.strip()
        version = (ROOT / "VERSION").read_text().strip()
        at_release = (
            f"v{version}"
            in self.run(
                ["git", "tag", "--points-at", "HEAD"]
            ).stdout.splitlines()
        )
        tag = previous_tag(tags, version, nearest, at_release)
        self.summary.append(f"來源 seed／compose／image：{tag}")
        self.stage = f"拉取 {tag} 並建置本次映像"
        old_revision = self.run(
            ["git", "rev-parse", f"{tag}^{{commit}}"]
        ).stdout.strip()
        new_revision = self.run(["git", "rev-parse", "HEAD"]).stdout.strip()
        if not old_revision or not new_revision:
            raise RuntimeError("無法取得舊版或候選版來源 commit")
        ref = f"{IMAGE}:{tag[1:]}"
        self.run(["docker", "pull", ref], timeout=300)
        digest = json.loads(
            self.run(
                [
                    "docker",
                    "image",
                    "inspect",
                    ref,
                    "--format",
                    "{{json .RepoDigests}}",
                ]
            ).stdout
        )[0]
        self.summary.append(f"來源 digest：{digest}")
        self.run(
            ["git", "worktree", "add", "--detach", str(self.old_tree), tag]
        )
        (self.temp / "config").mkdir()
        self.run(
            [
                "docker",
                "build",
                "--target",
                "production",
                "--build-arg",
                f"INSPECTFLOW_COMMIT={new_revision}",
                "--label",
                f"org.opencontainers.image.revision={new_revision}",
                "-t",
                self.new_image,
                ".",
            ],
            timeout=600,
        )
        self.images.append(self.new_image)
        old = self.config(self.old_tree, digest, "old")
        new = self.config(ROOT, self.new_image, "new")
        self.prepare_deploy_fixture(old)
        self.expected_revisions[old] = old_revision[:7]
        self.expected_revisions[new] = new_revision
        self.owned = True
        self.stage = "建立隔離候選 registry digest"
        self.start_registry_fixture()
        target_ref = self.publish_candidate()
        self.stage = "啟動舊版服務"
        self.start(old)
        self.stage = "啟動舊版 proxy"
        self.start_proxy_fixture()
        self.stage = "讀取舊版初始化狀態"
        logs = self.compose(
            old, "logs", "--no-color", "initialize", private=True
        ).stdout
        code = re.search(r"First-login code:\s*(\S+)", logs)
        if code is None:
            raise RuntimeError("initialize 沒有首次登入碼")
        # 碼只傳到子行程，不記錄到命令或 artifact。
        self.secrets.append(code[1])
        seed = str(self.old_tree / "demo/scripts/seed.py")
        seed_base = f"http://127.0.0.1:{self.host_port}"
        self.stage = "執行舊版 seed（含示範照片）"
        self.wait_host_ready(seed_base)
        self.run(
            [
                sys.executable,
                seed,
                "--base",
                seed_base,
                # 碼是亂數，可能以「-」開頭；分開傳會被當成選項。
                f"--code={code[1]}",
                "--out",
                str(self.temp / "seed-result.json"),
            ],
            timeout=180,
            private=True,
        )
        self.run(
            [
                sys.executable,
                str(ROOT / "scripts/ci/upgrade_seed.py"),
                str(self.old_tree / "demo/scripts"),
                str(self.temp / "seed-result.json"),
            ],
            private=True,
        )
        # 公司角色尚無建立 API，沿用已驗證的歷史夾具 Seeder；
        # 其餘七張報告表均由舊版 API 產生，不造不存在的外鍵。
        fixture = ROOT / "backend/tests/fixtures/upgrade/seeder.py"
        self.compose(
            old,
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "-v",
            f"{fixture}:/tmp/seeder.py:ro",
            "migrate",
            "python",
            "-c",
            "import runpy; from sqlalchemy import create_engine, text; "
            "e=create_engine('sqlite:////data/inspectflow.db'); "
            "c=e.connect(); s=runpy.run_path('/tmp/seeder.py')['Seeder'](c); "
            "r=c.execute(text('SELECT id, created_by FROM reports "
            "LIMIT 1')).one(); "
            "u=c.execute(text('SELECT company_id FROM users "
            "WHERE id=:id'), {'id':r.created_by}).scalar_one(); "
            "s.admin=r.created_by; "
            "s.add('report_company_role_mappings', report_id=r.id, "
            "role_key='contractor', company_id=u, "
            "field_overrides_json={'phone':'02-0000-0000'}, "
            "source_revision='1'); c.commit()",
        )
        old_head = self.compose(
            old,
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "migrate",
            "alembic",
            "heads",
        ).stdout.split()[0]
        new_head = self.readonly("alembic", "heads").split()[0]
        self.stage = "真實備份 CLI 中斷復原"
        self.interrupt_backup_after_down(old)
        self.verify_version(tag[1:], old_revision[:7])
        self.stage = "真實備份 CLI 與保存部署檔"
        self.deploy_script(
            "backup-before-upgrade.sh",
            "--project-dir",
            str(self.deploy_dir),
            "--ack-no-session",
            timeout=240,
        )
        save_dir, save_name = self.remember_deployment_save()
        verify_saved_deploy_scripts(save_dir, ROOT / "scripts/deploy")
        if self.compose(old, "ps", "-q", "app").stdout.strip():
            raise RuntimeError("成功備份後舊 app 仍在執行")
        verify_save = subprocess.run(
            ["sha256sum", "-c", "SHA256SUMS"],
            cwd=save_dir,
            text=True,
            capture_output=True,
            timeout=30,
            check=False,
        )
        if verify_save.returncode:
            raise RuntimeError("SAVE 部署檔 checksum 驗證失敗")
        with self.log.open("a") as stream:
            stream.write("$ sha256sum -c SHA256SUMS [SAVE]\n")
            stream.write(self.redact(verify_save.stdout + verify_save.stderr))
            stream.write(f"\nexit={verify_save.returncode}\n")
        self.summary.append("公開 backup CLI：SAVE 五支部署腳本 checksum PASS")
        self.summary.append(
            "固定 digest Nginx fixture 已執行 nginx -t；未驗正式 TLS 路由"
        )
        before = self.report("before", old_head)
        if not before.get("references", {}).get("checked"):
            raise RuntimeError("seed 沒有可檢查的照片引用")
        baseline = json.loads(self.readonly("python", "-c", PROBE))
        self.summary.append(
            f"AC09 基準：P={len(baseline['projects'])}、"
            f"K={baseline['collisions']}，"
            f"檔案引用={before['references']['checked']}"
        )
        require_baseline(before, baseline)
        # 直接破壞公開部署檔，不替腳本修復；resume 須獨立使用 SAVE。
        deployed_compose = self.deploy_dir / "compose.yaml"
        original_compose = deployed_compose.read_bytes()
        deployed_env = self.deploy_dir / ".env"
        original_env = deployed_env.read_bytes()
        for kind in ("invalid-compose", "changed-data-mount"):
            self.stage = f"SAVE 完成後 {kind} 的真實 resume"
            if kind == "invalid-compose":
                deployed_compose.write_text("services: [broken\n")
                # 故障注入也必須保留 root:維護群組 640 的測試前提。
                self.run(
                    [
                        "sudo",
                        "-n",
                        sys.executable,
                        "-I",
                        "-c",
                        "import pathlib, sys; "
                        "pathlib.Path(sys.argv[1]).write_bytes("
                        "b'COMPOSE_FILE=missing.yaml\\n')",
                        str(deployed_env),
                    ]
                )
            else:
                changed = json.loads(
                    self.compose(old, "config", "--format", "json").stdout
                )
                for service in ("app", "migrate", "initialize"):
                    for mount in changed["services"][service]["volumes"]:
                        if mount["target"] == "/data":
                            mount.update(
                                type="bind",
                                source=str(self.temp / "wrong-data"),
                            )
                deployed_compose.write_text(json.dumps(changed))
            damaged = self.run(
                [
                    "docker",
                    "compose",
                    "--project-directory",
                    str(self.deploy_dir),
                    "--env-file",
                    str(deployed_env),
                    "config",
                    "--format",
                    "json",
                ],
                env=self.deploy_environment(),
                cwd=self.deploy_dir,
                check=False,
                private=True,
            )
            if kind == "invalid-compose":
                if damaged.returncode == 0:
                    raise RuntimeError("Compose 損壞注入沒有生效")
            else:
                if damaged.returncode:
                    raise RuntimeError("掛載注入必須仍是有效 Compose")
                actual = json.loads(damaged.stdout)
                mounts = actual["services"]["app"]["volumes"]
                if not any(
                    item["target"] == "/data"
                    and item["source"] == str(self.temp / "wrong-data")
                    for item in mounts
                ):
                    raise RuntimeError("資料掛載注入沒有生效")
            self.deploy_script(
                "backup-before-upgrade.sh",
                "--resume",
                "--project-dir",
                str(self.deploy_dir),
            )
            self.verify_running_image(old)
            self.verify_version(tag[1:], old_revision[:7])
            resumed = self.report(f"resume-{kind}", old_head)
            for label, expected, actual in (
                ("revisions", before["alembic"], resumed["alembic"]),
                ("tables", before["tables"], resumed["tables"]),
                ("photos", before["photos"], resumed["photos"]),
                ("uploads", before["uploads"], resumed["uploads"]),
            ):
                if expected != actual:
                    raise RuntimeError(f"{kind} resume 改變 {label}")
            if baseline != json.loads(self.readonly("python", "-c", PROBE)):
                raise RuntimeError(f"{kind} resume 改變舊站資料")
            if (
                deployed_compose.read_bytes() != original_compose
                or deployed_env.read_bytes() != original_env
            ):
                raise RuntimeError("resume 未恢復原部署檔")
            self.summary.append(f"{kind} --resume 原站與資料一致 PASS")
            self.deploy_script(
                "backup-before-upgrade.sh",
                "--project-dir",
                str(self.deploy_dir),
                "--ack-no-session",
                timeout=240,
            )
            save_dir, save_name = self.remember_deployment_save()
            verify_saved_deploy_scripts(save_dir, ROOT / "scripts/deploy")
        self.stage = "baseline 失敗必須保留原檔且能 resume"
        failed_baseline = self.deploy_script(
            "upgrade-site.sh",
            "baseline",
            "--project-dir",
            str(self.deploy_dir),
            fault="baseline",
            check=False,
        )
        if (
            failed_baseline.returncode == 0
            or "--resume" not in failed_baseline.stderr
            or (self.deploy_dir / "baseline.json").exists()
        ):
            raise RuntimeError("baseline 注入未失敗、留空檔或缺少恢復指令")
        self.deploy_script(
            "backup-before-upgrade.sh",
            "--resume",
            "--project-dir",
            str(self.deploy_dir),
        )
        self.verify_running_image(old)
        self.deploy_script(
            "backup-before-upgrade.sh",
            "--project-dir",
            str(self.deploy_dir),
            "--ack-no-session",
            timeout=240,
        )
        save_dir, save_name = self.remember_deployment_save()
        verify_saved_deploy_scripts(save_dir, ROOT / "scripts/deploy")
        self.summary.append("baseline 注入失敗後 --resume 恢復原站 PASS")
        # 手冊 §5.1 要先用公開命令保存基準，再選複本與驗明示同意。
        self.stage = "公開 CLI 保存停機基準"
        self.deploy_script(
            "upgrade-site.sh",
            "baseline",
            "--project-dir",
            str(self.deploy_dir),
            timeout=120,
        )
        self.stage = "真實選擇複本還原並驗證回切"
        old_image_ref = self.expected_images[old]
        if target_ref == old_image_ref:
            raise RuntimeError("candidate digest 與舊 digest 相同")
        self.capture_selector_save_metadata(
            old, save_dir, save_name, target_ref
        )
        self.deploy_script(
            "select-restore.sh",
            "--new",
            "--upgrade-copy",
            target_ref,
            "--project-dir",
            str(self.deploy_dir),
            input_text=f"{save_name}\n{save_name}\n",
            timeout=180,
        )
        self.verify_deployment_images(old_image_ref)
        self.stage = "未明示 domain reset 同意時必須停止"
        override = self.deploy_dir / "compose.upgrade-image.yaml"
        override_before = override.read_bytes()
        rejected = self.deploy_script(
            "upgrade-site.sh",
            "prepare-copy",
            target_ref,
            "--project-dir",
            str(self.deploy_dir),
            check=False,
            timeout=180,
        )
        message = self.redact(rejected.stdout + rejected.stderr)
        if (
            rejected.returncode != 2
            or "明確允許 domain reset" not in message
            or not override.is_file()
            or override.read_bytes() != override_before
            or (self.deploy_dir / "migrated.json").exists()
        ):
            raise RuntimeError(
                "prepare-copy 未拒絕缺少的明示同意，或已開始修改 target"
            )
        self.summary.append(
            "prepare-copy 缺少明示同意時 exit 2，既有 override bytes 未變"
        )
        self.stage = "migration 失敗必須拒絕 resume 並能 rollback"
        failed_migration = self.deploy_script(
            "upgrade-site.sh",
            "prepare-copy",
            target_ref,
            "--allow-domain-reset",
            "--project-dir",
            str(self.deploy_dir),
            fault="migration",
            check=False,
            timeout=240,
        )
        if (
            failed_migration.returncode == 0
            or "injected migration exit" not in failed_migration.stderr
            or "rollback" not in failed_migration.stderr
        ):
            raise RuntimeError("migration 注入失敗未觸發 ERR 或 rollback 指令")
        refused_resume = self.deploy_script(
            "backup-before-upgrade.sh",
            "--resume",
            "--project-dir",
            str(self.deploy_dir),
            check=False,
        )
        if refused_resume.returncode != 2 or "rollback" not in (
            refused_resume.stdout + refused_resume.stderr
        ):
            raise RuntimeError("migration 開始後仍容許 --resume")
        (self.deploy_dir / "compose.yaml").write_text("services: [broken\n")
        self.deploy_script(
            "return-to-old-site.sh",
            "--project-dir",
            str(self.deploy_dir),
            timeout=240,
        )
        self.verify_running_image(old)
        self.summary.append("migration 注入失敗後 rollback 比對 baseline PASS")
        self.deploy_script(
            "backup-before-upgrade.sh",
            "--project-dir",
            str(self.deploy_dir),
            "--ack-no-session",
            timeout=240,
        )
        save_dir, save_name = self.remember_deployment_save()
        verify_saved_deploy_scripts(save_dir, ROOT / "scripts/deploy")
        self.deploy_script(
            "upgrade-site.sh",
            "baseline",
            "--project-dir",
            str(self.deploy_dir),
        )
        self.deploy_script(
            "select-restore.sh",
            "--new",
            "--upgrade-copy",
            target_ref,
            "--project-dir",
            str(self.deploy_dir),
            input_text=f"{save_name}\n{save_name}\n",
            timeout=180,
        )
        self.deploy_script(
            "upgrade-site.sh",
            "prepare-copy",
            target_ref,
            "--allow-domain-reset",
            "--project-dir",
            str(self.deploy_dir),
            timeout=360,
        )
        self.verify_deployment_images(target_ref)
        self.verify_copy_image(new, target_ref)
        failed_verify = self.deploy_script(
            "upgrade-site.sh",
            "verify",
            "--project-dir",
            str(self.deploy_dir),
            fault="verify",
            check=False,
        )
        if (
            failed_verify.returncode == 0
            or "injected verify exit" not in failed_verify.stderr
            or "rollback" not in failed_verify.stderr
            or "--resume" in failed_verify.stderr
        ):
            raise RuntimeError("migration 後 verify 失敗未指向 rollback")
        self.summary.append("migration 後 verify 故障注入指向 rollback PASS")
        self.deploy_script(
            "upgrade-site.sh",
            "verify",
            "--project-dir",
            str(self.deploy_dir),
            timeout=120,
        )
        self.check_repeat_rollback()
        self.verify_deployment_images(old_image_ref)
        self.verify_running_image(old)
        self.verify_version(tag[1:], old_revision[:7])
        returned = self.report("cli-return", old_head)
        returned_probe = json.loads(self.readonly("python", "-c", PROBE))
        if (
            before["tables"] != returned["tables"]
            or baseline != returned_probe
        ):
            raise RuntimeError("公開 return CLI 未保留原部署資料與基準")
        self.summary.append(
            "公開 selector／prepare-copy／verify／return wrapper："
            "舊 digest 與原資料回切 PASS"
        )
        self.compose(old, "down", "--timeout", "10")
        allowed = declarations(
            ROOT / "backend/alembic/versions", old_head, new_head
        )
        report_tables = {
            table
            for table in allowed["domain_tables"]
            if table == "reports" or table.startswith("report_")
        }
        if len(report_tables) != 8:
            raise RuntimeError("migration 必須宣告八張報告域表")
        for table in report_tables:
            if not before["tables"].get(table):
                raise RuntimeError(f"報告域種子資料為空：{table}")
        (self.output / "declarations.json").write_text(
            json.dumps(allowed, ensure_ascii=False, indent=2)
        )
        if self.fault == "remove-gate":
            self.inject_fault(new, before)
        if needs_gate(allowed, before):
            self.stage = "未同意重置時必須中止"
            rejected = self.compose(
                new,
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "-e",
                "INSPECTFLOW_ALLOW_DOMAIN_RESET=",
                "migrate",
                check=False,
            )
            message = rejected.stdout + rejected.stderr
            if rejected.returncode == 0 or not (
                ("備份" in message or "backup" in message.lower())
                and "部署手冊 5.1" in message
                and "docker compose run" not in message
            ):
                raise RuntimeError("未同意重置時沒有正確中止與顯示備份提示")
            rejected_probe = json.loads(self.readonly("python", "-c", PROBE))
            if baseline != rejected_probe:
                raise RuntimeError("拒絕升級後資料庫內容或結構改變")
            rejected_report = self.report("rejected", old_head)
            if before["tables"] != rejected_report["tables"]:
                raise RuntimeError("拒絕升級後資料筆數改變")
            self.start(old)
            self.verify_version(tag[1:], self.expected_revisions[old])
            self.compose(old, "down", "--timeout", "10")
            self.summary.append(
                "未同意：升級中止、revision／筆數不變、舊版重啟 PASS"
            )
        if self.fault in {"drop-row", "missing-file"}:
            self.inject_fault(new, before)
        self.stage = "在容器內明確同意後升級"
        self.compose(
            new,
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "-e",
            "INSPECTFLOW_ALLOW_DOMAIN_RESET=1",
            "migrate",
        )
        self.start(new)
        self.verify_version(version, self.expected_revisions[new])
        self.compose(new, "down", "--timeout", "10")
        after = self.report("after", new_head)
        upgraded = json.loads(self.readonly("python", "-c", PROBE))
        errors = compare(before, after, allowed, baseline, upgraded)
        self.summary.append(f"Alembic：{old_head} → {new_head}")
        self.summary.extend(
            f"{name}: {count} → {after['tables'].get(name, 'MISSING')}"
            for name, count in sorted(before["tables"].items())
        )
        if errors:
            raise RuntimeError("；".join(errors))
        self.summary.append(
            "同意後：升級、健康、版號、逐表筆數、外鍵與檔案引用 PASS"
        )
        # 使用已保留的舊版真備份，驗證不經 SAVE 的災難還原入口。
        self.stage = "公開 other 還原與 activate-target"
        other_dir = self.temp / "other-deployment"
        other_dir.mkdir()
        (other_dir / "deployment.yaml").write_bytes(new.read_bytes())
        (other_dir / ".env").write_text("COMPOSE_FILE=deployment.yaml\n")
        (other_dir / ".env").chmod(0o600)
        other_env = {"INSPECTFLOW_RESTORE_BACKUPS": str(self.temp / "backups")}
        self.deploy_script(
            "select-restore.sh",
            "--new",
            "--project-dir",
            str(other_dir),
            input_text=f"other\n{save_name}\n{save_name}\n{target_ref}\n",
            extra_env=other_env,
            timeout=180,
        )
        for _ in range(2):
            self.deploy_script(
                "upgrade-site.sh",
                "activate-target",
                "--allow-domain-reset",
                "--project-dir",
                str(other_dir),
                timeout=180,
            )
            self.deploy_script(
                "upgrade-site.sh",
                "verify",
                "--project-dir",
                str(other_dir),
            )
            state = (other_dir / ".inspectflow-restore-state.env").read_text()
            if (
                "RESTORE_PURPOSE=other\n" not in state
                or "RESTORE_ACTIVE=1\n" not in state
                or "SAVE=''\n" not in state
            ):
                raise RuntimeError("other 啟用未保持無 SAVE 的完整 state")
            layout = (other_dir / ".env").read_text()
            for overlay in (
                "compose.restore-layout.yaml",
                "compose.target-image.yaml",
            ):
                if layout.count(overlay) != 1:
                    raise RuntimeError("other 重入產生重複 overlay")
        other_after = json.loads(
            (other_dir / "after-restore.json").read_text()
        )
        other_probe = json.loads(
            self.run(
                [
                    "docker",
                    "compose",
                    "--project-directory",
                    str(other_dir),
                    "--env-file",
                    str(other_dir / ".env"),
                    "exec",
                    "-T",
                    "app",
                    "python",
                    "-c",
                    PROBE,
                    "/data/inspectflow.db",
                ],
                env=self.deploy_environment(),
                cwd=other_dir,
            ).stdout
        )
        errors = compare(before, other_after, allowed, baseline, other_probe)
        if errors:
            raise RuntimeError("other 還原資料核對失敗：" + "；".join(errors))
        (self.output / "other-after.json").write_text(
            json.dumps(other_after, ensure_ascii=False, indent=2) + "\n"
        )
        self.summary.append(
            "other → activate-target → verify／重入／資料核對 PASS"
        )

    def inject_fault(self, config: Path, report: dict) -> None:
        """僅破壞隔離 volume 或候選映像，保持工作樹原始碼不變。"""
        if self.fault is None:
            return
        if self.fault == "missing-file":
            # 從真實引用取檔案鍵，避免刪到原本就沒有引用的檔案。
            script = (
                "from pathlib import Path; from uuid import UUID; "
                "from sqlalchemy import create_engine, text; "
                "e=create_engine('sqlite:////data/inspectflow.db'); "
                "c=e.connect(); "
                "k=c.execute(text('SELECT v.storage_key FROM "
                "evidence_variants v JOIN evidence e ON e.id=v.evidence_id "
                "WHERE e.deleted_at IS NULL AND e.voided_at IS NULL "
                "LIMIT 1')).scalar_one(); "
                "p=Path('/uploads')/str(UUID(str(k))); "
                "assert p.is_file(), str(p); p.unlink()"
            )
            self.compose(
                config,
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "-v",
                f"{self.project}-inspectflow-uploads:/uploads",
                "migrate",
                "python",
                "-c",
                script,
            )
        elif self.fault == "drop-row":
            if not report["tables"].get("template_text_standards"):
                raise RuntimeError("故障注入沒有可刪的保留列")
            self.compose(
                config,
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "migrate",
                "python",
                "-c",
                "from sqlalchemy import create_engine, text; "
                "e=create_engine('sqlite:////data/inspectflow.db'); "
                "c=e.connect(); c.execute(text('DELETE FROM "
                "template_text_standards WHERE id IN (SELECT id FROM "
                "template_text_standards LIMIT 1)')); c.commit()",
            )
        else:
            source = next((ROOT / "backend/alembic/versions").glob("*m1*"))
            original = source.read_text()
            modified = original.replace("    _guard_domain_reset(bind)\n", "")
            if modified == original:
                raise RuntimeError("移除閘門的故障注入未生效")
            (self.temp / "fault.py").write_text(modified)
            dockerfile = self.temp / "Fault.Dockerfile"
            dockerfile.write_text(
                f"FROM {self.new_image}\n"
                "COPY --chown=999:999 fault.py "
                f"/app/alembic/versions/{source.name}\n"
            )
            fault_image = f"{self.project}:fault"
            self.run(
                [
                    "docker",
                    "build",
                    "-f",
                    str(dockerfile),
                    "-t",
                    fault_image,
                    str(self.temp),
                ],
                timeout=60,
            )
            self.images.append(fault_image)
            self.new_image = fault_image
            raw = json.loads(config.read_text())
            for service in raw["services"].values():
                service["image"] = fault_image
            config.write_text(json.dumps(raw))
        self.expected_images[config] = fault_image
        self.summary.append(f"故障注入：{self.fault}（僅隔離資源）")

    def verify_version(
        self, expected: str, expected_commit: str | None = None
    ) -> None:
        """核對執行中 API 的版號與建置 commit。"""
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("升級測試超過 720 秒")
        with urllib.request.urlopen(
            f"http://127.0.0.1:{self.host_port}/api/v1/version",
            timeout=min(10, remaining),
        ) as response:
            payload = json.load(response)
            if payload["version"] != expected:
                raise RuntimeError("API 版號不符")
            commit = payload.get("commit")
            if expected_commit is not None and commit != expected_commit:
                raise RuntimeError("API build commit 與來源 commit 不符")
            self.runtime_index += 1
            path = self.output / f"runtime-api-{self.runtime_index}.json"
            path.write_text(
                json.dumps(
                    {"version": payload["version"], "commit": commit}, indent=2
                )
                + "\n"
            )

    def capture_failure_runtime_state(self) -> int:
        """清理前保存本輪服務狀態與私有容器日誌。"""
        started_at = time.time_ns()
        capture_id = str(started_at)
        self.private_output.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.chmod(self.private_output, 0o700)
        capture_dir = self.private_output / f"runtime-failure-{capture_id}"
        capture_dir.mkdir(mode=0o700)
        os.chmod(capture_dir, 0o700)

        def save_private(name: str, content: bytes) -> None:
            path = capture_dir / name
            with path.open("xb") as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(content)

        def run_capture(args: list[str]):
            try:
                return subprocess.run(
                    args, capture_output=True, timeout=10, check=False
                ), None
            except (OSError, subprocess.SubprocessError) as error:
                return None, type(error).__name__

        errors = 0
        snapshots = []
        listed, list_error = run_capture(
            [
                "docker",
                "ps",
                "-aq",
                "--no-trunc",
                "--filter",
                f"label=com.docker.compose.project={self.project}",
            ]
        )
        if listed is None:
            errors += 1
            save_private("containers.stdout.raw", b"")
            save_private("containers.stderr.raw", b"")
            container_ids = []
            invalid_ids = 0
        else:
            save_private("containers.stdout.raw", listed.stdout)
            save_private("containers.stderr.raw", listed.stderr)
            if listed.returncode:
                errors += 1
            container_ids = []
            invalid_ids = 0
            for line in listed.stdout.splitlines():
                value = line.strip()
                if not value:
                    continue
                if re.fullmatch(rb"[0-9a-f]{64}", value):
                    container_ids.append(value.decode("ascii"))
                else:
                    invalid_ids += 1
            errors += invalid_ids
        inspect_format = (
            '{{index .Config.Labels "com.docker.compose.service"}}\t'
            "{{.Id}}\t{{.Image}}\t{{.Config.Image}}\t"
            "{{.State.Status}}\t{{.State.ExitCode}}\t"
            "{{.State.OOMKilled}}\t{{.RestartCount}}\t"
            '{{with index .State "Health"}}{{.Status}}'
            "{{else}}none{{end}}\t{{.HostConfig.Memory}}\t"
            "{{.HostConfig.MemorySwap}}\t"
            "{{json .NetworkSettings.Ports}}"
        )
        allowed_services = {"app", "migrate", "initialize"}
        for container_id in container_ids:
            short_id = container_id[:12]
            inspected, inspect_error = run_capture(
                ["docker", "inspect", "--format", inspect_format, container_id]
            )
            service = "container"
            if inspected is None:
                errors += 1
                snapshots.append(
                    {
                        "container_id": container_id,
                        "inspect_error_type": inspect_error,
                    }
                )
                save_private(f"{short_id}.inspect.stdout.raw", b"")
                save_private(f"{short_id}.inspect.stderr.raw", b"")
            else:
                save_private(
                    f"{short_id}.inspect.stdout.raw", inspected.stdout
                )
                save_private(
                    f"{short_id}.inspect.stderr.raw", inspected.stderr
                )
                if inspected.returncode:
                    errors += 1
                    snapshots.append(
                        {
                            "container_id": container_id,
                            "inspect_exit": inspected.returncode,
                        }
                    )
                else:
                    try:
                        fields = (
                            inspected.stdout.decode("utf-8")
                            .rstrip("\n")
                            .split("\t", 11)
                        )
                        if len(fields) != 12:
                            raise ValueError("inspect 欄位數不符")
                        (
                            parsed_service,
                            full_id,
                            image_id,
                            config_image,
                            state,
                            exit_code,
                            oom_killed,
                            restarts,
                            health,
                            memory,
                            memory_swap,
                            published_ports,
                        ) = fields
                        snapshot = {
                            "service": parsed_service,
                            "container_id": full_id,
                            "image_id": image_id,
                            "config_image": config_image,
                            "state": state,
                            "exit_code": int(exit_code),
                            "oom_killed": oom_killed == "true",
                            "restart_count": int(restarts),
                            "health": health,
                            "memory_bytes": int(memory),
                            "memory_swap_bytes": int(memory_swap),
                            "published_ports": published_ports,
                        }
                    except (UnicodeError, ValueError):
                        errors += 1
                        snapshots.append(
                            {
                                "container_id": container_id,
                                "inspect_shape_error": True,
                            }
                        )
                    else:
                        if parsed_service in allowed_services:
                            service = parsed_service
                            snapshots.append(snapshot)
            logged, logs_error = run_capture(
                ["docker", "logs", "--timestamps", container_id]
            )
            if logged is None:
                errors += 1
                save_private(f"{service}.{short_id}.stdout.raw", b"")
                save_private(f"{service}.{short_id}.stderr.raw", b"")
                if (
                    snapshots
                    and snapshots[-1].get("container_id") == container_id
                ):
                    snapshots[-1]["logs_error_type"] = logs_error
                continue
            save_private(f"{service}.{short_id}.stdout.raw", logged.stdout)
            save_private(f"{service}.{short_id}.stderr.raw", logged.stderr)
            if logged.returncode:
                errors += 1
            for snapshot in reversed(snapshots):
                if snapshot.get("container_id") == container_id:
                    snapshot["logs_exit"] = logged.returncode
                    break
        manifest = {
            "started_at_ns": started_at,
            "finished_at_ns": time.time_ns(),
            "stage": self.stage,
            "failure_type": (
                self.summary[-1].split(":", 1)[0]
                if self.summary and ":" in self.summary[-1]
                else None
            ),
            "list_exit": listed.returncode if listed is not None else None,
            "list_error_type": list_error,
            "container_count": len(container_ids),
            "invalid_container_id_count": (
                invalid_ids if listed is not None else 0
            ),
            "services": snapshots,
            "capture_errors": errors,
        }
        manifest_path = capture_dir / "manifest.json"
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        )
        manifest_path.chmod(0o600)
        public_manifest = self.output / f"runtime-failure-{capture_id}.json"
        public_manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        )
        public_manifest.chmod(0o600)
        self.summary.append(
            "清理前 runtime 白名單狀態與私有容器日誌已保存："
            f"services={len(snapshots)} capture_errors={errors}"
        )
        return errors

    def finish(self, status: str) -> str:
        """先保存失敗現況與脫敏 log，再回收本輪 compose 資源。"""
        self.deadline = time.monotonic() + 90
        cleanup_errors = []
        if status != "PASS" and self.owned:
            try:
                self.capture_failure_runtime_state()
            except (
                OSError,
                RuntimeError,
                subprocess.SubprocessError,
                UnicodeError,
                ValueError,
                TypeError,
            ) as error:
                self.summary.append(
                    "清理前 runtime snapshot 未完整，仍繼續 cleanup："
                    f"{type(error).__name__}"
                )
        if self.owned:
            for config in reversed(self.configs):
                try:
                    self.compose(
                        config,
                        "down",
                        "--volumes",
                        "--remove-orphans",
                        "--timeout",
                        "10",
                    )
                except (
                    OSError,
                    ValueError,
                    RuntimeError,
                    subprocess.SubprocessError,
                ) as error:
                    cleanup_errors.append(str(error))
        if self.old_tree.exists():
            try:
                self.run(
                    [
                        "git",
                        "worktree",
                        "remove",
                        "--force",
                        str(self.old_tree),
                    ]
                )
            except (
                OSError,
                ValueError,
                RuntimeError,
                subprocess.SubprocessError,
            ) as error:
                cleanup_errors.append(str(error))
        for container_id in self.aux_containers:
            try:
                self.run(["docker", "rm", "--force", container_id])
            except (
                OSError,
                RuntimeError,
                subprocess.SubprocessError,
            ) as error:
                cleanup_errors.append(str(error))
        if not cleanup_errors:
            try:
                self.clean_deployment_saves()
            except (
                OSError,
                RuntimeError,
                subprocess.SubprocessError,
            ) as error:
                cleanup_errors.append(str(error))
        if self.uid999_temp_may_exist and not cleanup_errors:
            try:
                self.clean_uid999_temp()
            except (
                OSError,
                RuntimeError,
                subprocess.SubprocessError,
            ) as error:
                cleanup_errors.append(str(error))
        if not cleanup_errors:
            for image in reversed(self.images):
                try:
                    self.run(["docker", "image", "rm", image])
                except (
                    OSError,
                    RuntimeError,
                    subprocess.SubprocessError,
                ) as error:
                    cleanup_errors.append(str(error))
        if cleanup_errors:
            status = "FAIL"
            self.summary.extend(cleanup_errors)
        if self.temp.exists() and not self.uid999_temp_may_exist:
            shutil.rmtree(self.temp)
        elif self.uid999_temp_may_exist:
            self.summary.append(
                "本次 tmp 保留供清理診斷；未遞迴刪除 UID 999 路徑"
            )
        text = (
            "\n".join(
                [
                    status,
                    f"階段：{self.stage}",
                    *[self.redact(s) for s in self.summary],
                ]
            )
            + "\n"
        )
        (self.output / "summary.md").write_text(text)
        print(text)
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as stream:
                stream.write(text)
        return status


def main() -> int:
    """本機與 workflow 共用入口，任何階段失敗都回傳非零。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--fault-injection",
        choices=("remove-gate", "drop-row", "missing-file"),
        help="只在可拋棄映像注入驗收故障；預期回傳非零",
    )
    parser.add_argument(
        "--resource-prefix",
        default="inspectflow-upg1050",
        help="本次專用 Compose 資源與暫存目錄前綴",
    )
    parser.add_argument(
        "--host-port",
        type=int,
        default=6150,
        help="本次專用 API loopback 主機埠",
    )
    args = parser.parse_args()
    runner = Runner(
        args.output,
        args.fault_injection,
        args.resource_prefix,
        args.host_port,
    )
    status = "FAIL"

    # 讓取消也走 finally，保留失敗證據並回收專案自己的資源。
    def interrupted(signum, frame):
        raise InterruptedError(f"收到 signal {signum}")

    signal.signal(signal.SIGTERM, interrupted)
    try:
        runner.execute()
        status = "PASS"
    except Exception as error:
        runner.summary.append(f"{type(error).__name__}: {error}")
    finally:
        status = runner.finish(status)
    return 0 if status == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
