"""B4b：DEMO 快照驗證類型表頭、六欄、改善及不可偽造簽名。"""

from copy import deepcopy
from io import BytesIO

from docx import Document

from app.services.report_docx import render_report_docx
from tests.services.test_report_docx import world as world


def model_v2(world):
    """舊合成 fixture 補入格式 2，沒有任何客戶來源內容。"""
    original, photos = world
    model = deepcopy(original)
    model["format_version"] = 2
    model["report"].update(letter="A", send_no=2, date="2026-12-27")
    model["company_roles"] = [
        {"role_key": "contractor", "name": "DEMO 承包"},
        {"role_key": "supervisor", "name": "DEMO 監造"},
    ]
    item = model["inspection_items"][0]
    item["task_id"] = "demo-task"
    item["sheet"] = {
        "name": "DEMO 測試對象",
        "checklist_name": "DEMO 測試檢查表",
        "inspection_type": "TEST",
        "phase": None,
        "inspection_date": "2026-12-26",
        "location": {
            "text": "DEMO 東側",
            "zone_name": "DEMO 位置",
            "floor": "2F",
        },
        "test": {"medium": "DEMO 水", "test_pressure": "DEMO 10 bar"},
    }
    item["points"][1]["defects"] = [
        {
            "seq": 1,
            "place_note": "DEMO 缺失位置",
            "description": "DEMO 初查缺失",
            "severity": "SEVERE",
            "latest_follow_up": {
                "state": "IMPROVED",
                "note": "DEMO 最新改善",
                "method": "REPAIR",
                "created_at": "2026-12-27T01:23:00Z",
                "created_by_name": "DEMO 登記",
                "photo_count": 2,
            },
        }
    ]
    return model, photos


def _text(document):
    return "\n".join(
        t.text or "" for t in document.element.iter() if t.tag.endswith("}t")
    )


def test_print_v2_six_columns_type_headers_and_latest_improvement(world):
    model, photos = model_v2(world)
    raw = render_report_docx(model, photo_bytes=photos)
    doc = Document(BytesIO(raw))
    text = _text(doc)
    assert "DEMO 測試檢查表" in text
    assert "DEMO 承包" in text and "DEMO 監造" in text
    assert "測試對象" in text and "DEMO 10 bar" in text
    assert "2F" in text and "2026-12-26" in text
    table = next(t for t in doc.tables if t.cell(0, 0).text == "項次")
    assert [c.text for c in table.rows[0].cells] == [
        "項次",
        "檢查項目",
        "標準",
        "實際情形",
        "結果",
        "備註",
    ]
    assert "不適用（無此項目）" in text
    assert "DEMO 缺失位置" in text and "DEMO 最新改善" in text
    assert "已改善" in text and "2 張" in text
    assert (
        "登記日為系統登記時間；是否改善完成以複查人員簽名與業主確認為準。"
        in text
    )
    assert "複查頁" not in text and "預覽序號" not in text
    footer = doc.sections[0].footer.paragraphs[0].text
    assert "第 2 次送出" in footer and "未核發" in footer
    assert "不應帶入簽名的 DEMO 名稱" not in text
    assert raw == render_report_docx(model, photo_bytes=photos)


def test_print_v2_groups_internal_items_before_photo_pages(world):
    model, photos = model_v2(world)
    item = deepcopy(model["inspection_items"][0])
    item["id"] = "demo-child"
    item["points"] = []
    item["photos"] = []
    model["inspection_items"].append(item)
    raw = render_report_docx(model, photo_bytes=photos, preview=False)
    doc = Document(BytesIO(raw))
    headings = [
        p.text for p in doc.paragraphs if p.style and p.style.name == "Title"
    ]
    assert headings.count("DEMO 測試檢查表") == 1
    assert headings[-1] == "查驗照片"


def test_print_v2_three_normal_photos_share_one_page(world):
    model, photos = model_v2(world)
    item = model["inspection_items"][0]
    original = item["photos"][1]
    item["photos"] = [{**original, "id": f"DEMO-{i}"} for i in range(3)]
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=photos)))
    assert [p.text for p in doc.paragraphs].count("查驗照片") == 1


def test_print_v2_na_kinds_date_and_company_logo(world):
    from hashlib import sha256

    model, photos = model_v2(world)
    point = model["inspection_items"][0]["points"][0]
    point["result"].update(outcome="NA", na_kind="CANNOT_MEASURE")
    raw_photo = next(iter(photos.values()))
    digest = sha256(raw_photo).hexdigest()
    model["company_roles"][0]["logo_sha256"] = digest
    doc = Document(
        BytesIO(
            render_report_docx(
                model, photo_bytes={**photos, digest: raw_photo}
            )
        )
    )
    assert "不適用（無法量測）" in _text(doc)
    assert "已改善" in _text(doc)
    header = doc.sections[0].header._element.xml
    assert "graphicData" in header
    assert "DEMO 承包" in header
    point["text_standard"] = None
    point["numeric_standard"] = None
    point["measurement_fields"] = [{"field_type": "text"}]
    from app.services.report_docx_v2 import point_outcome

    assert point_outcome(point) == "—"


def test_builtin_template_trial_uses_the_current_six_columns():
    from app.services.report_docx_template import build_mvp_template
    from app.services.report_template_preview import render_template_preview

    document = Document(BytesIO(render_template_preview(build_mvp_template())))
    points = [t for t in document.tables if t.cell(0, 0).text == "項次"]
    assert points and all(len(t.columns) == 6 for t in points)
    assert "DEMO 檢查表" in _text(document)
