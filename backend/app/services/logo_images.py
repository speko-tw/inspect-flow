"""Logo 影像的共用解碼與重編（DOM-R81、SUP-R34）。

公司頁 Logo（DOM-R81）與部署 Logo（SUP-R34）的解碼規則相同：以
Pillow 實際解碼為準、不信副檔名，只收 PNG／JPEG／WebP，拒絕動圖，
重編成 RGBA PNG 以去除 metadata 與附加內容。兩者只有數值上限不同，
所以抽成一個帶參數的函式；呼叫端把 :class:`LogoImageError` 對應到
各自的錯誤格式，公司頁的行為與測試因此不變。
"""

from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError


class LogoImageError(ValueError):
    """Logo 不合格。`code` 是穩定的原因代碼，供呼叫端對應訊息：

    `too_long`（空檔或原檔過大）、`unreadable`（不是支援的影像格式或
    無法解碼）、`too_many_pixels`、`animated`、`processed_too_large`
    （重編後仍超過輸出上限）。
    """

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class NormalizedLogo:
    """重編後的 PNG 位元組與其寬高。"""

    png: bytes
    width: int
    height: int


def normalize_logo_image(
    content: bytes,
    *,
    max_bytes: int,
    max_pixels: int,
    max_edge: int,
    max_output_bytes: int,
) -> NormalizedLogo:
    """解碼檢查實際格式與像素，重編為 PNG 並限制最長邊與輸出大小。

    MPO（相機的多圖 JPEG）只取第一張主影像，所以不算動圖。
    """
    if not content or len(content) > max_bytes:
        raise LogoImageError("too_long")
    try:
        with Image.open(
            BytesIO(content), formats=["PNG", "JPEG", "WEBP"]
        ) as image:
            if image.format not in {"PNG", "JPEG", "WEBP", "MPO"}:
                raise LogoImageError("unreadable")
            if image.width * image.height > max_pixels:
                raise LogoImageError("too_many_pixels")
            if getattr(image, "n_frames", 1) != 1 and image.format != "MPO":
                raise LogoImageError("animated")
            # JPEG 解碼器讀取 MPO 中作為主影像的第一張 JPEG。
            image = ImageOps.exif_transpose(image)
            image.load()
            output = BytesIO()
            normalized_image = image.convert("RGBA")
            normalized_image.thumbnail(
                (max_edge, max_edge), Image.Resampling.LANCZOS
            )
            normalized_image.info.clear()
            normalized_image.save(output, format="PNG")
            normalized = output.getvalue()
            size = normalized_image.size
    except LogoImageError:
        raise
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
    ) as exc:
        raise LogoImageError("unreadable") from exc
    if len(normalized) > max_output_bytes:
        raise LogoImageError("processed_too_large")
    return NormalizedLogo(normalized, size[0], size[1])
