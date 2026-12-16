"""產生完全合成、含照片的真實 renderer fixture。"""

from __future__ import annotations

from hashlib import sha256
from io import BytesIO

from PIL import Image

from app.services.report_docx import render_report_docx


def render_sample(*, preview: bool = True) -> bytes:
    """沿用 report DOCX service fixture 的最小合法快照與照片雜湊。"""
    image = BytesIO()
    Image.new("RGB", (240, 120), "lightblue").save(image, format="PNG")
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
            "text_fields": {},
        },
        "template_version": {},
        "inspection_items": [
            {
                "id": "item-1",
                "title": "DEMO 項目",
                "location_text": "示範位置",
                "completed_at": "2026-12-14T01:00:00Z",
                "points": [],
                "photos": [
                    {
                        "id": "photo-1",
                        "is_overview": True,
                        "point_ids": [],
                        "caption": "合成照片註記 DEMO",
                        "office_sha256": digest,
                    }
                ],
            }
        ],
    }
    return render_report_docx(
        model, photo_bytes={digest: photo}, preview=preview
    )
