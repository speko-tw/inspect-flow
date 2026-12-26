"""以掃描器測試資料驗證失敗、有效豁免、到期與錯誤不能誤放行。"""

import importlib.util
import json
import subprocess
import sys
from contextlib import closing
from datetime import date
from io import StringIO
from pathlib import Path
from types import ModuleType
from urllib.error import URLError

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
VID = "GHSA-wp8c-jm64-5g84"


@pytest.fixture(name="policy")
def policy_module() -> ModuleType:
    """載入與 workflow 相同的驗證入口。"""
    return load_module("check-vulnerability-exceptions.py")


@pytest.fixture(name="audit")
def audit_module() -> ModuleType:
    """每例使用獨立快取，避免公告資料跨測試洩漏。"""
    return load_module("dependency-audit.py")


def load_module(name: str) -> ModuleType:
    """載入沒有安裝成套件的儲存庫腳本。"""
    spec = importlib.util.spec_from_file_location(
        "subject", ROOT / "scripts" / name
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def exception(**changes: object) -> dict:
    """建立尚未到期、限定單一套件的示範核准。"""
    return {
        "id": VID,
        "package": "parse5",
        "scope": "frontend",
        "reason": "示範測試資料",
        "approved_by": "DEMO",
        "expires": "2099-01-01",
    } | changes


def write_policy(path: Path, entries: list) -> Path:
    """使用真實 YAML 日期解析路徑驗證清單。"""
    path.write_text(yaml.safe_dump({"version": 1, "exceptions": entries}))
    return path


def test_empty_policy(policy: ModuleType, tmp_path: Path) -> None:
    path = write_policy(tmp_path / "exceptions.yml", [])
    assert policy.load_exceptions(path) == []


@pytest.mark.parametrize(
    "field",
    sorted(
        {
            "id",
            "package",
            "scope",
            "reason",
            "approved_by",
            "expires",
        }
    ),
)
def test_missing_field(policy: ModuleType, tmp_path: Path, field: str) -> None:
    entry = exception()
    del entry[field]
    path = write_policy(tmp_path / "exceptions.yml", [entry])
    with pytest.raises(ValueError):
        policy.load_exceptions(path)


@pytest.mark.parametrize(
    "changes",
    [
        {"id": "*"},
        {"id": "GHSA-xxxxxxxxxxxxxx"},
        {"package": "*"},
        {"scope": "all"},
        {"expires": "not-a-date"},
        {"expires": "2099-02-30"},
        {"approved_by": " "},
        {"reason": 1},
        {"scope": True},
        {"extra": "typo"},
        {"package": "parse5\n"},
    ],
)
def test_invalid_fields(
    policy: ModuleType,
    tmp_path: Path,
    changes: dict,
) -> None:
    path = write_policy(tmp_path / "exceptions.yml", [exception(**changes)])
    with pytest.raises(ValueError):
        policy.load_exceptions(path)


@pytest.mark.parametrize(
    "text",
    [
        "[broken",
        "null",
        "[]",
        "version: true\nexceptions: []",
        "version: 1\nexceptions: {}",
        "version: 1\nversion: 2\nexceptions: []",
    ],
)
def test_invalid_document(
    policy: ModuleType,
    tmp_path: Path,
    text: str,
) -> None:
    path = tmp_path / "exceptions.yml"
    path.write_text(text)
    with pytest.raises((ValueError, yaml.YAMLError)):
        policy.load_exceptions(path)


def test_expired_and_boundary(policy: ModuleType, tmp_path: Path) -> None:
    path = write_policy(
        tmp_path / "exceptions.yml",
        [
            exception(expires=date(2026, 12, 26)),
        ],
    )
    assert policy.load_exceptions(path, date(2026, 12, 26))
    with pytest.raises(ValueError, match="過期"):
        policy.load_exceptions(path, date(2026, 12, 27))


def test_duplicate_exception(policy: ModuleType, tmp_path: Path) -> None:
    path = write_policy(
        tmp_path / "exceptions.yml", [exception(), exception()]
    )
    with pytest.raises(ValueError, match="重複例外"):
        policy.load_exceptions(path)


def npm_report() -> dict:
    """對應真實 npm audit v2 的 high 公告與間接弱點鏈。"""
    return {
        "auditReportVersion": 2,
        "metadata": {"dependencies": {"prod": 2}},
        "vulnerabilities": {
            "parent": {"severity": "high", "via": ["parse5"]},
            "parse5": {
                "severity": "high",
                "via": [
                    {
                        "severity": "high",
                        "url": f"https://github.com/advisories/{VID}",
                    }
                ],
            },
        },
    }


def test_frontend_red_exception_green_expired_red(
    audit: ModuleType,
    policy: ModuleType,
    tmp_path: Path,
) -> None:
    findings = audit.npm_findings(npm_report())
    with pytest.raises(ValueError, match=VID):
        audit.evaluate(findings, "frontend", [])
    path = write_policy(tmp_path / "exceptions.yml", [exception()])
    assert audit.evaluate(findings, "frontend", policy.load_exceptions(path))
    write_policy(path, [exception(expires="2000-01-01")])
    with pytest.raises(ValueError, match="過期"):
        policy.load_exceptions(path)


def test_python_red_alias_exception_green_expired_red(
    audit: ModuleType,
    policy: ModuleType,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(audit, "osv_severity", lambda _: "critical")
    report = {
        "dependencies": [
            {
                "name": "demo-package",
                "vulns": [
                    {
                        "id": "PYSEC-2026-1",
                        "aliases": ["CVE-2026-12345"],
                    }
                ],
            }
        ]
    }
    findings = audit.python_findings(report)
    with pytest.raises(ValueError, match="CVE-2026-12345"):
        audit.evaluate(findings, "backend", [])
    entry = exception(
        id="CVE-2026-12345",
        package="Demo_Package",
        scope="backend",
    )
    path = write_policy(tmp_path / "exceptions.yml", [entry])
    assert audit.evaluate(findings, "backend", policy.load_exceptions(path))
    write_policy(path, [entry | {"expires": "2000-01-01"}])
    with pytest.raises(ValueError, match="過期"):
        policy.load_exceptions(path)


@pytest.mark.parametrize(
    "changes",
    [
        {"package": "parent"},
        {"scope": "backend"},
        {"scope": "image"},
        {"id": "CVE-2026-12345"},
    ],
)
def test_exception_cannot_expand_scope(
    audit: ModuleType, changes: dict
) -> None:
    with pytest.raises(ValueError):
        audit.evaluate(
            audit.npm_findings(npm_report()),
            "frontend",
            [exception(**changes)],
        )


def test_only_one_advisory_is_exempt(audit: ModuleType) -> None:
    findings = [
        ("parse5", "high", {VID}),
        ("parse5", "critical", {"CVE-2026-12345"}),
    ]
    with pytest.raises(ValueError, match="CVE-2026-12345"):
        audit.evaluate(findings, "frontend", [exception()])


@pytest.mark.parametrize("severity", ["high", "critical", "unknown", ""])
def test_high_and_unknown_fail(audit: ModuleType, severity: str) -> None:
    with pytest.raises(ValueError):
        audit.evaluate([("demo", severity, {VID})], "backend", [])


@pytest.mark.parametrize("severity", ["low", "moderate", "medium"])
def test_lower_severity_is_informational(
    audit: ModuleType, severity: str
) -> None:
    assert audit.evaluate([("demo", severity, {VID})], "backend", [])


@pytest.mark.parametrize(
    "report",
    [
        {},
        {"dependencies": []},
        {"dependencies": [{"name": "demo", "skip_reason": "missing"}]},
    ],
)
def test_skipped_or_empty_python_scan_fails(
    audit: ModuleType, report: dict
) -> None:
    with pytest.raises(ValueError):
        audit.python_findings(report)


def test_npm_broken_chain_fails(audit: ModuleType) -> None:
    report = npm_report()
    del report["vulnerabilities"]["parse5"]
    with pytest.raises(ValueError, match="無法解析"):
        audit.npm_findings(report)


@pytest.mark.parametrize(
    "returncode,output",
    [
        (2, "{}"),
        (1, "not json"),
        (1, '{"error": "network"}'),
    ],
)
def test_scanner_error_fails(
    audit: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
    returncode: int,
    output: str,
) -> None:
    monkeypatch.setattr(
        audit.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            args, returncode, output, ""
        ),
    )
    with pytest.raises(ValueError):
        audit.command(["scanner"], ROOT)


def test_summary_includes_both_scans_on_failure(
    audit: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    path = write_policy(tmp_path / "exceptions.yml", [])
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    monkeypatch.setattr(sys, "argv", ["audit", "--exceptions", str(path)])

    def scan(scope: str, *_: object) -> list:
        if scope == "frontend":
            raise ValueError(f"parse5 {VID}")
        return ["- backend PASS"]

    monkeypatch.setattr(audit, "audit", scan)
    assert audit.main() == 1
    assert VID in summary.read_text()
    assert "backend PASS" in summary.read_text()


def test_validator_cli_returns_failure(tmp_path: Path) -> None:
    path = write_policy(
        tmp_path / "exceptions.yml",
        [
            exception(expires="2000-01-01"),
        ],
    )
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts/check-vulnerability-exceptions.py"),
            str(path),
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 1
    assert "過期" in result.stderr


def test_workflow_and_dependabot_invariants() -> None:
    config = yaml.safe_load((ROOT / ".github/dependabot.yml").read_text())
    assert {
        (x["package-ecosystem"], x["directory"]) for x in config["updates"]
    } == {
        ("docker", "/"),
        ("github-actions", "/"),
        ("uv", "/backend"),
        ("npm", "/frontend"),
        ("npm", "/demo"),
    }
    for update in config["updates"]:
        if update["package-ecosystem"] == "docker":
            assert "cooldown" not in update
        else:
            assert update["cooldown"]["default-days"] == 7
        assert update["groups"]["minor-and-patch"]["update-types"] == [
            "minor",
            "patch",
        ]
    workflow = yaml.safe_load(
        (ROOT / ".github/workflows/dependency-audit.yml").read_text()
    )
    assert workflow["permissions"] == {"contents": "read"}
    steps = workflow["jobs"]["audit"]["steps"]
    for step in steps:
        if "uses" in step:
            assert len(step["uses"].split("@")[1]) == 40
        if step.get("uses", "").startswith("actions/checkout@"):
            assert step["with"]["persist-credentials"] is False
    # PyYAML 的 YAML 1.1 會將 on 當成布林，這裡只驗證觸發路徑。
    triggers = workflow[True]
    assert triggers["schedule"] == [{"cron": "23 3 * * *"}]
    assert "backend/uv.lock" in triggers["pull_request"]["paths"]
    assert "frontend/package-lock.json" in triggers["pull_request"]["paths"]


def test_npm_cycle_with_source_is_valid(audit: ModuleType) -> None:
    report = npm_report()
    report["vulnerabilities"]["parse5"]["via"].insert(0, "parent")
    assert audit.npm_findings(report) == [("parse5", "high", {VID})]


def test_npm_cycle_without_source_fails(audit: ModuleType) -> None:
    report = npm_report()
    report["vulnerabilities"]["parse5"]["via"] = ["parent"]
    with pytest.raises(ValueError, match="來源"):
        audit.npm_findings(report)


@pytest.mark.parametrize("count", [0, -1, None, True, "2"])
def test_npm_empty_or_invalid_count_fails(
    audit: ModuleType, count: object
) -> None:
    report = npm_report()
    report["metadata"]["dependencies"]["prod"] = count
    with pytest.raises(ValueError, match="套件數"):
        audit.npm_findings(report)


def test_npm_clean_scan_has_packages(audit: ModuleType) -> None:
    report = npm_report()
    report["vulnerabilities"] = {}
    assert audit.npm_findings(report) == []


@pytest.mark.parametrize(
    "requirement,allowed",
    [
        ("demo==1", False),
        ('demo==1; sys_platform == "demo-unavailable"', True),
        ('demo==1; python_version < "0"', False),
        ('demo==1; sys_platform != "demo-unavailable"', False),
    ],
)
def test_python_inventory_missing_package(
    audit: ModuleType, requirement: str, allowed: bool
) -> None:
    report = {"dependencies": [{"name": "present", "version": "1"}]}
    if allowed:
        lines = audit.python_coverage(report, requirement)
        assert "demo" in "\n".join(lines)
        assert "平台" in "\n".join(lines)
    else:
        with pytest.raises(ValueError, match="demo"):
            audit.python_coverage(report, requirement)


def test_python_inventory_matches_name_and_version(audit: ModuleType) -> None:
    report = {"dependencies": [{"name": "Demo_Package", "version": "1.0"}]}
    assert audit.python_coverage(report, "demo-package==1.0\n# comment")
    with pytest.raises(ValueError, match="demo-package"):
        audit.python_coverage(report, "demo-package==2.0")


@pytest.mark.parametrize("missing", [False, True])
def test_backend_inventory_reaches_summary(
    audit: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    missing: bool,
) -> None:
    path = write_policy(tmp_path / "exceptions.yml", [])
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    monkeypatch.setattr(sys, "argv", ["audit", "--exceptions", str(path)])

    def export(args: list, **kwargs: object) -> None:
        requirements = Path(args[args.index("--output-file") + 1])
        requirements.write_text(
            'platform-only==1; sys_platform == "demo-unavailable"\n'
            + ("missing==1\n" if missing else "present==1\n")
        )

    def scan(args: list, *_: object) -> dict:
        if args[0] == "npm":
            return npm_report() | {"vulnerabilities": {}}
        return {
            "dependencies": [{"name": "present", "version": "1", "vulns": []}]
        }

    monkeypatch.setattr(audit.subprocess, "run", export)
    monkeypatch.setattr(audit, "command", scan)
    assert audit.main() == int(missing)
    text = summary.read_text()
    assert "平台限定略過：platform-only" in text
    assert ("未掃描匯出套件：missing" in text) == missing


@pytest.mark.parametrize(
    "error",
    [
        URLError("DEMO unavailable"),
        TimeoutError(),
        json.JSONDecodeError("DEMO invalid", "", 0),
    ],
)
@pytest.mark.parametrize("failures", [0, 1, 2, 3])
def test_osv_bounded_retries(
    audit: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
    failures: int,
    error: Exception,
) -> None:
    calls = []
    delays = []

    def fetch(*args: object, **kwargs: object) -> object:
        calls.append(args)
        if len(calls) <= failures:
            raise error
        return closing(
            StringIO(json.dumps({"database_specific": {"severity": "HIGH"}}))
        )

    monkeypatch.setattr(audit, "urlopen", fetch)
    monkeypatch.setattr(audit.time, "sleep", delays.append)
    if failures == 3:
        with pytest.raises(type(error)):
            audit.osv_severity(VID)
    else:
        assert audit.osv_severity(VID) == "high"
        assert audit.osv_severity(VID) == "high"
    assert len(calls) == min(failures + 1, 3)
    assert delays == [1, 2][: min(failures, 2)]
