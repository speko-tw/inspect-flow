"""RPT-R17：在客戶主機隔離執行 LibreOffice，失敗不回傳半成品。"""

from __future__ import annotations

import math
import os
import signal
import subprocess
import tempfile
from pathlib import Path
from typing import Literal

ConversionFailure = Literal[
    "workspace", "unavailable", "timeout", "conversion", "invalid_pdf"
]


class PdfConversionError(RuntimeError):
    """供 pipeline 辨識並重試的轉換錯誤，不揭露文件或工具輸出。"""

    def __init__(self, reason: ConversionFailure) -> None:
        self.reason = reason
        super().__init__(f"PDF conversion failed: {reason}")


def convert_docx_to_pdf(
    docx: bytes,
    *,
    timeout_seconds: float = 60,
    temporary_root: Path = Path("/tmp"),
    executable: str = "libreoffice",
) -> bytes:
    """將受信任 renderer 的 DOCX 轉為 PDF；逾時或無有效檔案即拒絕。

    呼叫端負責 Report 狀態及 Storage；本函式不寫資料庫、不發布產物。
    timeout 限制工具執行時間，HOME/profile/輸入輸出均於離開時清除。
    """
    if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be finite and positive")
    try:
        # 不使用 /app 或使用者既有 profile，支援 read_only 根目錄及併發。
        with tempfile.TemporaryDirectory(
            prefix="report-pdf-", dir=temporary_root
        ) as directory:
            return _convert(docx, Path(directory), executable, timeout_seconds)
    except OSError:
        raise PdfConversionError("workspace") from None


def _convert(
    docx: bytes, workspace: Path, executable: str, timeout: float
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
    source.write_bytes(docx)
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
        process = subprocess.Popen(
            [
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
            ],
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
