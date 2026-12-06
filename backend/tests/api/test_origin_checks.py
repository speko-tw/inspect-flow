"""AUT-AC83～86：來源檢查優先序與可信代理的回歸測試。"""

from typing import cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.types import ASGIApp
from uvicorn._types import ASGI3Application
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.api.origin_checks import OriginChecksMiddleware
from app.main import create_app


def _client(monkeypatch, allowed=""):
    monkeypatch.setenv("INSPECTFLOW_ALLOWED_ORIGINS", allowed)
    app = FastAPI()
    app.add_middleware(OriginChecksMiddleware)

    @app.api_route("/write", methods=["POST", "PUT", "PATCH", "DELETE"])
    def write():
        """測試端點代表成功到達業務層，不依賴資料庫。"""
        return {"written": True}

    return TestClient(app, base_url="https://app.example.com")


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
@pytest.mark.parametrize(
    ("headers", "status"),
    [
        ({"Sec-Fetch-Site": "same-origin"}, 200),
        ({"Sec-Fetch-Site": "none"}, 200),
        ({"Sec-Fetch-Site": "same-site"}, 403),
        ({"Sec-Fetch-Site": "cross-site"}, 403),
        ({"Sec-Fetch-Site": "unknown"}, 403),
        ({"Sec-Fetch-Site": ""}, 403),
        ({"Origin": "https://app.example.com"}, 200),
        ({"Origin": "https://APP.example.com:443"}, 200),
        ({"Origin": "https://other.example.com"}, 403),
        ({"Origin": "http://app.example.com"}, 403),
        ({"Origin": "https://app.example.com:444"}, 403),
        ({"Origin": "null"}, 403),
        ({"Origin": ""}, 403),
        ({"Origin": "https://app.example.com.evil.example.com"}, 403),
        ({"Origin": "https://app.example.com/path"}, 403),
        ({"Origin": "https://app.example.com:invalid"}, 403),
        ({"Referer": "https://app.example.com/inspectflow/form?q=1"}, 200),
        ({"Referer": "https://other.example.com/form"}, 403),
        ({"Referer": "relative/path"}, 403),
        ({}, 200),
        (
            {
                "Sec-Fetch-Site": "same-origin",
                "Origin": "https://other.example.com",
            },
            200,
        ),
        (
            {
                "Sec-Fetch-Site": "same-site",
                "Origin": "https://app.example.com",
            },
            403,
        ),
        (
            {
                "Origin": "null",
                "Referer": "https://app.example.com/form",
            },
            403,
        ),
    ],
)
def test_write_origin_priority(monkeypatch, method, headers, status):
    response = _client(monkeypatch).request(method, "/write", headers=headers)
    assert response.status_code == status
    if status == 403:
        assert response.json() == {
            "error": {"code": "request.origin_forbidden"}
        }
    else:
        assert response.json() == {"written": True}


def test_allowed_origins_do_not_override_fetch_site(monkeypatch):
    client = _client(
        monkeypatch, " https://trusted.example.com, http://localhost:5173 "
    )
    for headers in [
        {"Origin": "https://trusted.example.com"},
        {"Referer": "https://trusted.example.com/form"},
        {"Origin": "http://localhost:5173"},
    ]:
        assert client.post("/write", headers=headers).status_code == 200
    denied = client.post(
        "/write",
        headers={
            "Origin": "https://trusted.example.com",
            "Sec-Fetch-Site": "same-site",
        },
    )
    assert denied.status_code == 403
    assert "trusted" not in denied.text


@pytest.mark.parametrize(
    "value",
    ["*", "null", "https://example.com/path", "https://*.example.com"],
)
def test_invalid_allowlist_fails_closed(monkeypatch, value):
    with pytest.raises(ValueError, match="INSPECTFLOW_ALLOWED_ORIGINS"):
        with _client(monkeypatch, value):
            pass


def test_duplicate_source_headers_are_rejected(monkeypatch):
    client = _client(monkeypatch)
    for header, value in [
        ("Origin", "https://app.example.com"),
        ("Referer", "https://app.example.com/form"),
        ("Sec-Fetch-Site", "same-origin"),
    ]:
        response = client.post(
            "/write", headers=[(header, value), (header, value)]
        )
        assert response.status_code == 403


def test_real_app_health_safe_methods_and_rejections(monkeypatch):
    monkeypatch.delenv("INSPECTFLOW_ALLOWED_ORIGINS", raising=False)
    client = TestClient(create_app(), base_url="https://app.example.com")
    headers = {"Sec-Fetch-Site": "cross-site", "Origin": "null"}
    assert client.get("/api/v1/health", headers=headers).status_code == 200
    for method in ["GET", "HEAD", "OPTIONS"]:
        plain = client.request(method, "/api/v1/health")
        cross = client.request(method, "/api/v1/health", headers=headers)
        assert cross.status_code == plain.status_code
        assert cross.content == plain.content
    # AUT-R56：登入、首次設定與未知路由都不能在驗證前漏掉防護。
    for path in ["/auth/login", "/setup/complete", "/unknown"]:
        denied = client.post("/api/v1" + path, headers=headers)
        assert denied.status_code == 403
        assert denied.headers["cache-control"] == "no-store"


def test_subpath_and_trusted_forwarded_proto(monkeypatch):
    monkeypatch.setenv("INSPECTFLOW_BASE_PATH", "/inspectflow")
    monkeypatch.delenv("INSPECTFLOW_ALLOWED_ORIGINS", raising=False)
    # 模擬 Nginx 剝除子路徑，保留外部 Host（含非預設 port）。
    # 兩套 ASGI 型別定義不同；只在框架交界轉型，仍執行真實代理邏輯。
    app = cast(
        ASGIApp,
        ProxyHeadersMiddleware(
            cast(ASGI3Application, create_app()), trusted_hosts="127.0.0.1"
        ),
    )
    client = TestClient(
        app, base_url="http://app.example.com:8443", client=("127.0.0.1", 123)
    )
    headers = {
        "Origin": "https://app.example.com:8443",
        "X-Forwarded-Proto": "https",
    }
    response = client.post("/api/v1/auth/logout", headers=headers)
    assert response.status_code == 204
    headers["Origin"] = "https://other.example.com:8443"
    assert (
        client.post("/api/v1/auth/logout", headers=headers).status_code == 403
    )
    headers["Origin"] = "https://app.example.com:8443"
    untrusted = TestClient(
        app, base_url="http://app.example.com:8443", client=("192.0.2.1", 123)
    )
    assert (
        untrusted.post("/api/v1/auth/logout", headers=headers).status_code
        == 403
    )
