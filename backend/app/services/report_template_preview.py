"""RPT-R06：以固定虛構資料走正式產製程式，試印還沒啟用的樣板。"""

from __future__ import annotations

from datetime import datetime
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from typing import Any
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw

from app.db.clock import utc_now
from app.services.report_docx import ReportRenderError, render_report_docx
from app.services.report_docx_template import is_builtin_mvp_template
from app.services.report_templates import (
    ReportTemplateError,
    check_template,
)

_TAIPEI = ZoneInfo("Asia/Taipei")
_ITEM_ID = "sample-item"
_THICKNESS = "sample-thickness"

# 四列涵蓋文字與數值標準、符合／不符合／不適用、長短備註，
# 才看得出跨列的欄寬與換行；再多內建版面的簽名欄會被擠到下一頁。
_POINTS: tuple[dict[str, Any], ...] = (
    {
        "title": "基面清潔",
        "instruction": "施作前清除浮塵、油污與積水",
        "text_standard": "表面乾燥、無浮塵與油污",
        "outcome": "PASS",
        "comment": None,
    },
    {
        "title": "塗膜厚度",
        "instruction": "每 100 平方公尺量測一處",
        "numeric_standard": {
            "condition": ">=",
            "value": "2.0",
            "unit": "mm",
        },
        "measurement": "2.3",
        "outcome": "PASS",
        "comment": "三點平均值",
    },
    {
        "title": "陰陽角補強",
        "instruction": "轉角處加鋪補強布",
        "text_standard": "補強布寬度 20 公分以上，搭接處不得翹起",
        "outcome": "FAIL",
        "severity": "MINOR",
        "comment": "東側轉角補強布有一處翹邊，已請施工人員重新鋪貼並壓實",
    },
    {
        "title": "落水頭周邊",
        "instruction": "落水頭與防水層的收邊",
        "text_standard": "收邊密合、無縫隙",
        "outcome": "NA",
        "na_reason": "本區沒有落水頭",
        "comment": None,
    },
)
_PHOTOS = (
    ("施作區域全景", True, ()),
    ("塗膜厚度量測", False, (1,)),
    ("東側轉角補強布翹邊", False, (2,)),
)


def _sample_photo(index: int) -> bytes:
    """用幾何圖形代替照片：看得出尺寸與位置，又不像真實現場。"""
    base = ((214, 222, 230), (226, 219, 206), (209, 224, 213))[index % 3]
    image = Image.new("RGB", (1200, 900), base)
    draw = ImageDraw.Draw(image)
    line = tuple(channel - 60 for channel in base)
    draw.rectangle((40, 40, 1160, 860), outline=line, width=8)
    draw.line((40, 860, 480, 380, 700, 620, 900, 440, 1160, 860), line, 10)
    draw.ellipse((820, 130, 980, 290), outline=line, width=10)
    output = BytesIO()
    image.save(output, format="JPEG", quality=85)
    return output.getvalue()


@lru_cache(maxsize=1)
def _sample_photos() -> dict[str, bytes]:
    photos = [_sample_photo(index) for index in range(len(_PHOTOS))]
    return {sha256(content).hexdigest(): content for content in photos}


def _sample_points() -> list[dict[str, Any]]:
    points = []
    for index, source in enumerate(_POINTS):
        measured = source.get("measurement")
        points.append(
            {
                "id": f"sample-point-{index}",
                "source_point_id": f"sample-source-{index}",
                "sequence": index + 1,
                "title": source["title"],
                "instruction": source["instruction"],
                "text_standard": source.get("text_standard"),
                "numeric_standard": source.get("numeric_standard"),
                "measurement_fields": [
                    {
                        "id": _THICKNESS,
                        "name": "實測",
                        "unit": source["numeric_standard"]["unit"],
                    }
                ]
                if measured
                else [],
                "result": {
                    "outcome": source["outcome"],
                    "severity": source.get("severity"),
                    "na_reason": source.get("na_reason"),
                    "comment": source["comment"],
                    "measurements": [
                        {
                            "field_id": _THICKNESS,
                            "value": measured,
                            "unit": source["numeric_standard"]["unit"],
                        }
                    ]
                    if measured
                    else [],
                },
            }
        )
    return points


def _sample_model(mapping: dict[str, Any], now: datetime) -> dict[str, Any]:
    """欄位齊全的虛構報告。正式報告目前沒有資料來源的欄位照樣留白。"""
    local = now.astimezone(_TAIPEI)
    today = local.date().isoformat()
    taken = local.replace(hour=10, minute=20, second=0, microsecond=0)
    return {
        "project": {
            "project_code": "DEMO-B",
            "name": "DEMO 工程 示範廠機電擴建",
            "client_name": "示範公司",
            "site_location": "示範市示範路 1 號",
        },
        "company": {
            "name": "示範機電工程行",
            "english_name": "Demo M&E Works",
            "tax_id": "00000000",
            "address": "示範市示範路 2 號",
            "phone": "00-0000-0000",
            "fax": "00-0000-0001",
            "email": "demo@example.test",
            "website": "https://example.test",
            "client": "示範公司",
            "contractor": "示範機電工程行",
        },
        "company_roles": [],
        "inspection_items": [
            {
                "id": _ITEM_ID,
                "title": "地下室防水層施作",
                "task_name": "地下室防水工程",
                "zone_name": "地下一樓",
                "location_text": "東側機房",
                "completed_at": taken.isoformat(),
                "actual_inspector": "示範檢查員甲",
                "points": _sample_points(),
                "photos": [
                    {
                        "id": f"sample-photo-{index}",
                        "is_overview": overview,
                        "caption": caption,
                        "point_ids": [f"sample-point-{i}" for i in linked],
                        "office_sha256": digest,
                        "captured_at": taken.replace(
                            minute=20 + index * 5
                        ).isoformat(),
                        "uploaded_at": None,
                    }
                    for index, ((caption, overview, linked), digest) in (
                        enumerate(zip(_PHOTOS, _sample_photos(), strict=True))
                    )
                ],
            }
        ],
        "template_version": {"mapping": mapping},
        "report": {
            "document_number": "DEMO-B-B1-CE-RPT-001",
            "revision": 1,
            "revision_label": "A",
            "date": today,
            "name": "地下室防水層施作 自主檢查報告",
            "application_date": today,
            "inspection_category": "施工查驗",
            "specification_reference": "DEMO-SPEC-01",
            "workflow": "施工中",
            "text_fields": {
                "form.report.workflow": "施工中",
                "form.company.contractor": "示範機電工程行",
            },
        },
    }


def render_template_preview(content: bytes) -> bytes:
    """回傳套上示範資料的 DOCX；頁碼、簽名留白與重複列都同正式報告。"""
    mapping = check_template(content)["mapping"]
    assert isinstance(mapping, dict)
    try:
        return render_report_docx(
            _sample_model(mapping, utc_now()),
            photo_bytes=_sample_photos(),
            template_docx=content,
            builtin_template=is_builtin_mvp_template(content),
            preview=True,
        )
    except ReportRenderError as exc:
        raise ReportTemplateError(
            exc.code
            if exc.code == "PHOTO_FIELD_OUTSIDE_BLOCK"
            else "PREVIEW_RENDER_FAILED"
        ) from exc
