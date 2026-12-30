"""RPT-R17：在客戶主機隔離執行 LibreOffice，失敗不回傳半成品。"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import signal
import subprocess
import tempfile
import zlib
from io import BytesIO
from pathlib import Path
from typing import Literal
from zipfile import BadZipFile, LargeZipFile, ZipFile

import lxml.etree as etree

logger = logging.getLogger(__name__)

ConversionFailure = Literal[
    "workspace", "unavailable", "timeout", "conversion", "invalid_pdf"
]


class PdfConversionError(RuntimeError):
    """供 pipeline 辨識並重試的轉換錯誤，不揭露文件或工具輸出。"""

    def __init__(self, reason: ConversionFailure) -> None:
        self.reason = reason
        super().__init__(f"PDF conversion failed: {reason}")


_VML = "urn:schemas-microsoft-com:vml"
_WATERMARK_ID = re.compile(r"^InspectFlowPreviewWatermark[0-9]+$")
_MAX_PREVIEW_ZIP_ENTRY_BYTES = 32 * 1024 * 1024
# 限制解壓總量，避免多個合法大小的 entry 累積耗盡記憶體。
_MAX_PREVIEW_ZIP_TOTAL_BYTES = 512 * 1024 * 1024
_SAFE_XML = etree.XMLParser(
    resolve_entities=False,
    no_network=True,
    remove_blank_text=False,
)
_WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_VML_NS = "urn:schemas-microsoft-com:vml"
_V2_DOCX_FONT = "Microsoft JhengHei"
_PDF_FONT = "Noto Sans CJK TC"
_PREVIEW_FONT_ALTERNATE = "PingFang TC"
# fc-list 正常在數秒內完成；卡住就視為字型不可用，不拖住轉檔。
_FONT_QUERY_TIMEOUT_SECONDS = 10


def _noto_font_installed() -> bool:
    """只接受 fontconfig 回報的精確字族與存在的字型檔。

    查詢失敗、逾時、輸出無法解碼或沒有 fc-list 時一律當成不可用，
    由呼叫端以 unavailable 失敗，不讓未處理例外穿出轉檔流程。
    """
    try:
        result = subprocess.run(
            ["fc-list", "--format=%{family}\t%{file}\n"],
            check=True,
            capture_output=True,
            timeout=_FONT_QUERY_TIMEOUT_SECONDS,
        )
        output = result.stdout.decode("utf-8")
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        return False
    for line in output.splitlines():
        family, separator, filename = line.partition("\t")
        families = {name.strip().casefold() for name in family.split(",")}
        if separator and _PDF_FONT.casefold() in families:
            try:
                if Path(filename).is_file():
                    return True
            except (OSError, ValueError):
                continue
    return False


def _rewrite_conversion_fonts(root) -> None:
    """只在轉換用副本將 v2 字型與其替代字型映射到封裝字型。"""
    for node in root.iter():
        if not isinstance(node.tag, str):
            continue
        name = etree.QName(node)
        if name.namespace == _WORD_NS and name.localname == "rFonts":
            for attribute in ("ascii", "hAnsi", "eastAsia", "cs"):
                key = f"{{{_WORD_NS}}}{attribute}"
                if node.get(key) == _V2_DOCX_FONT:
                    node.set(key, _PDF_FONT)
        elif name.namespace == _WORD_NS and name.localname == "font":
            key = f"{{{_WORD_NS}}}name"
            if node.get(key) == _V2_DOCX_FONT:
                node.set(key, _PDF_FONT)
        elif name.namespace == _WORD_NS and name.localname == "altName":
            key = f"{{{_WORD_NS}}}val"
            if node.get(key) in {_V2_DOCX_FONT, _PREVIEW_FONT_ALTERNATE}:
                node.set(key, _PDF_FONT)
        elif name.namespace == _VML_NS and name.localname == "textpath":
            style = node.get("style")
            if style:
                style = re.sub(
                    r"(?i)(font-family:\s*)(?:\"Microsoft JhengHei\"|"
                    r"'Microsoft JhengHei'|Microsoft JhengHei)",
                    rf"\g<1>{_PDF_FONT}",
                    style,
                )
                node.set("style", style)


def _conversion_docx_copy(docx: bytes, *, preview: bool) -> bytes:
    """安全轉換副本；原始 DOCX 與核發檔案不變。"""
    if not preview and not docx.startswith(b"PK"):
        return docx
    try:
        source = ZipFile(BytesIO(docx))
        output = BytesIO()
        changed = False
        with source, ZipFile(output, "w") as target:
            entries = source.infolist()
            metadata_total = 0
            for entry in entries:
                if entry.file_size > _MAX_PREVIEW_ZIP_ENTRY_BYTES:
                    raise PdfConversionError("conversion")
                metadata_total += entry.file_size
                if metadata_total > _MAX_PREVIEW_ZIP_TOTAL_BYTES:
                    raise PdfConversionError("conversion")
            actual_total = 0
            for entry in entries:
                remaining = _MAX_PREVIEW_ZIP_TOTAL_BYTES - actual_total
                read_limit = min(_MAX_PREVIEW_ZIP_ENTRY_BYTES, remaining)
                with source.open(entry) as zipped_entry:
                    content = zipped_entry.read(read_limit + 1)
                if len(content) > read_limit:
                    raise PdfConversionError("conversion")
                actual_total += len(content)
                is_header = (
                    re.fullmatch(r"word/header[0-9]*\.xml", entry.filename)
                    is not None
                )
                is_word_xml = entry.filename.startswith(
                    "word/"
                ) and entry.filename.endswith(".xml")
                needs_font_rewrite = is_word_xml and (
                    _V2_DOCX_FONT.encode() in content
                    or _PREVIEW_FONT_ALTERNATE.encode() in content
                )
                if (preview and is_header) or needs_font_rewrite:
                    root = etree.fromstring(content, parser=_SAFE_XML)
                    if preview and is_header:
                        for shape in root.iter(f"{{{_VML}}}shape"):
                            if _WATERMARK_ID.fullmatch(shape.get("id", "")):
                                shape.getparent().remove(shape)
                                changed = True
                    if needs_font_rewrite:
                        _rewrite_conversion_fonts(root)
                        changed = True
                    if (preview and is_header) or needs_font_rewrite:
                        content = etree.tostring(
                            root,
                            xml_declaration=True,
                            encoding="UTF-8",
                            standalone=True,
                        )
                target.writestr(entry, content)
        if not changed:
            return docx
        return output.getvalue()
    except PdfConversionError:
        raise
    except (
        BadZipFile,
        LargeZipFile,
        RuntimeError,
        NotImplementedError,
        EOFError,
        zlib.error,
        etree.XMLSyntaxError,
    ):
        raise PdfConversionError("conversion") from None


def _preview_docx_copy(docx: bytes) -> bytes:
    """只移除本系統的預覽浮水印並映射 PDF 字型。"""
    return _conversion_docx_copy(docx, preview=True)


def convert_docx_to_pdf(
    docx: bytes,
    *,
    preview: bool = False,
    timeout_seconds: float = 60,
    temporary_root: Path = Path("/tmp"),
    executable: str = "libreoffice",
) -> bytes:
    """將 DOCX 轉為 PDF；預覽輸入可能含管理者上傳的樣板。

    呼叫端負責 Report 狀態及 Storage；本函式不寫資料庫、不發布產物。
    timeout 限制工具執行時間，HOME/profile/輸入輸出均於離開時清除。
    """
    if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be finite and positive")
    if not _noto_font_installed():
        raise PdfConversionError("unavailable")
    try:
        # 不使用 /app 或使用者既有 profile，支援 read_only 根目錄及併發。
        with tempfile.TemporaryDirectory(
            prefix="report-pdf-", dir=temporary_root
        ) as directory:
            return _convert(
                docx, Path(directory), executable, timeout_seconds, preview
            )
    except OSError:
        raise PdfConversionError("workspace") from None


def _convert(
    docx: bytes,
    workspace: Path,
    executable: str,
    timeout: float,
    preview: bool,
) -> bytes:
    home = workspace / "home"
    home.mkdir()
    profile = workspace / "profile"
    profile.mkdir()
    # 即使上游驗證疏漏，轉換 profile 仍禁止文件巨集執行。
    (profile / "user").mkdir()
    (profile / "user/registrymodifications.xcu").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="MacroSecurityLevel" oor:op="fuse">'
        "<value>3</value></prop></item></oor:items>",
        encoding="utf-8",
    )
    source = workspace / "input.docx"
    conversion_input = _conversion_docx_copy(docx, preview=preview)
    source.write_bytes(conversion_input)
    environment = os.environ.copy()
    environment.update(
        HOME=str(home),
        TMPDIR=str(workspace),
        XDG_CACHE_HOME=str(home / "cache"),
        XDG_CONFIG_HOME=str(home / "config"),
        XDG_DATA_HOME=str(home / "data"),
        SAL_USE_VCLPLUGIN="svp",
    )
    try:
        command = [
            executable,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--infilter=Office Open XML Text",
            "--nologo",
            "--nodefault",
            "--norestore",
            "--convert-to",
            "pdf:writer_pdf_Export",
            "--outdir",
            str(workspace),
            str(source),
        ]
        if preview:
            filter_options = json.dumps(
                {
                    "Watermark": {
                        "type": "string",
                        "value": "預覽 PREVIEW",
                    },
                    "WatermarkColor": {
                        "type": "long",
                        "value": "14277081",
                    },
                    "WatermarkFontHeight": {
                        "type": "long",
                        "value": "48",
                    },
                    "WatermarkRotateAngle": {
                        "type": "long",
                        "value": "450",
                    },
                    "WatermarkFontName": {
                        "type": "string",
                        "value": "Noto Sans CJK TC",
                    },
                },
                ensure_ascii=False,
                separators=(",", ":"),
            )
            command[command.index("pdf:writer_pdf_Export")] = (
                "pdf:writer_pdf_Export:" + filter_options
            )
        process = subprocess.Popen(
            command,
            cwd=workspace,
            env=environment,
            stdin=subprocess.DEVNULL,
            # 文件文字可能出現在工具訊息，不保留到 log 或記憶體管線。
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError:
        raise PdfConversionError("unavailable") from None
    try:
        try:
            returncode = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            # 只記大小與上限，供判斷是照片太多還是主機忙碌；不記內容。
            logger.warning(
                "PDF 轉檔逾時 limit_seconds=%g docx_bytes=%d preview=%s",
                timeout,
                len(docx),
                preview,
            )
            raise PdfConversionError("timeout") from None
        if returncode != 0:
            raise PdfConversionError("conversion")
        output = workspace / "input.pdf"
        if not output.is_file() or output.is_symlink():
            raise PdfConversionError("invalid_pdf")
        pdf = output.read_bytes()
        # LibreOffice 可能 exit 0 卻未產檔；最低限度驗證檔頭與結尾。
        if not pdf.startswith(b"%PDF-") or not pdf.rstrip().endswith(b"%%EOF"):
            raise PdfConversionError("invalid_pdf")
        return pdf
    finally:
        # soffice 啟動腳本會衍生程序；成功、失敗與逾時皆清理整個群組。
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()
