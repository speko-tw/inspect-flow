"""AUT-R56：在讀取本文與驗證登入前阻擋跨來源的狀態變更。"""

import os
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.api.errors import ErrorCode

_WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
_Origin = tuple[str, str, int]


def _origin(value: str, *, referer: bool = False) -> _Origin | None:
    """只接受完整 HTTP(S) 來源，避免畸形網址被寬鬆解析後誤放行。"""
    if (
        not value
        or any(ord(char) <= 32 or char.isspace() for char in value)
        or "\\" in value
    ):
        return None
    try:
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"}
            or not url.hostname
            or "*" in url.hostname
            or url.username is not None
            or url.password is not None
            or (not referer and (url.path or url.query or url.fragment))
        ):
            return None
        port = url.port
        if port is None:
            port = 443 if url.scheme == "https" else 80
        return url.scheme, url.hostname.lower(), port
    except ValueError:
        return None


class OriginChecksMiddleware:
    """AUT-R56：依瀏覽器來源標頭優先序防護，保留 CLI 相容性。

    採純 ASGI，拒絕時不讀取上傳本文，也不改動串流回應。
    scheme 只使用 Uvicorn 已驗證可信代理後的 scope，不自行信任
    用戶端的 X-Forwarded-Proto／X-Forwarded-Host。
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.allowed_origins: set[_Origin] = set()
        for entry in os.environ.get("INSPECTFLOW_ALLOWED_ORIGINS", "").split(
            ","
        ):
            if not entry.strip():
                continue
            origin = _origin(entry.strip())
            if origin is None:
                raise ValueError(
                    "INSPECTFLOW_ALLOWED_ORIGINS must contain HTTP(S) origins"
                )
            self.allowed_origins.add(origin)

    def _allowed(self, scope: Scope) -> bool:
        headers = Headers(scope=scope)
        # AUT-R56：高優先標頭存在時不得降級，重複或未知值一律拒絕。
        fetch_sites = headers.getlist("sec-fetch-site")
        if fetch_sites:
            return len(fetch_sites) == 1 and fetch_sites[0] in {
                "same-origin",
                "none",
            }
        origins = headers.getlist("origin")
        referers = headers.getlist("referer")
        values = origins or referers
        if not values:
            return True
        if len(values) != 1:
            return False
        source = _origin(values[0], referer=not origins)
        if source is None:
            return False
        target = _origin(f"{scope['scheme']}://{headers.get('host', '')}")
        return source == target or source in self.allowed_origins

    async def __call__(
        self, scope: Scope, receive: Receive, send: Send
    ) -> None:
        """AUT-R56：安全方法與非 HTTP 連線保留原有處理路徑。"""
        if (
            scope["type"] != "http"
            or scope["method"] not in _WRITE_METHODS
            or self._allowed(scope)
        ):
            await self.app(scope, receive, send)
            return
        # API-R05／R07：middleware 在例外處理器外，直接回共用信封。
        response = JSONResponse(
            {"error": {"code": ErrorCode.REQUEST_ORIGIN_FORBIDDEN.value}},
            status_code=403,
        )
        await response(scope, receive, send)
