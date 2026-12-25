"""RPT-R10：畫面與產物共用的文件識別文字。"""

import re
import unicodedata


def normalize_number(value: str) -> str:
    """省略首尾空白、統一全半形；保留使用者選擇的大小寫顯示。"""
    return unicodedata.normalize("NFKC", value).strip()


def number_key(value: str) -> str:
    """建立跨資料庫一致的視覺重複比較鍵。"""
    return normalize_number(value).casefold()


def serial_key(value: str) -> tuple[str, str, int] | None:
    """取編號結尾的（代碼、類型、流水號）；段數不足或結尾非數字回 None。

    RPT-R10：流水號只分代碼與類型。手填編號沒有存各段，只能由結尾三段
    判斷，因此只用來提醒「只有前綴或樓層不同」，不當成重複擋下。
    """
    segments = number_key(value).split("-")[-3:]
    if len(segments) < 3 or not re.fullmatch(r"[0-9]+", segments[2]):
        return None
    return segments[0], segments[1], int(segments[2])


def revision_label(revision: int) -> str:
    """第 1 版為 A，Z 後接 AA，內部 revision 仍是整數。"""
    label = ""
    while revision > 0:
        revision, remainder = divmod(revision - 1, 26)
        label = chr(65 + remainder) + label
    return label


def has_control_text(value: str, *, allow_whitespace: bool = False) -> bool:
    """是否含控制字元（含 NUL）；``allow_whitespace`` 放行換行與跳格。

    為什麼：NUL 會讓 PostgreSQL 的文字欄位寫入失敗而回 500，
    其他控制字元在報告與稽核裡沒有合理用途。
    """
    return any(
        unicodedata.category(char) == "Cc"
        and not (allow_whitespace and char in "\n\r\t")
        for char in value
    )


def has_invisible_text(value: str) -> bool:
    """是否含零寬、方向控制等看不見的格式字元（Unicode 類別 Cf／行段分隔）。

    文件編號靠肉眼比對，這類字元會讓兩個看起來一樣的號碼被當成不同。
    """
    return any(
        unicodedata.category(char) in {"Cf", "Zl", "Zp"} for char in value
    )
