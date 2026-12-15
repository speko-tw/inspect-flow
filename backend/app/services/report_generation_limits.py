"""報告產製的並行上限：保護 LibreOffice 行程與主機記憶體。

上限只作用於單一應用程式行程（多個 worker 各自計算）。超過上限時
立即拒絕而不排隊，避免請求佔住 threadpool 執行緒等候，也讓使用者
得到明確、可重試的回應。
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal
from uuid import UUID

# 每次產製都會啟動一個 LibreOffice 行程（最長 60 秒、數百 MB 記憶體）；
# 客戶主機規格不大，同時 2 個是吞吐量與資源占用的折衷。
MAX_CONCURRENT_GENERATIONS = 2
# 單一使用者同時只需要一次產製；連點或重送不應吃掉全站名額。
MAX_GENERATIONS_PER_USER = 1
# 建議用戶端多久後重試；與 PDF 轉換的典型耗時同量級。
RETRY_AFTER_SECONDS = 10

_lock = threading.Lock()
_active_total = 0
_active_by_user: dict[UUID, int] = {}


class GenerationBusyError(RuntimeError):
    """已達並行上限；`scope` 指出是個人或全站名額用盡。"""

    def __init__(self, scope: Literal["user", "server"]) -> None:
        self.scope = scope
        super().__init__(f"report generation busy: {scope}")


@contextmanager
def generation_slot(user_id: UUID) -> Iterator[None]:
    """取得一個產製名額，離開時（含例外）一定歸還。"""
    global _active_total
    with _lock:
        if _active_by_user.get(user_id, 0) >= MAX_GENERATIONS_PER_USER:
            raise GenerationBusyError("user")
        if _active_total >= MAX_CONCURRENT_GENERATIONS:
            raise GenerationBusyError("server")
        _active_total += 1
        _active_by_user[user_id] = _active_by_user.get(user_id, 0) + 1
    try:
        yield
    finally:
        with _lock:
            _active_total -= 1
            remaining = _active_by_user[user_id] - 1
            if remaining:
                _active_by_user[user_id] = remaining
            else:
                del _active_by_user[user_id]
