"""FEV-R22、FEV-AC41：標示字級、列高、檢查項目文字與前後端幾何一致。"""

import io
import json
import math
from pathlib import Path

import pytest
from PIL import Image, ImageFont

from app.services import evidence_images
from app.services.evidence_images import (
    default_layer,
    layout_label,
    render_office,
)

CASES = json.loads(
    (
        Path(__file__).resolve().parents[3]
        / "frontend/src/evidence/fixtures/label-layout-cases.json"
    ).read_text(encoding="utf-8")
)
TITLES = ("工程名稱", "檢驗項目", "檢驗位置", "檢驗人員", "上傳時間")
KEYS = (
    "project_name",
    "item_title",
    "location",
    "uploader_name",
    "uploaded_at",
)


def _measure(text: str, font_size: int) -> float:
    return len(text) * font_size


def _layout(case: dict):
    fields = [
        (title, case["values"][key])
        for title, key in zip(TITLES, KEYS, strict=True)
    ]
    return layout_label(
        case["image"]["width"],
        case["image"]["height"],
        {**default_layer(), **case["layer"]},
        fields,
        case["points"],
        _measure,
    )


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_layout_cases(case):
    """前端以同一份資料驗證，兩邊的框、換行與列高必須相同。"""
    layout = _layout(case)
    expected = case["expected"]
    assert {
        "left": layout.left,
        "top": layout.top,
        "width": layout.width,
        "height": layout.height,
    } == expected["box"]
    assert [row.value_lines for row in layout.rows] == expected["valueLines"]
    assert [row.height for row in layout.rows] == expected["rowHeights"]
    assert [row.title_lines for row in layout.rows] == expected.get(
        "titleLines", [[title] for title in TITLES]
    )


def _jpeg(size: tuple[int, int], color=(255, 255, 255)) -> bytes:
    output = io.BytesIO()
    Image.new("RGB", size, color).save(output, "JPEG", quality=95)
    return output.getvalue()


def _source(**changes) -> dict:
    return {
        "project_name": "DEMO 示範工程",
        "item_title": "DEMO 避震器",
        "location": "一樓／東側",
        "uploader_name": "示範人員",
        "uploaded_at": "2027-01-01T01:30:00Z",
        **changes,
    }


@pytest.mark.parametrize(
    ("size", "expected"), [((2560, 1920), 65), ((1920, 2560), 65)]
)
def test_font_is_3_4_percent_of_short_edge(monkeypatch, size, expected):
    sizes = []
    original = ImageFont.truetype

    def load(path, font_size, **kwargs):
        sizes.append(font_size)
        return original(path, font_size, **kwargs)

    monkeypatch.setattr(ImageFont, "truetype", load)
    _, rule = render_office(_jpeg(size), _source(), default_layer(), "id")
    assert sizes == [expected]
    assert rule["rule_version"] == "field-evidence-label-v3"


def test_dark_background_is_lighter_and_keeps_contrast_on_white():
    """底色 alpha 0.57：白底照片上白字對比仍不低於 4.5。"""
    image = _jpeg((2560, 1920))
    office, _ = render_office(image, _source(), default_layer(), "id")
    with Image.open(io.BytesIO(office)) as rendered:
        # 框內下方內距中段：避開外框、分隔線與文字。
        pixel = rendered.convert("RGB").getpixel((800, 1920 - 38 - 6))
    assert isinstance(pixel, tuple)
    assert all(108 <= channel <= 112 for channel in pixel), pixel
    linear = ((pixel[0] / 255 + 0.055) / 1.055) ** 2.4
    assert 1.05 / (linear + 0.05) >= 4.5


@pytest.mark.parametrize(
    "points",
    [
        [],
        [{"sequence": 1, "title": "固定螺栓"}],
        [{"sequence": n, "title": f"項目{n}"} for n in (1, 2, 3)],
        [{"sequence": n, "title": f"項目{n}"} for n in (1, 2, 3, 4, 5)],
        [{"sequence": 1, "title": "很長的檢查項目名稱" * 20}],
        [{"sequence": n, "title": "項"} for n in range(1, 60)],
    ],
)
@pytest.mark.parametrize("size", [(2560, 1920), (1920, 2560)])
def test_typical_labels_cover_less_than_before(points, size):
    """改版前固定遮住 19.9%；一般長度的內容必須低於這個比例。"""
    fields = [
        (title, value)
        for title, value in zip(
            TITLES,
            (
                "DEMO 示範工程",
                "避震器",
                "一樓／東側",
                "示範人員",
                "2027/01/01 09:30",
            ),
            strict=True,
        )
    ]
    font = ImageFont.truetype(
        str(evidence_images._FONT_PATH / evidence_images._FONT_NAME),
        65,
        layout_engine=ImageFont.Layout.BASIC,
    )
    width, height = size
    layout = layout_label(
        width,
        height,
        default_layer(),
        fields,
        points,
        lambda text, _size: font.getlength(text),
    )
    covered = layout.width * layout.height / math.prod(size)
    assert covered < 0.19
    item_lines = layout.rows[1].value_lines
    assert len(item_lines) <= 2
    # 每一行都在欄寬內，長名稱以「…」收尾、編號不被切半。
    max_width = layout.width - layout.left_width - 4 * layout.inner
    assert all(font.getlength(line) <= max_width for line in item_lines)


def test_newlines_in_names_do_not_break_rendering():
    source = _source(
        item_title="兩行\n名稱",
        points=[{"sequence": 1, "title": "第一行\r\n第二行"}],
    )
    _, rule = render_office(_jpeg((1200, 800)), source, default_layer(), "id")
    assert rule["render_state"] == "applied"


def test_missing_glyph_in_point_name_is_replaced(caplog):
    image = _jpeg((1200, 800))
    actual, _ = render_office(
        image,
        _source(points=[{"sequence": 1, "title": "缺\u0378字"}]),
        default_layer(),
        "id",
    )
    expected, _ = render_office(
        image,
        _source(points=[{"sequence": 1, "title": "缺?字"}]),
        default_layer(),
        "id",
    )
    assert actual == expected
    assert "codepoint=U+0378" in caplog.text


@pytest.mark.parametrize(
    ("side", "label"), [(240, "檢查項目 共2項"), (220, "共2項")]
)
def test_narrow_column_never_splits_item_numbers(side, label):
    """真字型：欄寬放不下完整編號時只印總數，不出現被截斷的編號。"""
    font = ImageFont.truetype(
        str(evidence_images._FONT_PATH / evidence_images._FONT_NAME),
        14,
        layout_engine=ImageFont.Layout.BASIC,
    )
    fields = [
        (title, value)
        for title, value in zip(
            TITLES,
            ("示範工程", "避震器", "一樓東側", "示範人員", "09:30"),
            strict=True,
        )
    ]
    layout = layout_label(
        side,
        side,
        {**default_layer(), "size": "small"},
        fields,
        [
            {"sequence": 123, "title": "固定螺栓"},
            {"sequence": 124, "title": "墊片"},
        ],
        lambda text, _size: font.getlength(text),
    )
    assert layout.rows[1].value_lines == ["避震器", label]
