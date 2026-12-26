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
    print(json.dumps({
        'logical_sha256': hashlib.sha256(json.dumps({
            table: sorted(json.dumps(row, sort_keys=True, default=str)
                          for row in rows(table))
            for table in sorted(tables)
        }, sort_keys=True).encode()).hexdigest(),
        'schema': [tuple(row) for row in c.execute(text(
            'SELECT type, name, tbl_name, sql FROM sqlite_master '
            'WHERE sql IS NOT NULL ORDER BY type, name'))],
        'projects': [r['id'] for r in rows('projects')],
        'collisions': sum(r['name'] == '跨區／整棟' for r in zones),
        'whole': [r['project_id'] for r in zones
                  if r.get('kind') == 'WHOLE'],
        'sequences': rows('report_sequences'),
        'numbers': rows('report_series') if 'report_series' in tables else [],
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


def declarations(
    directory: Path,
    old_head: str,
    new_head: str,
    gates: list[str] | None = None,
) -> dict:
    """只讀取實際升級鏈上的 literal 宣告，避免其他分支放寬比對。"""
    revisions = {}
    for path in directory.glob("*.py"):
        tree = ast.parse(path.read_text())
        values: dict[str, Any] = {
            "gated": any(
                isinstance(node, ast.Constant)
                and node.value == "INSPECTFLOW_ALLOW_DOMAIN_RESET"
                for node in ast.walk(tree)
            )
        }
        for node in tree.body:
            if isinstance(node, ast.AnnAssign):
                targets, value = [node.target], node.value
            elif isinstance(node, ast.Assign):
                targets, value = node.targets, node.value
            else:
                continue
            for target in targets:
                if isinstance(target, ast.Name) and target.id in {
                    "revision",
                    "down_revision",
                    "MAY_CHANGE_ROWS",
                }:
                    if value is None:
                        raise ValueError("migration 宣告缺少值")
                    values[target.id] = ast.literal_eval(value)
        if "revision" in values:
            revisions[values["revision"]] = values
    changes = {}
    seen = set()
    while new_head != old_head:
        if new_head in seen or new_head not in revisions:
            raise ValueError("migration 鏈無法連回上一版 head")
        seen.add(new_head)
        row = revisions[new_head]
        if gates is not None and row["gated"]:
            gates.append(new_head)
        for item in row.get("MAY_CHANGE_ROWS", []):
            if set(item) != {"table", "reason"} or not item["reason"]:
                raise ValueError("無效的 MAY_CHANGE_ROWS 宣告")
            changes[item["table"]] = item["reason"]
        new_head = row["down_revision"]
    return changes


def reset_domains() -> tuple[set[str], set[str]]:
    """從 SHT-R12 讀取重置範圍，不另維護表名例外清單。"""
    spec = (ROOT / "docs/specs/inspection-sheet/spec.md").read_text()
    domains = []
    for label, count in (("任務域", 16), ("報告域", 8)):
        lines = [
            line
            for line in spec.splitlines()
            if line.startswith(f"- {label} {count} 張")
        ]
        if len(lines) != 1:
            raise ValueError("找不到唯一的 SHT-R12 重置表清單")
        tables = set(re.findall(r"`([a-z_]+)`", lines[0]))
        if len(tables) != count:
            raise ValueError("SHT-R12 重置表清單筆數不符")
        domains.append(tables)
    return domains[0], domains[1]


def compare(
    before: dict, after: dict, allowed: dict, old: dict, new: dict
) -> list[str]:
    """保留表逐表精確比對；AC09 的兩項新增筆數另做精確驗證。"""
    errors = []
    tasks, reports = reset_domains()
    resets = set(allowed) & (tasks | reports)
    expected_delta = (
        {
            "project_zones": len(old["projects"]),
            "audit_logs": old["collisions"],
        }
        if "project_zones" in allowed and not old["whole"]
        else {}
    )
    for table, count in before["tables"].items():
        actual = after["tables"].get(table)
        if table in resets and actual == 0:
            continue
        if table in resets and table in tasks and actual is None:
            continue
        if actual is None:
            errors.append(f"{table}: 資料表消失")
        elif table in expected_delta:
            expected = count + expected_delta[table]
            if actual != expected:
                errors.append(f"{table}: {count} → {actual}，預期 {expected}")
        elif table in resets:
            errors.append(f"{table}: 重置後仍有 {actual} 筆，預期 0")
        elif table == "report_sequences" and table in allowed:
            if actual < count:
                errors.append(f"{table}: {count} → {actual}，高水位列減少")
        elif actual != count:
            errors.append(f"{table}: {count} → {actual}，保留表筆數不符")
    if expected_delta and sorted(new["whole"]) != sorted(old["projects"]):
        errors.append("既有專案沒有各自恰好一個 WHOLE 位置")
    for report in (before, after):
        for check in ("integrity_check", "foreign_key_check"):
            if not report.get(check, {}).get("ok"):
                errors.append(f"{check} 未通過")
        if report.get("summary", {}).get("errors", 1):
            errors.append("完整性報告有錯誤（含檔案引用）")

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

    def __init__(self, output: Path, fault: str | None = None) -> None:
        self.fault = fault
        self.output = output.resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.deadline = time.monotonic() + 840
        self.project = "inspectflow-upg1050"
        self.temp = Path(tempfile.mkdtemp(prefix="inspectflow-upg1050-"))
        self.old_tree = self.temp / "previous"
        self.configs: list[Path] = []
        self.owned = False
        self.stage = "前置檢查"
        self.summary: list[str] = []
        self.new_image = f"{self.project}:candidate"
        self.log = self.output / "commands.log"
        self.secrets: list[str] = []

    def run(
        self,
        args: list[str],
        *,
        timeout: int = 180,
        check: bool = True,
        private: bool = False,
    ) -> subprocess.CompletedProcess:
        """使用 argv 與有界 timeout；敏感初始化輸出不寫入 log。"""
        remaining = max(1, int(self.deadline - time.monotonic()))
        if remaining <= 1:
            raise TimeoutError("升級測試超過 14 分鐘")
        try:
            result = subprocess.run(
                args,
                cwd=ROOT,
                text=True,
                capture_output=True,
                timeout=min(timeout, remaining),
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise TimeoutError(f"{args[0]} 超過單步或總時間限制") from None
        if not private:
            with self.log.open("a") as stream:
                stream.write(f"$ {' '.join(args)}\n")
                stream.write(result.stdout + result.stderr)
                stream.write(f"\nexit={result.returncode}\n")
        if private and result.returncode:
            message = result.stdout + result.stderr
            for secret in self.secrets:
                message = message.replace(secret, "[REDACTED]")
            message = re.sub(
                r"(First-login code:)\s*\S+", r"\1 [REDACTED]", message
            )
            with self.log.open("a") as stream:
                stream.write(f"{args[0]} failed, exit={result.returncode}\n")
                stream.write(message)
        if check and result.returncode:
            raise RuntimeError(
                f"{args[0]} 執行失敗（exit={result.returncode}）；"
                "詳見 commands.log"
            )
        return result

    def compose(self, config: Path, *args: str, **kwargs: Any):
        """所有 compose 操作固定使用本次生成的隔離設定。"""
        if args and args[0] == "down":
            logs = self.compose(config, "logs", "--no-color", private=True)
            clean = re.sub(
                r"(First-login code:)\s*\S+",
                r"\1 [REDACTED]",
                logs.stdout + logs.stderr,
            )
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
                "INSPECTFLOW_HOST_PORT": "6150",
                "INSPECTFLOW_CONFIG_DIR": str(self.temp / "config"),
                "INSPECTFLOW_MAIL_MODE": "dry-run",
                "INSPECTFLOW_MAIL_ENVIRONMENT": "demo",
                "INSPECTFLOW_PUBLIC_BASE_URL": "https://demo.example.test",
            }
        )
        raw = subprocess.run(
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
            text=True,
            capture_output=True,
            timeout=30,
            check=True,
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
        if report.get("summary", {}).get("errors", 1):
            raise RuntimeError(f"{name}.json 完整性檢查失敗")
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

    def execute(self) -> None:
        """依序執行 seed、拒絕升級、舊版重啟與同意升級。"""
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
                "-t",
                self.new_image,
                ".",
            ],
            timeout=600,
        )
        old = self.config(self.old_tree, digest, "old")
        new = self.config(ROOT, self.new_image, "new")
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
                "http://127.0.0.1:6150",
                "--code",
                code[1],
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
        gates: list[str] = []
        allowed = declarations(
            ROOT / "backend/alembic/versions", old_head, new_head, gates
        )
        (self.output / "declarations.json").write_text(
            json.dumps(allowed, ensure_ascii=False, indent=2)
        )
        self.inject_fault(old_head)
        if gates:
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
                and "INSPECTFLOW_ALLOW_DOMAIN_RESET=1" in message
            ):
                raise RuntimeError("未同意重置時沒有正確中止與顯示備份提示")
            rejected_probe = json.loads(self.readonly("python", "-c", PROBE))
            if baseline != rejected_probe:
                raise RuntimeError("拒絕升級後資料庫內容或結構改變")
            rejected_report = self.report("rejected", old_head)
            if before["tables"] != rejected_report["tables"]:
                raise RuntimeError("拒絕升級後資料筆數改變")
            self.start(old)
            self.verify_version(tag[1:])
            self.compose(old, "down", "--timeout", "10")
            self.summary.append(
                "未同意：升級中止、revision／筆數不變、舊版重啟 PASS"
            )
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
        self.verify_version(version)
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

    def inject_fault(self, old_head: str) -> None:
        """只修改可拋棄映像，實測資料遺失與 migration 失敗的紅燈路徑。"""
        if self.fault is None:
            return
        statement = (
            'op.execute("DELETE FROM template_text_standards WHERE id IN '
            '(SELECT id FROM template_text_standards LIMIT 1)")'
            if self.fault == "drop-row"
            else 'op.execute("SELECT * FROM DEMO_missing_upgrade_table")'
        )
        for source in (ROOT / "backend/alembic/versions").glob("*.py"):
            tree = ast.parse(source.read_text())
            parent = None
            for node in tree.body:
                if isinstance(node, (ast.Assign, ast.AnnAssign)):
                    targets = (
                        node.targets
                        if isinstance(node, ast.Assign)
                        else [node.target]
                    )
                    if (
                        any(
                            isinstance(t, ast.Name) and t.id == "down_revision"
                            for t in targets
                        )
                        and node.value is not None
                    ):
                        parent = ast.literal_eval(node.value)
            if parent != old_head:
                continue
            upgrade = next(
                node
                for node in tree.body
                if isinstance(node, ast.FunctionDef) and node.name == "upgrade"
            )
            upgrade.body.extend(ast.parse(statement).body)
            (self.temp / "fault.py").write_text(ast.unparse(tree))
            dockerfile = self.temp / "Fault.Dockerfile"
            dockerfile.write_text(
                f"FROM {self.new_image}\n"
                "COPY --chown=999:999 fault.py "
                f"/app/alembic/versions/{source.name}\n"
            )
            self.run(
                [
                    "docker",
                    "build",
                    "-f",
                    str(dockerfile),
                    "-t",
                    self.new_image,
                    str(self.temp),
                ],
                timeout=60,
            )
            self.summary.append(f"故障注入：{self.fault}（僅可拋棄映像）")
            return
        raise ValueError("找不到能注入故障的第一支 migration")

    def verify_version(self, expected: str) -> None:
        """確認實際接收請求的 API 版號，避免只驗到容器啟動。"""
        with urllib.request.urlopen(
            "http://127.0.0.1:6150/api/v1/version", timeout=10
        ) as response:
            if json.load(response)["version"] != expected:
                raise RuntimeError("API 版號不符")

    def finish(self, status: str) -> str:
        """先保留脫敏 log，再只回收本次擁有的 compose 資源。"""
        self.deadline = time.monotonic() + 90
        cleanup_errors = []
        if self.owned:
            for config in reversed(self.configs):
                try:
                    logs = self.compose(
                        config, "logs", "--no-color", private=True
                    ).stdout
                    logs = re.sub(
                        r"(First-login code:)\s*\S+", r"\1 [REDACTED]", logs
                    )
                    with (self.output / f"{config.stem}-compose.log").open(
                        "a"
                    ) as stream:
                        stream.write(logs)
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
        if cleanup_errors:
            status = "FAIL"
            self.summary.extend(cleanup_errors)
        shutil.rmtree(self.temp)
        text = "\n".join([status, f"階段：{self.stage}", *self.summary]) + "\n"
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
        choices=("drop-row", "migrate-error"),
        help="只在可拋棄映像注入驗收故障；預期回傳非零",
    )
    args = parser.parse_args()
    runner = Runner(args.output, args.fault_injection)
    status = "FAIL"

    # 讓取消也走 finally，保留失敗證據並回收專案自己的資源。
    def interrupted(signum, frame):
        raise InterruptedError(f"收到 signal {signum}")

    signal.signal(signal.SIGTERM, interrupted)
    try:
        runner.execute()
        status = "PASS"
    except (
        OSError,
        ValueError,
        RuntimeError,
        subprocess.SubprocessError,
    ) as error:
        runner.summary.append(str(error))
    finally:
        status = runner.finish(status)
    return 0 if status == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
