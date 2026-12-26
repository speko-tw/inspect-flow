"""共用有效結果請求片段，避免測試資料漏掉新版必填欄位。"""


def not_applicable_result(
    reason: str | None = None, *, kind: str = "CANNOT_MEASURE"
) -> dict:
    """建立有效 NA 請求，呼叫端需按測試情境指定其語意。"""
    return {
        "outcome": "NA",
        "na_kind": kind,
        "na_reason": reason,
    }
