"""帳號郵件流程的服務層（AUT-R57～R61、DOM-R96）。

這裡只處理規則與資料變更：誰能發起、寄不寄、token 何時消耗。HTTP
細節（狀態碼、Cookie）留在 ``app/api/v1/account_mail.py``。每個「成功
POST」都在同一個交易內完成 token 消耗、資料變更與稽核，任何一步失敗
整筆回滾，token 不會被白白消耗（AUT-R57）。
"""

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.dependencies import acting_as
from app.auth.password_service import set_password
from app.auth.passwords import check_password_length
from app.auth.sessions import delete_all_sessions_for_user
from app.db import clock
from app.mail import limits, tokens
from app.mail.service import queue_mail
from app.mail.settings import (
    InvalidMailSettingError,
    MailSettings,
    address,
)
from app.models import MailToken, User
from app.services.audit import record_audit_event
from app.services.users import lock_user_for_mutation, update_user_manual

# 公開忘記密碼自己的帳號名額桶，不與登入後的操作共用（AUT-R57）。
RESET_SCOPE = "reset"


def invalid_token() -> APIError:
    """所有 token 問題都回同一個錯誤，不洩漏是過期、用過或用途不符。"""
    return APIError(ErrorCode.AUTH_INVALID_MAIL_TOKEN, 400)


def rate_limited() -> APIError:
    """已登入的明確操作超限時才告知；公開入口一律靜默（AUT-R58）。"""
    return APIError(
        ErrorCode.MAIL_RATE_LIMITED,
        429,
        "寄信次數過多，請稍後再試。",
        headers={"Retry-After": str(limits.HOUR)},
    )


def require_enabled(settings: MailSettings) -> None:
    """off 不啟用任何郵件流程（PDP-R39）。"""
    if settings.mode == "off":
        raise APIError(ErrorCode.MAIL_DISABLED, 503, "郵件功能尚未啟用。")


def normalize_email(value: str) -> str:
    """與寄送層同一套格式檢查；不合法一律 422，不排程。"""
    value = value.strip()
    try:
        return address(value)
    except InvalidMailSettingError:
        raise APIError(
            ErrorCode.MAIL_ADDRESS_INVALID, 422, "請輸入有效的 email。"
        ) from None


def _same(left: str | None, right: str | None) -> bool:
    return (
        left is not None
        and right is not None
        and left.lower() == right.lower()
    )


def is_ordinary_local(user: User | None) -> bool:
    """郵件流程只服務啟用、未刪除、本地的一般帳號（AUT-R58）。"""
    return bool(
        user is not None
        and user.is_active
        and user.deleted_at is None
        and user.auth_source == "local"
        and not user.is_system
    )


def load_token(
    db: Session, raw: str, purpose: str, actor: User | None = None
) -> tuple[MailToken, User]:
    """驗證 token、帳號狀態與信箱綁定；任一不符一律同一個錯誤。

    ``actor`` 不為空代表此用途要求本人已登入，且 token 必須屬於本人
    （不能只憑信箱持有人點連結就生效，AUT-R59、R60）。
    """
    token = tokens.find_valid(db, raw, purpose)
    if token is None:
        raise invalid_token()
    if actor is not None and token.user_id != actor.id:
        raise invalid_token()
    user = db.get(User, token.user_id)
    check_binding(user, token, purpose)
    assert user is not None
    return token, user


def check_binding(user: User | None, token: MailToken, purpose: str) -> None:
    """帳號資格與信箱綁定；不符一律同一個錯誤。

    取得 token 時先檢查一次，鎖定帳號列後必須再檢查一次：兩次之間帳號
    可能剛被停用、刪除、改信箱或解除驗證（AUT-R57～R61）。
    """
    if not is_ordinary_local(user):
        raise invalid_token()
    assert user is not None
    if purpose in ("reset_password", "change_password"):
        valid = user.email_verified_at is not None and _same(
            user.email, token.target_email
        )
    elif purpose == "verify_email":
        valid = user.email_verified_at is None and _same(
            user.email, token.target_email
        )
    elif purpose == "change_email":
        valid = _same(user.pending_email, token.target_email)
    else:
        valid = False
    if not valid:
        raise invalid_token()


def _notify(
    db: Session,
    purpose: str,
    user: User,
    recipient: str | None,
    settings: MailSettings,
) -> None:
    """安全通知：不受每日收件上限約束，也不占用名額。

    通知是帳號被動到時讓本人得知的最後防線，不能因為別人先灌滿同一
    信箱的名額就被靜默略過；它只會在已通過驗證的操作（現密碼、token、
    系統管理員）成功後產生，數量本來就受觸發端點的限流約束（AUT-R57）。
    """
    if settings.mode == "off" or not recipient:
        return
    queue_mail(db, purpose, user, recipient, settings)


# ---- 忘記密碼（AUT-R58）----------------------------------------------


def lookup_login(db: Session, login: str) -> User | None:
    """帳號名稱或 email（不分大小寫）；找不到回 None。"""
    key = login.strip().lower()[:254]
    if not key:
        return None
    # 與登入相同：含 @ 視為 email；以 lower() 比較才不會被欄位型別的
    # 帳號格式檢查擋下（登入頁同一個輸入框兩者都收）。
    column = User.email if "@" in key else User.username
    return db.scalar(select(User).where(func.lower(column) == key))


def request_password_reset(
    db: Session, login: str, ip: str | None, settings: MailSettings
) -> None:
    """只對符合資格者排程；不論結果呼叫端都回同一個回應。

    不存在、停用、已刪除、external、未驗證與內建 admin 都只占用來源
    IP 名額後直接返回，與合格但超限的行為對外無法區分（AUT-R58）。
    """
    user = lookup_login(db, login)
    if user is not None:
        user = lock_user_for_mutation(db, user)
    if (
        not is_ordinary_local(user)
        or user is None
        or user.email is None
        or user.email_verified_at is None
    ):
        # 不合格也照樣占用「帳號桶」與「收件桶」各一格（以輸入內容雜湊
        # 為鍵），名額消耗與帳號是否存在無關（AUT-R58）。
        text = login.strip()[:254]
        limits.allow_send(
            db,
            account=limits.digest(text),
            ip=ip,
            recipient=text,
            account_scope=RESET_SCOPE,
        )
        return
    if not limits.allow_send(
        db,
        account=user.id,
        ip=ip,
        recipient=user.email,
        account_scope=RESET_SCOPE,
    ):
        return
    queue_mail(db, "reset_password", user, user.email, settings)


def reset_password(
    db: Session, raw: str, new_password: str, settings: MailSettings
) -> None:
    """token 加新密碼：成功後登出全部裝置、不自動登入（AUT-R58）。"""
    token, user = load_token(db, raw, "reset_password")
    user = lock_user_for_mutation(db, user)
    check_binding(user, token, "reset_password")
    if not check_password_length(new_password):
        raise APIError(ErrorCode.AUTH_PASSWORD_INVALID, 422)
    if not tokens.consume(db, token):
        raise invalid_token()
    with acting_as(user):
        # set_password 會刪全部登入狀態、解除鎖定、撤銷帳號所有尚未
        # 使用的 token，並寫 user.password_set。
        set_password(db, user, new_password, is_temporary=False)
    _notify(db, "password_changed_notice", user, user.email, settings)


# ---- email 驗證（AUT-R61）----------------------------------------------


def request_email_verification(
    db: Session, user: User, ip: str | None, settings: MailSettings
) -> None:
    """本人一鍵寄驗證信；已驗證就什麼都不做。"""
    require_enabled(settings)
    user = lock_user_for_mutation(db, user)
    if not is_ordinary_local(user) or user.email is None:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    if user.email_verified_at is not None:
        return
    if not limits.allow_send(db, account=user.id, ip=ip, recipient=user.email):
        raise rate_limited()
    queue_mail(db, "verify_email", user, user.email, settings)


def confirm_email_verification(db: Session, raw: str) -> None:
    """只設驗證標記；不改密碼、不解除強制改密碼、不產生登入（AUT-R61）。"""
    token, user = load_token(db, raw, "verify_email")
    user = lock_user_for_mutation(db, user)
    check_binding(user, token, "verify_email")
    if not tokens.consume(db, token):
        raise invalid_token()
    user.email_verified_at = clock.utc_now()
    db.flush()


# ---- 變更 email（AUT-R60）----------------------------------------------


def email_in_use(db: Session, email: str, exclude: User) -> bool:
    """DOM-R02：不分大小寫的唯一性。"""
    return (
        db.scalar(
            select(User.id).where(
                func.lower(User.email) == email.lower(), User.id != exclude.id
            )
        )
        is not None
    )


def start_email_change(
    db: Session,
    user: User,
    new_email: str,
    ip: str | None,
    settings: MailSettings,
) -> None:
    """記下待確認信箱、寄驗證信到新信箱、寄通知到舊信箱。

    正式 email 與驗證標記在確認前完全不變，登入與重設仍用舊信箱。
    本人與人員管理者發起共用這個入口，確認一律由本人完成。
    """
    require_enabled(settings)
    user = lock_user_for_mutation(db, user)
    if not limits.allow_send(db, account=user.id, ip=ip, recipient=new_email):
        raise rate_limited()
    user.pending_email = new_email
    db.flush()
    tokens.revoke_tokens(db, user.id, ("change_email",))
    queue_mail(db, "change_email", user, new_email, settings)
    _notify(db, "email_change_notice", user, user.email, settings)


def confirm_email_change(
    db: Session, actor: User, raw: str, settings: MailSettings
) -> None:
    """本人登入並驗過現密碼後呼叫；唯一性競爭失敗不消耗 token。"""
    token, user = load_token(db, raw, "change_email", actor)
    user = lock_user_for_mutation(db, user)
    check_binding(user, token, "change_email")
    new_email = user.pending_email
    assert new_email is not None
    if email_in_use(db, new_email, user):
        raise APIError(ErrorCode.USER_EMAIL_CONFLICT, 409)
    if not tokens.consume(db, token):
        raise invalid_token()
    old_email = user.email
    try:
        with db.begin_nested():
            user.email = new_email
            user.pending_email = None
            user.email_verified_at = clock.utc_now()
            user.updated_by = user.id
            db.flush()
    except IntegrityError:
        raise APIError(ErrorCode.USER_EMAIL_CONFLICT, 409) from None
    tokens.revoke_tokens(db, user.id)
    record_audit_event(
        db,
        "user.email_changed",
        entity_id=user.id,
        before={"email": old_email},
        after={"email": user.email},
    )
    # 舊信箱最後一次收到這個帳號的信：告知已改成哪個（遮罩）新信箱，
    # 萬一不是本人操作還能及時發現（AUT-R60）。
    _notify(db, "email_change_done_notice", user, old_email, settings)


def override_email(
    db: Session,
    user: User,
    new_email: str,
    settings: MailSettings,
) -> User:
    """Admin 強制更正：不當作本人已驗證，並使舊憑證與登入全部失效。

    新舊信箱都收通知，並對新信箱寄驗證信；驗證完成前不會寄出重設
    密碼等安全通知（AUT-R60）。
    """
    if not is_ordinary_local(user):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if _same(user.email, new_email):
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    if email_in_use(db, new_email, user):
        raise APIError(ErrorCode.USER_EMAIL_CONFLICT, 409)
    old_email = user.email
    update_user_manual(db, user, email=new_email)
    user.email_verified_at = None
    user.pending_email = None
    db.flush()
    tokens.revoke_tokens(db, user.id)
    delete_all_sessions_for_user(db, user.id)
    _notify(db, "email_changed_notice", user, old_email, settings)
    _notify(db, "email_changed_notice", user, new_email, settings)
    if settings.mode != "off" and limits.allow_send(
        db, account=None, ip=None, recipient=new_email
    ):
        queue_mail(db, "verify_email", user, new_email, settings)
    return user


# ---- 變更密碼（AUT-R59）------------------------------------------------


def request_password_change(
    db: Session,
    user: User,
    ip: str | None,
    settings: MailSettings,
) -> None:
    """現密碼已由呼叫端驗證；這裡只負責資格與排程，不改密碼。"""
    user = lock_user_for_mutation(db, user)
    if user.email is None or user.email_verified_at is None:
        raise APIError(ErrorCode.AUTH_EMAIL_UNVERIFIED, 409)
    if not limits.allow_send(db, account=user.id, ip=ip, recipient=user.email):
        raise rate_limited()
    queue_mail(db, "change_password", user, user.email, settings)


def confirm_password_change(
    db: Session,
    actor: User,
    raw: str,
    new_password: str,
    settings: MailSettings,
) -> User:
    """本人在原登入上下文點連結並設定新密碼後才生效（AUT-R59）。"""
    token, user = load_token(db, raw, "change_password", actor)
    user = lock_user_for_mutation(db, user)
    check_binding(user, token, "change_password")
    if not check_password_length(new_password):
        raise APIError(ErrorCode.AUTH_PASSWORD_INVALID, 422)
    if not tokens.consume(db, token):
        raise invalid_token()
    set_password(db, user, new_password, is_temporary=False)
    _notify(db, "password_changed_notice", user, user.email, settings)
    return user


__all__ = [
    "confirm_email_change",
    "confirm_email_verification",
    "confirm_password_change",
    "email_in_use",
    "lookup_login",
    "normalize_email",
    "override_email",
    "request_email_verification",
    "request_password_change",
    "request_password_reset",
    "require_enabled",
    "reset_password",
    "start_email_change",
]
