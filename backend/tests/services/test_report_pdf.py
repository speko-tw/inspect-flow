"""RPT-AC16：不依賴本機 Office 的程序生命週期與失敗隔離驗收。"""

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf


def _tool(tmp_path: Path, body: str) -> str:
    script = tmp_path / "office"
    script.write_text(
        f"#!{sys.executable}\n"
        "import os, sys, time\n"
        "from pathlib import Path\n"
        "root = Path.cwd()\n" + body
    )
    script.chmod(0o700)
    return str(script)


def _convert(tmp_path: Path, tool: str, data: bytes = b"docx") -> bytes:
    return convert_docx_to_pdf(
        data, temporary_root=tmp_path, executable=tool, timeout_seconds=3
    )


def test_success_isolates_home_profile_and_cleans_workspace(tmp_path: Path):
    """可寫路徑全部在單次 workspace，檔名與使用者輸入互不影響。"""
    tool = _tool(
        tmp_path,
        "assert Path(os.environ['HOME']).parent == root\n"
        "assert Path(os.environ['TMPDIR']) == root\n"
        "profile = root / 'profile/user/registrymodifications.xcu'\n"
        "assert '<value>3</value>' in profile.read_text()\n"
        "assert (root / 'profile').as_uri() in sys.argv[1]\n"
        "assert '--headless' in sys.argv\n"
        "data = (root / 'input.docx').read_bytes()\n"
        "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n' + data"
        " + b'\\n%%EOF\\n')\n",
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(lambda data: _convert(tmp_path, tool, data), [b"A", b"B"])
        )
    assert results == [b"%PDF-1.7\nA\n%%EOF\n", b"%PDF-1.7\nB\n%%EOF\n"]
    assert list(tmp_path.glob("report-pdf-*")) == []


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ("sys.exit(1)\n", "conversion"),
        ("pass\n", "invalid_pdf"),
        ("(root / 'input.pdf').write_bytes(b'broken')\n", "invalid_pdf"),
        (
            "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\npartial')\n",
            "invalid_pdf",
        ),
        (
            "(root / 'input.pdf').symlink_to(root / 'input.docx')\n",
            "invalid_pdf",
        ),
        (
            "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n%%EOF')\n"
            "sys.exit(2)\n",
            "conversion",
        ),
    ],
)
def test_failed_conversion_never_returns_partial_pdf(
    tmp_path: Path, body: str, reason: str
):
    tool = _tool(tmp_path, body)
    with pytest.raises(PdfConversionError) as error:
        _convert(tmp_path, tool)
    assert error.value.reason == reason
    assert list(tmp_path.glob("report-pdf-*")) == []
    # 使用另一工具重試成功，前次半成品沒有污染新嘗試。
    tool = _tool(
        tmp_path,
        "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n%%EOF')\n",
    )
    assert _convert(tmp_path, tool).endswith(b"%%EOF")


def test_missing_executable_and_workspace_have_distinct_reasons(
    tmp_path: Path,
):
    with pytest.raises(PdfConversionError, match="unavailable"):
        _convert(tmp_path, str(tmp_path / "missing-office"))
    with pytest.raises(PdfConversionError, match="workspace"):
        convert_docx_to_pdf(b"docx", temporary_root=tmp_path / "missing")
    assert list(tmp_path.glob("report-pdf-*")) == []


@pytest.mark.parametrize("timeout", [0, -1, float("inf"), float("nan")])
def test_invalid_timeout_is_rejected(timeout: float):
    with pytest.raises(ValueError):
        convert_docx_to_pdf(b"docx", timeout_seconds=timeout)


@pytest.mark.parametrize("timeout", [True, False])
def test_process_group_is_cleaned_on_timeout_and_success(
    tmp_path: Path, timeout: bool
):
    """真實 fork 子程序證明清理群組，而非只終止啟動腳本。"""
    pidfile = tmp_path / "child.pid"
    tool = _tool(
        tmp_path,
        "child = os.fork()\n"
        "if child == 0:\n"
        "    time.sleep(60)\n"
        "    sys.exit(0)\n"
        f"Path({str(pidfile)!r}).write_text(str(child))\n"
        + (
            "time.sleep(60)\n"
            if timeout
            else "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n%%EOF')\n"
        ),
    )
    if timeout:
        with pytest.raises(PdfConversionError, match="timeout"):
            convert_docx_to_pdf(
                b"docx",
                executable=tool,
                temporary_root=tmp_path,
                timeout_seconds=1,
            )
    else:
        _convert(tmp_path, tool)
    child = int(pidfile.read_text())
    try:
        # ps 成功且可辨識本程序，避免將壞探針的空輸出誤認已清理。
        probe = subprocess.run(
            ["ps", "-o", "stat=", "-p", str(os.getpid())],
            check=True,
            capture_output=True,
            text=True,
        )
        assert probe.stdout.strip()
        status = subprocess.run(
            ["ps", "-o", "stat=", "-p", str(child)],
            capture_output=True,
            text=True,
        )
        assert status.returncode in (0, 1)
        assert not status.stdout.strip() or "Z" in status.stdout
        assert list(tmp_path.glob("report-pdf-*")) == []
    finally:
        try:
            os.kill(child, 9)
        except ProcessLookupError:
            pass
