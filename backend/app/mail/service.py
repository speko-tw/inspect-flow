"""交易佇列與有限重試；測試信與帳號郵件流程共用（PDP-R40、R42）。"""

import logging
import threading
import time
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import and_, case, delete, inspect, or_, select, true, update
from sqlalchemy.orm import Session, sessionmaker

from app.db import clock
from app.db.engine import get_session_factory
from app.mail import overdue, support, support_storage
from app.mail.flows import FLOW_PURPOSES, prepare
from app.mail.messages import LINK_PATHS
from app.mail.overdue import OVERDUE_PURPOSE
from app.mail.settings import MailSettings, address
from app.mail.support_settings import DATA_TIMEOUT_SECONDS
from app.mail.tokens import revoke_tokens
from app.mail.transport import DeliveryError, send_smtp, test_message
from app.models import MailDelivery, SupportContent, User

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


def queue_mail(
    db: Session,
    purpose: str,
    user: User,
    recipient: str,
    settings: MailSettings,
) -> MailDelivery:
    """帳號郵件流程的排程入口；只寫呼叫者的交易，提交後 worker 才看得到。

    這裡不簽發 token：token 在 worker 寄前才產生，重試會換新（PDP-R40）。
    off 不排程；dry-run 照常排程，worker 只記模擬。
    """
    if purpose not in FLOW_PURPOSES:
        raise ValueError(f"unknown mail purpose: {purpose}")
    if settings.mode == "off":
        raise MailDisabledError("郵件已關閉")
    if purpose in LINK_PATHS:
        from app.services.users import lock_user_for_mutation

        # AUT-R57：排程與 prepare 使用相同帳號鎖，不能交錯撤銷與簽發。
        db.flush()
        user = lock_user_for_mutation(db, user)
        # AUT-R57：受理即撤銷，不能讓舊連結在 worker 等待期間仍有效。
        # 呼叫端先完成資格及限流檢查；撤銷與排程隨同一交易提交／回滾。
        revoke_tokens(db, user.id, (purpose,))
    row = MailDelivery(
        purpose=purpose,
        recipient=address(recipient),
        user_id=user.id,
        status="queued",
        attempts=0,
        next_attempt_at=clock.utc_now(),
        generation=settings.generation,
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
        """首次清理或寄送才初始化 DB；提供 factory 時不另建全域連線。"""
        if self._factory is None:
            self._factory = get_session_factory()
        return self._factory

    def cleanup_support_on_start(self) -> None:
        """off 啟動亦清；首次未 migration 的空資料庫不建立新表。"""
        with self.factory.begin() as db:
            if inspect(db.get_bind()).has_table("support_contents"):
                support.cleanup(db, self.settings)

    def cleanup(self) -> None:
        """過舊／跨世代待寄取消；已逾 lease 的傳送永不盲目重試。"""
        now = clock.utc_now()
        with self.factory.begin() as db:
            support.cleanup(db, self.settings)
            db.execute(
                update(MailDelivery)
                .where(
                    MailDelivery.status == "queued",
                    MailDelivery.purpose != support.PURPOSE,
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
        if time.monotonic() >= self.next_cleanup:
            # 啟動後的第一輪也在這裡：回報暫存是附屬功能，清理失敗只記 log
            # （由 _run 記錄），下一輪 60 秒後重試，不影響啟動與寄送。
            self.next_cleanup = time.monotonic() + 60
            if self.settings.mode == "off":
                self.cleanup_support_on_start()
            else:
                self.cleanup()
        if self.settings.mode == "off":
            return False
        now = clock.utc_now()
        due = (
            MailDelivery.id == delivery_id if delivery_id else true(),
            MailDelivery.status == "queued",
            MailDelivery.generation == self.settings.generation,
            MailDelivery.next_attempt_at <= now,
            or_(
                and_(
                    MailDelivery.purpose == support.PURPOSE,
                    MailDelivery.created_at >= now - timedelta(hours=24),
                ),
                and_(
                    MailDelivery.purpose != support.PURPOSE,
                    MailDelivery.attempts < self.settings.attempts,
                    MailDelivery.created_at
                    >= now - timedelta(seconds=self.settings.max_age_seconds),
                ),
            ),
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
                    lease_until=case(
                        (
                            MailDelivery.purpose == support.PURPOSE,
                            now
                            + timedelta(
                                seconds=(
                                    self.settings.timeout_seconds * 10
                                    + DATA_TIMEOUT_SECONDS
                                    + 60
                                )
                            ),
                        ),
                        else_=now
                        + timedelta(
                            seconds=(self.settings.timeout_seconds * 10 + 60)
                        ),
                    ),
                    attempts=MailDelivery.attempts + 1,
                )
                .returning(MailDelivery.id)
                .execution_options(synchronize_session=False)
            )
            if candidate is None:
                return False
        # commit 已離開上面的 begin；傳送中 process crash 由 lease 清理。
        # 簽發 token 要隨交易提交，所以用 begin；SMTP 在交易外進行。
        message = None
        build = None
        blocked = None
        with self.factory.begin() as db:
            row = db.get(MailDelivery, candidate)
            assert row is not None
            recipient, attempts, purpose = (
                row.recipient,
                row.attempts,
                row.purpose,
            )
            created_at = row.created_at
            if purpose == support.PURPOSE:
                eligible = True

                # 組信延到共用 try 內，任何例外都能離開 sending。
                def build_support(settings):
                    with self.factory() as source:
                        return support.build_message(
                            source, candidate, settings
                        )

                build = build_support
                recipient = support.RECIPIENT
            elif purpose == OVERDUE_PURPOSE:
                # ADM-R86：寄前重驗並重組；只取純值，不新增寄送副作用。
                digest = overdue.prepare(db, row, clock.utc_now())
                blocked, build = digest.category, digest.build
                eligible = blocked is None
            elif purpose == "test":
                eligible = True
                if row.user_id is not None:
                    user = db.get(User, row.user_id)
                    eligible = bool(
                        user
                        and user.is_active
                        and user.deleted_at is None
                        and user.is_admin
                    )
                if eligible and self.settings.mode == "on":
                    message = test_message(
                        recipient, self.settings, self.unit_name
                    )
            elif purpose in FLOW_PURPOSES:
                prepared = prepare(
                    db,
                    row,
                    self.settings,
                    mint=self.settings.mode == "on",
                )
                eligible, message = prepared.eligible, prepared.message
            else:
                eligible = False
        status, category, delay = "sent", None, 0
        if not eligible:
            status, category = "cancelled", blocked or "ineligible"
        elif self.settings.mode == "dry-run":
            status = "dry-run"
        else:
            try:
                if build is not None:
                    message = build(self.settings)
                assert message is not None
                if purpose == support.PURPOSE:
                    send_smtp(
                        message, self.settings, recipient, support_report=True
                    )
                else:
                    send_smtp(message, self.settings, recipient)
            except DeliveryError as error:
                category = error.category
                status = (
                    "queued"
                    if error.retryable
                    and (
                        (
                            purpose == support.PURPOSE
                            and now < created_at + timedelta(hours=24)
                        )
                        or (
                            purpose != support.PURPOSE
                            and attempts < self.settings.attempts
                        )
                    )
                    else "failed"
                )
                delay = (
                    min(
                        3600,
                        self.settings.retry_seconds
                        * (2 ** min(attempts - 1, 10)),
                    )
                    if purpose == support.PURPOSE
                    else (self.settings.retry_seconds * (2 ** (attempts - 1)))
                )
            except Exception:
                if purpose != support.PURPOSE:
                    raise
                status, category = "failed", "message_invalid"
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
            if written is not None and purpose == support.PURPOSE:
                number = db.scalar(
                    select(SupportContent.number).where(
                        SupportContent.delivery_id == candidate
                    )
                )
                logger.info(
                    "support number=%s status=%s error=%s",
                    number,
                    status,
                    category or "none",
                )
                if status in {"sent", "cancelled", "dry-run"}:
                    support_storage.remove(
                        db,
                        list(
                            db.scalars(
                                select(SupportContent.image_key).where(
                                    SupportContent.delivery_id == candidate
                                )
                            )
                        ),
                    )
                    db.execute(
                        delete(SupportContent).where(
                            SupportContent.delivery_id == candidate
                        )
                    )
                elif status == "failed":
                    number = db.scalar(
                        select(SupportContent.number).where(
                            SupportContent.delivery_id == candidate
                        )
                    )
                    logger.warning("support failed number=%s", number)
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
        """lifespan 啟動背景執行緒；off 僅做定期內容清理。

        回報暫存的啟動清理由此執行緒的第一輪完成，不在 lifespan 內碰
        資料目錄或資料庫，所以資料庫異常不會擋住系統啟動。
        """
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
