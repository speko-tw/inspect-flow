"""僅在系統仍需初始設定時建立首次登入碼。"""

from sqlalchemy import select

from app.cli.init_system import run as initialize
from app.db import clock
from app.db.engine import get_session_factory
from app.models import SetupCode, User, UserPassword
from app.storage.lock import restore_start_guard

# 設定碼只存雜湊、無法重新顯示；有效碼存在而 logs 已消失
# （down、還原）時，這行提示是管理者唯一的線索（#939）。
PENDING_CODE_NOTICE = (
    "尚有未使用且仍有效的 First-login code，本次不會重新簽發"
    "（也不會顯示）。若遺失，請執行 "
    "`docker compose run --rm --no-deps -T initialize "
    "python -m app.cli.init_system` 重新簽發；舊碼會因此作廢。"
)


def main() -> int:
    """DPL-R03：避免每次重啟廢止有效碼，已完成設定時不再簽發。

    略過簽發且 admin 尚未設密碼時只印救援提示（不印碼、不寫資料）。
    """
    factory = get_session_factory()
    with factory() as session:
        admin = session.scalars(
            select(User).where(User.is_system.is_(True))
        ).one_or_none()
        if admin is not None:
            password = session.scalar(
                select(UserPassword.user_id).where(
                    UserPassword.user_id == admin.id
                )
            )
            if password is not None:
                return 0
            pending = session.scalar(
                select(SetupCode.id)
                .where(
                    SetupCode.voided_at.is_(None),
                    SetupCode.expires_at > clock.utc_now(),
                )
                .limit(1)
            )
            if pending is not None:
                print(PENDING_CODE_NOTICE, flush=True)
                return 0
    return initialize(factory)


def guarded_main() -> int:
    """PDP-R25：還原未完成或進行中時拒絕改動資料庫。"""
    with restore_start_guard("initialize"):
        return main()


if __name__ == "__main__":
    raise SystemExit(guarded_main())
