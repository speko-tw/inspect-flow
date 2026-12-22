"""交易佇列與有限重試；目前只接受測試信用途（PDP-R40、R42）。"""

import logging
import threading
import time
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import or_, select, true, update
from sqlalchemy.orm import Session, sessionmaker

from app.db import clock
from app.db.engine import get_session_factory
from app.mail import overdue
from app.mail.overdue import OVERDUE_PURPOSE
from app.mail.settings import MailSettings, address
from app.mail.transport import DeliveryError, send_smtp, test_message
from app.models import MailDelivery, User

logger = logging.getLogger(__name__)


class MailDisabledError(ValueError):
    """off 不排程、不建立外部副作用。"""


def queue_test(
    db: Session,
    recipient: str,
    settings: MailSettings,
    *,
    user_id: UUID | None = None,
    throttle_key: str | None = None,
    global_throttle_key: str | None = None,
) -> MailDelivery:
    """只寫呼叫者的交易；worker 的獨立連線看不到未提交的紀錄。"""
    if settings.mode == "off":
        raise MailDisabledError("郵件已關閉")
    row = MailDelivery(
        purpose="test",
        recipient=address(recipient),
        user_id=user_id,
        status="queued",
        attempts=0,
        next_attempt_at=clock.utc_now(),
        generation=settings.generation,
        throttle_key=throttle_key,
        global_throttle_key=global_throttle_key,
    )
    db.add(row)
    db.flush()
    return row


class MailWorker:
    """每次領取均用 CAS 與獨立交易，SMTP 不持有 DB transaction。"""

    def __init__(
        self,
        settings: MailSettings,
        factory: sessionmaker[Session] | None = None,
        unit_name: str | None = None,
    ):
        self.settings = settings
        self._factory = factory
        self.unit_name = unit_name
        self.owner = uuid4()
        self.stop_event = threading.Event()
        self.next_cleanup = 0.0
        self.thread: threading.Thread | None = None

    @property
    def factory(self) -> sessionmaker[Session]:
        """真正使用 worker 才初始化 DB，維持 off 的原啟動行為。"""
        if self._factory is None:
            self._factory = get_session_factory()
        return self._factory

    def cleanup(self) -> None:
        """過舊／跨世代待寄取消；已逾 lease 的傳送永不盲目重試。"""
        now = clock.utc_now()
        with self.factory.begin() as db:
            db.execute(
                update(MailDelivery)
                .where(
                    MailDelivery.status == "queued",
                    or_(
                        MailDelivery.generation != self.settings.generation,
                        MailDelivery.created_at
                        < now
                        - timedelta(seconds=self.settings.max_age_seconds),
                    ),
                )
                .values(status="cancelled", error_category="stale")
            )
            db.execute(
                update(MailDelivery)
                .where(
                    MailDelivery.status == "sending",
                    MailDelivery.lease_until <= now,
                )
                .values(status="failed", error_category="delivery_unknown")
            )

    def once(self, delivery_id: UUID | None = None) -> bool:
        """領取一筆已提交紀錄，回寫只接受自己的 lease。"""
        if self.settings.mode == "off":
            return False
        if time.monotonic() >= self.next_cleanup:
            self.cleanup()
            self.next_cleanup = time.monotonic() + 60
        now = clock.utc_now()
        due = (
            MailDelivery.id == delivery_id if delivery_id else true(),
            MailDelivery.status == "queued",
            MailDelivery.generation == self.settings.generation,
            MailDelivery.next_attempt_at <= now,
            MailDelivery.attempts < self.settings.attempts,
            MailDelivery.created_at
            >= now - timedelta(seconds=self.settings.max_age_seconds),
        )
        # 閒置時只做 SELECT；讀取交易先結束，再用 UPDATE 重驗資格。
        with self.factory() as db:
            if db.scalar(select(MailDelivery.id).where(*due).limit(1)) is None:
                return False
        # 同一條 UPDATE 內重驗候選資格，避免舊 SELECT 略過新退避期限，
        # 也避免 SQLite 讀取交易升級為寫入時的 snapshot 競爭。
        candidate_query = (
            select(MailDelivery.id)
            .where(*due)
            .order_by(MailDelivery.created_at, MailDelivery.id)
            .limit(1)
            .scalar_subquery()
        )
        with self.factory.begin() as db:
            candidate = db.scalar(
                update(MailDelivery)
                .where(MailDelivery.id == candidate_query, *due)
                .values(
                    status="sending",
                    lease_owner=self.owner,
                    lease_until=now
                    + timedelta(
                        seconds=self.settings.timeout_seconds * 10 + 60
                    ),
                    attempts=MailDelivery.attempts + 1,
                )
                .returning(MailDelivery.id)
                .execution_options(synchronize_session=False)
            )
            if candidate is None:
                return False
        # commit 已離開上面的 begin；傳送中 process crash 由 lease 清理。
        build = None
        with self.factory() as db:
            row = db.get(MailDelivery, candidate)
            assert row is not None
            recipient, attempts, purpose = (
                row.recipient,
                row.attempts,
                row.purpose,
            )
            blocked = None
            if purpose == OVERDUE_PURPOSE:
                # 逾期彙整每次寄前都重驗並重組內容（ADM-R86）。
                prepared = overdue.prepare(db, row, clock.utc_now())
                blocked, build = prepared.category, prepared.build
            else:
                eligible = purpose == "test"
                if row.user_id is not None:
                    user = db.get(User, row.user_id)
                    eligible = eligible and bool(
                        user
                        and user.is_active
                        and user.deleted_at is None
                        and user.is_admin
                    )
                blocked = None if eligible else "ineligible"
        status, category, delay = "sent", None, 0
        if blocked is not None:
            status, category = "cancelled", blocked
        elif self.settings.mode == "dry-run":
            status = "dry-run"
        else:
            try:
                message = (
                    build(self.settings)
                    if build is not None
                    else test_message(recipient, self.settings, self.unit_name)
                )
                send_smtp(message, self.settings, recipient)
            except DeliveryError as error:
                category = error.category
                status = (
                    "queued"
                    if error.retryable and attempts < self.settings.attempts
                    else "failed"
                )
                delay = self.settings.retry_seconds * (2 ** (attempts - 1))
        with self.factory.begin() as db:
            written = db.scalar(
                update(MailDelivery)
                .where(
                    MailDelivery.id == candidate,
                    MailDelivery.status == "sending",
                    MailDelivery.lease_owner == self.owner,
                )
                .values(
                    status=status,
                    error_category=category,
                    next_attempt_at=clock.utc_now() + timedelta(seconds=delay),
                    lease_until=None,
                    lease_owner=None,
                )
                .returning(MailDelivery.id)
            )
        if written is None:
            logger.warning("mail purpose=%s recipient=*** lease_lost", purpose)
            return True
        # 收件地址完全遮罩；不記 SMTP 例外、主機、內容或 token。
        logger.info(
            "mail purpose=%s recipient=*** status=%s error=%s",
            purpose,
            status,
            category or "none",
        )
        return True

    def start(self) -> None:
        """lifespan 啟動背景執行緒；off 連資料庫也不接觸。"""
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
                worked = self.once()
            except Exception as error:
                # 第三方與模板錯誤也不能終止 thread；只留類別、不留參數。
                logger.error("mail worker error=%s", type(error).__name__)
                worked = False
            if not worked:
                self.stop_event.wait(1)

    def stop(self) -> None:
        """等待目前工作退出；未完成的 lease 不會被其他 worker 重寄。"""
        self.stop_event.set()
        if self.thread is not None:
            self.thread.join(timeout=5)
