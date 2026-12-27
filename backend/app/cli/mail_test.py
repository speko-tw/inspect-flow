"""主機操作者的測試信／還原隔離指令（PDP-R41、R42）。"""

import argparse
import sys
import time

from sqlalchemy import delete, select, update
from sqlalchemy.exc import SQLAlchemyError

from app.db.engine import get_session_factory
from app.deployment_config import load_deployment_config
from app.logging_config import configure_application_logging
from app.mail import support, support_storage
from app.mail.service import MailDisabledError, MailWorker, queue_test
from app.mail.settings import InvalidMailSettingError, get_mail_settings
from app.models import (
    MailDelivery,
    SupportContent,
    SupportReceipt,
)

WAIT_SECONDS = 60


def main(arguments: list[str] | None = None) -> int:
    """CLI 共用佇列；失敗或不確定時回非零，不輸出實際收件者。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--to", required=True)
    args = parser.parse_args(arguments)
    # 此 CLI 也會載入部署設定；入口統一日誌，loader 不自行掛 handler。
    configure_application_logging()
    try:
        settings = get_mail_settings()
        if settings.mode == "off":
            raise MailDisabledError("郵件已關閉")
        factory = get_session_factory()
        with factory.begin() as db:
            row = queue_test(db, args.to, settings)
            delivery_id = row.id
        worker = MailWorker(
            settings,
            factory,
            load_deployment_config().config.identity.display_name,
        )
        deadline = time.monotonic() + WAIT_SECONDS
        while True:
            worker.once(delivery_id)
            with factory() as db:
                row = db.get(MailDelivery, delivery_id)
                assert row is not None
                status = row.status
            if status in {"sent", "dry-run", "failed", "cancelled"}:
                print(f"mail-test status={status}")
                return 0 if status in {"sent", "dry-run"} else 1
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                print(f"mail-test status={status} timeout")
                return 1
            # app worker 先領走時只等狀態，不把 sending 誤當寄送失敗。
            time.sleep(min(0.2, remaining))
    except SQLAlchemyError:
        print("mail-test database_unavailable", file=sys.stderr)
        return 1
    except (MailDisabledError, InvalidMailSettingError) as error:
        print(str(error), file=sys.stderr)
        return 2


def reset(arguments: list[str] | None = None) -> int:
    """還原後停 worker、dry-run 下取消全部未完成信；新世代由部署端設。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(arguments)
    if get_mail_settings().mode != "dry-run":
        print("mail-reset 必須先停 worker 並設定 dry-run", file=sys.stderr)
        return 2
    with get_session_factory().begin() as db:
        support.lock_gate(db)
        db.execute(
            update(MailDelivery)
            .where(MailDelivery.status.in_(["queued", "sending"]))
            .values(
                status="cancelled",
                error_category="restore_cancelled",
                lease_until=None,
                lease_owner=None,
            )
        )
        support_storage.remove(
            db, list(db.scalars(select(SupportContent.image_key)))
        )
        db.execute(delete(SupportContent))
        support_storage.prune_orphans(db)
        db.execute(delete(SupportReceipt))
    print("mail-reset cancelled pending deliveries; rotate MAIL_GENERATION")
    return 0
