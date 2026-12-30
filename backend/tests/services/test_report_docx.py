"""RPT-AC03／07／15：固定資料、合成模板與照片的純 DOCX 驗收。"""

import re
import shutil
import subprocess
from copy import deepcopy
from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from PIL import Image

from app.report_template_syntax import parse_template
from app.services.report_docx import (
    ReportRenderError,
    _estimated_photo_row_height_pt,
    _photo_caption_fragments,
    render_report_docx,
)
from app.services.report_docx_template import (
    build_mvp_template,
    is_builtin_mvp_template,
)
from app.services.report_layout import PHOTO_FRAGMENT_ROW_CAPACITY_PT
from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf
from app.services.report_templates import FIELD_CATALOG, REQUIRED_FIELDS


def _png(color):
    output = BytesIO()
    Image.new("RGB", (120, 80), color).save(output, format="PNG")
    return output.getvalue()


@pytest.fixture
def world():
    """全部為 DEMO 與生成式圖片，沒有公司、人名或真實工地成品。"""
    overview, detail = _png("green"), _png("blue")
    overview_hash, detail_hash = (
        sha256(overview).hexdigest(),
        sha256(detail).hexdigest(),
    )
    points = [
        {
            "id": "point-1",
            "sequence": 1,
            "title": "表面",
            "instruction": "DEMO 查核說明",
            "text_standard": "平整",
            "measurement_fields": [
                {"id": "field-1", "name": "厚度", "unit": "mm"}
            ],
            "result": {
                "outcome": "PASS",
                "comment": "正常",
                "measurements": [
                    {
                        "id": "measurement-id",
                        "field_id": "field-1",
                        "value": "5",
                        "unit": "mm",
                    },
                ],
            },
        },
        {
            "id": "point-2",
            "sequence": 2,
            "title": "角度",
            "text_standard": "垂直",
            "result": {
                "outcome": "FAIL",
                "severity": "SEVERE",
                "comment": "待整理",
                "measurements": [],
            },
        },
        {
            "id": "point-3",
            "sequence": 3,
            "title": "選配",
            "text_standard": "依圖",
            "result": {
                "outcome": "NA",
                "na_kind": "NONE",
                "na_reason": "本次不適用",
                "measurements": [],
            },
        },
    ]
    model = {
        "project": {
            "name": "DEMO 工程",
            "project_code": "DEMO-1",
            "site_location": "示範區",
        },
        "report": {
            "document_number": "RPT-000001",
            "revision_label": "REV.1",
            "name": "DEMO 文件",
            "text_fields": {},
        },
        "template_version": {},
        "generated_by": {"name_zh": "不應帶入簽名的 DEMO 名稱"},
        "inspection_items": [
            {
                "id": "item-1",
                "title": "DEMO 項目",
                "task_name": "DEMO 任務一",
                # #1264：新快照的檢查人員（代登時另有登錄者）。
                "inspector": {
                    "name": "合成檢查員",
                    "proxy": True,
                    "recorder_name": "合成登錄者",
                },
                "location_text": "示範位置",
                "completed_at": "2026-12-14T01:00:00Z",
                "points": points,
                # 故意逆序；renderer 仍必須把總覽照排前面。
                "photos": [
                    {
                        "id": "detail",
                        "is_overview": False,
                        "point_ids": ["point-1"],
                        "caption": None,
                        "office_sha256": detail_hash,
                        "captured_at": "2026-12-16T10:00:00+00:00",
                        "uploaded_at": "2026-12-16T10:20:00+00:00",
                    },
                    {
                        "id": "overview",
                        "is_overview": True,
                        "point_ids": [],
                        "caption": "示範總覽",
                        "office_sha256": overview_hash,
                        "captured_at": None,
                        "uploaded_at": "2026-12-16T09:00:00+00:00",
                    },
                ],
            }
        ],
    }
    return model, {overview_hash: overview, detail_hash: detail}


def _xml(raw):
    with ZipFile(BytesIO(raw)) as archive:
        return {
            n: archive.read(n).decode()
            for n in archive.namelist()
            if n.endswith(".xml")
        }


def _texts(raw):
    return "\n".join(_xml(raw).values())


def _table_text(table):
    values = []
    for row in table.rows:
        for cell in row.cells:
            values.append(cell.text)
            values.extend(_table_text(nested) for nested in cell.tables)
    return "\n".join(values)


def _mapping(raw):
    syntax = parse_template(
        raw, allowed_fields=set(FIELD_CATALOG), required_fields=REQUIRED_FIELDS
    )
    return {
        "schema": "report-template-mapping-v1",
        "fields": [
            {"name": f.name, "source_path": FIELD_CATALOG[f.name][1]}
            for f in syntax.fields
        ],
    }


def _save(document):
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def _custom(*, reverse=False):
    document = Document()
    if reverse:
        document.add_paragraph("{{文件編號}}")
        document.add_table(rows=1, cols=1).cell(0, 0).text = "{{工程名稱}}"
    else:
        paragraph = document.add_paragraph("工程：")
        paragraph.add_run("{{工").bold = True
        paragraph.add_run("程名稱}}").italic = True
        document.add_paragraph("{{文件編號}}")
    document.add_paragraph("角色簽名：{{簽名欄}}")
    return _save(document)


def test_mvp_selected_contents_photos_and_snapshot_unchanged(world):
    model, images = world
    before = deepcopy(model)
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    document = Document(BytesIO(raw))
    text = _texts(raw)
    assert "自主檢查表" in text and "查驗照片頁" in text
    assert "缺失複查" in text
    assert "5\u00a0mm" in text and "厚度" in text
    assert "measurement-id" not in text and "field-1" not in text
    assert "嚴重度：嚴重" in text
    assert "不適用" in text and "本次不適用" in text
    assert "不應帶入簽名" not in text
    assert "示範總覽" in text
    assert "照片已調整" not in text and "照片已整理" not in text
    checklist_tables = [
        table
        for table in document.tables
        if len(table.columns) == 7 and table.rows[0].cells[0].text == "序號"
    ]
    assert len(checklist_tables) == 1
    assert len(checklist_tables[0].rows) == 5
    assert (
        len([table for table in document.tables if len(table.columns) == 2])
        >= 1
    )
    assert len(document.inline_shapes) == 2
    with ZipFile(BytesIO(raw)) as archive:
        media = [
            archive.read(n)
            for n in archive.namelist()
            if n.startswith("word/media/")
        ]
    assert {sha256(image).hexdigest() for image in media} == set(images)
    # 原始照片順序是 detail、overview，輸出必須是 overview、detail。
    embeds = document._element.xpath(".//a:blip/@r:embed")
    expected_images = [
        images[photo["office_sha256"]]
        for photo in model["inspection_items"][0]["photos"][::-1]
    ]
    assert [
        Image.open(BytesIO(document.part.related_parts[r].blob))
        .convert("RGBA")
        .tobytes()
        for r in embeds
    ] == [
        Image.open(BytesIO(image)).convert("RGBA").tobytes()
        for image in expected_images
    ]
    assert all(max(Image.open(BytesIO(image)).size) <= 1600 for image in media)
    assert model == before


def test_optional_pages_and_only_selected_failures_trigger_review(world):
    model, images = world
    model["report"]["optional_pages"] = ["cover", "application"]
    model["inspection_items"][0]["points"] = model["inspection_items"][0][
        "points"
    ][:1]
    raw = render_report_docx(model, photo_bytes=images)
    text = _texts(raw)
    assert "封面送審表" in text and "查驗申請單" in text
    assert "缺失複查頁" not in text and "待整理" not in text
    model["report"]["optional_pages"] = []
    text = _texts(render_report_docx(model, photo_bytes=images))
    assert "封面送審表" not in text and "查驗申請單" not in text
    assert "自主檢查表" in text and "查驗照片頁" in text


def test_preview_watermark_revision_and_page_field(world):
    model, images = world
    preview = _xml(render_report_docx(model, photo_bytes=images))
    headers = {n: v for n, v in preview.items() if n.startswith("word/header")}
    assert headers
    marked = [
        v for v in headers.values() if "InspectFlowPreviewWatermark" in v
    ]
    assert marked
    for header in marked:
        assert 'o:spt="136"' in header
        assert 'type="#_x0000_t136"' in header
        assert 'id="InspectFlowPreviewWatermark' in header
        assert 'string="預覽 PREVIEW"' in header
        assert "rotation:315" in header and "#B3B3B3" in header
        assert "width:400pt" in header and "height:70pt" in header
        # Word 自己輸出的寫法：字級 1pt 由 fitshape 撐開，並帶 spid、
        # 透明度與 w10:wrap；垂直只用置中定位，不疊 margin-top。
        assert "font-size:1pt" in header and "font-size:48pt" not in header
        assert "margin-top" not in header
        assert header.count("mso-position-vertical:") == 1
        assert "mso-position-horizontal-relative:margin" in header
        assert "mso-position-vertical-relative:margin" in header
        assert 'o:spid="_x0000_s20' in header
        assert '<v:fill opacity=".5"/>' in header
        assert 'w10:wrap anchorx="margin" anchory="margin"' in header
        assert 'stroked="f"' in header
        assert "<v:formulas>" in header
        assert 'coordsize="21600,21600"' in header
        assert 'eqn="sum #0 0 10800"' in header
        assert 'position="#0,bottomRight"' in header
        assert 'o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800"' in header
        assert 'o:connectangles="270,180,90,0"' in header
        assert '<o:lock v:ext="edit" text="t" shapetype="t"' in header
    identifiers = [
        re.search(r'id="(InspectFlowPreviewWatermark\d+)"', header)
        for header in marked
    ]
    assert all(match is not None for match in identifiers)
    ids = [match.group(1) for match in identifiers if match is not None]
    assert len(ids) == len(set(ids))
    spids = [
        spid
        for header in marked
        for spid in re.findall(r'o:spid="(_x0000_s\d+)"', header)
    ]
    assert len(spids) == len(marked) == len(set(spids))
    assert sum(
        "InspectFlowPreviewWatermark" in h for h in headers.values()
    ) == len(marked)
    assert any("REV.1（預覽）" in h for h in headers.values())
    assert not any("REV.1（預覽）／PREVIEW" in h for h in headers.values())
    assert any(
        " PAGE " in v
        for n, v in preview.items()
        if n.startswith("word/footer")
    )
    assert "updateFields" in preview["word/settings.xml"]

    formal = _xml(render_report_docx(model, photo_bytes=images, preview=False))
    assert not any(
        "InspectFlowPreviewWatermark" in value
        for name, value in formal.items()
        if name.startswith("word/header")
    )


def test_many_photos_of_one_point_are_listed_as_ranges(world):
    """一個項次很多照片時縮寫連號，內建與自訂樣板寫法相同。

    一個一行直排會讓這一列撐滿整頁，把簽名欄擠到後面。
    """
    model, images = world
    item = model["inspection_items"][0]
    detail = next(p for p in item["photos"] if not p["is_overview"])
    linked = {1, 3, *range(7, 31)}
    item["photos"] = [
        {
            **detail,
            "id": f"photo-{number}",
            "point_ids": ["point-1" if number in linked else "point-2"],
        }
        for number in range(1, 31)
    ]
    builtin = Document(
        BytesIO(render_report_docx(model, photo_bytes=images, preview=False))
    )
    cells = [
        row.cells[-1].text
        for table in builtin.tables
        for row in table.rows
        if len(row.cells) == 7 and row.cells[0].text in {"1", "2"}
    ]
    assert cells == ["1、3、7～30", "2、4～6"]

    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    cell = document.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{#項次}}{{項次照片編號}}{{/項次}}"
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    custom = Document(
        BytesIO(
            render_report_docx(
                model,
                photo_bytes=images,
                template_docx=template,
                preview=False,
            )
        )
    )
    assert [row.cells[0].text for row in custom.tables[0].rows][:2] == cells


def test_builtin_result_choices_share_one_alignment(world):
    """「符合、不符合、不適用」三行的方框要對齊，不能只有第一行置中。"""
    model, images = world
    document = Document(
        BytesIO(render_report_docx(model, photo_bytes=images, preview=False))
    )
    cells = [
        cell
        for table in document.tables
        for row in table.rows
        for cell in row.cells
        if [p.text[2:] for p in cell.paragraphs]
        == ["符合", "不符合", "不適用"]
    ]
    assert cells
    for cell in cells:
        assert len({p.alignment for p in cell.paragraphs}) == 1


def _header_shapes(content: bytes) -> list[list[str]]:
    """各頁首依序有哪些段落與表格；多一段就會多占一行。"""
    document = Document(BytesIO(content))
    section = document.sections[0]
    return [
        [child.tag.rpartition("}")[2] for child in header._element]
        for header in (
            section.header,
            section.first_page_header,
            section.even_page_header,
        )
    ]


@pytest.mark.parametrize("header_text", [None, "{{工程名稱}}", "table"])
def test_preview_watermark_takes_no_extra_line_in_the_header(
    world, header_text
):
    """頁首變高會把每頁第三張照片擠到下一頁，預覽頁數就和正式檔不同。"""
    model, images = world
    template = None
    if header_text is not None:
        document = Document()
        document.add_paragraph("{{工程名稱}} {{文件編號}}")
        header = document.sections[0].header
        if header_text == "table":
            # 頁首只有表格、沒有獨立段落的樣板也常見。
            header.add_table(1, 1, Cm(5)).cell(0, 0).text = "{{工程名稱}}"
            header._element.remove(header.paragraphs[0]._p)
        else:
            header.paragraphs[0].text = header_text
        template = _save(document)
        model["template_version"]["mapping"] = _mapping(template)

    def render(preview: bool) -> bytes:
        return render_report_docx(
            model, photo_bytes=images, template_docx=template, preview=preview
        )

    preview, formal = render(True), render(False)

    assert _header_shapes(preview) == _header_shapes(formal)
    headers = [
        value
        for name, value in _xml(preview).items()
        if name.startswith("word/header")
    ]
    assert sum("InspectFlowPreviewWatermark" in value for value in headers) > 0


@pytest.mark.parametrize(
    ("caption", "expected"),
    [
        ("照片註記回歸1144", True),
        (None, False),
        ("", False),
    ],
)
def test_rendered_docx_includes_only_selected_nonempty_photo_caption(
    world, caption, expected
):
    model, images = world
    # 所有照片用同一個註記，才能斷言「註記：」標籤整行有無。
    for item in model["inspection_items"]:
        for photo in item["photos"]:
            photo["caption"] = caption

    rendered = render_report_docx(model, photo_bytes=images)
    document_xml = _xml(rendered)["word/document.xml"]

    assert ("照片註記回歸1144" in document_xml) is expected
    # 沒有註記時連「註記：」標籤都不輸出，不留空行。
    assert ("註記：" in document_xml) is expected
    assert "None" not in document_xml
    assert "{{evidence.note}}" not in document_xml


def test_rendered_photo_rows_keep_each_photo_and_description_together(world):
    model, images = world
    model["inspection_items"][0]["photos"][0]["caption"] = "照片說明一"
    model["inspection_items"][0]["photos"][1]["caption"] = "照片說明二"

    rendered = render_report_docx(model, photo_bytes=images)
    document_xml = _xml(rendered)["word/document.xml"]
    document = Document(BytesIO(rendered))
    photo_rows = [
        row
        for table in document.tables
        for row in table.rows
        if row._tr.xpath(".//a:blip")
    ]
    assert len(photo_rows) == 2
    assert "照片說明一" in document_xml and "照片說明二" in document_xml
    for row in photo_rows:
        assert (
            row._tr.find("w:trPr/w:cantSplit", namespaces=row._tr.nsmap)
            is not None
        )
        assert row.cells[0].paragraphs[0].paragraph_format.keep_together
        assert not row.cells[1].tables
        assert row.cells[1].paragraphs[0].text.startswith("照片 ")
        assert "照片說明" in row.cells[1].text
        assert row.cells[0].paragraphs[0].alignment == 1
        assert row.cells[1].vertical_alignment == 0
        borders = row._tr.getparent().tblPr.find(qn("w:tblBorders"))
        assert borders is not None
        edge_values = {
            border.tag.rsplit("}", 1)[-1]: border.get(qn("w:val"))
            for border in borders
        }
        assert all(
            edge_values[edge] == "single"
            for edge in (
                "top",
                "left",
                "bottom",
                "right",
                "insideH",
                "insideV",
            )
        )
        assert all(
            paragraph.paragraph_format.keep_together
            for paragraph in row.cells[1].paragraphs
        )
        assert row._tr.xpath(".//a:blip")
    assert "2026/12/16" in document_xml
    assert "示範位置" in document_xml
    assert "照片說明一" in document_xml and "照片說明二" in document_xml
    formal = _texts(
        render_report_docx(model, photo_bytes=images, preview=False)
    )
    assert "PREVIEW" not in formal and "預覽" not in formal
    assert "REV.1" in formal


@pytest.mark.parametrize("reverse", [False, True])
def test_two_template_mappings_split_runs_and_blank_signatures(world, reverse):
    model, images = world
    template = _custom(reverse=reverse)
    model["template_version"]["mapping"] = _mapping(template)
    model["template"] = {"signature_role": "不可輸出的簽名"}
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    document = Document(BytesIO(raw))
    assert "DEMO 工程" in _texts(raw) and "RPT-000001" in _texts(raw)
    assert "不可輸出" not in _texts(raw)
    if not reverse:
        assert document.paragraphs[0].runs[1].bold
        assert document.paragraphs[0].text == "工程：DEMO 工程"
    else:
        assert document.tables[0].cell(0, 0).text == "DEMO 工程"


def test_custom_template_inspector_fields_keep_their_meaning(world):
    """#1264：{{檢查人員}} 仍是姓名；代登資訊另用 {{代登資訊}}。"""
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    row = document.add_table(rows=1, cols=3).rows[0]
    row.cells[0].text = "{{#項次}}{{檢查人員}}"
    row.cells[1].text = "{{代登資訊}}"
    row.cells[2].text = "{{項次名稱}}{{/項次}}"
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    second = deepcopy(model["inspection_items"][0])
    second["inspector"] = {
        "name": "合成本人",
        "proxy": False,
        "recorder_name": "合成本人",
    }
    third = deepcopy(second)
    third["inspector"] = {"name": None, "proxy": False, "recorder_name": None}
    model["inspection_items"].extend([second, third])
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    rows = Document(BytesIO(raw)).tables[0].rows
    texts = [(r.cells[0].text, r.cells[1].text) for r in rows]
    # 每個項次一列；代登的人員欄只有姓名，標示在另一欄。
    assert texts[0] == ("合成檢查員", "代登：合成登錄者")
    assert texts[3] == ("合成本人", "")
    assert texts[6] == ("（舊資料，未記錄）", "")


def _properties(raw):
    return Document(BytesIO(raw)).core_properties


def test_builtin_properties_use_report_name_and_snapshot_time(world):
    """#1264：標題用報告名稱；作者、說明清空；時間取快照且可重現。"""
    model, images = world
    model["generated_at"] = "2026-12-24T08:30:45.123456+00:00"
    first = render_report_docx(model, photo_bytes=images, preview=False)
    second = render_report_docx(model, photo_bytes=images, preview=False)
    properties = _properties(first)
    assert properties.title == "DEMO 文件"
    assert properties.author == "" and properties.last_modified_by == ""
    assert "python-docx" not in properties.comments
    assert properties.created == datetime(2026, 12, 24, 8, 30, 45, tzinfo=UTC)
    assert properties.modified == properties.created
    # 重試同一快照必須得到相同的檔案（位元組相同）。
    assert first == second
    assert "DEMO 自主檢查表" not in _xml(first)["docProps/core.xml"]


@pytest.mark.parametrize("custom", [False, True])
def test_retry_across_the_zip_clock_gives_identical_bytes(
    world, monkeypatch, custom
):
    """RPT-R29：ZIP 封裝時間精度 2 秒；跨過 2 秒重試仍須位元組相同。"""
    model, images = world
    kwargs = {}
    if custom:
        template = _custom()
        model["template_version"]["mapping"] = _mapping(template)
        kwargs["template_docx"] = template
    clock = {"now": 1_800_000_000.0}
    # python-docx 以 zipfile 寫封裝，entry 時間取自 time.time()。
    monkeypatch.setattr("zipfile.time.time", lambda: clock["now"])
    first = render_report_docx(
        model, photo_bytes=images, preview=False, **kwargs
    )
    clock["now"] += 10.0
    second = render_report_docx(
        model, photo_bytes=images, preview=False, **kwargs
    )
    assert first == second


def test_builtin_title_falls_back_to_number_and_project(world):
    model, images = world
    model["report"]["name"] = None
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    assert _properties(raw).title == "RPT-000001 DEMO 工程"


def test_builtin_title_strips_control_characters_and_limits_length(world):
    model, images = world
    model["report"]["name"] = "甲\x00\x07乙\n丙\u2028丁" + "字" * 400
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    title = _properties(raw).title
    assert title.startswith("甲乙 丙 丁字")
    assert len(title) == 200
    assert not any(ord(c) < 32 or 127 <= ord(c) < 160 for c in title)
    model["report"]["name"] = "\x00\x07  "
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    assert _properties(raw).title == "RPT-000001 DEMO 工程"


def test_untrusted_mapping_rejected(world):
    model, images = world
    template = _custom()
    model["template_version"]["mapping"] = _mapping(template)
    model["template_version"]["mapping"]["fields"][0]["source_path"] = (
        "generated_by.name_zh"
    )
    with pytest.raises(ReportRenderError, match="TEMPLATE_MAPPING_MISMATCH"):
        render_report_docx(model, photo_bytes=images, template_docx=template)


@pytest.mark.parametrize(
    ("keep_identifier", "builtin_opt_in"),
    [(True, False), (False, False), (True, True)],
)
def test_modified_builtin_clone_uses_generic_template_renderer(
    world, keep_identifier, builtin_opt_in
):
    model, images = world
    document = Document(BytesIO(build_mvp_template()))
    document.add_paragraph("DEMO 自訂版面註記")
    if not keep_identifier:
        document.core_properties.identifier = ""
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)

    raw = render_report_docx(
        model,
        photo_bytes=images,
        template_docx=template,
        builtin_template=builtin_opt_in,
    )

    assert "DEMO 自訂版面註記" in _texts(raw)


def test_explicit_stock_template_is_generic_unless_trusted_opt_in(world):
    model, images = world
    template = build_mvp_template()
    model["template_version"]["mapping"] = _mapping(template)
    model["report"]["text_fields"] = {"form.report.workflow": "施工完成"}

    generic = _texts(
        render_report_docx(model, photo_bytes=images, template_docx=template)
    )
    native = _texts(
        render_report_docx(
            model,
            photo_bytes=images,
            template_docx=template,
            builtin_template=True,
        )
    )

    assert "施工完成" in generic
    assert "■施工完成" not in generic
    assert "■施工完成" in native


@pytest.mark.parametrize("failure", ["missing", "hash", "corrupt"])
def test_photo_failure_lists_all_problem_ids_and_returns_no_document(
    world, failure
):
    model, images = world
    for photo in model["inspection_items"][0]["photos"]:
        digest = photo["office_sha256"]
        if failure == "missing":
            del images[digest]
        elif failure == "hash":
            images[digest] = b"wrong"
        else:
            photo["office_sha256"] = sha256(b"not a photo").hexdigest()
            images[photo["office_sha256"]] = b"not a photo"
    with pytest.raises(ReportRenderError) as error:
        render_report_docx(model, photo_bytes=images)
    assert error.value.code == "PHOTO_UNAVAILABLE"
    assert set(error.value.photo_ids) == {"overview", "detail"}


def test_only_selected_photos_are_needed(world):
    model, images = world
    model["inspection_items"][0]["photos"] = model["inspection_items"][0][
        "photos"
    ][:1]
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    document = Document(BytesIO(raw))
    assert len(document.inline_shapes) == 1
    assert "示範總覽" not in _texts(raw)


def test_header_footer_table_and_adjacent_run_styles_survive(world):
    model, images = world
    document = Document()
    document.sections[0].header.paragraphs[0].text = "{{工程名稱}}"
    document.sections[0].footer.paragraphs[0].text = "頁 {{頁碼}}"
    document.add_paragraph("{{文件編號}}")
    paragraph = document.add_paragraph()
    paragraph.add_run("保留：").italic = True
    paragraph.add_run("{{公司名稱}}後綴").bold = True
    model["company"] = {"name": "DEMO 公司"}
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].merge(table.rows[0].cells[1]).text = "保留合併格"
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    output = Document(BytesIO(raw))
    assert output.paragraphs[1].text == "保留：DEMO 公司後綴"
    assert output.paragraphs[1].runs[0].italic
    assert output.paragraphs[1].runs[1].bold
    assert len(output.tables[0].rows) == 1
    assert output.tables[0].cell(0, 0)._tc is output.tables[0].cell(0, 1)._tc


def test_nested_row_blocks_stay_with_their_item(world):
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    row = document.add_table(rows=1, cols=2).rows[0]
    row.cells[0].text = "{{#項次}}{{項次}}"
    inner = row.cells[0].add_table(rows=1, cols=1)
    inner.cell(0, 0).text = "{{#照片}}{{照片註記}}{{/照片}}"
    row.cells[1].text = "{{結果}}{{/項次}}"
    model["inspection_items"][0]["photos"][0]["caption"] = "第一項次的照片"
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    rows = Document(BytesIO(raw)).tables[0].rows
    assert len(rows) == 3
    assert len(rows[0].cells[0].tables[0].rows) == 1
    assert rows[0].cells[0].tables[0].cell(0, 0).text == "第一項次的照片"
    # 這個項次沒有照片：不留下沒有列的表格，Word 會當成檔案損壞。
    assert rows[1].cells[0].tables == []


@pytest.mark.parametrize(
    "path", [("project", "name"), ("report", "document_number")]
)
def test_required_identifier_value_cannot_be_blank(world, path):
    model, images = world
    model[path[0]][path[1]] = ""
    with pytest.raises(ReportRenderError, match="REQUIRED_FIELD_EMPTY"):
        render_report_docx(model, photo_bytes=images)


def test_report_text_overrides_never_rewrite_results_or_identifiers(world):
    model, images = world
    model["report"]["text_fields"] = {
        "header.project.name": "DEMO 表頭覆寫",
        "form.inspection_result.result": "偽造結果",
        "header.report.document_number": "偽造編號",
    }
    raw = render_report_docx(model, photo_bytes=images, preview=False)
    text = _texts(raw)
    assert "DEMO 表頭覆寫" in text
    assert "偽造結果" not in text and "偽造編號" not in text
    assert "RPT-000001" in text and "不符合" in text


@pytest.fixture
def synthetic_template(tmp_path: Path) -> Path:
    """不提交二進位樣板，讓審查有文字 diff 且內容可重現。"""
    path = tmp_path / "mvp.docx"
    path.write_bytes(build_mvp_template())
    return path


def test_synthetic_fixture_is_accepted_by_t4(synthetic_template: Path):
    raw = synthetic_template.read_bytes()
    assert _mapping(raw)["fields"]
    assert "DEMO" in Document(BytesIO(raw)).core_properties.title
    assert parse_template(
        build_mvp_template(),
        allowed_fields=set(FIELD_CATALOG),
        required_fields=REQUIRED_FIELDS,
    )


@pytest.mark.parametrize(
    "numeric, expected",
    [
        ({"condition": ">=", "value": "5", "unit": "mm"}, "≥ 5 mm"),
        (
            {
                "condition": "range",
                "range_form": "interval",
                "lower_bound": "2",
                "upper_bound": "4",
                "unit": "mm",
            },
            "2～4 mm",
        ),
        (
            {
                "condition": "range",
                "range_form": "tolerance",
                "value": "5",
                "tolerance": "1",
                "unit": "mm",
            },
            "5 ± 1 mm",
        ),
        # IP-R35：「= 標準值 ± 誤差」的誤差不得在報告中印丟。
        (
            {
                "condition": "=",
                "value": "5",
                "tolerance": "0.5",
                "unit": "mm",
            },
            "= 5 ± 0.5 mm",
        ),
        (
            {"condition": "=", "value": "5", "tolerance": None, "unit": "mm"},
            "= 5 mm",
        ),
        (
            {
                "condition": ">=",
                "value": "5",
                "tolerance": "0.5",
                "unit": "mm",
            },
            "≥ 5 ± 0.5 mm",
        ),
        (
            {
                "condition": "<=",
                "value": "5",
                "tolerance": "0.5",
                "unit": "mm",
            },
            "≤ 5 ± 0.5 mm",
        ),
        # TPL-R06：嚴格比較印原符號，不得改寫成 ≥／≤（XML 內會跳脫）。
        (
            {"condition": ">", "value": "1", "tolerance": None, "unit": "m"},
            "&gt; 1 m",
        ),
        (
            {"condition": "<", "value": "5", "tolerance": None, "unit": "m"},
            "&lt; 5 m",
        ),
    ],
)
def test_numeric_standards_are_readable_and_hide_source_ids(
    world, numeric, expected
):
    model, images = world
    point = model["inspection_items"][0]["points"][0]
    point["text_standard"] = None
    point["numeric_standard"] = {
        **numeric,
        "measurement_field_id": "private-field-id",
    }
    text = _texts(render_report_docx(model, photo_bytes=images, preview=False))
    assert expected in text
    assert "private-field-id" not in text


def test_portrait_photo_is_fitted_without_distortion(world):
    model, images = world
    blob = BytesIO()
    Image.new("RGB", (50, 500), "blue").save(blob, format="PNG")
    raw = blob.getvalue()
    digest = sha256(raw).hexdigest()
    model["inspection_items"][0]["photos"][0]["office_sha256"] = digest
    images[digest] = raw
    rendered = render_report_docx(model, photo_bytes=images)
    document = Document(BytesIO(rendered))
    portrait = document.inline_shapes[1]
    assert portrait.height <= 6.4 * 360000
    assert portrait.width <= 8.2 * 360000
    assert portrait.height / portrait.width == pytest.approx(10)
    with ZipFile(BytesIO(rendered)) as archive:
        images = [
            Image.open(BytesIO(archive.read(name)))
            for name in archive.namelist()
            if name.startswith("word/media/")
        ]
    assert (50, 500) in {image.size for image in images}


def test_large_photo_uses_200dpi_box_without_changing_source(world):
    model, images = world
    photo = model["inspection_items"][0]["photos"][0]
    source = BytesIO()
    Image.new("RGB", (3200, 2000), "purple").save(source, format="PNG")
    raw = source.getvalue()
    digest = sha256(raw).hexdigest()
    photo["office_sha256"] = digest
    images[digest] = raw
    before = bytes(images[digest])

    rendered = render_report_docx(model, photo_bytes=images)
    with ZipFile(BytesIO(rendered)) as archive:
        embedded = [
            Image.open(BytesIO(archive.read(name)))
            for name in archive.namelist()
            if name.startswith("word/media/")
        ]

    assert all(max(image.size) <= 1600 for image in embedded)
    large = next(image for image in embedded if image.size == (646, 404))
    assert max(large.size) == 646
    assert large.width / large.height == pytest.approx(1.6, abs=0.002)
    assert sha256(images[digest]).hexdigest() == digest
    assert images[digest] == before == raw


def test_frozen_logo_is_embedded_instead_of_printing_its_hash(world):
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    document.sections[0].header.paragraphs[0].text = "LOGO {{公司Logo}}"
    digest = next(iter(images))
    model["company"] = {"logo": digest}
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    assert digest not in _texts(raw)
    assert "drawing" in _xml(raw)["word/header1.xml"]


def test_cloned_static_drawings_keep_unique_word_ids(world):
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    row = document.add_table(rows=1, cols=2).rows[0]
    row.cells[0].text = "{{#項次}}{{項次}}"
    row.cells[1].paragraphs[0].add_run().add_picture(
        BytesIO(next(iter(images.values())))
    )
    row.cells[1].add_paragraph("{{/項次}}")
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    output = Document(BytesIO(raw))
    ids = output._element.xpath(".//wp:docPr/@id")
    assert len(ids) == 3 and len(set(ids)) == 3


def test_unknown_template_field_is_rejected_before_render(world):
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}} {{未知欄位}}")
    with pytest.raises(ReportRenderError, match="INVALID_TEMPLATE"):
        render_report_docx(
            model, photo_bytes=images, template_docx=_save(document)
        )


def test_multiple_items_keep_photo_labels_and_overview_order_separate(world):
    model, images = world
    second = deepcopy(model["inspection_items"][0])
    second["id"] = "item-2"
    second["title"] = "DEMO 第二項目"
    second["location_text"] = "第二位置"
    second["photos"] = [second["photos"][1]]
    second["photos"][0]["id"] = "overview-2"
    second["photos"][0]["caption"] = "第二總覽"
    model["inspection_items"].append(second)
    text = _texts(render_report_docx(model, photo_bytes=images))
    assert "示範總覽" in text
    assert "第二總覽" in text
    assert "示範位置" in text and "第二位置" in text


def test_builtin_layout_keeps_item_task_tables_and_photo_groups_separate(
    world,
):
    model, images = world
    first = model["inspection_items"][0]
    second = deepcopy(first)
    second.update(
        id="item-task-two",
        task_id="task-two",
        task_name="DEMO 任務二",
        title="DEMO 同項目不同任務",
        location_text="第二位置",
    )
    # 更早產出的快照只有 actual_inspector：維持原樣，核發時不得悄悄改變。
    del second["inspector"]
    second["actual_inspector"] = "合成檢查員二"
    second["points"][0].update(
        id="point-two",
        sequence=1,
        measurement_fields=deepcopy(first["points"][0]["measurement_fields"]),
        result={
            "outcome": "PASS",
            "measurements": [
                {
                    "id": "measurement-zero",
                    "field_id": "field-1",
                    "value": "0",
                    "unit": "mm",
                }
            ],
        },
    )
    second["points"] = second["points"][:1]
    second["photos"] = []
    for index in range(4):
        source = first["photos"][index % 2]
        second["photos"].append(
            {
                **deepcopy(source),
                "id": f"task-two-photo-{index}",
                "is_overview": index == 0,
                "point_ids": [] if index == 0 else ["point-two"],
                "caption": f"DEMO 任務二照片 {index + 1}",
                "captured_at": (
                    "2026-12-16T11:00:00+00:00" if index else None
                ),
                "uploaded_at": "2026-12-16T11:30:00+00:00",
            }
        )
    third = deepcopy(second)
    third.update(
        id="item-three",
        task_id="task-three",
        task_name="DEMO 全符合組",
        title="DEMO 全符合項目",
    )
    third["points"][0].update(
        id="point-three",
        sequence=7,
        result={"outcome": "PASS", "measurements": []},
    )
    third["photos"] = [
        {
            **deepcopy(first["photos"][1]),
            "id": "task-three-overview",
            "is_overview": True,
            "point_ids": [],
        }
    ]
    model["inspection_items"].extend((second, third))
    model["report"]["text_fields"] = {"form.report.workflow": "施工中"}

    output = Document(
        BytesIO(render_report_docx(model, photo_bytes=images, preview=False))
    )
    text = _texts(render_report_docx(model, photo_bytes=images, preview=False))
    checklist_tables = [
        table
        for table in output.tables
        if len(table.columns) == 7 and table.rows[0].cells[0].text == "序號"
    ]
    assert len(checklist_tables) == 3
    assert [len(table.rows) for table in checklist_tables] == [5, 3, 3]
    assert checklist_tables[0].rows[0].cells[2].text == "檢查標準"
    assert checklist_tables[0].rows[0].cells[3].text == "實測值"
    assert [table.rows[1].cells[0].text for table in checklist_tables] == [
        "1",
        "1",
        "7",
    ]
    assert "DEMO 任務一" in text and "DEMO 任務二" in text
    assert "合成檢查員" in text and "合成檢查員二" in text
    assert "■ 符合" in checklist_tables[0].rows[1].cells[4].text
    assert "■ 不適用" in checklist_tables[0].rows[3].cells[4].text
    assert "□ 不符合" in checklist_tables[0].rows[1].cells[4].text
    assert "2026/12/14" in text and "2026-12-14T" not in text
    assert "NA" not in text and "SEVERE" not in text
    assert "厚度：0\u00a0mm" in text
    assert "厚度" in text and "mm" in text
    assert "拍攝時間" in text and "上傳時間" in text
    assert "2026/12/16 18:00" in text
    assert "2026/12/16 19:30" in text
    assert "DEMO 查核說明" in text
    assert "嚴重度：嚴重" in text and "待整理" in text
    assert (
        "合計 3 項　符合 1　不符合 1　不適用 1"
        in checklist_tables[0].rows[-1].cells[0].text
    )
    assert "統計:" not in text and "嚴重度:" not in text
    result_cell = checklist_tables[0].rows[1].cells[4]
    symbol = next(run for run in result_cell.paragraphs[0].runs if run.text)
    assert symbol.text == "■"
    assert symbol.font.name == "Noto Sans CJK TC"
    result_label = next(
        run for run in result_cell.paragraphs[0].runs if "符合" in run.text
    )
    assert result_label.font.name == "Noto Sans CJK TC"
    result_label_fonts = (
        result_label._element.get_or_add_rPr().get_or_add_rFonts()
    )
    assert result_label_fonts.get(qn("w:eastAsia")) == "Noto Sans CJK TC"
    workflow_cell = next(
        row.cells[1]
        for row in output.tables[0].rows
        if row.cells[0].text == "施工流程"
    )
    assert "■施工中" in workflow_cell.text
    assert text.count("DEMO 任務二照片") == 4
    photo_groups = [
        table
        for table in output.tables
        if any(row._tr.xpath(".//a:blip") for row in table.rows)
    ]
    assert len(photo_groups) == 4
    photo_result_runs = [
        run
        for table in photo_groups
        for row in table.rows
        for cell in row.cells[1:]
        for paragraph in cell.paragraphs
        for run in paragraph.runs
        if run.text.strip() == "符合"
    ]
    assert photo_result_runs
    assert all(
        run.font.name == "Noto Sans CJK TC" for run in photo_result_runs
    )
    assert all(
        run._element.get_or_add_rPr().get_or_add_rFonts().get(qn("w:eastAsia"))
        == "Noto Sans CJK TC"
        for run in photo_result_runs
    )
    assert "檢查人員簽名" in text and "工地主任簽名" in text
    signature_table = next(
        table
        for table in output.tables
        if len(table.columns) == 4 and table.cell(0, 0).text == "檢查人員簽名"
    )
    signature_properties = signature_table.rows[0]._tr.trPr
    assert signature_properties is not None
    signature_height = signature_properties.find(qn("w:trHeight"))
    assert signature_height is not None
    assert signature_height.get(qn("w:val")) == str(int(Cm(2).twips))
    assert signature_height.get(qn("w:hRule")) == "atLeast"

    info_table = output.tables[0]
    for cell in (info_table.cell(2, 0), info_table.cell(2, 2)):
        spacing = cell.paragraphs[0].runs[0]._element.get_or_add_rPr()
        spacing = spacing.find(qn("w:spacing"))
        assert spacing is not None and spacing.get(qn("w:val")) == "20"

    pass_cell = checklist_tables[0].rows[1].cells[4]
    pass_label = next(
        run for run in pass_cell.paragraphs[0].runs if "符合" in run.text
    )
    assert pass_label.bold
    unselected_fail = next(
        run for run in pass_cell.paragraphs[1].runs if "不符合" in run.text
    )
    assert not unselected_fail.bold
    assert str(unselected_fail.font.color.rgb) == "777777"

    fail_row = checklist_tables[0].rows[2]
    fail_cell = fail_row.cells[4]
    fail_label = next(
        run for run in fail_cell.paragraphs[1].runs if "不符合" in run.text
    )
    assert fail_label.bold and fail_label.underline
    assert fail_row.cells[3].text == "—"
    assert (
        fail_row.cells[3].paragraphs[0].alignment == WD_ALIGN_PARAGRAPH.CENTER
    )
    severity = next(
        run for run in fail_row.cells[5].paragraphs[0].runs if run.text
    )
    assert severity.text == "嚴重度：嚴重" and severity.bold
    assert fail_row.cells[5].paragraphs[1].text == "待整理"
    assert not fail_row.cells[5].paragraphs[1].runs[0].bold

    stats = checklist_tables[0].rows[-1].cells[0].paragraphs[0]
    digit_runs = [run for run in stats.runs if run.text.strip().isdigit()]
    label_runs = [
        run
        for run in stats.runs
        if run.text.strip() in {"合計", "項", "符合", "不符合", "不適用"}
    ]
    assert digit_runs and label_runs
    assert all(run.bold for run in digit_runs)
    assert all(not run.bold for run in label_runs)

    body_elements = list(output.element.body)
    checklist_index = body_elements.index(checklist_tables[0]._tbl)
    separator = body_elements[checklist_index - 1]
    assert separator.tag == qn("w:p")
    separator_properties = separator.find(qn("w:pPr"))
    assert separator_properties is not None
    separator_spacing = separator_properties.find(qn("w:spacing"))
    assert separator_spacing is not None
    assert separator_spacing.get(qn("w:after")) == str(int(Pt(6).twips))
    assert separator_spacing.get(qn("w:line")) == str(int(Pt(2).twips))
    assert separator_spacing.get(qn("w:lineRule")) == "exact"
    separator_run = separator.find(qn("w:r"))
    assert separator_run is not None
    run_properties = separator_run.find(qn("w:rPr"))
    assert run_properties is not None
    assert run_properties.find(qn("w:sz")).get(qn("w:val")) == "4"

    for photo_table in photo_groups:
        heading = photo_table.rows[0].cells[1].paragraphs[0]
        assert heading.text.startswith("照片 ")
        heading_run = next(run for run in heading.runs if run.text)
        assert heading_run.font.size == Pt(11)
        assert heading_run.bold
        heading_properties = heading._p.pPr
        assert heading_properties is not None
        heading_shading = heading_properties.find(qn("w:shd"))
        assert heading_shading is not None
        assert heading_shading.get(qn("w:fill")) == "EDEDED"
        for paragraph in photo_table.rows[0].cells[1].paragraphs[1:]:
            paragraph_properties = paragraph._p.pPr
            assert paragraph_properties is not None
            spacing = paragraph_properties.find(qn("w:spacing"))
            assert spacing is not None
            assert spacing.get(qn("w:before")) == "0"
            assert spacing.get(qn("w:after")) == "0"
            assert spacing.get(qn("w:line")) == "276"
            assert spacing.get(qn("w:lineRule")) == "auto"
        first_tc_pr = photo_table.rows[0].cells[0]._tc.find(qn("w:tcPr"))
        assert first_tc_pr is not None
        assert first_tc_pr.find(qn("w:tcMar")) is not None
        for cell in photo_table.rows[0].cells:
            tc_pr = cell._tc.find(qn("w:tcPr"))
            assert tc_pr is not None
            margins = tc_pr.find(qn("w:tcMar"))
            assert margins is not None
            assert margins.find(qn("w:top")).get(qn("w:w")) == "113"
            assert margins.find(qn("w:bottom")).get(qn("w:w")) == "113"
            assert margins.find(qn("w:start")).get(qn("w:w")) == "113"
            assert margins.find(qn("w:end")).get(qn("w:w")) == "113"
    photo_title = next(
        paragraph
        for paragraph in output.paragraphs
        if paragraph.text == "查驗照片頁"
    )
    assert photo_title.paragraph_format.page_break_before


@pytest.mark.parametrize(
    ("workflow", "expected"),
    [
        ("施工完成", "■施工完成"),
        ("施工後", "■施工完成"),
        ("非施工完成", "□施工完成"),
    ],
)
def test_workflow_uses_exact_canonical_option(world, workflow, expected):
    model, images = world
    model["report"]["text_fields"] = {"form.report.workflow": workflow}
    output = Document(BytesIO(render_report_docx(model, photo_bytes=images)))
    workflow_cell = next(
        row.cells[1]
        for row in output.tables[0].rows
        if row.cells[0].text == "施工流程"
    )

    assert "施工前" in workflow_cell.text
    assert "施工中" in workflow_cell.text
    assert expected in workflow_cell.text


def test_photo_failure_result_has_triangle_and_bold_label(world):
    model, images = world
    photo = deepcopy(model["inspection_items"][0]["photos"][0])
    photo.update(id="photo-fail", point_ids=["point-2"])
    model["inspection_items"][0]["photos"].append(photo)
    output = Document(BytesIO(render_report_docx(model, photo_bytes=images)))
    photo_table = next(
        table
        for table in output.tables
        if any(row._tr.xpath(".//a:blip") for row in table.rows)
        and any("▲ 不符合" in row.cells[1].text for row in table.rows)
    )
    photo_row = next(
        row for row in photo_table.rows if "▲ 不符合" in row.cells[1].text
    )
    fail_run = next(
        run
        for paragraph in photo_row.cells[1].paragraphs
        for run in paragraph.runs
        if "▲ 不符合" in run.text
    )
    assert fail_run.bold


def test_photo_batching_preserves_original_three_two_one_rows(world):
    model, images = world
    item = model["inspection_items"][0]
    photos = deepcopy(item["photos"])
    long_note = "DEMO 長註記：" + "施工狀況需完整保留，不得截斷。" * 9
    for index in range(4):
        photo = deepcopy(item["photos"][0])
        photo.update(
            id=f"batch-photo-{index}",
            is_overview=False,
            point_ids=["point-1"],
            caption=(long_note if index == 3 else f"DEMO 註記 {index}"),
        )
        photos.append(photo)
    item["photos"] = photos

    raw = render_report_docx(model, photo_bytes=images)
    output = Document(BytesIO(raw))
    text = _texts(raw)
    photo_groups = [
        table
        for table in output.tables
        if any(row._tr.xpath(".//a:blip") for row in table.rows)
    ]

    assert [len(table.rows) for table in photo_groups] == [3, 2, 1]
    assert text.count("查驗照片頁") == 3
    assert "查驗照片頁（續）" not in text
    assert "（續）" in text
    assert long_note in text
    assert all(
        paragraph.paragraph_format.page_break_before
        for paragraph in output.paragraphs
        if paragraph.text == "查驗照片頁"
    )


def test_404_character_photo_note_gets_titled_continuations(world):
    model, images = world
    item = model["inspection_items"][0]
    long_note = ("DEMO施工現況\n" * 44) + "DEMO施工現況"
    assert len(long_note) == 404
    assert len(long_note.splitlines()) == 45
    photo = deepcopy(item["photos"][0])
    photo.update(
        id="long-note-photo",
        is_overview=False,
        point_ids=["point-1"],
        caption=long_note,
    )
    item["photos"] = [photo]
    render_input = deepcopy(model)

    raw = render_report_docx(model, photo_bytes=images)
    output = Document(BytesIO(raw))
    text = _texts(raw)
    photo_tables = [
        table
        for table in output.tables
        if any(row._tr.xpath(".//a:blip") for row in table.rows)
        or any("註記續" in row.cells[0].text for row in table.rows)
    ]

    assert len(photo_tables) == 3
    assert text.count("查驗照片頁") == len(photo_tables)
    assert "查驗照片頁（續）" not in text
    assert "（續）" in text
    assert text.count("DEMO施工現況") == 45
    assert text.count("照片 1（註記續）") == 2
    assert model == render_input
    assert all(table.rows for table in photo_tables)
    assert all(
        paragraph.paragraph_format.page_break_before
        for paragraph in output.paragraphs
        if paragraph.text == "查驗照片頁"
    )


def test_corrupt_template_is_not_treated_as_builtin():
    for content in (
        b"",
        b"not a zip",
        build_mvp_template()[:-30],
    ):
        assert is_builtin_mvp_template(content) is False
    assert is_builtin_mvp_template(build_mvp_template()) is True


def test_photo_caption_fragments_preserve_unique_line_order():
    note = "\n".join(f"D{index:02d}X施工現況" for index in range(45))
    fragments = _photo_caption_fragments(note)

    assert len(fragments) > 1
    # 續片開頭的切點換行會去掉；除換行外的內容與順序不得遺失。
    assert "".join(fragments).replace("\n", "") == note.replace("\n", "")
    assert all(not fragment.startswith("\n") for fragment in fragments)
    assert all(
        _estimated_photo_row_height_pt(fragment)
        <= PHOTO_FRAGMENT_ROW_CAPACITY_PT
        for fragment in fragments
    )


def test_long_photo_note_pdf_has_titled_pages_and_complete_caption(
    world, tmp_path
):
    if not shutil.which("pdfinfo") or not shutil.which("pdftotext"):
        pytest.skip("PDF text inspection tools are unavailable")
    model, images = world
    long_note = ("DEMO施工現況\n" * 44) + "DEMO施工現況"
    photo = deepcopy(model["inspection_items"][0]["photos"][0])
    photo.update(
        id="pdf-long-note-photo",
        is_overview=False,
        point_ids=["point-1"],
        caption=long_note,
    )
    model["inspection_items"][0]["photos"] = [photo]
    raw = render_report_docx(model, photo_bytes=images)
    try:
        pdf = convert_docx_to_pdf(
            raw,
            preview=True,
            temporary_root=tmp_path,
        )
    except PdfConversionError as exc:
        if exc.reason == "unavailable":
            pytest.skip("LibreOffice is unavailable")
        raise
    pdf_path = tmp_path / "long-photo-note.pdf"
    pdf_path.write_bytes(pdf)
    info = subprocess.run(
        ["pdfinfo", str(pdf_path)],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    text = subprocess.run(
        ["pdftotext", "-layout", str(pdf_path), "-"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    page_match = re.search(r"^Pages:\s+(\d+)$", info, re.MULTILINE)
    assert page_match is not None
    pages = int(page_match.group(1))
    page_texts = [page for page in text.split("\f") if page.strip()]

    assert pages == len(page_texts)
    photo_pages = [page for page in page_texts if "查驗照片頁" in page]
    assert len(photo_pages) >= 2
    assert pages == len(photo_pages) + 1
    assert any("自主檢查表" in page for page in page_texts)
    assert all(
        "查驗照片頁" in page and "項目：" in page for page in photo_pages
    )
    assert all("照片 1" in page for page in photo_pages)
    assert all("本項共 1 張" in page for page in photo_pages)
    normalized_pages = [re.sub(r"\s+", "", page) for page in photo_pages]
    assert all("DEMO施工現況" in page for page in normalized_pages)
    assert re.sub(r"\s+", "", text).count("DEMO施工現況") == 45


def test_builtin_item_numbers_keep_snapshot_sequence_without_renumbering(
    world,
):
    model, images = world
    points = model["inspection_items"][0]["points"]
    points[0]["sequence"] = 4
    points[1]["sequence"] = 7
    output = Document(BytesIO(render_report_docx(model, photo_bytes=images)))
    table = next(
        table
        for table in output.tables
        if len(table.columns) == 7 and table.rows[0].cells[0].text == "序號"
    )

    assert [row.cells[0].text for row in table.rows[1:-1]] == ["4", "7", "3"]


def test_literal_marker_text_in_data_is_not_reinterpreted(world):
    model, images = world
    model["project"]["name"] = "DEMO {{文件編號}} <原文>"
    output = Document(BytesIO(render_report_docx(model, photo_bytes=images)))
    header = output.sections[0].header.tables[0].cell(0, 0).text
    header_number = output.sections[0].header.tables[0].cell(0, 1).text
    assert "DEMO {{文件編號}} <原文>" in header
    assert "RPT-000001" in header_number


def test_text_override_uses_editable_catalog_and_keeps_company_local(world):
    model, images = world
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    document.add_paragraph("{{公司名稱}}")
    document.add_paragraph("{{統計}}")
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    model["company"] = {"name": "DEMO 來源公司"}
    model["report"]["text_fields"] = {
        "header.company.name": "DEMO 本份報告公司",
        "form.report.result_summary": "偽造統計",
    }
    before = deepcopy(model)
    text = _texts(
        render_report_docx(model, photo_bytes=images, template_docx=template)
    )
    assert "DEMO 本份報告公司" in text
    assert "DEMO 來源公司" not in text
    assert "偽造統計" not in text
    assert "符合 1、不符合 1、不適用 1" in text
    assert model == before


def test_required_display_override_cannot_clear_the_identifier(world):
    model, images = world
    model["report"]["text_fields"] = {"header.project.name": ""}
    with pytest.raises(ReportRenderError, match="REQUIRED_FIELD_EMPTY"):
        render_report_docx(model, photo_bytes=images)


@pytest.mark.parametrize("field", ["缺失項次", "缺失說明"])
@pytest.mark.parametrize("split_runs", [False, True])
@pytest.mark.parametrize("wrapped", [False, True])
def test_deficiency_rows_use_parsed_spaced_fields(
    world, field, split_runs, wrapped
):
    model, images = world
    # PRINTFIX：舊測試鎖住 result.comment；改驗真正缺失，保留 split/wrapper。
    model["inspection_items"][0]["points"][1]["defects"] = [
        {"place_note": "DEMO 東側", "description": "DEMO 缺失一"},
        {"place_note": "DEMO 西側", "description": "DEMO 缺失二"},
    ]
    document = Document()
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    paragraph = document.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0]
    paragraph.add_run("{{#項次}}")
    marker = "{{ " + field + " }}"
    if split_runs:
        paragraph.add_run(marker[:5]).bold = True
        paragraph.add_run(marker[5:]).italic = True
    else:
        paragraph.add_run(marker)
    paragraph.add_run("{{/項次}}")
    if wrapped:
        wrapper = OxmlElement("w:sdt")
        content = OxmlElement("w:sdtContent")
        paragraph._p.getparent().replace(paragraph._p, wrapper)
        wrapper.append(content)
        content.append(paragraph._p)
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    output = Document(
        BytesIO(
            render_report_docx(
                model,
                photo_bytes=images,
                template_docx=template,
                preview=False,
            )
        )
    )
    rows = output.tables[0].rows
    assert len(rows) == 1
    text = "".join(
        (node.text or "") if node.tag == qn("w:t") else "\n"
        for node in rows[0]._tr.iter()
        if node.tag in {qn("w:t"), qn("w:br")}
    )
    assert text == (
        "2"
        if field == "缺失項次"
        else "DEMO 東側、DEMO 缺失一\nDEMO 西側、DEMO 缺失二"
    )


@pytest.mark.parametrize("wrapper_tag", ["w:sdt", "w:customXml"])
@pytest.mark.parametrize("block_kind", ["paragraph", "table"])
@pytest.mark.parametrize("location", ["body", "header", "footer", "cell"])
def test_transparent_containers_render_validated_blocks(
    world, wrapper_tag, block_kind, location
):
    model, images = world
    document = Document()
    document.add_paragraph("{{文件編號}}")
    if block_kind == "paragraph":
        element = document.add_paragraph("{{工程名稱}}")._p
    else:
        table = document.add_table(rows=1, cols=1)
        table.cell(0, 0).text = "{{工程名稱}}"
        element = table._tbl
    wrapper = OxmlElement(wrapper_tag)
    element.getparent().replace(element, wrapper)
    content = wrapper
    if wrapper_tag == "w:sdt":
        content = OxmlElement("w:sdtContent")
        wrapper.append(content)
    content.append(element)
    if location != "body":
        if location == "cell":
            container = document.add_table(rows=1, cols=1).cell(0, 0)
        else:
            container = getattr(document.sections[0], location)
        container._element.append(wrapper)
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    raw = render_report_docx(
        model, photo_bytes=images, template_docx=template, preview=False
    )
    text = _texts(raw)
    assert "DEMO 工程" in text
    assert "{{工程名稱}}" not in text
    assert "{{文件編號}}" not in text
    assert "RPT-000001" in text
    assert wrapper_tag[2:] in text


@pytest.mark.parametrize("literal", ["{{文件編號}}", "{{原文}}", "{{#項次}}"])
@pytest.mark.parametrize("merged", [False, True])
def test_vertical_merge_projects_literal_data_only_once(
    world, literal, merged
):
    model, images = world
    model["project"]["name"] = "DEMO " + literal + " <原文>"
    before = deepcopy(model)
    document = Document()
    document.add_paragraph("{{文件編號}}")
    table = document.add_table(rows=2, cols=2)
    root = table.cell(0, 0)
    if merged:
        root = root.merge(table.cell(1, 0))
    root.text = "{{工程名稱}}"
    table.cell(0, 1).text = "首列"
    table.cell(1, 1).text = "次列"
    template = _save(document)
    model["template_version"]["mapping"] = _mapping(template)
    before["template_version"] = deepcopy(model["template_version"])
    output = Document(
        BytesIO(
            render_report_docx(
                model,
                photo_bytes=images,
                template_docx=template,
                preview=False,
            )
        )
    )
    rendered = output.tables[0]
    assert len(rendered.rows) == 2
    assert rendered.cell(0, 0).text == model["project"]["name"]
    assert rendered.cell(1, 1).text == "次列"
    assert model == before
    if merged:
        assert rendered.cell(0, 0)._tc is rendered.cell(1, 0)._tc
        assert len(list(rendered._tbl.iter(qn("w:vMerge")))) == 2


def _embedded_blobs(rendered: bytes) -> list[bytes]:
    with ZipFile(BytesIO(rendered)) as archive:
        return [
            archive.read(name)
            for name in archive.namelist()
            if name.startswith("word/media/")
        ]


def _large_photo(world, image: Image.Image, fmt: str) -> bytes:
    """把指定圖片換成 DOCX 內第一張照片，回傳來源位元組。"""
    model, images = world
    source = BytesIO()
    image.save(source, format=fmt)
    raw = source.getvalue()
    digest = sha256(raw).hexdigest()
    model["inspection_items"][0]["photos"][0]["office_sha256"] = digest
    images[digest] = raw
    return raw


def test_large_opaque_photo_is_embedded_as_jpeg(world):
    """F4：無透明度的大圖改 JPEG，避免 PNG 讓相片膨脹數倍。"""
    model, images = world
    # 帶雜訊的漸層近似相片；純色圖 PNG 反而更小，不能代表現場照片。
    noisy = Image.effect_noise((3200, 2000), 64).convert("RGB")
    raw = _large_photo(world, noisy, "PNG")

    rendered = render_report_docx(model, photo_bytes=images)

    large = [
        blob
        for blob in _embedded_blobs(rendered)
        if Image.open(BytesIO(blob)).size == (646, 404)
    ]
    assert len(large) == 1
    assert large[0].startswith(b"\xff\xd8\xff")
    with Image.open(BytesIO(large[0])) as embedded:
        assert embedded.format == "JPEG"
    assert len(large[0]) < len(raw)
    assert (
        sha256(images[sha256(raw).hexdigest()]).hexdigest()
        == sha256(raw).hexdigest()
    )


def test_large_photo_with_alpha_stays_png(world):
    """F4：帶透明度的圖維持無損 PNG，不把透明區壓成黑底。"""
    model, images = world
    translucent = Image.new("RGBA", (3200, 2000), (10, 200, 30, 0))
    _large_photo(world, translucent, "PNG")

    rendered = render_report_docx(model, photo_bytes=images)

    large = [
        blob
        for blob in _embedded_blobs(rendered)
        if Image.open(BytesIO(blob)).size == (646, 404)
    ]
    assert len(large) == 1
    with Image.open(BytesIO(large[0])) as embedded:
        assert embedded.format == "PNG"
        assert embedded.mode == "RGBA"
        assert embedded.getchannel("A").getpixel((0, 0)) == 0


def test_large_palette_photo_with_transparency_stays_png(world):
    """F4：調色盤模式靠 info 帶透明度，也要視為有 alpha。"""
    model, images = world
    palette = Image.new("P", (3200, 2000), 0)
    palette.putpalette([0, 0, 0, 255, 0, 0])
    palette.info["transparency"] = 0
    _large_photo(world, palette, "PNG")

    rendered = render_report_docx(model, photo_bytes=images)

    large = [
        blob
        for blob in _embedded_blobs(rendered)
        if Image.open(BytesIO(blob)).size == (646, 404)
    ]
    assert len(large) == 1
    with Image.open(BytesIO(large[0])) as embedded:
        assert embedded.format == "PNG"


def test_xml_illegal_characters_are_dropped_from_field_text():
    """F2：lxml 拒收 \x0b 等字元；欄位文字投影要先清掉。"""
    from app.services.report_docx_values import _text

    assert _text("a\x0bb\x0cc\x00d") == "abcd"
    assert _text(["x\x1fy", None, {"k": "v\x08"}]) == "xy；k：v"
    # 合法的空白與中文、補充平面字元不受影響。
    assert _text("中\t文\n😀") == "中\t文\n😀"
