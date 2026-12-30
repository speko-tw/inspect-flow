"""RPT-AC16：六份完全合成 DOCX；Docker/Poppler 實測與視覺 QA 產物。

執行：python -m tests.fixtures.report_pdf.verify /evidence
不需要客戶成品、網路或新增 Python 套件。
"""

from __future__ import annotations

import io
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

import lxml.etree as etree
from PIL import Image, ImageDraw

from app.services.report_pdf import (
    PdfConversionError,
    _conversion_docx_copy,
    convert_docx_to_pdf,
)
from tests.fixtures.report_pdf.rendered import render_sample

_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PKG = "http://schemas.openxmlformats.org/package/2006/relationships"
_CASES = (
    ("portrait", 11906, 16838, 1440, 1),
    ("landscape", 16838, 11906, 1440, 1),
    ("narrow", 11906, 16838, 720, 1),
    ("table", 11906, 16838, 1440, 6),
    ("photo", 11906, 16838, 1440, 2),
    ("signature", 11906, 16838, 1440, 3),
)
# 格式 2 固定案例：檢查表一頁、照片三張一頁。
_FORMAT_2_PAGES = 2


def _paragraph(text: str, extra: str = "") -> str:
    return (
        f'<w:p>{extra}<w:r><w:rPr><w:rFonts w:ascii="Noto Sans CJK TC" '
        'w:eastAsia="Noto Sans CJK TC"/><w:sz w:val="22"/>'
        '<w:lang w:eastAsia="zh-TW"/></w:rPr>'
        f'<w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>'
    )


def _table(rows: list[tuple[str, str]]) -> str:
    cells = []
    for row in rows:
        cells.append(
            "<w:tr>"
            + "".join(
                '<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/>'
                "</w:tcPr>" + _paragraph(text) + "</w:tc>"
                for text in row
            )
            + "</w:tr>"
        )
    borders = "".join(
        f'<w:{edge} w:val="single" w:sz="8"/>'
        for edge in ("top", "left", "bottom", "right", "insideH", "insideV")
    )
    return (
        "<w:tbl><w:tblPr><w:tblBorders>"
        + borders
        + "</w:tblBorders></w:tblPr><w:tblGrid>"
        '<w:gridCol w:w="3000"/><w:gridCol w:w="3000"/>'
        "</w:tblGrid>" + "".join(cells) + "</w:tbl>"
    )


def _image() -> str:
    return """<w:p><w:r><w:drawing>
<wp:inline
xmlns:wp=
"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<wp:extent cx="1828800" cy="914400"/>
<wp:docPr id="1" name="synthetic-diagram"/>
<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:nvPicPr><pic:cNvPr id="1" name="synthetic.png"/>
<pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="image"/>
<a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/>
<a:ext cx="1828800" cy="914400"/></a:xfrm>
<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline>
</w:drawing></w:r></w:p>"""


def create_fixture(
    width: int, height: int, margin: int, rows: int, name: str
) -> bytes:
    """以公開 OOXML 結構建立純合成 fixture，不讀取外部範本。"""
    body = _paragraph(f"合成查核報告 中文測試 {name} FIRST")
    body += _table(
        [("項次 LEFT", "實測值 RIGHT")]
        + [(f"項目 {index}", "合格 12.5 mm") for index in range(rows)]
    )
    body += _image() + _paragraph("合成示意圖 IMAGE")
    body += _table([("檢查 SIGN_A", "覆核 SIGN_B"), ("", "")])
    body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    body += _paragraph("第二頁 SECOND 分頁測試")
    body += (
        '<w:sectPr><w:headerReference w:type="default" r:id="header"/>'
        '<w:footerReference w:type="default" r:id="footer"/>'
        f'<w:pgSz w:w="{width}" w:h="{height}"/>'
        f'<w:pgMar w:top="{margin}" w:right="{margin}" '
        f'w:bottom="{margin}" w:left="{margin}" '
        'w:header="360" w:footer="360"/></w:sectPr>'
    )
    document = (
        f'<w:document xmlns:w="{_W}" xmlns:r="{_R}"><w:body>'
        + body
        + "</w:body></w:document>"
    )
    header = f'<w:hdr xmlns:w="{_W}">' + _paragraph("合成頁首 HEADER")
    header += "</w:hdr>"
    footer = f'<w:ftr xmlns:w="{_W}">' + _paragraph("合成頁尾 FOOTER")
    footer += (
        "<w:p><w:r><w:t>PAGE:</w:t></w:r>"
        '<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r>'
        "</w:fldSimple></w:p></w:ftr>"
    )
    relations = "".join(
        f'<Relationship Id="{key}" Type="{_R}/{kind}" Target="{target}"/>'
        for key, kind, target in (
            ("header", "header", "header1.xml"),
            ("footer", "footer", "footer1.xml"),
            ("image", "image", "media/synthetic.png"),
        )
    )
    overrides = "".join(
        f'<Override PartName="/word/{part}.xml" ContentType="'
        f"application/vnd.openxmlformats-officedocument.wordprocessingml."
        f'{kind}+xml"/>'
        for part, kind in (
            ("document", "document.main"),
            ("header1", "header"),
            ("footer1", "footer"),
        )
    )
    picture = Image.new("RGB", (240, 120), "white")
    draw = ImageDraw.Draw(picture)
    draw.rectangle((10, 10, 110, 110), fill="blue")
    draw.ellipse((130, 10, 230, 110), fill="orange")
    pixels = io.BytesIO()
    picture.save(pixels, "PNG")
    result = io.BytesIO()
    with ZipFile(result, "w", ZIP_DEFLATED) as package:
        package.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/'
            'content-types"><Default Extension="rels" ContentType="'
            'application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="png" ContentType="image/png"/>'
            + overrides
            + "</Types>",
        )
        package.writestr(
            "_rels/.rels",
            f'<Relationships xmlns="{_PKG}">'
            f'<Relationship Id="doc" Type="{_R}/officeDocument" '
            'Target="word/document.xml"/></Relationships>',
        )
        package.writestr("word/document.xml", document)
        package.writestr("word/header1.xml", header)
        package.writestr("word/footer1.xml", footer)
        package.writestr(
            "word/_rels/document.xml.rels",
            f'<Relationships xmlns="{_PKG}">{relations}</Relationships>',
        )
        package.writestr("word/media/synthetic.png", pixels.getvalue())
    return result.getvalue()


def _run(*arguments: str) -> str:
    return subprocess.run(
        arguments, check=True, capture_output=True, text=True
    ).stdout


def verify_case(output: Path, case: tuple[str, int, int, int, int]) -> None:
    """核對中文、表格位置、嵌圖、重複表頭、頁碼與明確分頁。"""
    name, width, height, margin, rows = case
    docx = create_fixture(width, height, margin, rows, name)
    (output / f"{name}.docx").write_bytes(docx)
    pdf = output / f"{name}.pdf"
    pdf.write_bytes(convert_docx_to_pdf(docx))
    text = _run("pdftotext", "-layout", str(pdf), "-")
    (output / f"{name}.txt").write_text(text)
    pages = text.split("\f")
    assert len(pages) == 3 and not pages[2].strip(), (name, text)
    first, second = pages[:2]
    for expected in (
        "合成查核報告",
        "中文測試",
        "LEFT",
        "RIGHT",
        "IMAGE",
        "SIGN_A",
        "SIGN_B",
        "FIRST",
    ):
        assert expected in first, (name, expected, text)
    assert "SECOND" not in first and "SECOND" in second, text
    for number, page in enumerate((first, second), 1):
        assert "合成頁首" in page and "HEADER" in page, text
        assert "合成頁尾" in page and "FOOTER" in page, text
        assert f"PAGE:{number}" in page, text
    fonts = _run("pdffonts", str(pdf))
    (output / f"{name}.fonts.txt").write_text(fonts)
    cjk = [line for line in fonts.splitlines() if "NotoSansCJK" in line]
    assert cjk and all(_font_embedded(line) for line in cjk), fonts
    images = _run("pdfimages", "-list", str(pdf))
    assert any("240" in line and "120" in line for line in images.splitlines())
    bbox = _run("pdftotext", "-bbox", str(pdf), "-")
    tree = ET.fromstring(bbox)
    words = list(tree.iter("{http://www.w3.org/1999/xhtml}word"))
    left = next(word for word in words if word.text == "LEFT")
    right = next(word for word in words if word.text == "RIGHT")
    assert abs(float(left.attrib["yMin"]) - float(right.attrib["yMin"])) < 3
    assert float(right.attrib["xMin"]) - float(left.attrib["xMin"]) > 100
    _run("pdftoppm", "-scale-to", "1000", "-png", str(pdf), str(output / name))
    print(
        f"PASS {name}: 2 pages, CJK, table, image, header/footer, signatures"
    )


def _replace_header_canary(docx: bytes) -> bytes:
    """替換一般頁首文字以排除其對 PDF 浮水印文字驗收的假陽性。"""
    source = ZipFile(io.BytesIO(docx))
    result = io.BytesIO()
    with source, ZipFile(result, "w", ZIP_DEFLATED) as target:
        for entry in source.infolist():
            content = source.read(entry.filename)
            if entry.filename.startswith(
                "word/header"
            ) and entry.filename.endswith(".xml"):
                root = etree.fromstring(content)
                for node in root.iter(f"{{{_W}}}t"):
                    node.text = (node.text or "").replace("（預覽）", "HEADER")
                    node.text = node.text.replace("PREVIEW", "HEADER")
                content = etree.tostring(
                    root, xml_declaration=True, encoding="UTF-8"
                )
            target.writestr(entry, content)
    return result.getvalue()


def _watermark_counts(text: str) -> tuple[int, int]:
    compact = "".join(text.split())
    return compact.count("預覽"), compact.count("PREVIEW")


def verify_renderer_watermark(output: Path) -> None:
    """驗證真實 renderer 的 preview/formal PDF 浮水印逐頁文字層。"""
    source = _replace_header_canary(render_sample(preview=True))
    (output / "renderer-preview.docx").write_bytes(source)
    preview_pdf = convert_docx_to_pdf(source, preview=True)
    preview_path = output / "renderer-preview.pdf"
    preview_path.write_bytes(preview_pdf)
    preview_text = _run("pdftotext", "-raw", str(preview_path), "-")
    (output / "renderer-preview.txt").write_text(preview_text)
    preview_pages = [page for page in preview_text.split("\f") if page.strip()]
    assert len(preview_pages) >= 2, preview_text
    for number, page in enumerate(preview_pages, 1):
        counts = _watermark_counts(page)
        assert counts == (1, 1), (number, counts, page)

    formal_docx = _replace_header_canary(render_sample(preview=False))
    (output / "renderer-formal.docx").write_bytes(formal_docx)
    formal_pdf = output / "renderer-formal.pdf"
    formal_pdf.write_bytes(convert_docx_to_pdf(formal_docx, preview=False))
    formal_text = _run("pdftotext", "-raw", str(formal_pdf), "-")
    (output / "renderer-formal.txt").write_text(formal_text)
    formal_pages = [page for page in formal_text.split("\f") if page.strip()]
    assert len(formal_pages) == len(preview_pages), formal_text
    assert all(_watermark_counts(page) == (0, 0) for page in formal_pages)

    # 漏 native filter 時，VML WordArt 轉成輪廓而不進文字層，必須拒絕。
    no_native = output / "renderer-no-native.pdf"
    no_native.write_bytes(convert_docx_to_pdf(source, preview=False))
    no_native_text = _run("pdftotext", "-raw", str(no_native), "-")
    assert all(
        _watermark_counts(page) != (1, 1)
        for page in no_native_text.split("\f")
    ), no_native_text

    for pdf, name in (
        (preview_path, "renderer-preview-page"),
        (formal_pdf, "renderer-formal-page"),
    ):
        _run(
            "pdftoppm",
            "-scale-to",
            "1200",
            "-png",
            str(pdf),
            str(output / name),
        )
    print(
        f"PASS renderer watermark: {len(preview_pages)} preview pages; "
        "native negative control rejected; formal has no watermark text"
    )


def _pdf_pages(path: Path) -> list[str]:
    text = _run("pdftotext", "-raw", str(path), "-")
    return [page for page in text.split("\f") if page.strip()]


def _pdf_page_count(path: Path) -> int:
    """PDF 的實際頁數，含沒有文字的頁。"""
    for line in _run("pdfinfo", str(path)).splitlines():
        if line.startswith("Pages:"):
            return int(line.split(":", 1)[1])
    raise AssertionError(f"pdfinfo reported no page count: {path.name}")


def _font_embedded(line: str) -> bool:
    """只看 pdffonts 的 emb 欄；行尾固定為 emb、sub、uni 與物件編號。"""
    return line.split()[-5] == "yes"


def _watermark_spid(shape) -> str | None:
    """結構完整的浮水印才回 spid；缺文字、透明度或錨定就回 None。"""
    vml = "{urn:schemas-microsoft-com:vml}"
    text = shape.find(f"{vml}textpath")
    if (
        text is None
        or text.get("string") != "預覽 PREVIEW"
        or text.get("fitshape") != "t"
        or shape.find(f"{vml}fill") is None
        or shape.find("{urn:schemas-microsoft-com:office:word}wrap") is None
    ):
        return None
    return shape.get("{urn:schemas-microsoft-com:office:office}spid")


def _header_shapes(docx: bytes) -> dict[str, list[str | None]]:
    """各頁首檔內 VML shape 的 spid；逐檔列出才看得出分布錯誤。"""
    with ZipFile(io.BytesIO(docx)) as package:
        return {
            name: [
                _watermark_spid(shape)
                for shape in etree.fromstring(package.read(name)).iter(
                    "{urn:schemas-microsoft-com:vml}shape"
                )
            ]
            for name in package.namelist()
            if name.startswith("word/header") and name.endswith(".xml")
        }


def verify_format_2_word_fonts(output: Path) -> None:
    """格式 2（正黑體）：轉 PDF 嵌入 Noto、頁數相同、浮水印一層。"""
    for preview in (True, False):
        label = "preview" if preview else "formal"
        docx = render_sample(preview=preview, photos=3, format_version=2)
        with ZipFile(io.BytesIO(docx)) as package:
            assert b"Microsoft JhengHei" in package.read("word/document.xml")
        shapes = _header_shapes(docx)
        per_header = 1 if preview else 0
        assert shapes and all(
            len(spids) == per_header for spids in shapes.values()
        ), (label, shapes)
        spids = [spid for group in shapes.values() for spid in group]
        assert all(spids) and len(set(spids)) == len(spids), (label, shapes)
        # 轉換副本不得殘留 VML，否則會和原生浮水印疊成兩層。
        converted = _header_shapes(
            _conversion_docx_copy(docx, preview=preview)
        )
        assert not any(converted.values()), (label, converted)
        (output / f"format2-{label}.docx").write_bytes(docx)
        pdf = output / f"format2-{label}.pdf"
        pdf.write_bytes(convert_docx_to_pdf(docx, preview=preview))
        fonts = _run("pdffonts", str(pdf))
        (output / f"format2-{label}.fonts.txt").write_text(fonts)
        cjk = [line for line in fonts.splitlines() if "NotoSansCJK" in line]
        assert cjk and all(_font_embedded(line) for line in cjk), fonts
        assert "JhengHei" not in fonts, fonts
        page_texts = _pdf_pages(pdf)
        # 頁數以 PDF 本身為準；空白頁或同時漏頁都不能通過。
        assert _pdf_page_count(pdf) == _FORMAT_2_PAGES, label
        assert len(page_texts) == _FORMAT_2_PAGES, (label, len(page_texts))
        counts = [_watermark_counts(page) for page in page_texts]
        # 浮水印一定只有一層：預覽每頁恰好一組，正式檔完全沒有。
        expected = (1, 1) if preview else (0, 0)
        assert all(pair == expected for pair in counts), (label, counts)
        _run(
            "pdftoppm",
            "-scale-to",
            "1200",
            "-png",
            str(pdf),
            str(output / f"format2-{label}-page"),
        )
    print(
        f"PASS format 2: Noto embedded, {_FORMAT_2_PAGES} pages in both, "
        "preview has one watermark layer per page, formal has none"
    )


def verify_photo_page_count(output: Path) -> None:
    """照片排滿一頁以上時，預覽與正式檔的頁數必須相同（#1294）。"""
    for photos in (3, 7):
        pages = {}
        for preview in (True, False):
            name = f"photos-{photos}-{'preview' if preview else 'formal'}"
            docx = render_sample(preview=preview, photos=photos)
            pdf = output / f"{name}.pdf"
            pdf.write_bytes(convert_docx_to_pdf(docx, preview=preview))
            text = _run("pdftotext", "-layout", str(pdf), "-")
            pages[preview] = len([p for p in text.split("\f") if p.strip()])
        assert pages[True] == pages[False], (photos, pages)
        print(f"PASS {photos} photos: preview and formal {pages[True]} pages")


def verify_many_photos_on_one_point(output: Path) -> None:
    """一個項次很多照片時，簽名欄仍和檢查表在同一頁（#1294）。"""
    docx = render_sample(preview=False, photos=30, on_one_point=True)
    pdf = output / "one-point-30-photos.pdf"
    pdf.write_bytes(convert_docx_to_pdf(docx))
    text = _run("pdftotext", "-layout", str(pdf), "-")
    first = text.split("\f")[0]
    assert "檢查人員簽名" in first, first
    # 欄位很窄，範圍會在「～」後換行。
    assert "1～" in first and "2、" not in first, first
    print("PASS 30 photos on one point: signatures stay on the first page")


def main() -> None:
    """在 Docker 內嚴格驗收；工具、字型或轉檔缺失直接失敗。"""
    output = Path(sys.argv[1])
    output.mkdir(parents=True, exist_ok=True)
    assert _run("id", "-u").strip() != "0", "must run as non-root"
    print(_run("libreoffice", "--version").strip())
    font = _run("fc-match", "-f", "%{family}", "Noto Sans CJK TC:lang=zh-tw")
    assert "Noto Sans CJK TC" in font, font
    for case in _CASES:
        verify_case(output, case)
    verify_renderer_watermark(output)
    verify_format_2_word_fonts(output)
    verify_photo_page_count(output)
    verify_many_photos_on_one_point(output)
    try:
        convert_docx_to_pdf(b"not a DOCX")
    except PdfConversionError as error:
        assert error.reason in ("conversion", "invalid_pdf")
    else:
        raise AssertionError("invalid DOCX unexpectedly converted")
    assert not list(Path("/tmp").glob("report-pdf-*")), "workspace leaked"
    print("PASS malformed DOCX and temporary directory cleanup")


if __name__ == "__main__":
    main()
