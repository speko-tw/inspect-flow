"""用上一版正式映像建立資料，再驗證拒絕與同意升級兩條路徑。"""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import runpy
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
IMAGE = "ghcr.io/speko-tw/inspect-flow"
STABLE = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
# SQLite 唯讀探針只蒐集 AC09 的預期差額，不修改 schema 或資料。
PROBE = """
import json
import hashlib
from sqlalchemy import create_engine, inspect, text
engine = create_engine(
    'sqlite:///file:/tmp/upgrade-data/inspectflow.db?mode=ro&uri=true'
)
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


class Runner:
    """限制單步與總時間，失敗時仍保留報告並清理自己的資源。"""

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
        self.deadline = time.monotonic() + 720
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,48}", resource_prefix):
            raise ValueError("資源前綴只能含小寫字母、數字與連字號")
        if not 1 <= host_port <= 65535:
            raise ValueError("主機埠號必須介於 1 到 65535")
        self.project = resource_prefix
        self.temp = Path(tempfile.mkdtemp(prefix=f"{resource_prefix}-"))
        self.host_port = host_port
        self.old_tree = self.temp / "previous"
        self.configs: list[Path] = []
        self.owned = False
        self.stage = "前置檢查"
        self.summary: list[str] = []
        self.images: list[str] = []
        self.new_image = f"{self.project}:candidate"
        self.expected_images: dict[Path, str] = {}
        self.expected_revisions: dict[Path, str] = {}
        self.runtime_index = 0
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
    ) -> subprocess.CompletedProcess:
        """使用 argv 與有界 timeout；敏感初始化輸出不寫入 log。"""
        remaining = max(1, int(self.deadline - time.monotonic()))
        if remaining <= 1:
            raise TimeoutError("升級測試超過 720 秒")
        try:
            result = subprocess.run(
                args,
                cwd=ROOT,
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
        env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith("INSPECTFLOW_")
        }
        env.update(
            {
                "INSPECTFLOW_HOST_PORT": str(self.host_port),
                "INSPECTFLOW_CONFIG_DIR": str(self.temp / "config"),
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
                    mount["source"] = str(self.temp / "config")
        path = self.temp / f"{label}.json"
        path.write_text(json.dumps(config))
        self.configs.append(path)
        self.expected_images[path] = image
        return path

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

    def execute(self) -> None:
        """依序執行 seed、拒絕升級、舊版重啟與同意升級。"""
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            try:
                probe.bind(("127.0.0.1", self.host_port))
            except OSError as error:
                raise RuntimeError("指定的 loopback 主機埠已被占用") from error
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
        self.expected_revisions[old] = old_revision[:7]
        self.expected_revisions[new] = new_revision
        self.owned = True
        self.stage = "啟動舊版與執行舊版 seed（含示範照片）"
        self.start(old)
        logs = self.compose(
            old, "logs", "--no-color", "initialize", private=True
        ).stdout
        code = re.search(r"First-login code:\s*(\S+)", logs)
        if code is None:
            raise RuntimeError("initialize 沒有首次登入碼")
        # 碼只傳到子行程，不記錄到命令或 artifact。
        self.secrets.append(code[1])
        seed = str(self.old_tree / "demo/scripts/seed.py")
        self.run(
            [
                sys.executable,
                seed,
                "--base",
                f"http://127.0.0.1:{self.host_port}",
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
        self.compose(old, "down", "--timeout", "10")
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

    def finish(self, status: str) -> str:
        """先保留脫敏 log，再只回收本次擁有的 compose 資源。"""
        self.deadline = time.monotonic() + 90
        cleanup_errors = []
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
        shutil.rmtree(self.temp)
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
