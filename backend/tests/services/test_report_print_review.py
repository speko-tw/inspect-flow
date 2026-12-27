"""PRINTFIX 11～14：自訂缺失欄、Word XML 與自由日期退件回歸。"""

from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from lxml.etree import QName, fromstring

from app.services.report_docx import render_report_docx
from app.services.report_docx_v2 import print_date
from tests.services.test_report_docx import _mapping, _save
from tests.services.test_report_docx import world as world
from tests.services.test_report_print_v2 import model_v2


@pytest.mark.parametrize(
    "source,expected",
    [
        ("20261227", "20261227"),
        ("2026", "2026"),
        ("2026-12", "2026-12"),
        ("DEMO 自訂日期", "DEMO 自訂日期"),
        ("2026-02-30", "2026-02-30"),
        ("2026-12-27", "2026/12/27"),
        ("2026-12-28T01:30", "2026/12/28 01:30"),
    ],
)
def test_print_date_does_not_invent_time_for_free_text(source, expected):
    assert print_date(source) == expected


def test_custom_deficiency_fields_preserve_mapping_and_print_all_places(world):
    model, assets = model_v2(world)
    point = model["inspection_items"][0]["points"][1]
    point["result"]["comment"] = "DEMO 不得替代缺失的結果備註"
    point["defects"] = [
        {"place_note": "DEMO 東側", "description": "DEMO 裂縫"},
        {"place_note": "DEMO 西側", "description": "DEMO 缺角"},
    ]
    template = Document()
    template.add_paragraph("{{工程名稱}} {{文件編號}}")
    template.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#項次}}{{缺失項次}}：{{缺失說明}}{{/項次}}"
    raw = _save(template)
    model["template_version"]["mapping"] = _mapping(raw)
    paths = {
        f["name"]: f["source_path"]
        for f in model["template_version"]["mapping"]["fields"]
    }
    assert paths["缺失說明"] == "inspection_result.note"
    assert paths["缺失項次"] == "inspection_result.item_number"
    output = Document(
        BytesIO(
            render_report_docx(model, photo_bytes=assets, template_docx=raw)
        )
    )
    text = output.tables[0].cell(0, 0).text
    assert text == "2：DEMO 東側、DEMO 裂縫\nDEMO 西側、DEMO 缺角"
    assert len(output.tables[0]._tbl.xpath(".//w:br")) == 1
    assert point["result"]["comment"] not in output.element.xml


def test_generated_cell_properties_follow_word_schema(world):
    model, assets = model_v2(world)
    model["report"]["optional_pages"] = ["cover", "owner_form", "application"]
    raw = render_report_docx(model, photo_bytes=assets, preview=True)
    # ECMA-376 CT_TcPr：陰影必須在內距與垂直對齊之前，非呼叫順序。
    order = (
        "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar "
        "textDirection tcFitText vAlign hideMark headers cellIns cellDel "
        "cellMerge tcPrChange"
    ).split()
    ranks = {name: index for index, name in enumerate(order)}
    checked = 0
    with ZipFile(BytesIO(raw)) as package:
        for name in package.namelist():
            if not name.endswith(".xml"):
                continue
            root = fromstring(package.read(name))
            for properties in root.iter(
                "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}tcPr"
            ):
                names = [QName(child).localname for child in properties]
                found = [ranks[name] for name in names if name in ranks]
                assert found == sorted(found), (name, names)
                checked += 1
    assert checked > 20


def test_owner_only_document_does_not_leak_source_results(world):
    from app.services.report_optional_pages import append_optional_pages

    model, _ = model_v2(world)
    model["report"]["optional_pages"] = ["owner_form"]
    item = model["inspection_items"][0]
    item["points"][1]["result"]["comment"] = "DEMO_SECRET_COMMENT"
    item["points"][1]["defects"][0]["description"] = "DEMO_SECRET_DEFECT"
    item["points"][1]["defects"][0]["latest_follow_up"]["note"] = (
        "DEMO_SECRET_FOLLOW"
    )
    from app.services.report_docx_v2 import _chrome

    document = Document()
    _chrome(document, model, {})
    append_optional_pages(document, model, [item])
    # 掃完整 DOCX 套件，包含頁首、頁尾、屬性與主文件，不僅掃項次格。
    stream = BytesIO()
    document.save(stream)
    with ZipFile(BytesIO(stream.getvalue())) as package:
        xml = "\n".join(
            package.read(name).decode("utf-8")
            for name in package.namelist()
            if name.endswith(".xml")
        )
    for secret in ("DEMO_SECRET", "嚴重度", "已改善", "不符合", "統計"):
        assert secret not in xml


def test_custom_template_trial_uses_format_two_and_real_defects(monkeypatch):
    from app.services import report_template_preview as service

    original = service.render_report_docx
    seen = []

    def capture(model, **kwargs):
        seen.append(model)
        return original(model, **kwargs)

    monkeypatch.setattr(service, "render_report_docx", capture)
    template = Document()
    template.add_paragraph("{{工程名稱}} {{文件編號}}")
    template.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#項次}}{{缺失項次}}：{{缺失說明}}{{/項次}}"
    output = Document(
        BytesIO(service.render_template_preview(_save(template)))
    )
    assert seen[0]["format_version"] == 2
    assert "revision_label" not in seen[0]["report"]
    assert all("sheet" in item for item in seen[0]["inspection_items"])
    assert "DEMO 缺失位置" in output.element.xml
    assert "DEMO 待改善說明" in output.element.xml


def test_builtin_identity_ignores_only_property_order():
    from app.services.report_docx_template import (
        build_mvp_template,
        is_builtin_mvp_template,
    )
    from app.services.report_ooxml import PROPERTY_ORDER

    source = build_mvp_template()
    document = Document(BytesIO(source))
    for node in document.element.iter():
        if QName(node).localname in PROPERTY_ORDER:
            node[:] = list(reversed(list(node)))
    previous_order = _save(document)
    assert is_builtin_mvp_template(previous_order)
    document.tables[0].cell(0, 0).text = "DEMO changed template"
    assert not is_builtin_mvp_template(_save(document))


def test_all_generated_property_containers_and_setters_are_ordered(world):
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT

    from app.services.report_layout import (
        set_cell_border,
        set_cell_margins,
        set_cell_shading,
    )
    from app.services.report_ooxml import PROPERTY_ORDER

    # 故意逆序呼叫 setter；結果仍必須符合同一 schema。
    probe = Document().add_table(rows=1, cols=1).cell(0, 0)
    probe.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    set_cell_margins(probe)
    set_cell_shading(probe, "EEEEEE")
    set_cell_border(probe, bottom={"val": "single"})
    assert [QName(c).localname for c in probe._tc.get_or_add_tcPr()] == [
        "tcW",
        "tcBorders",
        "shd",
        "tcMar",
        "vAlign",
    ]
    model, assets = model_v2(world)
    model["report"]["optional_pages"] = ["cover", "owner_form", "application"]
    raw = render_report_docx(model, photo_bytes=assets, preview=True)
    namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    checked = set()
    with ZipFile(BytesIO(raw)) as package:
        for name in package.namelist():
            if not name.endswith(".xml"):
                continue
            root = fromstring(package.read(name))
            for node in root.iter():
                tag = QName(node)
                if tag.namespace != namespace:
                    continue
                if tag.localname in PROPERTY_ORDER:
                    order = PROPERTY_ORDER[tag.localname]
                    ranks = [
                        order.index(QName(c).localname)
                        for c in node
                        if QName(c).localname in order
                    ]
                    assert ranks == sorted(ranks), (name, tag.localname)
                    checked.add(tag.localname)
                elif tag.localname in {"p", "r", "tc", "tr", "tbl"}:
                    property_name = tag.localname + "Pr"
                    names = [QName(c).localname for c in node]
                    if property_name in names:
                        assert names[0] == property_name, (name, names)
    assert {
        "tcPr",
        "trPr",
        "tblPr",
        "pPr",
        "rPr",
        "sectPr",
        "settings",
    } <= checked


def test_format_two_custom_deficiency_block_has_no_row_without_defects(world):
    model, assets = model_v2(world)
    model["inspection_items"][0]["points"][1]["defects"] = []
    template = Document()
    template.add_paragraph("{{工程名稱}} {{文件編號}}")
    template.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#項次}}{{缺失項次}}：{{缺失說明}}{{/項次}}"
    raw = _save(template)
    model["template_version"]["mapping"] = _mapping(raw)
    doc = Document(
        BytesIO(
            render_report_docx(model, photo_bytes=assets, template_docx=raw)
        )
    )
    assert not doc.tables


def test_custom_datetime_field_preserves_complete_value_on_its_own_line(world):
    from tests.services.test_report_print_revision import _record_point

    model, assets = model_v2(world)
    item = model["inspection_items"][0]
    item["points"] = [_record_point(item["points"][0])]
    item["photos"] = []
    template = Document()
    template.add_paragraph("{{工程名稱}} {{文件編號}}")
    template.add_table(rows=1, cols=1).cell(
        0, 0
    ).text = "{{#項次}}{{實際情形}}{{/項次}}"
    raw = _save(template)
    model["template_version"]["mapping"] = _mapping(raw)
    output = Document(
        BytesIO(
            render_report_docx(model, photo_bytes=assets, template_docx=raw)
        )
    )
    assert output.tables[0].cell(0, 0).text == (
        "DEMO 起訖時間：\n2026/12/28 01:30"
    )
    assert len(output.tables[0]._tbl.xpath(".//w:br")) == 1
