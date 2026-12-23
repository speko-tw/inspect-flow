"""帳號邀請的服務層（AUT-R46、AUT-R62、DOM-R97、ALG-R40）。

管理者新增人員後由系統寄邀請信，本人點連結設定密碼並同時驗證 email；
建帳者全程看不到密碼或連結。token 沿用 ``app.mail.tokens`` 的共用機制
（用途 ``invitation``），這裡只決定邀請自己的規則：

- 每個帳號同時最多一筆有效邀請；重寄沿用同一筆、舊連結立即失效。
- 接受時 token 消耗、設密碼、轉 ready、驗證 email、稽核在同一交易。
- 撤銷、重寄、更正信箱、停用、刪除、後備切換後，舊連結一律拒絕。
- 寄送在背景 worker 進行；稽核只在管理者的 HTTP 交易寫（ALG-R40）。
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.account_mail import (
    invalid_token,
    is_ordinary_local,
    rate_limited,
    require_enabled,
)
from app.auth.dependencies import acting_as
from app.auth.password_service import set_password
from app.auth.passwords import check_password_length
from app.db import clock
from app.mail import limits, tokens
from app.mail.service import queue_mail
from app.mail.settings import MailSettings
from app.models import MailDelivery, MailToken, User, UserInvitation
from app.services.audit import record_audit_event
from app.services.users import (
    UserNoLongerExistsError,
    lock_user_for_mutation,
)

PURPOSE = "invitation"
PENDING = "pending_invitation"
READY = "ready"

InvitationState = Literal[
    "queued", "sent", "dry_run", "failed", "expired", "revoked"
]


@dataclass(frozen=True)
class InvitationStatus:
    """清單與詳情顯示用的邀請狀態；不含 token、連結或信件內容。"""

    state: InvitationState
    last_sent_at: datetime | None = None
    expires_at: datetime | None = None
    failure_category: str | None = None


def _same(left: str | None, right: str | None) -> bool:
    return (
        left is not None
        and right is not None
        and left.lower() == right.lower()
    )


def is_pending(user: User) -> bool:
    return user.account_activation == PENDING


def active_invitation(db: Session, user: User) -> UserInvitation | None:
    return db.scalar(
        select(UserInvitation).where(
            UserInvitation.user_id == user.id,
            UserInvitation.state == "active",
        )
    )


def _require_pending(user: User) -> None:
    """只有啟用、未刪除、本地且待接受的一般帳號可處理邀請。"""
    if not is_ordinary_local(user) or not is_pending(user):
        raise APIError(ErrorCode.USER_INVITATION_NOT_PENDING, 409)


def _cancel_queued(db: Session, user_id: UUID) -> None:
    """取消還沒領取的舊邀請信；已在寄送中的由 token 輪替使舊連結失效。"""
    db.execute(
        update(MailDelivery)
        .where(
            MailDelivery.user_id == user_id,
            MailDelivery.purpose == PURPOSE,
            MailDelivery.status == "queued",
        )
        .values(status="cancelled", error_category="superseded")
        .execution_options(synchronize_session=False)
    )


def _close(db: Session, invitation: UserInvitation) -> None:
    """把有效邀請標為撤銷並寫稽核（管理者請求交易內呼叫）。"""
    now = clock.utc_now()
    invitation.state = "revoked"
    invitation.revoked_at = now
    db.flush()
    record_audit_event(
        db,
        "user.invitation_revoked",
        entity_id=invitation.user_id,
        before={"invitation_id": invitation.id, "revoked_at": None},
        after={"invitation_id": invitation.id, "revoked_at": now},
    )


def send_invitation(
    db: Session, user: User, settings: MailSettings, *, ip: str | None = None
) -> tuple[UserInvitation, MailDelivery]:
    """寄送或重寄邀請：舊連結立即失效，信由背景 worker 寄出。

    呼叫端已鎖定帳號並確認操作者有權管理。限流超限時整筆回滾，
    不留下半個邀請（AUT-R57）。
    """
    require_enabled(settings)
    _require_pending(user)
    if user.email is None:
        raise APIError(ErrorCode.USER_INVITATION_NOT_PENDING, 409)
    if not limits.allow_send(
        db,
        account=user.id,
        ip=ip,
        recipient=user.email,
        ip_scope="invitation_ip",
        ip_limit=limits.INVITATION_IP_PER_HOUR,
    ):
        raise rate_limited()
    invitation = active_invitation(db, user)
    if invitation is not None and not _same(
        invitation.target_email, user.email
    ):
        # 信箱已被更正：舊邀請綁的是舊信箱，改開新的一筆。
        _close(db, invitation)
        invitation = None
    if invitation is None:
        invitation = UserInvitation(
            user_id=user.id, target_email=user.email.lower()
        )
        db.add(invitation)
        db.flush()
    _cancel_queued(db, user.id)
    # AUT-R57：沿用共用 queue_mail，受理與撤銷舊 token 同交易完成。
    delivery = queue_mail(db, PURPOSE, user, user.email, settings)
    record_audit_event(
        db,
        "user.invitation_sent",
        entity_id=user.id,
        before=None,
        after={
            "invitation_id": invitation.id,
            "delivery_id": delivery.id,
            "state": "dry-run" if settings.mode == "dry-run" else "queued",
            "requested_at": clock.utc_now(),
        },
    )
    return invitation, delivery


def invite_created_user(
    db: Session, user: User, settings: MailSettings, *, ip: str | None
) -> tuple[UserInvitation, MailDelivery]:
    """AUT-R46：建帳遇到限流仍保留人員，以失敗狀態提示稍後重寄。"""
    try:
        # 名額的部分更新需回滾，但不能連同已建立的人員一起丟失。
        with db.begin_nested():
            return send_invitation(db, user, settings, ip=ip)
    except APIError as error:
        if error.code != ErrorCode.MAIL_RATE_LIMITED:
            raise
    invitation = UserInvitation(
        user_id=user.id, target_email=(user.email or "").lower()
    )
    delivery = MailDelivery(
        user_id=user.id,
        purpose=PURPOSE,
        recipient=user.email,
        status="failed",
        error_category="rate_limited",
        next_attempt_at=clock.utc_now(),
        generation=settings.generation,
    )
    db.add_all([invitation, delivery])
    db.flush()
    return invitation, delivery


def revoke_invitation(db: Session, user: User) -> None:
    """撤銷有效邀請；帳號維持待接受，可再寄或改用臨時密碼後備。"""
    _require_pending(user)
    invitation = active_invitation(db, user)
    if invitation is None:
        raise APIError(ErrorCode.USER_INVITATION_NOT_PENDING, 409)
    _close(db, invitation)
    tokens.revoke_tokens(db, user.id, (PURPOSE,))
    _cancel_queued(db, user.id)


def switch_to_temporary_password(
    db: Session, user: User, password: str
) -> None:
    """AUT-R46 後備：撤銷邀請、帳號轉 ready，改用一次性臨時密碼。

    待接受期間不論寄送狀態都可用（負責人指示，#1212）：信顯示已寄出
    不代表本人收得到。密碼由呼叫端產生並只在回應顯示一次。
    ``user.invitation_revoked`` 與 ``user.password_set`` 在同一交易，
    操作者是目前管理者（ALG-R40）。
    """
    _require_pending(user)
    invitation = active_invitation(db, user)
    if invitation is not None:
        _close(db, invitation)
    tokens.revoke_tokens(db, user.id, (PURPOSE,))
    _cancel_queued(db, user.id)
    user.account_activation = READY
    db.flush()
    set_password(db, user, password, is_temporary=True)


def reissue_after_email_change(
    db: Session, user: User, settings: MailSettings, *, ip: str | None = None
) -> None:
    """更正待接受帳號的信箱後，作廢舊邀請並向新信箱重寄（AUT-R60）。

    郵件關閉時只作廢，管理者改用臨時密碼後備。
    """
    invitation = active_invitation(db, user)
    if invitation is not None:
        _close(db, invitation)
    tokens.revoke_tokens(db, user.id, (PURPOSE,))
    _cancel_queued(db, user.id)
    if settings.mode != "off":
        send_invitation(db, user, settings, ip=ip)


def _load_acceptable(
    db: Session, raw: str
) -> tuple[MailToken, User, UserInvitation]:
    """token、帳號與邀請三者都符合才放行；失敗原因一律不外露。"""
    token = tokens.find_valid(db, raw, PURPOSE)
    if token is None:
        raise invalid_token()
    user = db.get(User, token.user_id)
    if user is None or not is_ordinary_local(user) or not is_pending(user):
        raise invalid_token()
    if not _same(user.email, token.target_email):
        raise invalid_token()
    invitation = active_invitation(db, user)
    if invitation is None or not _same(invitation.target_email, user.email):
        raise invalid_token()
    return token, user, invitation


def accept_invitation(db: Session, raw: str, password: str) -> None:
    """本人設定密碼完成啟用；同時驗證 email，不自動登入、不授權。

    token 消耗、密碼、轉 ready、驗證與稽核在同一交易，併發最多一次
    成功；任何一步失敗整筆回滾，token 不會白白消耗（AUT-R57）。
    """
    token, user, _invitation = _load_acceptable(db, raw)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError:
        raise invalid_token() from None
    # 鎖定後重新判斷：等鎖期間帳號可能已被停用、撤銷或改信箱。
    token, user, invitation = _load_acceptable(db, raw)
    if not check_password_length(password):
        raise APIError(ErrorCode.AUTH_PASSWORD_INVALID, 422)
    if not tokens.consume(db, token):
        raise invalid_token()
    now = clock.utc_now()
    with acting_as(user):
        # set_password 會刪全部登入狀態並寫 user.password_set。
        set_password(db, user, password, is_temporary=False)
        user.account_activation = READY
        user.email_verified_at = now
        user.updated_by = user.id
        invitation.state = "accepted"
        invitation.accepted_at = now
        db.flush()
        record_audit_event(
            db,
            "user.invitation_accepted",
            entity_id=user.id,
            before={
                "invitation_id": invitation.id,
                "account_activation": PENDING,
            },
            after={
                "invitation_id": invitation.id,
                "account_activation": READY,
                "accepted_at": now,
            },
        )
    tokens.revoke_tokens(db, user.id)


def invitation_statuses(
    db: Session, users: list[User]
) -> dict[UUID, InvitationStatus]:
    """批次取得待接受帳號的邀請狀態；沒有待接受者時不查詢。

    狀態由邀請列、最近一筆寄送紀錄與最近一個 token 推得，三者都不
    含機密；寄送失敗只回安全的類別碼（AUT-R62）。
    """
    pending = [user for user in users if is_pending(user)]
    if not pending:
        return {}
    ids = [user.id for user in pending]
    invitations: dict[UUID, UserInvitation] = {}
    for row in db.scalars(
        select(UserInvitation)
        .where(UserInvitation.user_id.in_(ids))
        .order_by(UserInvitation.created_at, UserInvitation.id)
    ):
        invitations[row.user_id] = row  # 同帳號取最新一筆
    deliveries: dict[UUID, MailDelivery] = {}
    for delivery in db.scalars(
        select(MailDelivery)
        .where(MailDelivery.user_id.in_(ids), MailDelivery.purpose == PURPOSE)
        .order_by(MailDelivery.created_at, MailDelivery.id)
    ):
        if delivery.user_id is not None:
            deliveries[delivery.user_id] = delivery
    latest_tokens: dict[UUID, MailToken] = {}
    for token in db.scalars(
        select(MailToken)
        .where(MailToken.user_id.in_(ids), MailToken.purpose == PURPOSE)
        .order_by(MailToken.created_at, MailToken.id)
    ):
        latest_tokens[token.user_id] = token
    now = clock.utc_now()
    result: dict[UUID, InvitationStatus] = {}
    for user in pending:
        invitation = invitations.get(user.id)
        if invitation is None or invitation.state != "active":
            result[user.id] = InvitationStatus("revoked")
            continue
        delivery = deliveries.get(user.id)
        if delivery is None or delivery.status in ("queued", "sending"):
            result[user.id] = InvitationStatus("queued")
        elif delivery.status == "dry-run":
            result[user.id] = InvitationStatus(
                "dry_run", last_sent_at=delivery.updated_at
            )
        elif delivery.status in ("failed", "cancelled"):
            result[user.id] = InvitationStatus(
                "failed",
                last_sent_at=delivery.updated_at,
                failure_category=delivery.error_category or "unknown",
            )
        else:
            token = latest_tokens.get(user.id)
            if (
                token is not None
                and token.consumed_at is None
                and token.revoked_at is None
                and token.expires_at > now
                and user.is_active
            ):
                result[user.id] = InvitationStatus(
                    "sent",
                    last_sent_at=delivery.updated_at,
                    expires_at=token.expires_at,
                )
            else:
                result[user.id] = InvitationStatus(
                    "expired", last_sent_at=delivery.updated_at
                )
    return result


__all__ = [
    "InvitationStatus",
    "accept_invitation",
    "invitation_statuses",
    "is_pending",
    "reissue_after_email_change",
    "revoke_invitation",
    "send_invitation",
    "switch_to_temporary_password",
]
