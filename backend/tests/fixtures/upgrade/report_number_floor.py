"""報告編號高水位的參考演算法（RPT-R43）。

0.8.0 的 M2 在清空報告資料列之前，要把已出現過的文件編號（含已釋放、
手改過者）併入 ``report_sequences``，讓升級後的自動配號不會撞號。
規格把演算法寫死，這裡用純 Python 照實作一份，給測試當「正確答案」：
M2 完成後各範圍的高水位必須不小於這裡算出的值（多推高只會跳號，
不會重號，所以是下限而非等號）。不依賴應用程式模型。
"""

import json
import re
import unicodedata
from collections.abc import Iterable, Mapping

_INT_MAX = 2_147_483_647
_LEGACY = re.compile(r"rpt-[0-9]{6}")
_DIGITS = re.compile(r"[0-9]+")


def scope_key(system: str, document_type: str) -> str:
    """RPT-R43：每一段各自正規化，保留代碼與類型可為空的解讀。"""
    return json.dumps(
        [
            unicodedata.normalize("NFKC", part).strip().casefold()
            for part in (system, document_type)
        ],
        ensure_ascii=False,
        separators=(",", ":"),
    )


def required_high_water(
    numbers: Mapping[str, Iterable[str]],
) -> dict[tuple[str, str], int]:
    """專案代稱 -> 文件編號清單，回傳 (專案, scope_key) -> 最低高水位。"""
    floor: dict[tuple[str, str], int] = {}

    def raise_to(project: str, key: str, value: int) -> None:
        floor[(project, key)] = max(floor.get((project, key), 0), value)

    for project, project_numbers in numbers.items():
        for number in project_numbers:
            text = unicodedata.normalize("NFKC", number).strip().casefold()
            parts = text.split("-")
            tail = parts[-1]
            if not _DIGITS.fullmatch(tail) or int(tail) > _INT_MAX:
                continue
            serial = int(tail)
            if len(parts) >= 3:
                raise_to(project, scope_key(parts[-3], parts[-2]), serial)
            if len(parts) >= 2:
                raise_to(project, scope_key("", parts[-2]), serial)
            if len(parts) >= 2:
                raise_to(project, scope_key(parts[-2], ""), serial)
            raise_to(project, scope_key("", ""), serial)
            if _LEGACY.fullmatch(text):
                raise_to(project, "", serial)
    return floor
