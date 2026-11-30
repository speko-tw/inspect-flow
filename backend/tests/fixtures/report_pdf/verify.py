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

from PIL import Image, ImageDraw

from app.services.report_pdf import PdfConversionError, convert_docx_to_pdf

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
        "<w:p><w:r><w:t>PAGE </w:t></w:r>"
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
        assert f"PAGE {number}" in page, text
    fonts = _run("pdffonts", str(pdf))
    (output / f"{name}.fonts.txt").write_text(fonts)
    cjk = [line for line in fonts.splitlines() if "NotoSansCJK" in line]
    assert cjk and all("yes" in line for line in cjk), fonts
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
