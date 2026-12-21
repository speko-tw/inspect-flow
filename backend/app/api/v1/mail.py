"""Admin 指定測試收件者；帳號限速不隨收件地址改變（PDP-R42）。"""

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

TEST_HOURLY_LIMIT = 20

router = APIRouter(prefix="/admin/mail", tags=["mail"])


class MailTestRequest(BaseModel):
    """KD-44：內建 admin 無 email，測試收件者由管理員明確指定。"""

    recipient: str


class MailTestResponse(BaseModel):
    """排程成功不代表 SMTP 已收件，不向用戶端曝露寄件設定。"""

    delivery_id: UUID
    status: str


def _limit_conflict(error: IntegrityError) -> str | None:
    """只辨識本表兩個限速唯一鍵，其餘完整性錯誤交回原錯誤處理。"""
    names = {
        "uq_mail_deliveries_throttle_key": "account",
        "uq_mail_deliveries_global_throttle_key": "global",
    }
    original = error.orig
    if getattr(original, "sqlstate", None) == "23505":
        return names.get(
            getattr(getattr(original, "diag", None), "constraint_name", "")
        )
    if (
        getattr(original, "sqlite_errorname", None)
        == "SQLITE_CONSTRAINT_UNIQUE"
    ):
        return {
            "UNIQUE constraint failed: mail_deliveries.throttle_key": (
                "account"
            ),
            "UNIQUE constraint failed: "
            "mail_deliveries.global_throttle_key": "global",
        }.get(str(original))
    return None


def _rate_limited(seconds: int) -> APIError:
    """限速只回安全化訊息，不透露其他管理員或收件者。"""
    return APIError(
        ErrorCode.MAIL_RATE_LIMITED,
        429,
        "測試信請稍後再試。",
        headers={"Retry-After": str(seconds)},
    )


@router.post("/test", status_code=202, response_model=MailTestResponse)
def mail_test(
    body: MailTestRequest,
    user: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> MailTestResponse:
    """固定時窗唯一鍵限制管理員帳號，換址不多寄、回滾不耗額度。"""
    settings = get_mail_settings()
    timestamp = int(clock.utc_now().timestamp())
    slot = timestamp // settings.test_interval_seconds
    hour = timestamp // 3600
    for quota in range(TEST_HOURLY_LIMIT):
        try:
            with db.begin_nested():
                row = queue_test(
                    db,
                    body.recipient,
                    settings,
                    user_id=user.id,
                    throttle_key=f"test:{user.id}:{slot}",
                    global_throttle_key=f"test:{hour}:{quota}",
                )
            break
        except MailDisabledError:
            raise APIError(
                ErrorCode.MAIL_DISABLED, 503, "郵件功能尚未啟用。"
            ) from None
        except InvalidMailSettingError:
            raise APIError(
                ErrorCode.MAIL_ADDRESS_INVALID,
                422,
                "請輸入有效的單一收件地址。",
            ) from None
        except IntegrityError as error:
            conflict = _limit_conflict(error)
            if conflict == "account":
                raise _rate_limited(settings.test_interval_seconds) from None
            if conflict != "global":
                raise
    else:
        raise _rate_limited(3600 - timestamp % 3600)
    return MailTestResponse(delivery_id=row.id, status="queued")
