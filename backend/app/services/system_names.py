"""系統名稱的唯一正規化（SHT-R05、R80）。

建立（沿用同名系統的寫法）、矩陣與統計的分組、清單篩選都用這一個函式，
全形與半形、大小寫、前後空白視為同一個名稱。在程式內做而不用資料庫的
`lower()`：SQLite 的 `lower()` 只處理 ASCII，結果會和 PostgreSQL 不同。
"""

from __future__ import annotations

import unicodedata
from collections.abc import Iterable


def normalize_system_name(value: str) -> str:
    """NFKC（全半形）、去前後空白、casefold（大小寫）。"""
    return unicodedata.normalize("NFKC", value).strip().casefold()


def same_system(left: str, right: str) -> bool:
    return normalize_system_name(left) == normalize_system_name(right)


def matching_names(stored: Iterable[str], wanted: str) -> list[str]:
    """已存的系統名稱中，和 `wanted` 正規化後相同者（原樣的拼法）。"""
    key = normalize_system_name(wanted)
    return [name for name in stored if normalize_system_name(name) == key]
