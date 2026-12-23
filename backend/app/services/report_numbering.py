"""RPT-R10：畫面與產物共用的文件識別文字。"""

import unicodedata


def normalize_number(value: str) -> str:
    """省略首尾空白、統一全半形；保留使用者選擇的大小寫顯示。"""
    return unicodedata.normalize("NFKC", value).strip()


def number_key(value: str) -> str:
    """建立跨資料庫一致的視覺重複比較鍵。"""
    return normalize_number(value).casefold()


def revision_label(revision: int) -> str:
    """第 1 版為 A，Z 後接 AA，內部 revision 仍是整數。"""
    label = ""
    while revision > 0:
        revision, remainder = divmod(revision - 1, 26)
        label = chr(65 + remainder) + label
    return label
