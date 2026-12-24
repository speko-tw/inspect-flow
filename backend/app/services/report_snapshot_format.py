"""#1270：報告快照的格式版本，以及「舊格式一律過期」的唯一判斷。

為什麼需要：快照保存產製當時的內容與來源雜湊。程式升級後，雜湊算法或
必印欄位可能已經不同；沒有版本就分不出「系統更新」與「有人改過資料」，
舊預覽甚至可以直接核發，讓正式檔印出舊格式的版次（#1270）。

什麼時候要把 ``SNAPSHOT_FORMAT_VERSION`` 加 1：

- 快照的欄位新增、移除、改名，或同一欄位的意義改變。
- 來源修訂雜湊的輸入或範圍改變（``scoped_revision_hash``）。
- 同一份快照印出來的正式檔會不同，例如頁首多印一行：使用者核對過的
  預覽必須與核發的檔案一致。

只跟「已經發布」的版本比。還沒發布的多項改動共用同一個版本號；已隨
正式版發布的版本號不得沿用。發版前依 docs/release.md 的檢查項目確認。

版本紀錄：

- 沒有版本：v0.7.6 以前。
- 1：v0.7.7，第一個有版本的格式。
- v0.7.8 若再改報告內容，整版共用一次升版（2），不必每張 PR 各加 1。
"""

from collections.abc import Mapping
from typing import Any

SNAPSHOT_FORMAT_KEY = "format_version"
SNAPSHOT_FORMAT_VERSION = 1

# 清單、詳情與核發共用的說法；不得說成有人改過資料。
SYSTEM_UPDATED_MESSAGE = "系統已更新，請重新產生預覽"


def is_current_format(snapshot_data: Mapping[str, Any]) -> bool:
    """快照是否為目前格式；沒有版本或版本不同都不是。"""
    return snapshot_data.get(SNAPSHOT_FORMAT_KEY) == SNAPSHOT_FORMAT_VERSION
