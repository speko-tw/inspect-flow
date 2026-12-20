"""共用帳號有效啟用條件（DOM-R75、#286）。"""

from sqlalchemy.sql.elements import ColumnElement

from app.models import User


def effectively_active_user_clause() -> ColumnElement[bool]:
    """啟用中的帳號條件；清單與彙總共用，避免人數口徑分歧。

    P3 起帳號沒有到期日（#1071 拿掉外部協作與到期），有效啟用就是
    ``is_active``；保留此入口讓各處口徑仍由同一處定義。
    """
    return User.is_active.is_(True)
