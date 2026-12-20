"""Admin 測試信只寄本人信箱，避免成為任意轉送器（PDP-R42）。"""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.access import require_admin
from app.auth.dependencies import get_db
from app.db import clock
from app.mail.service import MailDisabledError, queue_test
from app.mail.settings import InvalidMailSettingError, get_mail_settings
from app.models import User

router = APIRouter(prefix="/admin/mail", tags=["mail"])


class MailTestResponse(BaseModel):
    """排程成功不代表 SMTP 已收件，不向用戶端曝露寄件設定。"""

    delivery_id: UUID
    status: str


@router.post("/test", status_code=202, response_model=MailTestResponse)
def mail_test(
    user: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> MailTestResponse:
    """本人信箱與固定時窗唯一鍵共用帳號／收件者限速，回滾不耗額度。"""
    if not user.email:
        raise APIError(
            ErrorCode.MAIL_ADDRESS_INVALID,
            422,
            "請先在個人資料設定收件信箱。",
        )
    settings = get_mail_settings()
    slot = int(clock.utc_now().timestamp()) // settings.test_interval_seconds
    try:
        with db.begin_nested():
            row = queue_test(
                db,
                user.email,
                settings,
                user_id=user.id,
                throttle_key=f"test:{user.id}:{slot}",
            )
    except MailDisabledError:
        raise APIError(
            ErrorCode.MAIL_DISABLED, 503, "郵件功能尚未啟用。"
        ) from None
    except InvalidMailSettingError:
        raise APIError(
            ErrorCode.MAIL_ADDRESS_INVALID,
            422,
            "請先更正個人資料的收件信箱。",
        ) from None
    except IntegrityError:
        raise APIError(
            ErrorCode.MAIL_RATE_LIMITED,
            429,
            "測試信請稍後再試。",
            headers={"Retry-After": str(settings.test_interval_seconds)},
        ) from None
    return MailTestResponse(delivery_id=row.id, status="queued")
