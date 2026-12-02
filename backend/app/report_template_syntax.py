"""RPT-R06：純 DOCX 標記解析與驗證，供 T4 與 T6 共用。"""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass
from importlib import import_module
from io import BytesIO
from typing import BinaryIO

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

etree = import_module("lxml.etree")

MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
MAX_BLOCK_DEPTH = 3
MAX_ZIP_ENTRIES = 500
MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024
MAX_COMPRESSION_RATIO = 200
FIELD_RE = re.compile(r"{{\s*([^{}#/][^{}]*?)\s*}}")
BLOCK_RE = re.compile(r"{{\s*([#/])\s*([^{}]+?)\s*}}")
ANY_MARKER_RE = re.compile(r"{{|}}")
SMART_QUOTES = str.maketrans({"“": '"', "”": '"', "‘": "'", "’": "'"})
FORBIDDEN_BOUNDARIES = {
    qn("w:hyperlink"),
    qn("w:ins"),
    qn("w:del"),
    qn("w:moveFrom"),
    qn("w:moveTo"),
}


@dataclass(frozen=True)
class TemplateLocation:
    """指出標記所在文件區段及附近文字，供匯入錯誤與稽核使用。"""

    section: str
    table: int | None
    row: int | None
    paragraph: int
    nearby_text: str

    def __str__(self) -> str:
        place = (
            f"表 {self.table} 列 {self.row}"
            if self.table
            else (f"段落 {self.paragraph}")
        )
        return f"{self.section} {place}：{self.nearby_text}"


@dataclass(frozen=True)
class TemplateMarker:
    """一個經驗證、供 renderer 使用的欄位或區塊錨點。"""

    kind: str
    name: str
    location: TemplateLocation


@dataclass(frozen=True)
class TemplateSyntax:
    """已驗證的 mapping 清單；純資料，不含 DOCX 或資料庫物件。"""

    fields: tuple[TemplateMarker, ...]
    blocks: tuple[TemplateMarker, ...]


class TemplateSyntaxError(ValueError):
    """DOCX 樣板語法無效，包含可顯示的錯誤位置。"""

    def __init__(self, code: str, location: TemplateLocation) -> None:
        self.code = code
        self.location = location
        super().__init__(f"{code}: {location}")


def _iter_container(container, section: str, next_table, context=None):
    """依 XML 順序走訪段落與表格，巢狀表格各有獨立位置。"""
    paragraph_number = 0
    for child in container._element.iterchildren():
        if child.tag == qn("w:p"):
            paragraph_number += 1
            table, row, cell_index, cell_count = context or (
                None,
                None,
                None,
                None,
            )
            yield (
                section,
                table,
                row,
                paragraph_number if table is None else 0,
                cell_index,
                cell_count,
                Paragraph(child, container),
            )
        elif child.tag == qn("w:tbl"):
            table_number = next_table()
            table_obj = Table(child, container)
            for row_number, row_obj in enumerate(table_obj.rows, start=1):
                cells = []
                seen_cells: set[int] = set()
                for cell in row_obj.cells:
                    if id(cell._tc) not in seen_cells:
                        seen_cells.add(id(cell._tc))
                        cells.append(cell)
                for cell_index, cell in enumerate(cells):
                    yield from _iter_container(
                        cell,
                        section,
                        next_table,
                        (table_number, row_number, cell_index, len(cells)),
                    )


def _iter_document_paragraphs(document):
    table_number = 0

    def next_table():
        nonlocal table_number
        table_number += 1
        return table_number

    yield from _iter_container(document._body, "主文件", next_table)
    seen_parts: set[int] = set()
    for section_number, section in enumerate(document.sections, start=1):
        for label, container in (
            ("頁首", section.header),
            ("首頁頁首", section.first_page_header),
            ("偶數頁頁首", section.even_page_header),
            ("頁尾", section.footer),
            ("首頁頁尾", section.first_page_footer),
            ("偶數頁頁尾", section.even_page_footer),
        ):
            identity = id(container.part._element)
            if identity in seen_parts:
                continue
            seen_parts.add(identity)
            yield from _iter_container(
                container,
                f"{label} {section_number}",
                next_table,
            )


def _text_and_forbidden(paragraph) -> tuple[str, set[int]]:
    """合併同段落 runs；另保留特殊 Word 結構的字元位置。"""
    chunks: list[str] = []
    forbidden: set[int] = set()
    offset = 0
    for node in paragraph._p.iter(qn("w:t")):
        value = node.text or ""
        chunks.append(value)
        ancestor = node.getparent()
        is_forbidden = False
        while ancestor is not None and ancestor is not paragraph._p:
            if ancestor.tag in FORBIDDEN_BOUNDARIES:
                is_forbidden = True
                break
            ancestor = ancestor.getparent()
        if is_forbidden:
            forbidden.update(range(offset, offset + len(value)))
        offset += len(value)
    return "".join(chunks).translate(SMART_QUOTES), forbidden


def _validate_package(raw: bytes) -> None:
    """限制 ZIP 解壓成本並拒絕外部關係，避免匯入造成資源耗盡。"""
    try:
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise ValueError("TEMPLATE_PACKAGE_TOO_COMPLEX")
            expanded = sum(info.file_size for info in infos)
            if expanded > MAX_UNCOMPRESSED_BYTES:
                raise ValueError("TEMPLATE_PACKAGE_TOO_LARGE")
            for info in infos:
                if info.file_size and (
                    info.file_size / max(info.compress_size, 1)
                    > MAX_COMPRESSION_RATIO
                ):
                    raise ValueError("TEMPLATE_PACKAGE_COMPRESSION_RATIO")
                if info.filename.startswith(("/", "\\")) or ".." in (
                    info.filename.split("/")
                ):
                    raise ValueError("TEMPLATE_PACKAGE_PATH")
            parser = etree.XMLParser(
                resolve_entities=False,
                no_network=True,
                load_dtd=False,
                recover=False,
            )
            for info in infos:
                if not info.filename.endswith(".rels"):
                    continue
                root = etree.fromstring(archive.read(info), parser=parser)
                if root.getroottree().docinfo.doctype:
                    raise ValueError("TEMPLATE_INVALID_RELATIONSHIPS")
                if any(
                    value.lower() == "external"
                    for element in root.iter()
                    for key, value in element.attrib.items()
                    if key.rsplit("}", 1)[-1] == "TargetMode"
                ):
                    raise ValueError("TEMPLATE_EXTERNAL_RELATIONSHIP")
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("INVALID_DOCX_PACKAGE") from exc


def parse_template(
    source: bytes | bytearray | BinaryIO,
    *,
    allowed_fields: set[str] | frozenset[str],
    allowed_blocks: set[str] | frozenset[str] = frozenset({"項次", "照片"}),
    required_fields: set[str] | frozenset[str] = frozenset(),
    max_bytes: int = MAX_TEMPLATE_BYTES,
) -> TemplateSyntax:
    """驗證 DOCX 標記並回傳 renderer 可用的純 mapping 資料。

    標記不能跨段落、儲存格、修訂或超連結；重複區塊只能完整圍住
    單一表格列，最多三層。呼叫端應直接保存這份結果供 T6 使用。
    """
    if isinstance(source, (bytes, bytearray)):
        raw = bytes(source)
    else:
        raw = source.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError("TEMPLATE_TOO_LARGE")
    _validate_package(raw)
    try:
        document = Document(BytesIO(raw))
    except Exception as exc:
        raise ValueError("INVALID_DOCX_PACKAGE") from exc
    fields: list[TemplateMarker] = []
    blocks: list[TemplateMarker] = []
    seen_fields: set[str] = set()
    stack: list[tuple[str, TemplateLocation]] = []
    matched_pairs: list[tuple[str, TemplateLocation, TemplateLocation]] = []
    row_markers: dict[
        tuple[str, int, int], list[tuple[str, str, int, int, bool, bool]]
    ] = {}
    for (
        section,
        table,
        row,
        paragraph_index,
        cell_index,
        cell_count,
        paragraph,
    ) in _iter_document_paragraphs(document):
        text, forbidden = _text_and_forbidden(paragraph)
        location = TemplateLocation(
            section,
            table,
            row,
            paragraph_index,
            text.strip()[:80] or "（空段落）",
        )
        markers: list[TemplateMarker] = []
        matches = list(BLOCK_RE.finditer(text))
        consumed = [False] * len(text)
        for match in matches:
            start, end = match.span()
            if any(index in forbidden for index in range(start, end)):
                raise TemplateSyntaxError("UNSUPPORTED_BOUNDARY", location)
            consumed[start:end] = [True] * (end - start)
            kind, name = match.groups()
            name = name.strip()
            if name not in allowed_blocks:
                raise TemplateSyntaxError("UNKNOWN_BLOCK", location)
            if kind == "#":
                stack.append((name, location))
                if len(stack) > MAX_BLOCK_DEPTH:
                    raise TemplateSyntaxError(
                        "BLOCK_NESTING_TOO_DEEP", location
                    )
                blocks.append(TemplateMarker("block_start", name, location))
            else:
                if not stack or stack[-1][0] != name:
                    raise TemplateSyntaxError("UNMATCHED_BLOCK", location)
                _, start_location = stack.pop()
                matched_pairs.append((name, start_location, location))
                blocks.append(TemplateMarker("block_end", name, location))
            if table is not None and row is not None:
                assert cell_index is not None and cell_count is not None
                row_markers.setdefault((section, table, row), []).append(
                    (
                        kind,
                        name,
                        cell_index,
                        cell_count,
                        not text[:start].strip(),
                        not text[end:].strip(),
                    )
                )
            markers.append(TemplateMarker("block", name, location))
        for match in FIELD_RE.finditer(text):
            start, end = match.span()
            if any(index in forbidden for index in range(start, end)):
                raise TemplateSyntaxError("UNSUPPORTED_BOUNDARY", location)
            name = match.group(1).strip()
            if name not in allowed_fields:
                raise TemplateSyntaxError("UNKNOWN_FIELD", location)
            if name in seen_fields:
                raise TemplateSyntaxError("DUPLICATE_FIELD", location)
            seen_fields.add(name)
            fields.append(TemplateMarker("field", name, location))
            consumed[start:end] = [True] * (end - start)
            markers.append(TemplateMarker("field", name, location))
        if any(
            not consumed[i] and text[i : i + 2] in ("{{", "}}")
            for i in range(len(text))
        ):
            raise TemplateSyntaxError("MALFORMED_MARKER", location)
    # python-docx skips revision paragraphs; raw parts must reject hidden tags.
    revision_tags = {
        qn("w:ins"),
        qn("w:del"),
        qn("w:moveFrom"),
        qn("w:moveTo"),
    }
    package_roots = {id(document._element): ("主文件", document._element)}
    for section_number, section in enumerate(document.sections, start=1):
        for label, part in (
            ("頁首", section.header.part),
            ("首頁頁首", section.first_page_header.part),
            ("偶數頁頁首", section.even_page_header.part),
            ("頁尾", section.footer.part),
            ("首頁頁尾", section.first_page_footer.part),
            ("偶數頁頁尾", section.even_page_footer.part),
        ):
            package_roots.setdefault(
                id(part._element), (f"{label} {section_number}", part._element)
            )
    for section_label, package_root in package_roots.values():
        for element in package_root.iter():
            if element.tag not in revision_tags:
                continue
            revision_text = "".join(
                node.text or "" for node in element.iter(qn("w:t"))
            ).translate(SMART_QUOTES)
            if "{{" in revision_text or "}}" in revision_text:
                raise TemplateSyntaxError(
                    "UNSUPPORTED_BOUNDARY",
                    TemplateLocation(
                        section_label,
                        None,
                        None,
                        1,
                        revision_text.strip()[:80],
                    ),
                )
    if stack:
        raise TemplateSyntaxError("UNMATCHED_BLOCK", stack[-1][1])
    if missing := set(required_fields) - seen_fields:
        raise TemplateSyntaxError(
            "MISSING_REQUIRED_FIELD",
            TemplateLocation(
                "主文件", None, None, 1, ", ".join(sorted(missing))
            ),
        )
    for name, opening, closing in matched_pairs:
        if (
            opening.table is None
            or closing.table is None
            or (
                opening.section != closing.section
                or opening.table != closing.table
                or opening.row != closing.row
            )
        ):
            raise TemplateSyntaxError("BLOCK_MUST_WRAP_ONE_ROW", opening)
        assert opening.table is not None and opening.row is not None
        row_key = (opening.section, opening.table, opening.row)
        row_sequence = row_markers.get(row_key, [])
        starts = [
            item for item in row_sequence if item[0] == "#" and item[1] == name
        ]
        ends = [
            item for item in row_sequence if item[0] == "/" and item[1] == name
        ]
        if (
            len(starts) != 1
            or len(ends) != 1
            or starts[0][2] != 0
            or not starts[0][4]
            or ends[0][2] != ends[0][3] - 1
            or not ends[0][5]
        ):
            raise TemplateSyntaxError("BLOCK_MUST_WRAP_ONE_ROW", opening)
    return TemplateSyntax(tuple(fields), tuple(blocks))
