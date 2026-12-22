"""逾期彙整信的個人偏好與 Admin 全站開關（ADM-R87、DOM-R98）。

兩者只管逾期信；帳號邀請、驗證、密碼與 email 安全通知不受影響。
本人只能讀寫自己的偏好，全站開關限 Admin，回應不含任何郵件部署設定。
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.access import require_admin, require_login_access
from app.auth.dependencies import get_db
from app.models import MailNotificationSettings, User, UserMailPreference

router = APIRouter(prefix="/me", tags=["mail"])
admin_router = APIRouter(prefix="/admin/mail", tags=["mail"])


class OverduePreference(BaseModel):
    """本人偏好只有一個欄位，避免把別的寄信設定帶進來。"""

    model_config = ConfigDict(extra="forbid")

    overdue_email_enabled: bool


class OverdueSwitch(OverduePreference):
    """全站開關附最後修改時間，供畫面顯示（DOM-R98）。"""

    updated_at: datetime


@router.get("/mail-preferences", response_model=OverduePreference)
def read_my_preference(
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> OverduePreference:
    """沒有偏好列代表預設允許。"""
    value = db.scalar(
        select(UserMailPreference.overdue_email_enabled).where(
            UserMailPreference.user_id == user.id
        )
    )
    return OverduePreference(overdue_email_enabled=value is not False)


@router.put("/mail-preferences", response_model=OverduePreference)
def write_my_preference(
    body: OverduePreference,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> OverduePreference:
    """只改本人的列；並發建立時以資料庫唯一鍵收斂成同一列。"""

    def current() -> UserMailPreference | None:
        return db.scalar(
            select(UserMailPreference).where(
                UserMailPreference.user_id == user.id
            )
        )

    row = current()
    if row is None:
        try:
            with db.begin_nested():
                db.add(
                    UserMailPreference(
                        user_id=user.id,
                        overdue_email_enabled=body.overdue_email_enabled,
                    )
                )
                db.flush()
            return body
        except IntegrityError:
            row = current()
    assert row is not None
    row.overdue_email_enabled = body.overdue_email_enabled
    return body


def _singleton(db: Session) -> MailNotificationSettings:
    """單例由 migration 建立；缺列時補建，維持預設開啟。"""
    row = db.scalar(select(MailNotificationSettings))
    if row is None:
        row = MailNotificationSettings(overdue_email_enabled=True)
        db.add(row)
        db.flush()
    return row


@admin_router.get("/notification-settings", response_model=OverdueSwitch)
def read_global_switch(
    user: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> OverdueSwitch:
    """Admin 讀全站開關與最後修改時間。"""
    row = _singleton(db)
    return OverdueSwitch(
        overdue_email_enabled=row.overdue_email_enabled,
        updated_at=row.updated_at,
    )


@admin_router.put("/notification-settings", response_model=OverdueSwitch)
def write_global_switch(
    body: OverduePreference,
    user: User = Depends(require_admin, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> OverdueSwitch:
    """只改單例並記修改者；值未變時不更新時間。"""
    row = _singleton(db)
    if row.overdue_email_enabled != body.overdue_email_enabled:
        row.overdue_email_enabled = body.overdue_email_enabled
        row.updated_by = user.id
        db.flush()
        db.refresh(row)
    return OverdueSwitch(
        overdue_email_enabled=row.overdue_email_enabled,
        updated_at=row.updated_at,
    )
