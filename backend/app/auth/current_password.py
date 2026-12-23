"""驗證「目前密碼」的共用入口（AUT-R28、R34、R59、R60）。

所有需要現密碼的入口（直接變更密碼、寄確認信前、變更 email 的發起與
確認）都走這裡，共用同一個失敗計數與鎖定；鎖定中輸入正確密碼也一律
回相同錯誤，而且不延長鎖定。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.auth.lockout import (
    clear_after_successful_check,
    is_locked,
    record_failure,
    wait_for_sqlite_login_write_lock,
)
from app.auth.passwords import verify_password
from app.models import User, UserPassword
from app.services.users import UserNoLongerExistsError, lock_user_for_mutation


def lock_password_account(db: Session, user: User) -> User:
    """在任何密碼／Counter 寫入前刷新登入者的最新狀態。"""
    wait_for_sqlite_login_write_lock(db)
    try:
        user = lock_user_for_mutation(db, user)
    except UserNoLongerExistsError as exc:
        raise APIError(ErrorCode.AUTH_NOT_AUTHENTICATED, 401) from exc
    if user.deleted_at is not None or not user.is_active:
        raise APIError(ErrorCode.AUTH_NOT_AUTHENTICATED, 401)
    if user.auth_source != "local":
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    return user


def verify_current_password(
    db: Session, user: User, current_password: str
) -> tuple[User, UserPassword]:
    """驗證現密碼；錯誤或鎖定中一律 400 且資料不變。

    成功時回傳已鎖定的最新 User 與密碼列，並在同一交易內清除失敗
    計數（呼叫者必須讓這個交易持續到它授權的動作完成）。失敗時先把
    失敗計數寫入並提交，否則 APIError 的回滾會吃掉計數。
    """
    if user.auth_source != "local":
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)

    user_password = db.scalar(
        select(UserPassword).where(UserPassword.user_id == user.id)
    )
    if is_locked(db, user.id):
        raise APIError(ErrorCode.AUTH_CURRENT_PASSWORD_INCORRECT, 400)
    checked_hash = (
        None if user_password is None else user_password.password_hash
    )
    current_password_ok = user_password is not None and verify_password(
        user_password.password_hash, current_password
    )

    # 結束查詢交易後先鎖 User，再讀取最新密碼列或取得 Counter 寫鎖。
    user_id = user.id
    db.commit()
    user = lock_password_account(db, user)
    user_password = db.scalar(
        select(UserPassword).where(UserPassword.user_id == user_id)
    )
    if user_password is None:
        current_password_ok = False
    elif user_password.password_hash != checked_hash:
        current_password_ok = verify_password(
            user_password.password_hash, current_password
        )

    if not current_password_ok:
        record_failure(db, user_id)
        db.commit()
        raise APIError(ErrorCode.AUTH_CURRENT_PASSWORD_INCORRECT, 400)
    assert user_password is not None
    return user, user_password


def clear_after_check(db: Session, user: User) -> None:
    """鎖定可能在驗證後才成立；重驗後才清計數，失敗仍回相同錯誤。"""
    if not clear_after_successful_check(db, user.id):
        raise APIError(ErrorCode.AUTH_CURRENT_PASSWORD_INCORRECT, 400)
