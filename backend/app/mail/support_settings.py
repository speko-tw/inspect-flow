"""SUP-R49：回報獨立配額，調整不影響帳號郵件。"""

from dataclasses import dataclass

from app.mail.settings import _positive

# SUP-R49：包含大附件傳送與伺服器確認，與 worker lease 共用。
DATA_TIMEOUT_SECONDS = 180


@dataclass(frozen=True)
class SupportSettings:
    """圖片上限以重新編碼後大小計，請部署端確認 SMTP 容量。"""

    image_limit: int = 15 * 1024 * 1024
    pending_limit: int = 150 * 1024 * 1024
    ip_per_hour: int = 10
    global_per_day: int = 50
    # 嘗試含失敗與重放；預設為成功額度的 3 倍，容許每份回報修正兩次再送。
    attempt_per_hour: int = 30


def get_support_settings() -> SupportSettings:
    """由伺服器環境讀集中上限，不接受請求覆寫。"""
    ip_per_hour = _positive("SUPPORT_IP_PER_HOUR", 10, 1000)
    return SupportSettings(
        image_limit=_positive("SUPPORT_IMAGE_BYTES", 15728640, 20971520),
        pending_limit=_positive(
            "SUPPORT_PENDING_BYTES", 157286400, 1073741824
        ),
        ip_per_hour=ip_per_hour,
        global_per_day=_positive("SUPPORT_GLOBAL_PER_DAY", 50, 10000),
        attempt_per_hour=_positive(
            "SUPPORT_ATTEMPT_PER_HOUR", ip_per_hour * 3, 3000
        ),
    )
