"""API-AC20：公開端點的共用契約（API-R16）。

用一個測試專用 app 驗證契約本身：回應由公開模型組出、內部物件的
額外欄位不外洩、不讀 Cookie、明確的 `Cache-Control` 不被
`NoStoreMiddleware` 覆蓋，而沒有明確設定的 `/api/` 路由仍是
`no-store`。真實端點的對應檢查在
`tests/api/test_deployment_profile.py`（SUP-AC28）。
"""

from dataclasses import dataclass

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.api.no_store import NoStoreMiddleware
from app.auth.access import PUBLIC

IMMUTABLE = "public, max-age=31536000, immutable"


@dataclass
class Internal:
    """模擬內部設定物件：多一個不該公開的欄位。"""

    shown: str
    secret: str


class PublicModel(BaseModel):
    shown: str


def make_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(NoStoreMiddleware)
    router = APIRouter(prefix="/api/v1/test")
    internal = Internal(shown="ok", secret="INTERNAL-ONLY")

    @router.get("/json", dependencies=[PUBLIC])
    def json_route(response: Response) -> PublicModel:
        response.headers["Cache-Control"] = "no-cache"
        return PublicModel(shown=internal.shown)

    @router.get("/asset", dependencies=[PUBLIC])
    def asset_route(request: Request) -> Response:
        return Response(
            b"bytes",
            media_type="image/png",
            headers={"Cache-Control": IMMUTABLE},
        )

    @router.get("/other", dependencies=[PUBLIC])
    def other_route() -> dict[str, bool]:
        return {"ok": True}

    app.include_router(router)
    return app


def test_api_ac20_public_json_is_whitelisted_and_explicitly_cached() -> None:
    client = TestClient(make_app())

    response = client.get("/api/v1/test/json")

    assert response.json() == {"shown": "ok"}
    assert "INTERNAL-ONLY" not in response.text
    assert response.headers["cache-control"] == "no-cache"


def test_api_ac20_content_addressed_asset_keeps_immutable() -> None:
    response = TestClient(make_app()).get("/api/v1/test/asset")

    assert response.headers["cache-control"] == IMMUTABLE


def test_api_ac20_with_and_without_a_login_cookie_look_the_same() -> None:
    client = TestClient(make_app())
    cookie = {"Cookie": "__Host-inspectflow_session=valid-looking"}

    for path in ("/api/v1/test/json", "/api/v1/test/asset"):
        plain = client.get(path)
        logged_in = client.get(path, headers=cookie)
        assert plain.content == logged_in.content
        for response in (plain, logged_in):
            assert "set-cookie" not in response.headers
            assert "cookie" not in response.headers.get("vary", "").lower()


def test_api_ac20_routes_without_explicit_cache_control_stay_no_store() -> (
    None
):
    response = TestClient(make_app()).get("/api/v1/test/other")

    assert response.headers["cache-control"] == "no-store"
