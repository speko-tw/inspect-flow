"""寄送前的資格重驗與信件組裝（PDP-R40、AUT-R57～R61）。

worker 在領取紀錄後呼叫 :func:`prepare`：用資料庫當下的帳號狀態重新
判斷這封信還該不該寄（帳號停用、信箱已改、已驗證等都會取消），並在
真的要寄（on）時才簽發 token、組好信。token 與信件全文只存在記憶體，
寄送失敗重試時會重新簽發，舊 token 隨之失效（PDP-R40）。
"""

from dataclasses import dataclass
from email.message import EmailMessage
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.mail import tokens
from app.mail.messages import (
    LINK_PATHS,
    NOTICE_PURPOSES,
    MessageContext,
    build_message,
    link_for,
)
from app.mail.settings import MailSettings
from app.models import MailDelivery, User, UserInvitation
from app.services.users import lock_user_for_mutation

# 本模組處理的帳號郵件用途；其餘（test）由 worker 原邏輯處理。
FLOW_PURPOSES = tuple(LINK_PATHS) + NOTICE_PURPOSES


@dataclass(frozen=True)
class Prepared:
    """``eligible`` 為 False 時整封取消；``message`` 只在 on 才有。"""

    eligible: bool
    message: EmailMessage | None = None


def _same(left: str | None, right: str | None) -> bool:
    return (
        left is not None
        and right is not None
        and left.lower() == right.lower()
    )


def _eligible(user: User | None, purpose: str, recipient: str) -> bool:
    """各用途的寄前條件；與請求端的資格判斷同一份規則。"""
    if (
        user is None
        or not user.is_active
        or user.deleted_at is not None
        or user.auth_source != "local"
        or user.is_system
    ):
        return False
    if purpose in ("reset_password", "change_password"):
        return user.email_verified_at is not None and _same(
            user.email, recipient
        )
    if purpose == "verify_email":
        return user.email_verified_at is None and _same(user.email, recipient)
    if purpose == "change_email":
        return _same(user.pending_email, recipient)
    if purpose == "invitation":
        # 邀請寄出前仍須是待接受、信箱未被更正；撤銷或後備切換後
        # 帳號已不是待接受，排隊中的邀請信隨之取消（AUT-R62）。
        return user.account_activation == "pending_invitation" and _same(
            user.email, recipient
        )
    if purpose == "password_changed_notice":
        return _same(user.email, recipient)
    # 舊信箱／新信箱的變更通知：收件者本來就不等於目前信箱。
    return True


def _invitation_active(db: Session, user: User) -> bool:
    """帳號目前有一筆仍有效、且綁定目前信箱的邀請。"""
    target = db.scalar(
        select(UserInvitation.target_email).where(
            UserInvitation.user_id == user.id,
            UserInvitation.state == "active",
        )
    )
    return target is not None and _same(target, user.email)


def prepare(
    db: Session,
    delivery: MailDelivery,
    settings: MailSettings,
    *,
    mint: bool,
) -> Prepared:
    """重驗資格；``mint`` 為 True 才簽發 token 並組信（on）。

    dry-run 不簽發 token：沒有信會被收到，留著有效 token 只增加風險
    （PDP-R41）。
    """
    user_id: UUID | None = delivery.user_id
    user = db.get(User, user_id) if user_id is not None else None
    if user is not None and delivery.purpose in LINK_PATHS:
        # AUT-R57：與排程／管理操作共用帳號鎖，舊 sending 不得覆蓋新連結。
        user = lock_user_for_mutation(db, user)
        latest = db.scalar(
            select(MailDelivery.id)
            .where(
                MailDelivery.user_id == user.id,
                MailDelivery.purpose == delivery.purpose,
            )
            .order_by(MailDelivery.created_at.desc(), MailDelivery.id.desc())
            .limit(1)
        )
        if latest != delivery.id:
            return Prepared(False)
    if not _eligible(user, delivery.purpose, delivery.recipient):
        return Prepared(False)
    assert user is not None
    if delivery.purpose == "invitation" and not _invitation_active(db, user):
        # 撤銷、重寄或更正信箱後，舊的待寄邀請不得再寄（AUT-R62）。
        return Prepared(False)
    if not mint:
        return Prepared(True)
    link = None
    if delivery.purpose in LINK_PATHS:
        # change_email 的 token 綁新信箱；其他綁目前信箱，改信箱後失效。
        target = (
            user.pending_email
            if delivery.purpose == "change_email"
            else user.email
        )
        raw = tokens.issue_token(
            db, user.id, delivery.purpose, (target or "").lower()
        )
        link = link_for(settings, delivery.purpose, raw)
    context = MessageContext(
        purpose=delivery.purpose,
        recipient=delivery.recipient,
        display_name=user.name_zh or user.username,
        username=user.username,
        pending_email=user.pending_email,
        new_email=user.email,
    )
    return Prepared(True, build_message(context, settings, link))
