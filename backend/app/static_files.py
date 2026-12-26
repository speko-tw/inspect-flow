"""DPL-R06／R09：單一 image 的靜態前端與執行期子路徑設定。"""

import json
import os
import re
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from starlette.exceptions import HTTPException
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.routing import Match, Mount
from starlette.staticfiles import StaticFiles
from starlette.types import Scope


def get_base_path() -> str:
    """限制注入內容為路徑片段，避免 HTML 注入與不一致的路由前綴。"""
    value = os.environ.get("INSPECTFLOW_BASE_PATH", "").rstrip("/")
    if value and not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)+", value):
        raise ValueError("INSPECTFLOW_BASE_PATH must be /path or empty")
    return value


class FrontendMount(Mount):
    """DPL-R06：靜態掛載不得攔截 API 的 404／405 或寫入請求。"""

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        path = scope.get("path", "")
        if scope["type"] != "http" or (
            scope.get("method") not in {"GET", "HEAD"}
            or path == "/api"
            or path.startswith("/api/")
            or path
            in {"/docs", "/docs/oauth2-redirect", "/openapi.json", "/redoc"}
        ):
            return Match.NONE, {}
        return super().matches(scope)


class SPAStaticFiles(StaticFiles):
    """DPL-R09：僅改寫入口與 manifest，雜湊資源仍可長期快取。"""

    def __init__(self, directory: Path, base_path: str) -> None:
        super().__init__(directory=directory, html=True)
        self.base_path = base_path
        self.static_directory = directory
        html = (directory / "index.html").read_text(encoding="utf-8")
        # DPL-R09：入口與 manifest 在啟動時改寫，避免每次請求讀檔。
        for attribute in ("src", "href"):
            for prefix in ("/", "./"):
                html = html.replace(
                    f'{attribute}="{prefix}',
                    f'{attribute}="{self.base_path}/',
                )
        meta = (
            f'<meta name="inspectflow-base-path" content="{self.base_path}">'
        )
        self.index_html = html.replace("</head>", f"{meta}</head>")

        manifest_path = directory / "manifest.webmanifest"
        self.manifest = None
        if manifest_path.is_file():
            manifest: dict[str, Any] = json.loads(
                manifest_path.read_text(encoding="utf-8")
            )
            manifest["start_url"] = f"{self.base_path}/sheets/"
            manifest["scope"] = f"{self.base_path}/"
            for icon in manifest.get("icons", []):
                icon["src"] = self.base_path + icon["src"]
            self.manifest = manifest

    async def get_response(self, path: str, scope: Scope) -> Response:
        """DPL-R06：只對無副檔名的前端路由提供 SPA fallback。"""
        if path in {
            "docs",
            "docs/oauth2-redirect",
            "openapi.json",
            "redoc",
        }:
            raise HTTPException(status_code=404)
        # 編碼的分隔符經 ASGI 解碼後也必須拒絕，不能落入 SPA fallback。
        if ".." in path.split("/"):
            raise HTTPException(status_code=404)
        served_index = path in {"", ".", "index.html"}
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404 or Path(path).suffix:
                raise
            response = await super().get_response("index.html", scope)
            served_index = True

        if served_index:
            # AUT-R57：僅連結頁使用 no-referrer，保留其他頁面的既有政策。
            from app.mail.messages import LINK_PATHS

            linked = path.strip("/") in {
                p.lstrip("/") for p in LINK_PATHS.values()
            }
            html = self.index_html
            if linked:
                html = html.replace(
                    "</head>",
                    '<meta name="referrer" content="no-referrer"></head>',
                )
            response = HTMLResponse(html)
            if linked:
                response.headers["Referrer-Policy"] = "no-referrer"
        elif path == "manifest.webmanifest" and self.manifest is not None:
            response = JSONResponse(
                self.manifest, media_type="application/manifest+json"
            )

        if served_index or path in {"sw.js", "manifest.webmanifest"}:
            response.headers["Cache-Control"] = (
                "no-cache, no-store, must-revalidate"
            )
        elif path.startswith("assets/"):
            response.headers["Cache-Control"] = (
                "public, max-age=31536000, immutable"
            )
        if scope["method"] == "HEAD":
            response.body = b""
        return response


def mount_frontend(app: FastAPI) -> None:
    """DPL-R09：集中靜態掛載，入口只負責接線（RG-M07）。"""
    base_path = get_base_path()
    static_dir = Path(os.environ.get("INSPECTFLOW_STATIC_DIR", "/app/static"))
    # DPL-R06：開發與純 API 測試沒有前端產物，仍須能啟動 API。
    if static_dir.is_dir():
        app.router.routes.append(
            FrontendMount(
                "/",
                app=SPAStaticFiles(static_dir, base_path),
                name="frontend",
            )
        )
