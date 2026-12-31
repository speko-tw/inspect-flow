"""部署設定不得預設開啟重置旗標（SHT-R13）。

``INSPECTFLOW_ALLOW_DOMAIN_RESET=1`` 只能在升級當次由維運手動設定。
若它被寫進 compose 或範例設定，每次啟動都會跳過保護閘門，查驗紀錄
就可能在沒有備份的情況下被刪除。
"""

import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.sqlite_only

_REPO = Path(__file__).resolve().parents[4]
_FLAG = "INSPECTFLOW_ALLOW_DOMAIN_RESET"


def _deployment_files() -> list[Path]:
    patterns = (
        "compose*.y*ml",
        "deploy/**/*",
        "Dockerfile*",
        ".env*",
        "scripts/**/*.sh",
        "release/**/*",
    )
    found: set[Path] = set()
    for pattern in patterns:
        found.update(p for p in _REPO.glob(pattern) if p.is_file())
    return sorted(found)


def _reset_flag_uses(
    files: list[Path], root: Path
) -> tuple[list[tuple[str, str, int]], list[str]]:
    """只接受升級子命令內的單次 migration 參數。"""
    allowed = []
    offenders = []
    allowed_functions = {"prepare_copy", "activate_target"}
    allowed_line = f"-e {_FLAG}=1 migrate"
    run_prefix = "normal run --rm --no-deps -T \\"
    for path in files:
        try:
            lines = path.read_text().splitlines()
        except UnicodeDecodeError:
            continue
        relative = path.resolve().relative_to(root.resolve()).as_posix()
        function = None
        for index, line in enumerate(lines):
            stripped = line.strip()
            match = re.fullmatch(r"([A-Za-z_][A-Za-z0-9_]*)\(\) \{", stripped)
            if match:
                function = match.group(1)
            elif stripped == "}" and not line.startswith(" "):
                function = None
            if _FLAG not in stripped or stripped.startswith("#"):
                continue
            guarded = any(
                re.match(
                    r"if version_needs_new_tool(?:\s|\()",
                    previous.strip(),
                )
                for previous in lines[max(0, index - 6) : index]
            )
            is_allowed = (
                relative == "scripts/deploy/upgrade-site.sh"
                and stripped == allowed_line
                and index > 0
                and lines[index - 1].strip() == run_prefix
                and function in allowed_functions
                and guarded
            )
            if is_allowed:
                allowed.append((relative, function, index + 1))
            else:
                offenders.append(f"{relative}:{index + 1}")
    return allowed, offenders


def test_reset_flag_is_not_baked_into_deployment_files():
    files = _deployment_files()
    assert any(p.name == "compose.yaml" for p in files), "找不到 compose.yaml"
    allowed, offenders = _reset_flag_uses(files, _REPO)
    assert {item[1] for item in allowed} == {
        "prepare_copy",
        "activate_target",
    }
    assert len(allowed) == 2
    assert offenders == [], f"重置旗標不得進預設部署設定：{offenders}"


def test_reset_flag_scanner_rejects_persistent_or_wrong_scope(tmp_path):
    cases = {
        "compose.yaml": (
            f"services:\n  migrate:\n    environment:\n      {_FLAG}: '1'\n"
        ),
        "scripts/deploy/upgrade-site.sh": (
            "activate_target() {\n"
            f"  export {_FLAG}=1\n"
            "}\n"
            "baseline() {\n"
            '  if version_needs_new_tool "$VERSION"; then\n'
            "    normal run --rm --no-deps -T \\\n"
            f"      -e {_FLAG}=1 migrate\n"
            "  fi\n"
            "}\n"
        ),
        "scripts/deploy/another.sh": (
            f"prepare_copy() {{\n  -e {_FLAG}=1 migrate\n}}\n"
        ),
    }
    paths = []
    for relative, content in cases.items():
        path = tmp_path / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        paths.append(path)

    allowed, offenders = _reset_flag_uses(paths, tmp_path)

    assert allowed == []
    assert {item.split(":", 1)[0] for item in offenders} == set(cases)
