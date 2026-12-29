"""RPT-AC16：不依賴本機 Office 的程序生命週期與失敗隔離驗收。"""

import logging
import os
import struct
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from typing import Literal
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import pytest

import app.services.report_pdf as report_pdf
from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf

# 假字型盤點的 autouse fixture 會蓋掉模組屬性，先留下真函式供專用節點測。
_REAL_NOTO_FONT_INSTALLED = report_pdf._noto_font_installed


@pytest.fixture(autouse=True)
def _fake_pdf_font_inventory(monkeypatch: pytest.MonkeyPatch):
    """假轉檔工具不依賴主機字型；缺字型另由專用節點驗證。"""
    monkeypatch.setattr(report_pdf, "_noto_font_installed", lambda: True)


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
    return convert_docx_to_pdf(data, temporary_root=tmp_path, executable=tool)


def _docx_with_shapes() -> bytes:
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr(
            "word/header1.xml",
            '<w:hdr xmlns:w="w" xmlns:v="urn:schemas-microsoft-com:vml">'
            '<w:p><w:pict><v:shape id="InspectFlowPreviewWatermark12"/>'
            '<v:shape id="InspectFlowPreviewWatermark12x"/>'
            '<v:shape id="InspectFlowPreviewWatermark0"/>'
            '<v:shape id="UserShape"/><w:t>PREVIEW</w:t></w:pict></w:p>'
            "</w:hdr>",
        )
        archive.writestr("word/footer1.xml", b"footer")
        archive.writestr("word/document.xml", b"body")
    return output.getvalue()


def _zip_with_header(content: bytes, compression: int = ZIP_STORED) -> bytes:
    output = BytesIO()
    with ZipFile(output, "w", compression=compression) as archive:
        archive.writestr("word/header1.xml", content)
    return output.getvalue()


def _zip_with_entries(entries: list[tuple[str, bytes]]) -> bytes:
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, content in entries:
            archive.writestr(name, content)
    return output.getvalue()


def _encrypted_zip_entry(data: bytes) -> bytes:
    result = bytearray(data)
    local = result.index(b"PK\x03\x04")
    with ZipFile(BytesIO(data)) as archive:
        central = archive.start_dir
    for offset in (local + 6, central + 8):
        flags = struct.unpack_from("<H", result, offset)[0]
        struct.pack_into("<H", result, offset, flags | 1)
    return bytes(result)


def _unsupported_zip_compression(data: bytes) -> bytes:
    result = bytearray(data)
    local = result.index(b"PK\x03\x04")
    with ZipFile(BytesIO(data)) as archive:
        central = archive.start_dir
    struct.pack_into("<H", result, local + 8, 99)
    struct.pack_into("<H", result, central + 10, 99)
    return bytes(result)


def _corrupt_deflate_stream(data: bytes) -> bytes:
    result = bytearray(data)
    local = result.index(b"PK\x03\x04")
    compressed_size = struct.unpack_from("<I", result, local + 18)[0]
    filename_size = struct.unpack_from("<H", result, local + 26)[0]
    extra_size = struct.unpack_from("<H", result, local + 28)[0]
    start = local + 30 + filename_size + extra_size
    result[start : start + compressed_size] = b"\xff" * compressed_size
    return bytes(result)


def test_preview_copy_removes_only_renderer_shape_and_preserves_source():
    from app.services.report_pdf import _preview_docx_copy

    source = _docx_with_shapes()
    original = bytes(source)
    rewritten = _preview_docx_copy(source)
    assert source == original
    with ZipFile(BytesIO(rewritten)) as archive:
        header = archive.read("word/header1.xml").decode()
        assert 'id="InspectFlowPreviewWatermark12"' not in header
        assert 'id="InspectFlowPreviewWatermark12x"' in header
        assert 'id="InspectFlowPreviewWatermark0"' not in header
        assert 'id="UserShape"' in header
        assert "PREVIEW" in header
        assert archive.read("word/footer1.xml") == b"footer"
        assert archive.read("word/document.xml") == b"body"


def test_conversion_copy_maps_v2_fonts_without_mutating_source():
    from app.services.report_pdf import _conversion_docx_copy

    content = BytesIO()
    with ZipFile(content, "w") as archive:
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/'
            'wordprocessingml/2006/main"><w:rPr><w:rFonts '
            'w:ascii="Microsoft JhengHei" '
            'w:eastAsia="Microsoft JhengHei"/></w:rPr></w:document>',
            compress_type=ZIP_DEFLATED,
        )
        archive.writestr(
            "word/fontTable.xml",
            '<w:fonts xmlns:w="http://schemas.openxmlformats.org/'
            'wordprocessingml/2006/main"><w:font '
            'w:name="Microsoft JhengHei"><w:altName w:val="PingFang TC"/>'
            '<w:family w:val="swiss"/></w:font></w:fonts>',
            compress_type=ZIP_DEFLATED,
        )
        archive.writestr(
            "word/header1.xml",
            '<w:hdr xmlns:w="http://schemas.openxmlformats.org/'
            'wordprocessingml/2006/main" '
            'xmlns:v="urn:schemas-microsoft-com:vml"><w:p><w:r><w:pict>'
            '<v:shape id="InspectFlowPreviewWatermark1"><v:textpath '
            'style="font-family:&quot;Microsoft JhengHei&quot;;'
            'font-size:48pt" '
            'string="預覽 PREVIEW"/></v:shape></w:pict></w:r></w:p></w:hdr>',
            compress_type=ZIP_DEFLATED,
        )
    source = content.getvalue()

    formal = _conversion_docx_copy(source, preview=False)
    preview = _conversion_docx_copy(source, preview=True)
    assert source == content.getvalue()
    for converted, is_preview in ((formal, False), (preview, True)):
        with ZipFile(BytesIO(converted)) as archive:
            document_xml = archive.read("word/document.xml")
            font_table = archive.read("word/fontTable.xml")
            header = archive.read("word/header1.xml")
            assert b'w:ascii="Noto Sans CJK TC"' in document_xml
            assert b'w:eastAsia="Noto Sans CJK TC"' in document_xml
            assert b'w:name="Noto Sans CJK TC"' in font_table
            assert b'w:altName w:val="Noto Sans CJK TC"' in font_table
            assert b"PingFang TC" not in font_table
            if is_preview:
                assert b"InspectFlowPreviewWatermark" not in header
            else:
                assert b"InspectFlowPreviewWatermark1" in header
                assert b"Noto Sans CJK TC" in header


def test_conversion_copy_maps_jhenghei_in_custom_template_parts():
    """RPT-R17：自訂樣板只要指定正黑體，樣式與頁尾也映射，其他字型不動。"""
    from app.services.report_pdf import _conversion_docx_copy

    word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    content = BytesIO()
    with ZipFile(content, "w") as archive:
        archive.writestr(
            "word/styles.xml",
            f'<w:styles xmlns:w="{word}"><w:style><w:rPr><w:rFonts '
            'w:ascii="Microsoft JhengHei" w:hAnsi="Microsoft JhengHei" '
            'w:eastAsia="Microsoft JhengHei" w:cs="Microsoft JhengHei"/>'
            "</w:rPr></w:style><w:style><w:rPr><w:rFonts "
            'w:ascii="Arial" w:eastAsia="DFKai-SB"/></w:rPr></w:style>'
            "</w:styles>",
            compress_type=ZIP_DEFLATED,
        )
        archive.writestr(
            "word/footer2.xml",
            f'<w:ftr xmlns:w="{word}"><w:p><w:r><w:rPr><w:rFonts '
            'w:eastAsia="Microsoft JhengHei"/></w:rPr></w:r></w:p></w:ftr>',
            compress_type=ZIP_DEFLATED,
        )
    source = content.getvalue()
    for preview in (False, True):
        converted = _conversion_docx_copy(source, preview=preview)
        with ZipFile(BytesIO(converted)) as archive:
            styles = archive.read("word/styles.xml")
            footer = archive.read("word/footer2.xml")
        assert b"Microsoft JhengHei" not in styles + footer
        assert styles.count(b'="Noto Sans CJK TC"') == 4
        assert b'w:ascii="Arial"' in styles
        assert b'w:eastAsia="DFKai-SB"' in styles
        assert b'w:eastAsia="Noto Sans CJK TC"' in footer
    assert b"Microsoft JhengHei" in ZipFile(BytesIO(source)).read(
        "word/styles.xml"
    )


def test_pdf_conversion_rejects_missing_exact_noto_font(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(report_pdf, "_noto_font_installed", lambda: False)
    with pytest.raises(PdfConversionError, match="unavailable"):
        convert_docx_to_pdf(
            b"docx", temporary_root=tmp_path, executable="soffice"
        )
    assert list(tmp_path.iterdir()) == []


def _fake_fc_list(monkeypatch: pytest.MonkeyPatch, outcome):
    """以 outcome 取代 fc-list；例外實例就丟出，其餘當作標準輸出位元組。"""
    calls = []

    def run(command, **kwargs):
        calls.append((command, kwargs))
        if isinstance(outcome, BaseException):
            raise outcome
        return subprocess.CompletedProcess(command, 0, outcome, b"")

    monkeypatch.setattr(report_pdf.subprocess, "run", run)
    return calls


def test_noto_font_check_accepts_exact_family_with_existing_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    font = tmp_path / "NotoSansCJK-Regular.ttc"
    font.write_bytes(b"font")
    output = (
        "Noto Serif CJK TC\t/missing/serif.ttc\n"
        f"Noto Sans CJK TC,Noto Sans CJK TC Regular\t{font}\n"
    ).encode()
    calls = _fake_fc_list(monkeypatch, output)
    assert _REAL_NOTO_FONT_INSTALLED() is True
    # 查詢必須有逾時上限，卡住的 fontconfig 不能拖住轉檔。
    assert calls[0][1]["timeout"] > 0


def test_noto_font_check_rejects_empty_output(
    monkeypatch: pytest.MonkeyPatch,
):
    _fake_fc_list(monkeypatch, b"")
    assert _REAL_NOTO_FONT_INSTALLED() is False


def test_noto_font_check_rejects_family_whose_file_is_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    missing = tmp_path / "gone.ttc"
    _fake_fc_list(monkeypatch, f"Noto Sans CJK TC\t{missing}\n".encode())
    assert _REAL_NOTO_FONT_INSTALLED() is False


def test_noto_font_check_rejects_similar_family_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    font = tmp_path / "other.ttc"
    font.write_bytes(b"font")
    _fake_fc_list(
        monkeypatch, f"Noto Sans CJK JP\t{font}\nNoto Sans\t{font}\n".encode()
    )
    assert _REAL_NOTO_FONT_INSTALLED() is False


@pytest.mark.parametrize(
    "failure",
    [
        subprocess.CalledProcessError(1, "fc-list"),
        subprocess.TimeoutExpired("fc-list", 10),
        FileNotFoundError("fc-list"),
        PermissionError("fc-list"),
    ],
    ids=["nonzero-exit", "timeout", "command-not-found", "not-executable"],
)
def test_noto_font_check_treats_query_failure_as_unavailable(
    monkeypatch: pytest.MonkeyPatch, failure: BaseException
):
    _fake_fc_list(monkeypatch, failure)
    assert _REAL_NOTO_FONT_INSTALLED() is False


def test_noto_font_check_treats_undecodable_output_as_unavailable(
    monkeypatch: pytest.MonkeyPatch,
):
    _fake_fc_list(monkeypatch, b"Noto Sans CJK TC\t/\xff\xfe\n")
    assert _REAL_NOTO_FONT_INSTALLED() is False


def test_noto_font_check_failure_surfaces_as_unavailable_conversion(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(
        report_pdf, "_noto_font_installed", _REAL_NOTO_FONT_INSTALLED
    )
    _fake_fc_list(monkeypatch, subprocess.TimeoutExpired("fc-list", 10))
    with pytest.raises(PdfConversionError, match="unavailable"):
        convert_docx_to_pdf(
            b"docx", temporary_root=tmp_path, executable="soffice"
        )


def test_formal_conversion_keeps_input_bytes_and_omits_watermark_filter(
    tmp_path: Path,
):
    source = _docx_with_shapes()
    original_source = bytes(bytearray(source))
    tool = _tool(
        tmp_path,
        "assert 'pdf:writer_pdf_Export' in sys.argv\n"
        "assert not any('Watermark' in arg for arg in sys.argv)\n"
        "assert (root / 'input.docx').read_bytes() == "
        f"{source!r}\n"
        "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n%%EOF')\n",
    )
    result = convert_docx_to_pdf(
        source, temporary_root=tmp_path, executable=tool, preview=False
    )
    assert source == original_source
    assert result == b"%PDF-1.7\n%%EOF"


def test_preview_conversion_passes_native_watermark_filter(tmp_path: Path):
    source = _docx_with_shapes()
    original_source = bytes(bytearray(source))
    tool = _tool(
        tmp_path,
        "import json\n"
        "option = next(arg for arg in sys.argv "
        "if 'writer_pdf_Export:' in arg)\n"
        "filter_options = json.loads(option.split(':', 2)[2])\n"
        "assert filter_options['Watermark']['value'] == '預覽 PREVIEW'\n"
        "assert filter_options['WatermarkRotateAngle']['value'] == '450'\n"
        "assert filter_options['WatermarkFontHeight']['value'] == '48'\n"
        "assert filter_options['WatermarkFontName']['value'] == "
        "'Noto Sans CJK TC'\n"
        "assert filter_options['WatermarkColor']['value'] == '14277081'\n"
        "assert (root / 'input.docx').read_bytes() != "
        f"{source!r}\n"
        "(root / 'input.pdf').write_bytes(b'%PDF-1.7\\n%%EOF')\n",
    )
    result = convert_docx_to_pdf(
        source, temporary_root=tmp_path, executable=tool, preview=True
    )
    assert source == original_source
    assert result == b"%PDF-1.7\n%%EOF"


@pytest.mark.parametrize(
    "docx",
    [
        _encrypted_zip_entry(_zip_with_header(b"<header/>")),
        _unsupported_zip_compression(_zip_with_header(b"<header/>")),
        _corrupt_deflate_stream(
            _zip_with_header(b"<header>payload</header>", ZIP_DEFLATED)
        ),
    ],
    ids=["encrypted", "unsupported-compression", "bad-deflate"],
)
def test_preview_zip_read_errors_use_conversion_error(
    tmp_path: Path, docx: bytes
):
    with pytest.raises(PdfConversionError) as error:
        convert_docx_to_pdf(
            docx,
            preview=True,
            temporary_root=tmp_path,
            executable=str(tmp_path / "must-not-run"),
        )
    assert error.value.reason == "conversion"


def test_preview_rejects_oversized_zip_entry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import app.services.report_pdf as report_pdf

    monkeypatch.setattr(report_pdf, "_MAX_PREVIEW_ZIP_ENTRY_BYTES", 4)
    with pytest.raises(PdfConversionError) as error:
        convert_docx_to_pdf(
            _zip_with_header(b"<header/>"),
            preview=True,
            temporary_root=tmp_path,
            executable=str(tmp_path / "must-not-run"),
        )
    assert error.value.reason == "conversion"


def test_preview_checks_total_metadata_before_decompression(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import app.services.report_pdf as report_pdf

    docx = _zip_with_entries(
        [("word/a.bin", b"12345"), ("word/b.bin", b"67890")]
    )
    monkeypatch.setattr(report_pdf, "_MAX_PREVIEW_ZIP_ENTRY_BYTES", 8)
    monkeypatch.setattr(report_pdf, "_MAX_PREVIEW_ZIP_TOTAL_BYTES", 8)

    def reject_read_before_preflight(
        self,
        name,
        mode: Literal["r", "w"] = "r",
        pwd=None,
        **kwargs,
    ):
        if mode == "r":
            raise AssertionError("ZIP entry opened before metadata preflight")
        return original_open(self, name, mode, pwd, **kwargs)

    original_open = ZipFile.open
    monkeypatch.setattr(ZipFile, "open", reject_read_before_preflight)
    with pytest.raises(PdfConversionError) as error:
        convert_docx_to_pdf(
            docx,
            preview=True,
            temporary_root=tmp_path,
            executable=str(tmp_path / "must-not-run"),
        )
    assert error.value.reason == "conversion"


def test_preview_bounds_actual_aggregate_zip_reads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import app.services.report_pdf as report_pdf

    docx = _zip_with_entries([("word/a.bin", b"a"), ("word/b.bin", b"b")])
    with ZipFile(BytesIO(docx)) as archive:
        assert all(info.file_size == 1 for info in archive.infolist())
    monkeypatch.setattr(report_pdf, "_MAX_PREVIEW_ZIP_ENTRY_BYTES", 8)
    monkeypatch.setattr(report_pdf, "_MAX_PREVIEW_ZIP_TOTAL_BYTES", 4)
    read_sizes: list[int] = []
    original_open = ZipFile.open

    class ExpandedEntry(BytesIO):
        def read(self, size: int = -1) -> bytes:
            read_sizes.append(size)
            return super().read(size)

    def expanded_open(
        self,
        name,
        mode: Literal["r", "w"] = "r",
        pwd=None,
        **kwargs,
    ):
        if mode == "r":
            return ExpandedEntry(b"x" * 3)
        return original_open(self, name, mode, pwd, **kwargs)

    monkeypatch.setattr(ZipFile, "open", expanded_open)
    with pytest.raises(PdfConversionError) as error:
        convert_docx_to_pdf(
            docx,
            preview=True,
            temporary_root=tmp_path,
            executable=str(tmp_path / "must-not-run"),
        )
    assert error.value.reason == "conversion"
    assert read_sizes == [5, 2]


def test_bad_zip_keeps_conversion_error_contract(tmp_path: Path):
    with pytest.raises(PdfConversionError) as error:
        convert_docx_to_pdf(b"bad zip", preview=True, temporary_root=tmp_path)
    assert error.value.reason == "conversion"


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


def test_timeout_is_recorded_for_the_administrator(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
):
    """逾時要在日誌看得出來，且不帶文件內容、檔名或路徑。"""
    tool = _tool(tmp_path, "time.sleep(60)\n")
    with (
        caplog.at_level(logging.WARNING, logger="app.services.report_pdf"),
        pytest.raises(PdfConversionError) as error,
    ):
        convert_docx_to_pdf(
            b"docx",
            executable=tool,
            temporary_root=tmp_path,
            timeout_seconds=0.2,
        )
    assert error.value.reason == "timeout"
    (record,) = caplog.records
    message = record.getMessage()
    assert "逾時" in message and "limit_seconds=0.2" in message
    assert "docx_bytes=4" in message
    assert str(tmp_path) not in message

    caplog.clear()
    with pytest.raises(PdfConversionError):
        _convert(tmp_path, _tool(tmp_path, "sys.exit(1)\n"))
    assert not caplog.records


@pytest.mark.parametrize("timeout", [True, False])
def test_process_group_is_cleaned_on_timeout_and_success(
    tmp_path: Path, timeout: bool, monkeypatch: pytest.MonkeyPatch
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
    original_wait = subprocess.Popen.wait
    ready_processes: set[int] = set()

    def wait_after_child_is_ready(
        process: subprocess.Popen[bytes], timeout: float | None = None
    ) -> int:
        # 負載下先等 fork 寫好子程序 PID，再開始真正的一秒逾時計時，
        # 避免把工具啟動延遲誤判為群組清理失敗。
        if (
            timeout is not None
            and process.pid is not None
            and process.pid not in ready_processes
            and isinstance(process.args, list)
            and process.args[0] == tool
        ):
            deadline = time.monotonic() + 10
            child = None
            while child is None and time.monotonic() < deadline:
                try:
                    candidate = int(pidfile.read_text())
                    if candidate > 0:
                        child = candidate
                        break
                except (FileNotFoundError, ValueError):
                    pass
                if process.poll() is not None:
                    pytest.fail("tool exited before its child became ready")
                time.sleep(0.01)
            assert child is not None, "child process did not become ready"
            ready_processes.add(process.pid)
        return original_wait(process, timeout=timeout)

    monkeypatch.setattr(subprocess.Popen, "wait", wait_after_child_is_ready)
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
