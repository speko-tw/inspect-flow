"""掃描鎖定的執行期依賴，套用有效例外並輸出工作摘要。"""

import argparse
import json
import os
import re
import runpy
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen

VALIDATOR = Path(__file__).with_name("check-vulnerability-exceptions.py")
SEVERITIES = {"info", "low", "moderate", "medium", "high", "critical"}


def command(args: list[str], cwd: Path) -> dict:
    """保留掃描器的非零結果，但拒絕網路、工具或輸出格式失敗。"""
    result = subprocess.run(
        args,
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    if result.stderr:
        print(result.stderr, file=sys.stderr, end="")
    if result.returncode not in {0, 1}:
        raise ValueError(f"{args[0]} 退出碼 {result.returncode}")
    report = json.loads(result.stdout)
    if not isinstance(report, dict) or "error" in report:
        raise ValueError(f"{args[0]} 未回傳有效掃描結果：{report}")
    return report


def normalized(package: str, scope: str) -> str:
    """Python 套件依發行名稱規則比對，npm 保留原名稱。"""
    return (
        re.sub(r"[-_.]+", "-", package).lower()
        if scope == "backend"
        else package
    )


def exempt(entries: list[dict], scope: str, package: str, ids: set) -> bool:
    """例外必須同時符合範圍、套件與公告編號／別名。"""
    return any(
        entry["scope"] == scope
        and normalized(entry["package"], scope) == normalized(package, scope)
        and entry["id"] in ids
        for entry in entries
    )


def npm_findings(report: dict) -> list[tuple[str, str, set[str]]]:
    """展開間接弱點鏈；上層套件的例外不能豁免下層的其他公告。"""
    if report.get("auditReportVersion") != 2 or not isinstance(
        report.get("vulnerabilities"), dict
    ):
        raise ValueError("npm audit 格式不符 v2")
    vulnerabilities = report["vulnerabilities"]
    findings = set()

    def visit(name: str, seen: set[str]) -> None:
        if name in seen or name not in vulnerabilities:
            raise ValueError(f"npm 弱點鏈無法解析：{name}")
        item = vulnerabilities[name]
        if not isinstance(item.get("via"), list) or not item["via"]:
            raise ValueError(f"npm 缺少公告：{name}")
        if item.get("severity") not in SEVERITIES:
            raise ValueError(f"npm 缺少嚴重度：{name}")
        for via in item["via"]:
            if isinstance(via, str):
                visit(via, seen | {name})
                continue
            severity = via.get("severity")
            if severity not in SEVERITIES:
                raise ValueError(f"npm 公告缺少嚴重度：{name}")
            match = re.search(r"GHSA-[\w-]+", via.get("url", ""))
            if not match:
                raise ValueError(f"npm 公告缺少 GHSA 編號：{name}")
            findings.add((name, severity, match[0]))

    for name in vulnerabilities:
        visit(name, set())
    return [
        (name, severity, {vid}) for name, severity, vid in sorted(findings)
    ]


@lru_cache(maxsize=256)
def osv_severity(vid: str) -> str:
    """pip-audit 不含嚴重度；讀取 OSV 的公告分級，缺資料時保守阻擋。"""
    if not re.fullmatch(r"(?:GHSA|CVE|PYSEC)-[A-Za-z0-9-]+", vid):
        raise ValueError("不合法的公告編號")
    with urlopen(
        f"https://api.osv.dev/v1/vulns/{vid}", timeout=30
    ) as response:
        record = json.load(response)
    severity = record.get("database_specific", {}).get("severity", "unknown")
    return severity.lower()


def python_findings(report: dict) -> list[tuple[str, str, set[str]]]:
    """拒絕未掃描套件，並保留公告別名供精確豁免使用。"""
    dependencies = report.get("dependencies")
    if not isinstance(dependencies, list) or not dependencies:
        raise ValueError("pip-audit 缺少依賴結果")
    findings = []
    for dependency in dependencies:
        if "skip_reason" in dependency or "vulns" not in dependency:
            raise ValueError(f"pip-audit 未完成套件掃描：{dependency}")
        for vuln in dependency["vulns"]:
            ids = {vuln["id"], *vuln.get("aliases", [])}
            # GHSA 通常有分級；舊 PYSEC 公告則透過別名取得相同公告。
            vid = next(
                iter(sorted(x for x in ids if x.startswith("GHSA-"))),
                vuln["id"],
            )
            findings.append((dependency["name"], osv_severity(vid), ids))
    return findings


def evaluate(findings: list, scope: str, entries: list[dict]) -> list[str]:
    """逐公告報告；未知分級也阻擋，避免漏掉沒有分級的高風險公告。"""
    lines = []
    blocked = False
    for package, severity, ids in findings:
        allowed = exempt(entries, scope, package, ids)
        fails = severity not in {"info", "low", "moderate", "medium"}
        state = "例外" if allowed else "失敗" if fails else "資訊"
        blocked |= fails and not allowed
        lines.append(
            f"- {state}: {package} / {severity} / {', '.join(sorted(ids))}"
        )
    print("\n".join(lines))
    if blocked:
        raise ValueError("\n".join(lines))
    return lines or ["- PASS：未發現已知弱點"]


def audit(scope: str, root: Path, entries: list[dict]) -> list[str]:
    """使用鎖定檔，不安裝或執行待掃描專案的相依套件。"""
    if scope == "frontend":
        report = command(
            [
                "npm",
                "audit",
                "--omit=dev",
                "--audit-level=high",
                "--json",
                "--package-lock-only",
            ],
            root / "frontend",
        )
        findings = npm_findings(report)
    else:
        with tempfile.TemporaryDirectory() as directory:
            requirements = Path(directory) / "requirements.txt"
            subprocess.run(
                [
                    "uv",
                    "export",
                    "--frozen",
                    "--no-dev",
                    "--no-emit-project",
                    "--no-hashes",
                    "--no-header",
                    "--output-file",
                    str(requirements),
                ],
                cwd=root / "backend",
                check=True,
                capture_output=True,
                text=True,
            )
            report = command(
                [
                    "pip-audit",
                    "--requirement",
                    str(requirements),
                    "--no-deps",
                    "--disable-pip",
                    "--strict",
                    "--format=json",
                    "--aliases=on",
                    "--progress-spinner=off",
                ],
                root,
            )
        findings = python_findings(report)
    return evaluate(findings, scope, entries)


def main() -> int:
    """前後端皆完成才成功；任何例外、掃描或服務錯誤皆寫入摘要。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--exceptions", type=Path)
    args = parser.parse_args()
    summary = ["## 執行期依賴弱點掃描"]
    failed = False
    try:
        path = (
            args.exceptions
            or args.root / "security/vulnerability-exceptions.yml"
        )
        entries = runpy.run_path(str(VALIDATOR))["load_exceptions"](path)
    except Exception as error:
        summary.append(f"FAIL：例外清單無效：{error}")
        failed = True
    else:
        for scope in ("frontend", "backend"):
            summary.append(f"### {scope}")
            try:
                summary.extend(audit(scope, args.root, entries))
            except Exception as error:
                summary.append(f"FAIL：{error}")
                failed = True
    text = "\n\n".join(summary) + "\n"
    print(text)
    if output := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(output).open("a", encoding="utf-8") as stream:
            stream.write(text)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
