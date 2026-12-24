"""錯誤日誌共用的安全例外資訊，不序列化訊息或應用資料。"""

import traceback


def safe_exception_details(exc: BaseException) -> tuple[str, str]:
    """只提供例外型別及檔名、行號、函式，不含訊息、原始碼或變數。"""
    frames = (
        [
            f"{frame.f_code.co_filename.rsplit('/', 1)[-1]}:"
            f"{line_number} in {frame.f_code.co_name}"
            for frame, line_number in traceback.walk_tb(exc.__traceback__)
        ]
        if exc.__traceback__ is not None
        else []
    )
    return type(exc).__name__, " -> ".join(frames) or "<no frames>"
