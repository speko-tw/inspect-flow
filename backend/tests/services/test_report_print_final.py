"""PRINTFIX2：簽名連動、逐張資產與 200 dpi 圖片回歸。"""

from copy import deepcopy
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from PIL import Image

from app.services.report_docx import _docx_thumbnail, render_report_docx
from app.services.report_generation import (
    ReportGenerationError,
    _read_photos,
)
from app.storage.local import LocalStorage
from tests.services.test_report_docx import world as world
from tests.services.test_report_print_v2 import model_v2


@pytest.mark.parametrize("kind", ["INTAKE", "BUILD", "TEST"])
@pytest.mark.parametrize("has_defect", [False, True])
@pytest.mark.parametrize("count", range(1, 16))
def test_last_point_summary_defects_stay_with_signatures(
    world, kind, has_defect, count
):
    model, _ = model_v2(world)
    item = model["inspection_items"][0]
    item["sheet"]["inspection_type"] = kind
    base = deepcopy(item["points"][1 if has_defect else 0])
    item["points"] = []
    item["photos"] = []
    for number in range(1, count + 1):
        point = deepcopy(base)
        point.update(id=f"DEMO-{number}", sequence=number)
        if number != count or not has_defect:
            point["defects"] = []
            point["result"]["outcome"] = "PASS"
        item["points"].append(point)
    doc = Document(BytesIO(render_report_docx(model, photo_bytes={})))
    body = list(doc.element.body)
    table = next(t for t in doc.tables if t.cell(0, 1).text == "檢查項目")
    last = table.rows[-1]
    assert last.cells[0].text == str(count)
    assert all(
        p.paragraph_format.keep_with_next
        for c in last.cells
        for p in c.paragraphs
    )
    signature = next(p for p in doc.paragraphs if p.text == "簽名欄")
    start, end = body.index(table._tbl), body.index(signature._p)
    assert end > start
    paragraphs = [
        p
        for block in body[start + 1 : end + 1]
        for p in (
            [block] if block.tag.endswith("}p") else block.xpath(".//w:p")
        )
    ]
    assert paragraphs and all(
        p.xpath("./w:pPr/w:keepNext") for p in paragraphs
    )


def test_thumbnail_uses_actual_print_box_without_changing_original():
    original = BytesIO()
    Image.new("RGB", (2400, 1800), "white").save(original, "JPEG")
    raw = original.getvalue()
    before = sha256(raw).hexdigest()
    thumbnail = _docx_thumbnail(raw, (7.0, 5.0))
    with Image.open(BytesIO(thumbnail)) as image:
        assert image.width <= 552 and image.height <= 394
        assert image.width >= 500 and image.height >= 375
    assert sha256(raw).hexdigest() == before
    assert len(thumbnail) < len(raw)


def test_photo_mapping_spools_immutable_raws_outside_memory(tmp_path):
    storage = LocalStorage(tmp_path)
    assets = []
    for number in range(3):
        raw = f"DEMO-{number}".encode()
        key = storage.save(BytesIO(raw))
        assets.append((sha256(raw).hexdigest(), key, raw))
    model = {
        "inspection_items": [
            {
                "photos": [
                    {
                        "id": f"DEMO-{n}",
                        "office_sha256": digest,
                        "office_storage_key": str(key),
                    }
                    for n, (digest, key, _) in enumerate(assets)
                ]
            }
        ]
    }
    mapping = _read_photos(storage, model)
    assert len(mapping) == 3 and mapping.extra == {}
    for digest, _, raw in assets:
        assert mapping[digest] == raw
    assert mapping.extra == {}
    mapping.update({"DEMO-logo": b"DEMO-logo"})
    assert mapping["DEMO-logo"] == b"DEMO-logo"
    digest, key, _ = assets[0]
    (tmp_path / str(key)).write_bytes(b"DEMO-changed")
    assert mapping[digest] == assets[0][2]
    (mapping.root / digest).write_bytes(b"DEMO-corrupt-spool")
    with pytest.raises(ReportGenerationError):
        mapping[digest]


def test_embedded_photo_has_print_size_and_original_hash(world):
    model, photos = model_v2(world)
    document = render_report_docx(model, photo_bytes=photos)
    with ZipFile(BytesIO(document)) as archive:
        pictures = [
            n for n in archive.namelist() if n.startswith("word/media/")
        ]
        assert pictures
        for name in pictures:
            with Image.open(BytesIO(archive.read(name))) as image:
                assert image.width <= 552 and image.height <= 394
    assert all(
        sha256(raw).hexdigest() == digest for digest, raw in photos.items()
    )
