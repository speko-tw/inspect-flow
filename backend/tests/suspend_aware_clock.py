"""扣除主機睡眠時間的測試用時鐘（#1203）。

本機完整檢查要跑約兩小時，期間主機若閒置睡眠，牆上時間醒來後會一次
跳過整段睡眠，單調時間（macOS 的 ``mach_absolute_time``、Linux 的
``CLOCK_MONOTONIC``）則不計睡眠。測試在睡眠前建立的登入狀態，醒來後
第一個請求就被 AUT-R15 的閒置期限判為逾時，回 401
``auth.not_authenticated``；產品規則正確，錯在測試的時間會跟著主機睡眠
跳躍。
"""

import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta

# 牆上時間比單調時間多前進超過此值才視為睡眠或校時跳躍；正常執行時
# 兩者同速前進，校時微調的差距遠小於一秒。
SUSPEND_THRESHOLD = timedelta(seconds=1)


class SuspendAwareClock:
    """回傳扣除主機睡眠時間後的 UTC 時間，供 ``app.db.clock`` 使用。

    沒有睡眠時，回傳值與 ``wall`` 完全相同，不改變任何測試看到的時間；
    偵測到牆上時間向前跳躍時，把跳躍量累計扣除，讓時間只隨測試行程實際
    執行而前進。向後的校時不補償，因為不會讓登入狀態提早逾時。
    測試用戶端會在其他執行緒處理請求，所以狀態更新需要上鎖。
    """

    def __init__(
        self,
        wall: Callable[[], datetime],
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._wall = wall
        self._monotonic = monotonic
        self._lock = threading.Lock()
        self._offset = timedelta(0)
        self._last_wall = wall()
        self._last_monotonic = monotonic()

    def __call__(self) -> datetime:
        with self._lock:
            wall = self._wall()
            monotonic = self._monotonic()
            elapsed = timedelta(seconds=monotonic - self._last_monotonic)
            jump = (wall - self._last_wall) - elapsed
            if jump > SUSPEND_THRESHOLD:
                self._offset += jump
            self._last_wall = wall
            self._last_monotonic = monotonic
            return wall - self._offset
