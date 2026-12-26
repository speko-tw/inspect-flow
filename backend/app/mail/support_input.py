"""SUP-R49：公開表單輸入，不回傳任何使用者原值。"""

import io
import re
import unicodedata
import warnings
import zipfile
from email.errors import HeaderParseError
from email.headerregistry import Address
from threading import BoundedSemaphore

from PIL import Image, ImageOps, UnidentifiedImageError

from app.mail.settings import address

CATEGORIES = {
    "upload": "照片或檔案傳不上去",
    "report": "報告產生失敗或下載不了",
    "page": "頁面打不開、一直轉圈、跳出錯誤",
    "data": "資料不見了或顯示不對",
    "other": "其他系統問題",
    "notsys": "其實是帳號、密碼、權限，或不知道怎麼操作",
}
MAX_PIXELS = 20_000_000
MAX_IMAGES = 20
MAX_TOTAL_PIXELS = MAX_IMAGES * 1600 * 1600
IMAGE_CONCURRENCY = 2
_image_slots = BoundedSemaphore(IMAGE_CONCURRENCY)


def safe_text(value: str, limit: int, *, multiline: bool = False) -> str:
    """描述保留輸入法字元；姓名及標頭拒絕換行、控制與雙向字元。"""
    allowed = {"\u200b", "\u200c", "\u200d"} if multiline else set()
    if len(value) > limit or any(
        (
            unicodedata.category(char).startswith("C")
            and char not in allowed
            and not (multiline and char in "\n\r\t")
        )
        or (not multiline and char in "\v\f\x85\u2028\u2029")
        for char in value
    ):
        raise ValueError("invalid text")
    return value.strip()


class ReportInputError(ValueError):
    """只攜帶白名單欄位路徑，永不反射使用者輸入。"""

    def __init__(self, field: str):
        self.field = field
        super().__init__("invalid report field")


def validate_fields(fields: dict[str, str]) -> dict[str, str]:
    """固定白名單；多餘與重複欄位由解析層拒絕。"""
    allowed = {"category", "description", "email", "name", "page", "retry"}
    if fields.keys() - allowed:
        raise ReportInputError("")
    category = fields.get("category", "")
    if category not in CATEGORIES:
        raise ReportInputError("category")
    clean = {}
    for key, limit in (("description", 2000), ("email", 254), ("name", 100)):
        try:
            value = safe_text(
                fields.get(key, ""), limit, multiline=key == "description"
            )
            if key == "email":
                value = address(value)
                Address(addr_spec=value)
            if key == "description" and not value:
                raise ValueError("required")
        except (ValueError, HeaderParseError):
            raise ReportInputError(key) from None
        clean[key] = value
    retry = fields.get("retry", "")
    if retry and not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", retry):
        raise ReportInputError("")
    return dict(
        category=category,
        **clean,
        page=page_pattern(fields.get("page", "")),
        retry=retry,
    )


def page_pattern(value: str) -> str:
    """只留路由樣板；拒絕 ID、query、hash、token 與不明路徑。"""
    if (
        len(value) <= 200
        and re.fullmatch(
            r"/(?:[A-Za-z0-9_-]+|:[A-Za-z][A-Za-z0-9_]*)"
            r"(?:/(?:[A-Za-z0-9_-]+|:[A-Za-z][A-Za-z0-9_]*))*|/",
            value,
        )
        and not any(
            part.isdigit()
            or re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}", part)
            for part in value.split("/")
        )
    ):
        return value
    return "未對應頁面"


def encode_images(files: list[bytes], limit: int) -> tuple[bytes, int]:
    """逐張解碼、限像素與重編碼；不信 MIME／檔名，不複製 EXIF。"""
    with _image_slots:
        return _encode_images(files, limit)


def _encode_images(files: list[bytes], limit: int) -> tuple[bytes, int]:
    if len(files) > MAX_IMAGES:
        raise ValueError("image count")
    output = io.BytesIO()
    used = 0
    pixels = 0
    with zipfile.ZipFile(
        output, "w", compression=zipfile.ZIP_STORED
    ) as archive:
        for index, raw in enumerate(files):
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter(
                        "error", Image.DecompressionBombWarning
                    )
                    with Image.open(io.BytesIO(raw)) as source:
                        if source.format not in {"PNG", "JPEG"}:
                            raise ValueError("image format")
                        if source.width * source.height > MAX_PIXELS:
                            raise ValueError("image pixels")
                        pixels += source.width * source.height
                        if pixels > MAX_TOTAL_PIXELS:
                            raise ValueError("total image pixels")
                        source.load()
                        image = ImageOps.exif_transpose(source).convert("RGBA")
                        image.thumbnail((1600, 1600))
                        clean = Image.new("RGB", image.size, "white")
                        clean.paste(image, mask=image.getchannel("A"))
                        encoded = io.BytesIO()
                        clean.save(encoded, format="JPEG", quality=85)
                        payload = encoded.getvalue()
            except (
                OSError,
                SyntaxError,
                OverflowError,
                UnidentifiedImageError,
                Image.DecompressionBombError,
                Image.DecompressionBombWarning,
            ):
                raise ValueError("image invalid") from None
            used += len(payload)
            if used > limit:
                raise ValueError("image limit")
            archive.writestr(
                zipfile.ZipInfo(f"screenshot-{index + 1}.jpg"), payload
            )
    return output.getvalue(), used
