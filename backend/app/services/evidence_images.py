"""FEV-R06、R22：驗證 JPEG 並可重現產生帶工程標示的 OFFICE。"""

from __future__ import annotations

import hashlib
import io
import logging
import math
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError, features
from PIL import __version__ as pillow_version

logger = logging.getLogger(__name__)
_FONT_PATH = Path(__file__).resolve().parents[1] / "assets/fonts"
_FONT_NAME = "NotoSansTC-Regular.otf"


@lru_cache(maxsize=1)
def _font_version() -> str:
    """R18：以字型內容與實際光柵化版本識別可重現環境。"""
    digest = hashlib.sha256((_FONT_PATH / _FONT_NAME).read_bytes()).hexdigest()
    freetype = features.version_module("freetype2")
    return f"sha256:{digest};Pillow:{pillow_version};FreeType:{freetype}"


_SIZE_FACTORS = {"small": 0.60, "medium": 0.78, "large": 0.96}
_SIZE_MULTIPLIERS = {"small": 0.9, "medium": 1.0, "large": 1.2}
# FEV-R22（#1269）：字級取短邊 3.4% 讓報告上縮印後仍看得清楚；深底
# alpha 145（0.57），低於約 0.54 時淺色背景上的白字對比不足。
_FONT_RATIO = 0.034
_DARK_ALPHA = 145
# 分項名稱與檢查項目那一列在五欄中的位置。
_ITEM_ROW = 1
_FIELDS = (
    ("工程名稱", "project_name"),
    ("檢驗項目", "item_title"),
    ("檢驗位置", "location"),
    ("檢驗人員", "uploader_name"),
    ("上傳時間", "uploaded_at"),
)


class InvalidEvidenceImageError(ValueError):
    """FEV-R06：內容不是符合像素上限的可解碼 JPEG。"""


@dataclass(frozen=True)
class ImageInfo:
    """已解碼 JPEG 的原始尺寸與確定性內容摘要。"""

    width: int
    height: int
    sha256: str


def field_image_version(sha256: str) -> str:
    """由 FIELD 內容產生不透明版本，避免秒級時間碰撞及揭露原始雜湊。"""
    return hashlib.sha256(f"FIELD-image:{sha256}".encode()).hexdigest()


def validate_field_metadata(data: bytes) -> None:
    """FEV-R26：新 FIELD 拒收 APP1、APP13、COM 與 EOI 後的資料。"""
    # WebKit canvas 可能帶 APP1／APP13；後端仍拒絕直接 API 傳入的段，
    # 其他 APPn 一律放行，避免誤擋 JFIF／ICC 等正常資料。
    pos = 2
    while pos < len(data):
        if data[pos] != 0xFF:
            raise InvalidEvidenceImageError("decode")
        while pos < len(data) and data[pos] == 0xFF:
            pos += 1
        if pos >= len(data):
            raise InvalidEvidenceImageError("decode")
        marker = data[pos]
        pos += 1
        if marker == 0xD9:
            # FEV-R06：EOI 之後不得有任何位元組。解碼器遇 EOI 就停，
            # 尾端資料不會被 metadata 檢查，卻會被原樣保存與下載。
            if pos != len(data):
                raise InvalidEvidenceImageError("trailing_data")
            return
        if marker == 0x01 or 0xD0 <= marker <= 0xD7:
            continue
        if pos + 2 > len(data):
            raise InvalidEvidenceImageError("decode")
        size = int.from_bytes(data[pos : pos + 2], "big")
        end = pos + size
        if size < 2 or end > len(data):
            raise InvalidEvidenceImageError("decode")
        if marker in {0xE1, 0xED, 0xFE}:
            raise InvalidEvidenceImageError("metadata")
        pos = end
        if marker == 0xDA:
            # 壓縮資料的 FF00 與 restart 不是段落；仍掃描後續 scan，
            # 避免 progressive 或 EOI 前的 APP1 繞過 metadata 守門。
            while pos < len(data):
                pos = data.find(b"\xff", pos)
                if pos < 0 or pos + 1 >= len(data):
                    raise InvalidEvidenceImageError("decode")
                next_byte = pos + 1
                while next_byte < len(data) and data[next_byte] == 0xFF:
                    next_byte += 1
                if next_byte >= len(data):
                    raise InvalidEvidenceImageError("decode")
                if data[next_byte] == 0 or 0xD0 <= data[next_byte] <= 0xD7:
                    pos = next_byte + 1
                else:
                    break
    raise InvalidEvidenceImageError("decode")


def inspect_jpeg(
    data: bytes, max_pixels: int, *, max_edge: int | None = None
) -> ImageInfo:
    """驗證 JPEG；上傳另限長邊，既存內業編修只沿用像素限制。"""
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format != "JPEG":
                raise InvalidEvidenceImageError("format")
            width, height = image.size
            if width <= 0 or height <= 0 or width * height > max_pixels:
                raise InvalidEvidenceImageError("pixels")
            # FEV-D2／AC07：檔頭足以拒絕超長新 FIELD，避免先完整解碼。
            if max_edge is not None and max(width, height) > max_edge:
                raise InvalidEvidenceImageError("pixels")
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
    except InvalidEvidenceImageError:
        raise
    except (
        OSError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
    ) as exc:
        raise InvalidEvidenceImageError("decode") from exc
    return ImageInfo(width, height, hashlib.sha256(data).hexdigest())


def default_layer() -> dict:
    """FEV-R22：完整保存現場可選設定的系統預設值。"""
    return {
        "enabled": True,
        "corner": "bottom_left",
        "offset_x": 0.0,
        "offset_y": 0.0,
        "size": "medium",
        "style": "dark",
        "border": True,
        "overrides": {},
    }


def normalize_field_layer(raw: object) -> dict:
    """FEV-R23：現場只能改圖層開關與角落，其他值採系統預設。"""
    if not isinstance(raw, dict) or set(raw) - {"enabled", "corner"}:
        raise ValueError("invalid layer keys")
    layer = default_layer()
    if "enabled" in raw:
        if not isinstance(raw["enabled"], bool):
            raise ValueError("enabled must be boolean")
        layer["enabled"] = raw["enabled"]
    if "corner" in raw:
        if raw["corner"] not in {
            "bottom_left",
            "bottom_right",
            "top_left",
            "top_right",
        }:
            raise ValueError("invalid corner")
        layer["corner"] = raw["corner"]
    return layer


WidthOf = Callable[[str], float]


def _single_line(text: str) -> str:
    """名稱內的換行改成空白，避免量寬失敗或打亂列高。"""
    return re.sub(r"[\r\n\t\v\f\u2028\u2029]+", " ", text)


def _ellipsize(text: str, max_width: int, width_of: WidthOf) -> str:
    if width_of(text) <= max_width:
        return text
    while text and width_of(text + "…") > max_width:
        text = text[:-1]
    return text + "…"


def _wrap_text(text: str, max_width: int, width_of: WidthOf) -> list[str]:
    """逐字換行，最多兩行；放不下的部分以「…」收尾。"""
    current = ""
    for index, char in enumerate(text):
        candidate = current + char
        if current and width_of(candidate) > max_width:
            return [current, _ellipsize(text[index:], max_width, width_of)]
        current = candidate
    return [current]


def _item_lines(
    name: str, points: list[dict], max_width: int, width_of: WidthOf
) -> list[str]:
    """FEV-R22（#1269）：分項名稱後接檢查項目；一個印名稱，多個印編號。

    併成一行放得下就一行，否則分項名稱與檢查項目各占一行。編號放不下時
    只保留完整的前幾個並註明總數，再不行只印總數；任何情況都不把編號
    切半，否則看起來像另一個檢查項目。
    """
    if not points:
        return _wrap_text(name, max_width, width_of)
    candidates = _item_labels(points)
    joined = f"{name}／{candidates[0]}"
    if width_of(joined) <= max_width:
        return [joined]
    # 由詳到略取第一個放得下的；只有名稱本身的候選會走到省略號。
    label = next(
        (text for text in candidates if width_of(text) <= max_width),
        candidates[-1],
    )
    return [
        _ellipsize(name, max_width, width_of),
        _ellipsize(label, max_width, width_of),
    ]


def _item_labels(points: list[dict]) -> list[str]:
    """檢查項目的印法，由最詳細排到最精簡。"""
    numbers = [str(point["sequence"]) for point in points]
    if len(points) == 1:
        title = _single_line(points[0]["title"])
        return [title] if title else [f"檢查項目 {numbers[0]}", numbers[0]]
    total = len(numbers)
    return [
        f"檢查項目 {'、'.join(numbers)}",
        *(
            f"檢查項目 {'、'.join(numbers[:count])} 等{total}項"
            for count in range(total - 1, 0, -1)
        ),
        f"檢查項目 共{total}項",
        f"共{total}項",
    ]


@dataclass(frozen=True)
class LabelRow:
    """一列的欄名與內容換行結果。"""

    title_lines: list[str]
    value_lines: list[str]
    height: int


@dataclass(frozen=True)
class LabelLayout:
    """標示框在照片上的像素位置與各列排版。"""

    left: int
    top: int
    width: int
    height: int
    font_size: int
    inner: int
    left_width: int
    line_height: int
    margin: int
    rows: list[LabelRow]


def layout_label(
    width: int,
    height: int,
    layer: dict,
    fields: list[tuple[str, str]],
    points: list[dict],
    measure: Callable[[str, int], float],
) -> LabelLayout:
    """FEV-R22：由照片尺寸、圖層與內容算出框；列高只隨實際行數。

    前端 `evidence/labelLayout.ts` 是同一套規則，兩邊以共用案例驗證。
    """
    short_edge = min(width, height)
    size = layer["size"]
    font_size = _font_size(short_edge, size)
    label_width = math.floor(short_edge * _SIZE_FACTORS[size] + 0.5)
    margin = max(2, math.floor(0.02 * short_edge + 0.5))
    inner = max(2, math.floor(0.006 * short_edge + 0.5))
    left_width = math.floor((label_width - 2 * inner) * 0.25 + 0.5)
    title_max = left_width - 2 * inner
    value_max = label_width - left_width - 4 * inner
    line_height = math.ceil(font_size * 1.2)
    # 內業覆寫「檢驗項目」時整格改印覆寫文字，不再附系統的檢查項目。
    if (layer.get("overrides") or {}).get("item_name") is not None:
        points = []

    def width_of(text: str) -> float:
        return measure(text, font_size)

    rows = []
    for index, (title, value) in enumerate(fields):
        title_lines = _wrap_text(title, title_max, width_of)
        value = _single_line(value)
        value_lines = (
            _item_lines(value, points, value_max, width_of)
            if index == _ITEM_ROW
            else _wrap_text(value, value_max, width_of)
        )
        lines = max(len(title_lines), len(value_lines))
        rows.append(
            LabelRow(title_lines, value_lines, lines * line_height + 2 * inner)
        )
    box_height = sum(row.height for row in rows) + 2 * inner
    corner = layer["corner"]
    left = margin if "left" in corner else width - label_width - margin
    top = margin if "top" in corner else height - box_height - margin
    left += int(layer["offset_x"] * width)
    top += int(layer["offset_y"] * height)
    return LabelLayout(
        left=min(max(0, left), width - label_width),
        top=min(max(0, top), height - box_height),
        width=label_width,
        height=box_height,
        font_size=font_size,
        inner=inner,
        left_width=left_width,
        line_height=line_height,
        margin=margin,
        rows=rows,
    )


def _resolved_values(
    source: dict, layer: dict, timezone_name: str
) -> list[str]:
    return [
        value for _, value in _resolved_fields(source, layer, timezone_name)
    ]


def _resolved_fields(
    source: dict, layer: dict, timezone_name: str
) -> list[tuple[str, str]]:
    overrides = layer.get("overrides") or {}
    values = []
    titles = [label for label, _ in _FIELDS]
    captured_at = source.get("captured_at")
    titles[-1] = "拍攝時間" if captured_at else "上傳時間"
    for (_, key), title in zip(_FIELDS, titles, strict=True):
        override_key = {
            "project_name": "project_name",
            "item_title": "item_name",
            "location": "inspection_location",
        }.get(key)
        value = overrides.get(override_key, source.get(key))
        fallback = "未填寫" if key == "location" else "未記錄"
        if key == "uploaded_at" and captured_at:
            value = captured_at
        if key == "uploaded_at" and value:
            try:
                parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
                value = parsed.astimezone(ZoneInfo(timezone_name)).strftime(
                    "%Y/%m/%d %H:%M"
                )
            except (ValueError, ZoneInfoNotFoundError):
                value = "未記錄"
        values.append((title, value or fallback))
    return values


def _font_size(short_edge: int, size: str) -> int:
    return max(
        14,
        math.floor(_FONT_RATIO * short_edge * _SIZE_MULTIPLIERS[size] + 0.5),
    )


def _can_fit(width: int, height: int, layer: dict) -> bool:
    short_edge = min(width, height)
    font_size = _font_size(short_edge, layer["size"])
    padding = max(2, math.floor(0.02 * short_edge + 0.5))
    row_height = math.ceil(font_size * 1.2 * 2 + padding * 2)
    box_width = math.floor(short_edge * _SIZE_FACTORS[layer["size"]] + 0.5)
    return (
        box_width >= 100 and row_height * 5 <= min(width, height) - 2 * padding
    )


def fit_office_layer(
    width: int, height: int, layer: dict
) -> tuple[dict, str, str | None]:
    """FEV-R22：合法上傳依保存大小、中／小退讓，容納不足則暫不合成。"""
    requested = layer["size"]
    if not layer["enabled"]:
        return layer, "disabled", None
    if _can_fit(width, height, layer):
        return layer, "applied", requested
    if requested != "small":
        # FEV-AC33：保留規則調整後才可能觸發的防禦性退讓；現行字級
        # 下限與 padding 使 small／medium 的最小短邊相同。
        fallback = {**layer, "size": "small"}
        if _can_fit(width, height, fallback):
            return fallback, "fallback_small", "small"
    return layer, "omitted_too_small", None


def label_timezone() -> str:
    """FEV-R22：讀取合成與 API 共用的標示時區設定。"""
    configured = os.environ.get("INSPECTFLOW_EVIDENCE_LABEL_TIMEZONE")
    timezone = _validated_timezone(configured or "Asia/Taipei")
    if timezone is None:
        logger.warning(
            "evidence_label_timezone_invalid source=deployment "
            "fallback=Asia/Taipei"
        )
        return "Asia/Taipei"
    return timezone


def office_label_timezone(rule: object) -> str:
    """FEV-R22：解析保存時區；舊規則缺值才沿用部署設定。"""
    if not isinstance(rule, dict) or "timezone" not in rule:
        return label_timezone()
    timezone = _validated_timezone(rule.get("timezone"))
    if timezone is None:
        logger.warning(
            "evidence_label_timezone_invalid source=office_rule "
            "fallback=Asia/Taipei"
        )
        return "Asia/Taipei"
    return timezone


def _validated_timezone(value: object) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        ZoneInfo(value)
    except (ValueError, ZoneInfoNotFoundError):
        return None
    return value


def render_office(
    data: bytes,
    source: dict,
    layer: dict,
    evidence_id: str,
    *,
    image: Image.Image | None = None,
) -> tuple[bytes, dict]:
    """FEV-R18／R22：不延伸照片畫布，並保存確切合成結果摘要。"""
    # FEV-D5：T4 傳入未編碼工作圖，避免編修後再多壓一次 JPEG。
    edited = image is not None
    if image is None:
        with Image.open(io.BytesIO(data)) as opened:
            image = opened.convert("RGB")
    else:
        image = image.copy()
    timezone_name = label_timezone()
    effective_layer, state, effective_size = fit_office_layer(
        image.width, image.height, layer
    )
    rule = {
        "rule_version": "field-evidence-label-v3",
        "font_version": _font_version(),
        "timezone": timezone_name,
        "render_state": state,
        "effective_size": effective_size,
        "base_size": (
            "small"
            if state == "omitted_too_small"
            else effective_size or layer["size"]
        ),
    }
    if state in {"disabled", "omitted_too_small"}:
        if not edited:
            return data, rule
        output = io.BytesIO()
        image.save(
            output, format="JPEG", quality=90, subsampling=0, optimize=False
        )
        return output.getvalue(), rule

    font_path = _FONT_PATH / _FONT_NAME
    font_size = _font_size(
        min(image.width, image.height), effective_layer["size"]
    )
    font = ImageFont.truetype(
        str(font_path), font_size, layout_engine=ImageFont.Layout.BASIC
    )
    probe = ImageDraw.Draw(image)
    missing_mask = bytes(cast(Any, font.getmask("\u0378")))

    def printable(value: str) -> str:
        missing = [
            char
            for char in value
            if bytes(cast(Any, font.getmask(char))) == missing_mask
            and char != "?"
        ]
        for char in set(missing):
            logger.warning(
                "evidence_label_missing_glyph evidence_id=%s "
                "font_version=%s codepoint=U+%04X",
                evidence_id,
                _font_version(),
                ord(char),
            )
            value = value.replace(char, "?")
        return value

    fields = [
        (title, printable(_single_line(value)))
        for title, value in _resolved_fields(
            source, effective_layer, timezone_name
        )
    ]
    points = [
        {**point, "title": printable(_single_line(point["title"]))}
        for point in source.get("points") or []
    ]
    layout = layout_label(
        image.width,
        image.height,
        effective_layer,
        fields,
        points,
        lambda text, _size: probe.textlength(text, font=font),
    )

    overlay = Image.new("RGBA", image.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    if effective_layer["style"] == "paper":
        background, foreground = (255, 255, 255, 255), (0, 0, 0)
    elif effective_layer["style"] == "outline":
        background, foreground = (0, 0, 0, 0), (255, 255, 255)
    else:
        background, foreground = (0, 0, 0, _DARK_ALPHA), (255, 255, 255)
    outline = effective_layer["style"] == "outline"
    left, top, inner = layout.left, layout.top, layout.inner
    right, bottom = left + layout.width, top + layout.height
    draw.rounded_rectangle(
        (left, top, right, bottom),
        radius=max(2, layout.margin // 2),
        fill=background,
        outline=foreground if effective_layer["border"] else None,
        width=3 if outline else 1,
    )

    def write(x: int, y: int, lines: list[str]) -> None:
        # 逐行以行中線定位，行距與前端預覽的 line height 一致。
        for number, line in enumerate(lines):
            draw.text(
                (x, y + number * layout.line_height + layout.line_height / 2),
                line,
                font=font,
                anchor="lm",
                fill=foreground,
                stroke_width=3 if outline else 0,
                stroke_fill=(0, 0, 0) if outline else None,
            )

    y = top + inner
    for row in layout.rows:
        write(left + inner, y + inner, row.title_lines)
        write(left + inner + layout.left_width, y + inner, row.value_lines)
        draw.line(
            (left, y + row.height, right, y + row.height), fill=foreground
        )
        draw.line(
            (
                left + layout.left_width,
                y,
                left + layout.left_width,
                y + row.height,
            ),
            fill=foreground,
        )
        y += row.height
    image = Image.alpha_composite(image.convert("RGBA"), overlay).convert(
        "RGB"
    )
    output = io.BytesIO()
    image.save(
        output, format="JPEG", quality=90, subsampling=0, optimize=False
    )
    return output.getvalue(), rule
