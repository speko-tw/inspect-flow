"""B4b：DEMO 快照驗證類型表頭、六欄、改善及不可偽造簽名。"""

from copy import deepcopy
from io import BytesIO
from typing import cast
from zipfile import ZipFile

from docx import Document
from docx.oxml.ns import qn
from docx.oxml.parser import parse_xml
from docx.styles.style import ParagraphStyle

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


def test_print_v2_uses_word_font_and_report_date(world):
    model, photos = model_v2(world)
    raw = render_report_docx(model, photo_bytes=photos)
    document = Document(BytesIO(raw))
    text = _text(document)

    normal = cast(ParagraphStyle, document.styles["Normal"])
    assert normal.font.name == "Microsoft JhengHei"
    assert "報告日期：2026/12/27" in text
    assert "列印日期：" not in text
    runs = [
        run
        for paragraph in document.paragraphs
        for run in paragraph.runs
        if run.text
    ]
    runs.extend(
        run
        for table in document.tables
        for row in table.rows
        for cell in row.cells
        for paragraph in cell.paragraphs
        for run in paragraph.runs
        if run.text
    )
    assert runs
    assert all(run.font.name == "Microsoft JhengHei" for run in runs)
    with ZipFile(BytesIO(raw)) as archive:
        root = parse_xml(archive.read("word/fontTable.xml"))
        fonts = [
            font
            for font in root.findall(qn("w:font"))
            if font.get(qn("w:name")) == "Microsoft JhengHei"
        ]
        assert len(fonts) == 1
        font = fonts[0]
        assert font.find(qn("w:altName")).get(qn("w:val")) == "PingFang TC"
        assert font.find(qn("w:family")).get(qn("w:val")) == "swiss"
        assert list(font).index(font.find(qn("w:altName"))) < list(font).index(
            font.find(qn("w:family"))
        )
        headers = [
            archive.read(name)
            for name in archive.namelist()
            if name.startswith("word/header") and name.endswith(".xml")
        ]
        assert len(headers) == 3
        for header in headers:
            header_root = parse_xml(header)
            watermark_styles = [
                node.get("style")
                for node in header_root.iter(
                    "{urn:schemas-microsoft-com:vml}textpath"
                )
                if node.get("style")
            ]
            assert watermark_styles == [
                'font-family:"Microsoft JhengHei";font-size:48pt'
            ]


def test_print_v2_all_optional_pages_use_word_font(world):
    model, photos = model_v2(world)
    model["report"]["optional_pages"] = ["cover", "application", "owner_form"]
    raw = render_report_docx(model, photo_bytes=photos)
    document = Document(BytesIO(raw))
    runs = [
        run
        for paragraph in document.paragraphs
        for run in paragraph.runs
        if run.text
    ]
    runs.extend(
        run
        for table in document.tables
        for row in table.rows
        for cell in row.cells
        for paragraph in cell.paragraphs
        for run in paragraph.runs
        if run.text
    )

    assert runs
    assert all(run.font.name == "Microsoft JhengHei" for run in runs)


def test_print_v2_photo_captions_include_linked_titles_and_omit_blank_location(
    world,
):
    model, photos = model_v2(world)
    item = model["inspection_items"][0]
    item["sheet"]["location"] = {"text": "", "zone_name": "", "floor": ""}
    detail = next(photo for photo in item["photos"] if photo["id"] == "detail")
    detail["point_ids"] = ["point-1", "point-2"]
    text = _text(
        Document(BytesIO(render_report_docx(model, photo_bytes=photos)))
    )

    assert "涵蓋檢查項目：1 表面、2 角度" in text
    assert "涵蓋檢查項目：總覽" in text
    assert "位置：" not in text


def _text(document):
    roots = [document.element]
    for section in document.sections:
        roots.extend(
            (section.header._element, section.first_page_header._element)
        )
    return "\n".join(
        node.text or ""
        for root in roots
        for node in root.iter()
        if node.tag.endswith("}t")
    )


def test_print_v2_six_columns_type_headers_and_latest_improvement(world):
    model, photos = model_v2(world)
    raw = render_report_docx(model, photo_bytes=photos)
    doc = Document(BytesIO(raw))
    text = _text(doc)
    assert "DEMO 測試檢查表" in text
    assert "DEMO 承包" in text and "DEMO 監造" in text
    assert "測試對象" in text and "DEMO 10 bar" in text
    assert "2F" in text and "2026/12/26" in text
    table = next(t for t in doc.tables if t.cell(0, 0).text == "序號")
    assert [c.text for c in table.rows[0].cells] == [
        "序號",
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

    assert point_outcome(point) == "只記錄"


def test_builtin_template_trial_uses_the_current_six_columns():
    from app.services.report_docx_template import build_mvp_template
    from app.services.report_template_preview import render_template_preview

    document = Document(
        BytesIO(
            render_template_preview(
                build_mvp_template(), builtin_template=True
            )
        )
    )
    points = [
        t
        for t in document.tables
        if t.cell(0, 0).text == "序號" and t.cell(0, 1).text == "檢查項目"
    ]
    assert len(points) == 2 and all(len(t.columns) == 6 for t in points)
    assert "DEMO 待改善說明" in _text(document)
    assert "DEMO 檢查表" in _text(document)


def test_print_v2_photo_rows_include_the_frozen_inspector(world):
    model, assets = model_v2(world)
    item = model["inspection_items"][0]
    item["inspector"] = {"name": "DEMO 照片檢查員", "proxy": False}
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    rows = [
        row
        for table in doc.tables
        for row in table.rows
        if len(row.cells) == 2 and "涵蓋檢查項目：" in row.cells[1].text
    ]
    assert rows and all(
        "檢查人員：DEMO 照片檢查員" in row.cells[1].text for row in rows
    )


def test_print_v2_mixed_types_keep_their_own_headers(world):
    model, assets = model_v2(world)
    original = model["inspection_items"][0]
    items = []
    for index, kind in enumerate(("INTAKE", "BUILD", "TEST")):
        item = deepcopy(original)
        item.update(
            id=f"DEMO-{index}", task_id=f"DEMO-task-{index}", photos=[]
        )
        item["sheet"].update(
            inspection_type=kind,
            checklist_name=f"DEMO {kind} 檢查表",
            phase="DURING",
        )
        item["sheet"]["intake"] = {
            "arrival_date": "2026-12-25",
            "delivery_no": "DEMO 送貨單",
            "received_qty": "DEMO-NO-PRINT",
            "storage_location": "DEMO-NO-PRINT",
        }
        items.append(item)
    model["inspection_items"] = items
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    text = _text(doc)
    assert "查驗報告（3 張檢查表）" in text
    assert all(
        label in text
        for label in (
            "材料／設備名稱",
            "分項工程名稱",
            "測試對象",
            "送貨單號",
            "施工中",
            "測試壓力",
        )
    )
    assert "DEMO-NO-PRINT" not in text and "進貨數量" not in text
    headings = [
        p.text
        for p in doc.paragraphs
        if p.style and p.style.name in {"Title", "Heading 2"}
    ]
    assert headings.index("DEMO TEST 檢查表") < headings.index("查驗照片")


def test_print_v2_each_defect_place_and_latest_state_are_separate(world):
    model, assets = model_v2(world)
    item = model["inspection_items"][0]
    base = item["points"][1]["defects"][0]
    defects = []
    for index, state in enumerate((None, "IMPROVING", "IMPROVED")):
        row = deepcopy(base)
        row["place_note"] = f"DEMO 缺失位置 {index}"
        row["latest_follow_up"] = (
            {**row["latest_follow_up"], "state": state} if state else None
        )
        defects.append(row)
    item["points"][1]["defects"] = defects
    item["points"][0]["defects"] = [{**base, "place_note": "DEMO 不應印"}]
    doc = Document(BytesIO(render_report_docx(model, photo_bytes=assets)))
    table = next(
        t
        for t in doc.tables
        if len(t.columns) == 4 and t.cell(0, 1).text == "初查缺失"
    )
    assert len(table.rows) == 4
    for index, state in enumerate(("待處理", "改善中", "已改善")):
        assert f"DEMO 缺失位置 {index}" in table.rows[index + 1].cells[1].text
        assert state in table.rows[index + 1].cells[2].text
    assert "DEMO 不應印" not in _text(doc)
