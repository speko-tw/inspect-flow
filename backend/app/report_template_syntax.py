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
FIELD_RE = re.compile(r"{{\s*([^\s{}#/][^{}]*?)\s*}}")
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
    paragraph: int | None
    nearby_text: str

    def __str__(self) -> str:
        place = (
            f"表 {self.table} 第 {self.row} 列"
            if self.table
            else (f"段落 {self.paragraph}")
        )
        if self.paragraph is None and self.table is None:
            return f"{self.section}：{self.nearby_text}"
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
        self.hint = (
            "請把標記移到一般段落或表格"
            if code == "MARKER_IN_TEXT_BOX"
            else None
        )
        message = f"{code}: {location}"
        super().__init__(f"{message}；{self.hint}" if self.hint else message)


class TemplatePackageError(ValueError):
    """封裝 DOCX 套件錯誤，保留 API 可辨識的安全代碼。"""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


def _container_blocks(element):
    """展開透明容器，維持 Word 區塊順序與段落編號。"""
    wrappers = {
        qn("w:sdt"),
        qn("w:sdtContent"),
        qn("w:customXml"),
        qn("w:ins"),
        qn("w:del"),
        qn("w:moveFrom"),
        qn("w:moveTo"),
    }
    for child in element.iterchildren():
        if child.tag in {qn("w:p"), qn("w:tbl")}:
            yield child
        elif child.tag in wrappers:
            yield from _container_blocks(child)


def _iter_container(container, section: str, next_table, context=None):
    """依 XML 順序走訪；合併格只在根儲存格所屬列產出一次。"""
    children = list(_container_blocks(container._element))
    paragraph_count = sum(child.tag == qn("w:p") for child in children)
    paragraph_number = 0
    for child in children:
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
                paragraph_number,
                cell_index,
                cell_count,
                paragraph_number == 1,
                paragraph_number == paragraph_count,
                Paragraph(child, container),
            )
        elif child.tag == qn("w:tbl"):
            table_number = next_table()
            table_obj = Table(child, container)
            # 保留 XML 物件本身，避免 proxy 釋放後 id 被重用。
            seen_cells = set()
            for row_number, row_obj in enumerate(table_obj.rows, start=1):
                cells = []
                row_cells = set()
                for cell in row_obj.cells:
                    if cell._tc not in row_cells:
                        row_cells.add(cell._tc)
                        cells.append(cell)
                for cell_index, cell in enumerate(cells):
                    if cell._tc in seen_cells:
                        continue
                    seen_cells.add(cell._tc)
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


_MC_FALLBACK = (
    "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
)


def _paragraph_text_nodes(element):
    """排除獨立文字方塊與相容性副本，避免併入宿主段落。"""
    for child in element.iterchildren():
        if child.tag in {qn("w:txbxContent"), _MC_FALLBACK}:
            continue
        if child.tag in {qn("w:t"), qn("w:delText")}:
            yield child
        else:
            yield from _paragraph_text_nodes(child)


def _text_and_forbidden(paragraph) -> tuple[str, set[int]]:
    """合併同段落 runs；另保留特殊 Word 結構的字元位置。"""
    chunks: list[str] = []
    forbidden: set[int] = set()
    offset = 0
    for node in _paragraph_text_nodes(paragraph._p):
        value = node.text or ""
        chunks.append(value)
        # 區塊層級修訂位於段落之外，也不能讓標記通過。
        if any(a.tag in FORBIDDEN_BOUNDARIES for a in node.iterancestors()):
            forbidden.update(range(offset, offset + len(value)))
        offset += len(value)
    return "".join(chunks).translate(SMART_QUOTES), forbidden


def _validate_package(raw: bytes) -> None:
    """限制 ZIP 解壓成本並拒絕外部關係，避免匯入造成資源耗盡。"""
    try:
        with zipfile.ZipFile(BytesIO(raw)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise TemplatePackageError("TEMPLATE_PACKAGE_TOO_COMPLEX")
            expanded = sum(info.file_size for info in infos)
            if expanded > MAX_UNCOMPRESSED_BYTES:
                raise TemplatePackageError("TEMPLATE_PACKAGE_TOO_LARGE")
            for info in infos:
                if info.file_size and (
                    info.file_size / max(info.compress_size, 1)
                    > MAX_COMPRESSION_RATIO
                ):
                    raise TemplatePackageError(
                        "TEMPLATE_PACKAGE_COMPRESSION_RATIO"
                    )
                if info.filename.startswith(("/", "\\")) or ".." in (
                    info.filename.split("/")
                ):
                    raise TemplatePackageError("TEMPLATE_PACKAGE_PATH")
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
                    raise TemplatePackageError(
                        "TEMPLATE_INVALID_RELATIONSHIPS"
                    )
                hyperlink_types = {
                    "http://schemas.openxmlformats.org/officeDocument/"
                    "2006/relationships/hyperlink",
                    "http://purl.oclc.org/ooxml/officeDocument/"
                    "relationships/hyperlink",
                }
                for relationship in root:
                    if (
                        relationship.get("TargetMode", "").lower()
                        == "external"
                        and relationship.get("Type") not in hyperlink_types
                    ):
                        raise TemplatePackageError(
                            "TEMPLATE_EXTERNAL_RELATIONSHIP"
                        )
    except TemplatePackageError:
        raise
    except Exception as exc:
        raise TemplatePackageError("INVALID_DOCX_PACKAGE") from exc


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
        raise TemplatePackageError("TEMPLATE_TOO_LARGE")
    _validate_package(raw)
    try:
        document = Document(BytesIO(raw))
    except Exception as exc:
        raise TemplatePackageError("INVALID_DOCX_PACKAGE") from exc
    try:
        return _parse_document(
            document, allowed_fields, allowed_blocks, required_fields
        )
    except TemplateSyntaxError:
        raise
    except Exception as exc:
        raise TemplatePackageError("INVALID_DOCX_PACKAGE") from exc


def _only_block_markers(text: str, kind: str) -> bool:
    """同列巢狀邊界只允許連續的同方向標記及空白。"""
    remainder = BLOCK_RE.sub(
        lambda match: "" if match.group(1) == kind else match.group(0), text
    )
    return not remainder.strip()


def _parse_document(document, allowed_fields, allowed_blocks, required_fields):
    """在受控套件邊界內驗證段落與成對區塊。"""
    fields: list[TemplateMarker] = []
    blocks: list[TemplateMarker] = []
    seen_fields: set[str] = set()
    stack: list[tuple[str, TemplateLocation, bool]] = []
    matched_pairs: list[
        tuple[TemplateLocation, TemplateLocation, bool, bool]
    ] = []
    for (
        section,
        table,
        row,
        paragraph_index,
        cell_index,
        cell_count,
        first_paragraph,
        last_paragraph,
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
        # 即使位於 Fallback，文字方塊內標記仍須明確提示修法。
        for textbox in paragraph._p.iter(qn("w:txbxContent")):
            box_text = "".join(
                node.text or ""
                for node in textbox.iter()
                if node.tag in {qn("w:t"), qn("w:delText")}
            )
            if "{{" in box_text:
                raise TemplateSyntaxError(
                    "MARKER_IN_TEXT_BOX",
                    TemplateLocation(
                        section,
                        table,
                        row,
                        paragraph_index,
                        box_text.strip()[:80],
                    ),
                )
        consumed = [False] * len(text)
        for match in BLOCK_RE.finditer(text):
            start, end = match.span()
            if any(index in forbidden for index in range(start, end)):
                raise TemplateSyntaxError("UNSUPPORTED_BOUNDARY", location)
            consumed[start:end] = [True] * (end - start)
            kind, name = match.groups()
            name = name.strip()
            if name not in allowed_blocks:
                raise TemplateSyntaxError("UNKNOWN_BLOCK", location)
            if kind == "#":
                valid_opening = (
                    cell_index == 0
                    and first_paragraph
                    and _only_block_markers(text[:start], "#")
                )
                stack.append((name, location, valid_opening))
                if len(stack) > MAX_BLOCK_DEPTH:
                    raise TemplateSyntaxError(
                        "BLOCK_NESTING_TOO_DEEP", location
                    )
                blocks.append(TemplateMarker("block_start", name, location))
            else:
                if not stack or stack[-1][0] != name:
                    raise TemplateSyntaxError("UNMATCHED_BLOCK", location)
                _, opening, valid_opening = stack.pop()
                valid_closing = (
                    cell_count is not None
                    and cell_index == cell_count - 1
                    and last_paragraph
                    and _only_block_markers(text[end:], "/")
                )
                matched_pairs.append(
                    (
                        opening,
                        location,
                        valid_opening,
                        valid_closing,
                    )
                )
                blocks.append(TemplateMarker("block_end", name, location))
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
        if any(
            not consumed[i] and text[i : i + 2] in ("{{", "}}")
            for i in range(len(text))
        ):
            raise TemplateSyntaxError("MALFORMED_MARKER", location)
    if stack:
        raise TemplateSyntaxError("UNMATCHED_BLOCK", stack[-1][1])
    if missing := set(required_fields) - seen_fields:
        raise TemplateSyntaxError(
            "MISSING_REQUIRED_FIELD",
            TemplateLocation(
                "主文件", None, None, None, ", ".join(sorted(missing))
            ),
        )
    for opening, closing, valid_opening, valid_closing in matched_pairs:
        if (
            opening.table is None
            or closing.table is None
            or opening.section != closing.section
            or opening.table != closing.table
            or opening.row != closing.row
            or not valid_opening
            or not valid_closing
        ):
            raise TemplateSyntaxError("BLOCK_MUST_WRAP_ONE_ROW", opening)
    return TemplateSyntax(tuple(fields), tuple(blocks))
