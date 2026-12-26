"""逾期彙整的每日排程（ADM-R86）：app 內背景執行緒，不引入外部排程器。

每 30 秒檢查一次臺灣當地時間；到了設定的寄送時刻且是寄送星期，就為
當日排信一次。排信本身以資料庫唯一鍵冪等，因此重啟、改排程時刻或
多個程序同時執行都不會重寄；``_done`` 只是避免同一程序一整天重複掃描。
"""

import logging
import threading
from datetime import date, datetime

from sqlalchemy.orm import Session, sessionmaker

from app.db import clock
from app.db.engine import get_session_factory
from app.mail.overdue import enqueue_digests, global_overdue_enabled
from app.mail.settings import MailSettings
from app.services.overdue_sheets import taipei_local

logger = logging.getLogger(__name__)
CHECK_SECONDS = 30


class OverdueDigestScheduler:
    """寄送時刻之後的第一次檢查負責排信；時刻前或非寄送日不動作。"""

    def __init__(
        self,
        settings: MailSettings,
        factory: sessionmaker[Session] | None = None,
    ):
        self.settings = settings
        self._factory = factory
        self.stop_event = threading.Event()
        self.thread: threading.Thread | None = None
        self._done: date | None = None

    @property
    def factory(self) -> sessionmaker[Session]:
        """真正啟用排程才初始化 DB，維持 off 的原啟動行為。"""
        if self._factory is None:
            self._factory = get_session_factory()
        return self._factory

    def run_due(self, now: datetime | None = None) -> int:
        """到點就排信並回傳新排入筆數；未到點或已處理回傳 0。"""
        if self.settings.mode == "off":
            return 0
        local = taipei_local(now or clock.utc_now())
        today = local.date()
        if (
            self._done == today
            or local.isoweekday() not in self.settings.overdue_weekdays
            or local.time() < self.settings.overdue_time
        ):
            return 0
        with self.factory.begin() as db:
            # 全站開關關閉時不標記當日已處理：當天重新開啟仍可補排。
            # 柵欄也只在真正排信時才建立，關閉期間不會多略過一天。
            if not global_overdue_enabled(db):
                return 0
            queued = enqueue_digests(db, self.settings, today)
        self._done = today
        logger.info("mail overdue_digest date=%s queued=%d", today, queued)
        return queued

    def start(self) -> None:
        """off 不啟動；dry-run 與 on 啟動。"""
        if self.settings.mode == "off":
            return
        if self.thread is not None and self.thread.is_alive():
            return
        self.stop_event.clear()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self) -> None:
        while not self.stop_event.is_set():
            try:
                self.run_due()
            except Exception as error:
                # 只留類別；下一輪重試是冪等的。
                logger.error(
                    "mail overdue scheduler error=%s", type(error).__name__
                )
            self.stop_event.wait(CHECK_SECONDS)

    def stop(self) -> None:
        """關閉時等待執行緒結束；排信是冪等的，中途被打斷也安全。"""
        self.stop_event.set()
        if self.thread is not None:
            self.thread.join(timeout=5)
