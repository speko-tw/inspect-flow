"""產生完全合成、含照片的真實 renderer fixture。"""

from __future__ import annotations

from hashlib import sha256
from io import BytesIO

from PIL import Image

from app.services.report_docx import render_report_docx


def render_sample(
    *,
    preview: bool = True,
    photos: int = 1,
    on_one_point: bool = False,
    format_version: int = 1,
) -> bytes:
    """沿用 report DOCX service fixture 的最小合法快照與照片雜湊。

    ``on_one_point`` 把照片全部連到同一個項次，否則都是總覽照片。
    ``format_version=2`` 補上格式 2 需要的欄位（正黑體 Word 版面）。
    """
    image = BytesIO()
    # 直式照片會用滿照片框的高度，才驗得到每頁剛好排滿的情況。
    size = (240, 120) if photos == 1 else (240, 320)
    Image.new("RGB", size, "lightblue").save(image, format="PNG")
    photo = image.getvalue()
    digest = sha256(photo).hexdigest()
    model = {
        "project": {
            "name": "DEMO 工程",
            "project_code": "DEMO-1",
            "site_location": "示範區",
        },
        "report": {
            "document_number": "RPT-0001144",
            "revision_label": "REV.1",
            "name": "DEMO 文件",
            "date": "2026-12-14",
            "text_fields": {},
        },
        "template_version": {},
        "inspection_items": [
            {
                "id": "item-1",
                "title": "DEMO 項目",
                "location_text": "示範位置",
                "completed_at": "2026-12-14T01:00:00Z",
                "points": [
                    {
                        "id": "point-1",
                        "sequence": 1,
                        "title": "DEMO 項次",
                        "text_standard": "DEMO 標準",
                        "result": {"outcome": "PASS", "measurements": []},
                    }
                ]
                if on_one_point
                else [],
                "photos": [
                    {
                        "id": f"photo-{index}",
                        "is_overview": not on_one_point,
                        "point_ids": ["point-1"] if on_one_point else [],
                        "caption": "合成照片註記 DEMO",
                        "office_sha256": digest,
                    }
                    for index in range(1, photos + 1)
                ],
            }
        ],
    }
    if format_version == 2:
        model["format_version"] = 2
        model["report"].update(letter="A", send_no=1)
        model["company_roles"] = [
            {"role_key": "contractor", "name": "DEMO 承包"},
            {"role_key": "supervisor", "name": "DEMO 監造"},
        ]
        item = model["inspection_items"][0]
        item["task_id"] = "demo-task"
        item["sheet"] = {
            "name": "DEMO 對象",
            "checklist_name": "DEMO 檢查表",
            "inspection_type": "BUILD",
            "phase": "DURING",
            "inspection_date": "2026-12-14",
            "location": {"text": "示範位置", "zone_name": "", "floor": ""},
        }
    return render_report_docx(
        model, photo_bytes={digest: photo}, preview=preview
    )
