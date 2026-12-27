"""契約端點的時間欄位守門：回應裡每個「像時間」的字串都要是到秒的 UTC Z。

`guard_clients` 把測試用的 client 包起來，之後每個成功的 JSON 回應都會
被檢查，格式不對當場失敗並指出是哪支端點、哪個欄位（API-R09、KD-14）。
"""

import re

from app.api.time_format import UTC_TIMESTAMP_PATTERN

_TIMESTAMPISH = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")


def stray_times(value, path="$") -> list[str]:
    """回傳所有格式不符的時間字串位置。"""
    found: list[str] = []
    if isinstance(value, dict):
        for key, inner in value.items():
            found += stray_times(inner, f"{path}.{key}")
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            found += stray_times(inner, f"{path}[{index}]")
    elif (
        isinstance(value, str)
        and _TIMESTAMPISH.match(value)
        and not UTC_TIMESTAMP_PATTERN.match(value)
    ):
        found.append(f"{path} = {value!r}")
    return found


def guard_clients(clients: dict) -> dict:
    """包住字典裡的每個 TestClient；其他值原樣放行。"""
    for client in clients.values():
        original = getattr(client, "request", None)
        if original is None or getattr(client, "_wire_guarded", False):
            continue

        def request(method, url, *args, _orig=original, **kwargs):
            response = _orig(method, url, *args, **kwargs)
            content_type = response.headers.get("content-type", "")
            if (
                response.status_code < 400
                and "json" in content_type
                and response.content
            ):
                bad = stray_times(response.json())
                assert not bad, f"{method} {url} 時間格式不符：{bad[:5]}"
            return response

        client.request = request
        client._wire_guarded = True
    return clients
