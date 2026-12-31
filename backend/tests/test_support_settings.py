"""部署的嘗試額度可留空，預設隨成功額度調整。"""

import pytest

from app.mail.support_settings import get_support_settings


@pytest.mark.parametrize("raw", [None, "", "59"])
@pytest.mark.parametrize("success_limit", [7, 10])
def test_attempt_quota_default_or_override(monkeypatch, raw, success_limit):
    """空值與未設定須相同；明確設定仍優先於動態預設。"""
    monkeypatch.setenv("INSPECTFLOW_SUPPORT_IP_PER_HOUR", str(success_limit))
    key = "INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR"
    if raw is None:
        monkeypatch.delenv(key, raising=False)
    else:
        monkeypatch.setenv(key, raw)
    settings = get_support_settings()
    assert settings.attempt_per_hour == (59 if raw else success_limit * 3)
