"""使用單位部署資訊的公開端點（SUP-R33、R35、API-R16）。

登入頁與支援頁在登入前就要用，所以這些路由是公開的（AUT-R18）。
共同的公開端點契約：回應由獨立的公開模型逐欄位組出、不讀 Cookie 與
Session、明確設定 `Cache-Control`（不被 `NoStoreMiddleware` 覆蓋）。
"""

from fastapi import APIRouter, Request, Response

from app.auth.access import PUBLIC
from app.deployment_config import LoadedDeployment
from app.deployment_config.models import PublicDeploymentProfile

router = APIRouter(prefix="/deployment")


def get_deployment(request: Request) -> LoadedDeployment:
    """取出啟動時載入的部署設定（`create_app()` 放進 `app.state`）。"""
    deployment: LoadedDeployment = request.app.state.deployment
    return deployment


@router.get(
    "/profile",
    dependencies=[PUBLIC],
    response_model=PublicDeploymentProfile,
)
def get_deployment_profile(
    request: Request, response: Response
) -> PublicDeploymentProfile:
    """回傳可公開的使用單位資訊；通用模式回 200 與空資料，不回 404。

    `no-cache` 而非 `max-age`：設定檔改了、重啟後，重新整理就要看到
    新值（SUP-R33）。資料來自記憶體，不碰資料庫。
    """
    response.headers["Cache-Control"] = "no-cache"
    return get_deployment(request).profile
