"""帳號郵件流程的 HTTP 入口（AUT-R57～R61、#966、#1210、#1211）。

所有 token 都從請求本體讀取，不出現在 path 或 query（AUT-R57）；回應
一律不含 token、雜湊或連結。公開入口對所有帳號資格回相同結果，
已登入的明確操作才會回報限流或資格問題。
"""

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth import account_mail
from app.auth.access import PUBLIC, require_login_access
from app.auth.current_password import (
    clear_after_check,
    verify_current_password,
)
from app.auth.dependencies import (
    get_db,
    register_temporary_password_allowed,
)
from app.auth.sessions import (
    SessionUserUnavailableError,
    create_session,
    set_session_cookie,
)
from app.mail.settings import MailSettings, get_mail_settings
from app.models import User

router = APIRouter(prefix="/auth", tags=["auth"])

_TOKEN_MAX = 200
_PASSWORD_MAX = 1024


class PasswordResetRequest(BaseModel):
    """忘記密碼：帳號名稱或 email。"""

    model_config = ConfigDict(extra="forbid")

    login: str = Field(max_length=254)


class DeliveryNotice(BaseModel):
    """公開入口的固定回應；只區分是否真的會寄出（SUP-R16）。

    ``simulated`` 表示 dry-run：不會寄出實際郵件，畫面不得說已寄出。
    同一模式下對所有帳號資格都回相同內容。
    """

    delivery: str


class PasswordResetBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(max_length=_TOKEN_MAX)
    new_password: str = Field(max_length=_PASSWORD_MAX)


class TokenBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(max_length=_TOKEN_MAX)


class CurrentPasswordBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(max_length=_PASSWORD_MAX)


class EmailChangeRequestBody(CurrentPasswordBody):
    email: str = Field(max_length=254)


class EmailChangeBody(CurrentPasswordBody):
    token: str = Field(max_length=_TOKEN_MAX)


class PasswordChangeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(max_length=_TOKEN_MAX)
    new_password: str = Field(max_length=_PASSWORD_MAX)


def _ip(request: Request) -> str | None:
    """限流用的來源 IP：由 uvicorn 依可信代理清單解析（PDP-R02）。"""
    return request.client.host if request.client else None


def _notice(settings: MailSettings) -> DeliveryNotice:
    return DeliveryNotice(
        delivery="simulated" if settings.mode == "dry-run" else "queued"
    )


def _require_ordinary(user: User) -> None:
    """內建 admin 沒有 email、external 不用本地密碼，皆不走郵件流程。"""
    if not account_mail.is_ordinary_local(user):
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)


@router.post(
    "/password-reset-requests",
    status_code=202,
    response_model=DeliveryNotice,
    dependencies=[PUBLIC],
)
def request_password_reset(
    body: PasswordResetRequest,
    request: Request,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> DeliveryNotice:
    """AUT-R58：不論帳號是否存在、是否符合資格、是否超限都回同一個結果。"""
    settings = get_mail_settings()
    # off 沒有自助入口；與前端依 profile 隱藏入口一致。
    account_mail.require_enabled(settings)
    account_mail.request_password_reset(db, body.login, _ip(request), settings)
    return _notice(settings)


@router.post("/password-resets", status_code=204, dependencies=[PUBLIC])
def reset_password(
    body: PasswordResetBody,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R58：只接受 reset_password token；成功不建立登入。"""
    settings = get_mail_settings()
    account_mail.require_enabled(settings)
    account_mail.reset_password(db, body.token, body.new_password, settings)


@router.post(
    "/email-verification-requests",
    status_code=202,
    response_model=DeliveryNotice,
)
def request_email_verification(
    request: Request,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> DeliveryNotice:
    """AUT-R61：本人一鍵寄驗證信；臨時密碼狀態也可使用。"""
    settings = get_mail_settings()
    account_mail.request_email_verification(db, user, _ip(request), settings)
    return _notice(settings)


# AUT-R33、AUT-R61：臨時密碼登入後仍可寄驗證信，但不是先決條件。
register_temporary_password_allowed("POST", request_email_verification)


@router.post("/email-verifications", status_code=204, dependencies=[PUBLIC])
def confirm_email_verification(
    body: TokenBody,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R61：只驗證信箱，不改密碼也不產生登入。"""
    account_mail.require_enabled(get_mail_settings())
    account_mail.confirm_email_verification(db, body.token)


@router.post(
    "/email-change-requests", status_code=202, response_model=DeliveryNotice
)
def request_email_change(
    body: EmailChangeRequestBody,
    request: Request,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> DeliveryNotice:
    """AUT-R60：驗現密碼後寄確認信；正式 email 在確認前不變。"""
    settings = get_mail_settings()
    account_mail.require_enabled(settings)
    _require_ordinary(user)
    new_email = account_mail.normalize_email(body.email)
    if user.email is not None and new_email.lower() == user.email.lower():
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            "新信箱與目前信箱相同。",
        )
    user, _password = verify_current_password(db, user, body.current_password)
    clear_after_check(db, user)
    # 本人流程不在此回報「信箱已被使用」，避免被拿來探測帳號；
    # 唯一性在確認時才重新檢查。
    account_mail.start_email_change(
        db, user, new_email, _ip(request), settings
    )
    return _notice(settings)


@router.post("/email-changes", status_code=204)
def confirm_email_change(
    body: EmailChangeBody,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R60：本人已登入、token 與現密碼都對才換信箱。"""
    settings = get_mail_settings()
    account_mail.require_enabled(settings)
    _require_ordinary(user)
    # 先驗 token（不消耗）再驗現密碼：沒有有效 token 就不計密碼失敗。
    account_mail.load_token(db, body.token, "change_email", user)
    user, _password = verify_current_password(db, user, body.current_password)
    clear_after_check(db, user)
    account_mail.confirm_email_change(db, user, body.token, settings)


@router.post(
    "/password-change-requests",
    status_code=202,
    response_model=DeliveryNotice,
)
def request_password_change(
    body: CurrentPasswordBody,
    request: Request,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> DeliveryNotice:
    """AUT-R59：驗現密碼後寄確認連結，此時不改密碼也不登出任何裝置。"""
    settings = get_mail_settings()
    account_mail.require_enabled(settings)
    _require_ordinary(user)
    if user.email is None or user.email_verified_at is None:
        raise APIError(ErrorCode.AUTH_EMAIL_UNVERIFIED, 409)
    user, _password = verify_current_password(db, user, body.current_password)
    clear_after_check(db, user)
    account_mail.request_password_change(db, user, _ip(request), settings)
    return _notice(settings)


@router.post("/password-changes", status_code=204)
def confirm_password_change(
    body: PasswordChangeBody,
    response: Response,
    user: User = Depends(require_login_access, scope="function"),  # noqa
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R59、R35：成功後其他裝置失效，並換發目前裝置的登入。"""
    settings = get_mail_settings()
    account_mail.require_enabled(settings)
    _require_ordinary(user)
    user = account_mail.confirm_password_change(
        db, user, body.token, body.new_password, settings
    )
    try:
        _session, token = create_session(db, user)
    except SessionUserUnavailableError as exc:
        raise APIError(ErrorCode.AUTH_NOT_AUTHENTICATED, 401) from exc
    set_session_cookie(response, token)
