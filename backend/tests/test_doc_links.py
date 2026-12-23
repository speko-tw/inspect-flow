"""內部文件連結的正反案例；避免 CI 探針忽略失效片段。"""

import runpy
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

_SCRIPT = Path(__file__).parents[2] / "scripts/check-doc-links.py"
links = SimpleNamespace(**runpy.run_path(str(_SCRIPT)))


def test_empty_inventory_fails_instead_of_silently_passing(tmp_path):
    subprocess.run(["git", "init", "--quiet", str(tmp_path)], check=True)
    result = subprocess.run(
        [sys.executable, str(_SCRIPT), "--root", str(tmp_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 1
    assert "找不到版控 Markdown" in result.stdout


def test_anchors_include_explicit_ids_and_duplicate_heading_suffixes():
    assert links.anchors(
        '# `User` 與 **公司**\n# 重複\n# 重複\n# 重複-1\n<a id="stable"></a>\n'
    ) == {"user-與-公司", "重複", "重複-1", "重複-1-1", "stable"}


def test_internal_links_and_original_line_numbers(tmp_path):
    source = tmp_path / "source.md"
    target = tmp_path / "目標 file.md"
    target.write_text('# 查核\n<a id="stable"></a>\n', encoding="utf-8")
    source.write_text(
        "# 起點\n"
        "````md\n[範例](missing.md)\n```\n````\n"
        "[中文](%E7%9B%AE%E6%A8%99%20file.md#查核)\n"
        "[本頁](#起點)\n"
        "[ref]: <%E7%9B%AE%E6%A8%99%20file.md#stable>\n"
        "[外站](https://example.com/#remote)\n"
        "[壞片段](%E7%9B%AE%E6%A8%99%20file.md#不存在)\n"
        "[缺檔](missing.md)\n",
        encoding="utf-8",
    )
    errors = links.check(tmp_path, [source])
    assert len(errors) == 2
    assert errors[0].startswith("source.md:10: 找不到章節")
    assert errors[1] == "source.md:11: 找不到檔案 missing.md"
