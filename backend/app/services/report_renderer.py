"""T2 對接 T6 renderer 的唯一邊界。"""

from collections.abc import Mapping
from typing import Any


class ReportRendererError(RuntimeError):
    """限制 renderer 失敗回傳的安全代碼與問題照片 ID。"""

    def __init__(self, code: str, photo_ids: tuple[str, ...] = ()) -> None:
        self.code = code
        self.photo_ids = photo_ids
        super().__init__(code)


def render_report(
    view_model: Mapping[str, Any],
    *,
    photo_bytes: Mapping[str, bytes],
    template_docx: bytes,
    builtin_template: bool = False,
) -> bytes:
    """以固定 View Model、sha256 定址照片及內建樣板產出預覽 DOCX。"""
    try:
        from app.services.report_docx import (
            ReportRenderError,
            render_report_docx,
        )
    except ImportError as exc:
        raise ReportRendererError("RENDERER_UNAVAILABLE") from exc
    try:
        return render_report_docx(
            view_model,
            photo_bytes=photo_bytes,
            template_docx=template_docx,
            builtin_template=builtin_template,
            preview=True,
        )
    except ReportRenderError as exc:
        raise ReportRendererError(
            exc.code, tuple(getattr(exc, "photo_ids", ()))
        ) from exc
