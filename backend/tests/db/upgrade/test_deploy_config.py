"""部署設定不得預設開啟重置旗標（SHT-R13）。

``INSPECTFLOW_ALLOW_DOMAIN_RESET=1`` 只能在升級當次由維運手動設定。
若它被寫進 compose 或範例設定，每次啟動都會跳過保護閘門，查驗紀錄
就可能在沒有備份的情況下被刪除。
"""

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


def test_reset_flag_is_not_baked_into_deployment_files():
    files = _deployment_files()
    assert any(p.name == "compose.yaml" for p in files), "找不到 compose.yaml"
    offenders = []
    for path in files:
        try:
            content = path.read_text()
        except UnicodeDecodeError:
            continue
        for number, line in enumerate(content.splitlines(), start=1):
            stripped = line.strip()
            if _FLAG in stripped and not stripped.startswith("#"):
                offenders.append(f"{path.relative_to(_REPO)}:{number}")
    assert offenders == [], f"重置旗標不得進預設部署設定：{offenders}"
