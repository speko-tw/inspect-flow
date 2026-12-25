"""RPT-R06：純 DOCX 標記解析與驗證，供 T4 與 T6 共用。"""

from __future__ import annotations

import logging
import re
import zipfile
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from difflib import get_close_matches
from importlib import import_module
from io import BytesIO
from typing import BinaryIO

from docx import Document
from docx.exceptions import PythonDocxError
from docx.opc.exceptions import OpcError
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

from app.report_template_contents import (
    find_unsupported_content,
    link_target_allowed,
)
from app.report_template_pages import container_blocks, page_ranges

etree = import_module("lxml.etree")
logger = logging.getLogger(__name__)

# 匯入拒絕必須讓管理者知道下一步，service 與 API 共用同一份修法。
TEMPLATE_ERROR_HINTS = {
    "MARKER_IN_TEXT_BOX": "請把標記移到一般段落或表格",
    "UNSUPPORTED_BOUNDARY": (
        "請接受或拒絕所有追蹤修訂後再上傳；"
        "請移除標記上的超連結，並把完整標記放在同一儲存格的同一段落"
    ),
    "UNKNOWN_BLOCK": "請把區塊名稱改成「項次」或「照片」",
    "BLOCK_NESTING_TOO_DEEP": "請減少區塊巢狀層數，最多保留三層",
    "UNMATCHED_BLOCK": (
        "請補齊同名的 {{#區塊}} 與 {{/區塊}}，並由內向外依序關閉"
    ),
    "UNKNOWN_FIELD": "請依欄位目錄更正標記名稱，名稱須逐字相同",
    "MALFORMED_MARKER": (
        "請把完整的 {{欄位}} 放在同一儲存格的同一段落，並補齊大括號"
    ),
    "MISSING_REQUIRED_FIELD": "請加入 {{工程名稱}} 與 {{文件編號}} 標記",
    "BLOCK_MUST_WRAP_ONE_ROW": (
        "請把 {{#項次}} 或 {{#照片}} 移到該列第一格第一段開頭，"
        "同名結束標記移到最後一格最後一段結尾，完整包住同一列"
    ),
    "UNSUPPORTED_TABLE_STRUCTURE": (
        "請移除表格列或儲存格上的內容控制項與自訂 XML 包裝，"
        "並接受或拒絕所有追蹤修訂後再上傳"
    ),
    "TEMPLATE_PACKAGE_TOO_COMPLEX": "請移除不必要的內嵌物件後重新儲存 DOCX",
    "TEMPLATE_PACKAGE_TOO_LARGE": "請壓縮圖片並移除不必要的內容後重新上傳",
    "TEMPLATE_PACKAGE_COMPRESSION_RATIO": (
        "請移除大量重複內容，並用 Word 重新儲存 DOCX 後上傳"
    ),
    "TEMPLATE_PACKAGE_PATH": "請用 Word 另存為新的 DOCX 後重新上傳",
    "TEMPLATE_INVALID_RELATIONSHIPS": (
        "請用 Word 修復文件，另存為新的 DOCX 後重新上傳"
    ),
    "TEMPLATE_EXTERNAL_RELATIONSHIP": (
        "請移除外部連結的圖片、物件或樣板，改為內嵌內容後上傳"
    ),
    "TEMPLATE_UNSAFE_HYPERLINK": (
        "請移除檔案或網路共用連結；超連結只允許 http、https、mailto 或相對路徑"
    ),
    "INVALID_DOCX_PACKAGE": "請用 Word 開啟並另存為有效的 DOCX 後重新上傳",
    "TEMPLATE_HAS_MACRO": (
        "這份檔案含有巨集，不能當樣板。請用 Word 開啟後另存新檔，"
        "類型選「Word 文件 (*.docx)」，再上傳新的檔案"
    ),
    "TEMPLATE_EMBEDDED_FILE": (
        "這份檔案裡夾帶了其他檔案，例如 Excel 表格、網頁內容、影片或表單"
        "控制項。請在 Word 刪掉它，需要顯示的部分改貼成圖片，另存新檔後再上傳"
    ),
    "TEMPLATE_LINKED_FIELD": (
        "樣板裡有會連到其他程式或檔案的欄位，請在 Word 刪除或改成一般文字。"
    ),
    "TEMPLATE_UNSUPPORTED_CONTENT": (
        "這份檔案含有系統不支援的內容。請在 Word 開一份空白文件，把需要的"
        "文字、表格與圖片複製過去，另存成 .docx 後再上傳"
    ),
    "TEMPLATE_TOO_LARGE": "請壓縮圖片或刪減內容，讓 DOCX 不超過 10 MiB",
    "ITEM_FIELD_IN_HEADER": (
        "頁首與頁尾每一頁都相同，放不了各查核項目不同的內容；"
        "請把這個欄位移到內文，例如檢查表最上方的表格"
    ),
    "FIELD_NOT_AVAILABLE": (
        "系統目前沒有這個欄位的資料，印出來會是空白，請先拿掉；"
        "Logo、表單編號這類固定內容請直接放進 Word"
    ),
    "INVALID_TEMPLATE_NAME": (
        "名稱請填 1 到 200 個看得見的字，不能有換行或控制字元；"
        "說明最多 2000 字"
    ),
    "INVALID_CHANGE_NOTE": "「這版改了什麼」最多 500 字，不能有控制字元",
    "TEMPLATE_METADATA_CHANGED": (
        "有人剛改過這份樣板的名稱或說明，你的修改還沒存進去；"
        "請載入最新內容後再改一次"
    ),
    "PHOTO_FIELD_OUTSIDE_BLOCK": (
        "請把照片欄位放進 {{#照片}} 與 {{/照片}} 包住的表格列，"
        "放在外面產不出照片"
    ),
    "POINT_FIELD_OUTSIDE_BLOCK": (
        "請把這個欄位放進 {{#項次}} 與 {{/項次}} 包住的表格列，"
        "放在外面會印成空白"
    ),
    "CONTINUOUS_SECTION_ON_ITEM_PAGE": (
        "這一頁放了分項、檢查人員等欄位，會依查核項目各印一張；中間有不換頁的"
        "「接續本頁」分節，表頭和檢查項次會對不上。請刪掉這個分節符號"
        "（在 Word 開啟「顯示/隱藏編輯標記」就看得到）；要分成兩頁就改用"
        "分頁符號，後一頁也要放分項等欄位，才會各印一張"
    ),
    "ITEM_PAGE_MISMATCH": (
        "套上資料後，查核項目的表頭和檢查項次對不上；"
        "請把表頭欄位和檢查項次放在同一頁，中間不要有分頁或分節符號"
    ),
    "PREVIEW_RENDER_FAILED": (
        "這份樣板套上資料時失敗，請對照欄位清單檢查標記後重新上傳"
    ),
    "NESTED_TRANSACTION_UNSUPPORTED": "請結束目前交易後重新匯入樣板",
    "TEMPLATE_NOT_FOUND": "請重新整理樣板清單並選擇現有樣板",
    "TEMPLATE_VERSION_NOT_FOUND": "請重新整理版本清單並選擇現有版本",
    "VERSION_OWNER_MISMATCH": "請選擇屬於目前樣板的版本後再啟用",
    "TEMPLATE_NAME_CONFLICT": "請使用其他樣板名稱，或選擇原樣板新增版本",
    "TEMPLATE_VERSION_ACTIVE": "使用中的版本不能移除",
    "TEMPLATE_VERSION_REMOVED": "這個版本已移除，請改用目前使用中的版本",
    "TEMPLATE_VERSION_BUSY": (
        "有人正在用這版樣板產生、核發、預覽或下載檔案，請稍後再試"
    ),
    "TEMPLATE_VERSION_IMPACT_CHANGED": (
        "未核發報告數或替代版本已變更，請重新確認"
    ),
    "TEMPLATE_ACTIVE_VERSION_REQUIRED": "樣板需先有可用的使用中版本",
    "IDEMPOTENCY_KEY_REUSED": "上傳識別碼已用於不同檔案，請重新選取檔案",
    "TEMPLATE_VERSION_CONFLICT": "請重新整理版本清單後再匯入一次",
    "TEMPLATE_STORAGE_KEY_INVALID": "請重新匯入樣板，建立可讀取的新版本",
    "TEMPLATE_STORAGE_FILE_NOT_FOUND": "請重新匯入樣板，建立可讀取的新版本",
}

MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
MAX_BLOCK_DEPTH = 3
# 一次列出的問題上限；再多也該先改完這些，避免回應過大。
MAX_TEMPLATE_ISSUES = 50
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


_WHOLE_MARKER_RE = re.compile(r"\{\{[^{}]*\}\}")


_PARTIAL_MARKER_RE = re.compile(r"[^{}]{0,20}")


def _trim_to(text: str, start: int, cut: int) -> int:
    """往前截到 start；前面沒有任何文字時，保留原截點。"""
    return start if text[:start].strip() else cut


def excerpt_text(text: str, limit: int) -> str:
    """截取位置說明；不切在 {{標記}} 中間，截斷處以「…」表示。"""
    text = text.strip()
    if len(text) <= limit:
        return text
    cut = limit
    for marker in _WHOLE_MARKER_RE.finditer(text):
        if marker.start() < cut < marker.end():
            cut = _trim_to(text, marker.start(), cut)
            break
    else:
        # 只有緊鄰截點、看起來像被截斷的 {{名稱（中間沒有大括號、名稱不長）
        # 才往前截；漏打大括號的一般段落維持原截點，不能截成空白。
        opened = text.rfind("{{", 0, cut + 1)
        if (
            opened != -1
            and _PARTIAL_MARKER_RE.fullmatch(text[opened + 2 : cut])
            and text.find("}}", opened, cut) == -1
        ):
            cut = _trim_to(text, opened, cut)
    return text[:cut].rstrip() + "…"


@dataclass(frozen=True)
class TemplateLocation:
    """指出標記所在文件區段及附近文字，供匯入錯誤與稽核使用。"""

    section: str
    table: int | None
    row: int | None
    paragraph: int | None
    nearby_text: str

    def __str__(self) -> str:
        if self.table is not None:
            place = f"表 {self.table}"
            if self.row is not None:
                place += f" 第 {self.row} 列"
        else:
            place = f"段落 {self.paragraph}"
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


@dataclass(frozen=True)
class PlacementRules:
    """欄位可以放在哪裡；檢查通過的樣板，產製時不得默默印成空白。"""

    # 欄位 → 只能放在哪個重複區塊內。
    blocks: Mapping[str, str]
    # 隨查核項目不同的欄位；放在內文會逐項目列印，頁首頁尾則無法。
    item_fields: frozenset[str] = frozenset()
    # 目錄有列、但還沒有資料來源的欄位。
    unavailable: frozenset[str] = frozenset()


@dataclass(frozen=True)
class TemplateIssue:
    """一個要改的地方：哪個標記、在哪裡，以及可直接貼上的建議寫法。"""

    code: str
    location: TemplateLocation
    marker: str
    suggestion: str | None = None

    @property
    def hint(self) -> str:
        """這類問題的修法。"""
        if self.code == "MISSING_REQUIRED_FIELD" and self.marker.startswith(
            "{{"
        ):
            # 只缺一個時只提缺的那個，別把已經放好的也一起叫人加。
            return f"請加入 {self.marker} 標記"
        return TEMPLATE_ERROR_HINTS[self.code]


class TemplateSyntaxError(ValueError):
    """DOCX 樣板語法無效；`issues` 依文件順序列出全部要改的地方。

    `code`、`location` 固定是第一個問題，供只需要一個原因的呼叫端使用。
    """

    def __init__(
        self,
        code: str,
        location: TemplateLocation,
        issues: Iterable[TemplateIssue] = (),
    ) -> None:
        self.code = code
        self.location = location
        self.issues = tuple(issues) or (
            TemplateIssue(code, location, location.nearby_text),
        )
        self.hint = (
            self.issues[0].hint
            if self.issues[0].code == code
            else TEMPLATE_ERROR_HINTS[code]
        )
        super().__init__(f"{code}: {location}；{self.hint}")


class TemplatePackageError(ValueError):
    """封裝 DOCX 套件錯誤，保留 API 可辨識的安全代碼。"""

    def __init__(self, code: str) -> None:
        self.code = code
        self.hint = TEMPLATE_ERROR_HINTS[code]
        super().__init__(f"{code}；{self.hint}")


def _iter_container(container, section: str, next_table, context=None):
    """依 XML 順序走訪；合併格只在根儲存格所屬列產出一次。"""
    children = list(container_blocks(container._element))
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
            # python-docx 只列出直接子列與子格；包裝結構會被靜默略過。
            for node in child.iter():
                parent_tag = {
                    qn("w:tr"): qn("w:tbl"),
                    qn("w:tc"): qn("w:tr"),
                }.get(node.tag)
                if parent_tag and node.getparent().tag != parent_tag:
                    raise TemplateSyntaxError(
                        "UNSUPPORTED_TABLE_STRUCTURE",
                        TemplateLocation(
                            section,
                            table_number,
                            None,
                            None,
                            "表格列或儲存格含不支援的包裝結構",
                        ),
                    )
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
                    if relationship.get("TargetMode", "").lower() != (
                        "external"
                    ):
                        continue
                    if relationship.get("Type") not in hyperlink_types:
                        raise TemplatePackageError(
                            "TEMPLATE_EXTERNAL_RELATIONSHIP"
                        )
                    if not link_target_allowed(relationship.get("Target", "")):
                        raise TemplatePackageError("TEMPLATE_UNSAFE_HYPERLINK")
            unsupported = find_unsupported_content(archive)
            if unsupported is not None:
                raise TemplatePackageError(unsupported)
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
    placement: PlacementRules | None = None,
    max_bytes: int = MAX_TEMPLATE_BYTES,
) -> TemplateSyntax:
    """驗證 DOCX 標記並回傳 renderer 可用的純 mapping 資料。

    ``placement`` 檢查欄位放的位置印不印得出內容；只在匯入時檢查，不影響
    已經存入的樣板。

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
            document,
            allowed_fields,
            allowed_blocks,
            required_fields,
            placement or PlacementRules({}),
        )
    except TemplateSyntaxError:
        raise
    except (PythonDocxError, OpcError, etree.Error, KeyError, RecursionError):
        logger.exception("DOCX 樣板結構解析失敗")
        raise TemplatePackageError("INVALID_DOCX_PACKAGE") from None


def _only_block_markers(text: str, kind: str) -> bool:
    """同列巢狀邊界只允許連續的同方向標記及空白。"""
    remainder = BLOCK_RE.sub(
        lambda match: "" if match.group(1) == kind else match.group(0), text
    )
    return not remainder.strip()


# 現場常見但不在欄位目錄的叫法；只用來提示，不當別名接受（RPT-R08）。
_FIELD_SYNONYMS = {
    "案名": "工程名稱",
    "專案名稱": "工程名稱",
    "專案": "工程名稱",
    "工程": "工程名稱",
    "編號": "文件編號",
    "報告編號": "文件編號",
    "日期": "報告日期",
    "製表日期": "報告日期",
    "客戶": "業主",
    "位置": "查核位置",
    "檢查日期": "查核日期",
    "檢查員": "檢查人員",
    "檢查結果": "結果",
    "判定": "結果",
    "實測值": "實際情形",
    "檢查標準": "標準",
    "檢查項目": "項次名稱",
    "廠商": "承包商",
    "簽名": "簽名欄",
    "照片說明": "照片註記",
}


def _suggest_field(name: str, allowed: Iterable[str]) -> str | None:
    """替認不得的欄位找一個相近的正式名稱；找不到就不猜。"""
    names = sorted(allowed)
    synonym = _FIELD_SYNONYMS.get(name)
    if synonym in names:
        return synonym
    close = get_close_matches(name, names, n=1, cutoff=0.6)
    if close:
        return close[0]
    # 「報告日」少一個字、「工程名稱欄」多一個字：互相包含也算相近。
    contained = [
        item
        for item in names
        if len(name) >= 2 and len(item) >= 2 and (name in item or item in name)
    ]
    return min(contained, key=len) if contained else None


def _own_text(element) -> str:
    """段落或表格列自己的文字；儲存格內的巢狀表格不算在外層。"""
    if element.tag == qn("w:tr"):
        return "".join(
            _own_text(block)
            for cell in element.findall(qn("w:tc"))
            for block in container_blocks(cell)
            if block.tag == qn("w:p")
        )
    return "".join(
        node.text or "" for node in _paragraph_text_nodes(element)
    ).translate(SMART_QUOTES)


def uses_item_fields(elements, names: Iterable[str]) -> bool:
    """這些內容是否在重複列之外用了隨查核項目不同的欄位。"""
    for paragraph in (p for item in elements for p in item.iter(qn("w:p"))):
        used = {
            match.group(1).strip()
            for match in FIELD_RE.finditer(_own_text(paragraph))
        }
        # 重複列自己會帶出所屬的查核項目。
        if not used.isdisjoint(names) and not any(
            BLOCK_RE.search(_own_text(row))
            for row in paragraph.iterancestors(qn("w:tr"))
        ):
            return True
    return False


def _open_blocks(before: list[str], text: str) -> list[str]:
    """這段文字結束時還開著的區塊；同一段可能先關閉、後面才放欄位。"""
    names = list(before)
    for match in BLOCK_RE.finditer(text):
        name = match.group(2).strip()
        if match.group(1) == "#":
            names.append(name)
        elif name in names:
            names.remove(name)
    return names


class _TooManyIssuesError(Exception):
    """問題數已達上限，後面的內容不必再查。"""


class _IssueCollector:
    """依文件順序收集問題；達上限就停止走訪。"""

    def __init__(self) -> None:
        self.items: list[TemplateIssue] = []

    def add(
        self,
        code: str,
        location: TemplateLocation,
        marker: str,
        suggestion: str | None = None,
    ) -> None:
        self.items.append(TemplateIssue(code, location, marker, suggestion))
        if len(self.items) >= MAX_TEMPLATE_ISSUES:
            raise _TooManyIssuesError


def _parse_document(
    document, allowed_fields, allowed_blocks, required_fields, placement
):
    """走訪整份文件並一次收集全部問題；有任何問題就不通過。

    只有表格結構本身讀不下去時才提早停：之後的內容無法判斷，硬猜會列出
    不存在的問題。
    """
    fields: list[TemplateMarker] = []
    blocks: list[TemplateMarker] = []
    issues = _IssueCollector()
    try:
        _collect_document(
            document,
            allowed_fields,
            allowed_blocks,
            required_fields,
            placement,
            fields,
            blocks,
            issues,
        )
    except _TooManyIssuesError:
        pass
    except TemplateSyntaxError as exc:
        issues.items.extend(exc.issues)
    if issues.items:
        first = issues.items[0]
        raise TemplateSyntaxError(first.code, first.location, issues.items)
    return TemplateSyntax(tuple(fields), tuple(blocks))


def _collect_document(
    document,
    allowed_fields,
    allowed_blocks,
    required_fields,
    placement: PlacementRules,
    fields: list[TemplateMarker],
    blocks: list[TemplateMarker],
    issues: _IssueCollector,
) -> None:
    """在受控套件邊界內驗證段落與成對區塊，逐項記下問題。"""
    seen_fields: set[str] = set()
    stack: list[tuple[str, TemplateLocation, bool]] = []
    matched_pairs: list[
        tuple[str, TemplateLocation, TemplateLocation, bool, bool]
    ] = []
    # 區塊標記本身寫錯時不能判斷位置，最後才決定要不要列。
    misplaced: list[tuple[str, TemplateLocation, str | None]] = []
    # 分節所在的段落通常是空的，要用前面的文字說明位置。
    sections_at: dict[object, TemplateLocation] = {}
    previous_text = ""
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
            excerpt_text(text, 80) or "（空段落）",
        )
        previous_text = text.strip() or previous_text
        if paragraph._p.find(qn("w:pPr") + "/" + qn("w:sectPr")) is not None:
            sections_at[paragraph._p] = TemplateLocation(
                section,
                table,
                row,
                paragraph_index,
                f"在「{excerpt_text(previous_text, 40)}」後面",
            )
        # 即使位於 Fallback，文字方塊內標記仍須明確提示修法。
        reported_boxes: set[str] = set()
        for textbox in paragraph._p.iter(qn("w:txbxContent")):
            box_text = "".join(
                node.text or ""
                for node in textbox.iter()
                if node.tag in {qn("w:t"), qn("w:delText")}
            )
            # Word 會替同一個文字方塊另存一份相容副本，只列一次。
            if "{{" in box_text and box_text not in reported_boxes:
                reported_boxes.add(box_text)
                nearby = excerpt_text(box_text, 80)
                issues.add(
                    "MARKER_IN_TEXT_BOX",
                    TemplateLocation(
                        section, table, row, paragraph_index, nearby
                    ),
                    nearby,
                )
        consumed = [False] * len(text)
        opened_before = [item[0] for item in stack]
        for match in BLOCK_RE.finditer(text):
            start, end = match.span()
            consumed[start:end] = [True] * (end - start)
            marker = match.group(0)
            kind, name = match.groups()
            name = name.strip()
            if any(index in forbidden for index in range(start, end)):
                issues.add("UNSUPPORTED_BOUNDARY", location, marker)
            if name not in allowed_blocks:
                similar = _suggest_field(name, allowed_blocks)
                issues.add(
                    "UNKNOWN_BLOCK",
                    location,
                    marker,
                    f"{{{{{kind}{similar}}}}}" if similar else None,
                )
                continue
            if kind == "#":
                valid_opening = (
                    cell_index == 0
                    and first_paragraph
                    and _only_block_markers(text[:start], "#")
                )
                stack.append((name, location, valid_opening))
                if len(stack) > MAX_BLOCK_DEPTH:
                    issues.add("BLOCK_NESTING_TOO_DEEP", location, marker)
                blocks.append(TemplateMarker("block_start", name, location))
                continue
            if not stack or stack[-1][0] != name:
                outer = [i for i, item in enumerate(stack) if item[0] == name]
                issues.add(
                    "UNMATCHED_BLOCK",
                    location,
                    marker,
                    None if outer else f"{{{{#{name}}}}}",
                )
                # 對應的開頭在更外層（交錯關閉）：只收掉那一個，內層的
                # 仍等自己的結尾，才不會把一個錯誤算成好幾個。
                if outer:
                    stack.pop(outer[-1])
                continue
            _, opening, valid_opening = stack.pop()
            valid_closing = (
                cell_count is not None
                and cell_index == cell_count - 1
                and last_paragraph
                and _only_block_markers(text[end:], "/")
            )
            matched_pairs.append(
                (name, opening, location, valid_opening, valid_closing)
            )
            blocks.append(TemplateMarker("block_end", name, location))
        for match in FIELD_RE.finditer(text):
            start, end = match.span()
            consumed[start:end] = [True] * (end - start)
            marker = match.group(0)
            name = match.group(1).strip()
            if any(index in forbidden for index in range(start, end)):
                issues.add("UNSUPPORTED_BOUNDARY", location, marker)
            if name not in allowed_fields:
                similar = _suggest_field(name, allowed_fields)
                issues.add(
                    "UNKNOWN_FIELD",
                    location,
                    marker,
                    f"{{{{{similar}}}}}" if similar else None,
                )
                continue
            seen_fields.add(name)
            fields.append(TemplateMarker("field", name, location))
            if name in placement.unavailable:
                issues.add("FIELD_NOT_AVAILABLE", location, marker)
                continue
            opened = _open_blocks(opened_before, text[:start])
            block = placement.blocks.get(name)
            if block and block not in opened:
                misplaced.append((name, location, block))
            elif (
                name in placement.item_fields
                and not opened
                and section != "主文件"
            ):
                misplaced.append((name, location, None))
        broken = [
            i
            for i in range(len(text))
            if not consumed[i] and text[i : i + 2] in ("{{", "}}")
        ]
        if broken:
            # 同一段的殘缺大括號通常是同一個標記，只列一次。
            start = broken[0]
            snippet = text[max(0, start - 8) : start + 16].strip()
            issues.add("MALFORMED_MARKER", location, snippet)
    for name, opening, _ in reversed(stack):
        issues.add(
            "UNMATCHED_BLOCK",
            opening,
            f"{{{{#{name}}}}}",
            f"{{{{/{name}}}}}",
        )
    for name in sorted(set(required_fields) - seen_fields):
        issues.add(
            "MISSING_REQUIRED_FIELD",
            TemplateLocation("主文件", None, None, None, name),
            f"{{{{{name}}}}}",
            f"{{{{{name}}}}}",
        )
    for name, opening, closing, valid_opening, valid_closing in matched_pairs:
        if (
            opening.table is None
            or closing.table is None
            or opening.section != closing.section
            or opening.table != closing.table
            or opening.row != closing.row
            or not valid_opening
            or not valid_closing
        ):
            issues.add("BLOCK_MUST_WRAP_ONE_ROW", opening, f"{{{{#{name}}}}}")
    # 區塊標記本身就寫錯時，先請使用者修好區塊，不把同一個錯誤再算一次。
    broken_blocks = {
        issue.marker.strip("{}#/ ")
        for issue in issues.items
        if issue.code == "UNMATCHED_BLOCK"
    }
    if any(issue.code == "UNKNOWN_BLOCK" for issue in issues.items):
        broken_blocks |= set(allowed_blocks)
    for name, location, block in misplaced:
        if block is None:
            issues.add("ITEM_FIELD_IN_HEADER", location, f"{{{{{name}}}}}")
        elif block not in broken_blocks:
            issues.add(
                "PHOTO_FIELD_OUTSIDE_BLOCK"
                if block == "照片"
                else "POINT_FIELD_OUTSIDE_BLOCK",
                location,
                f"{{{{{name}}}}}",
                f"{{{{#{block}}}}}{{{{{name}}}}}{{{{/{block}}}}}",
            )
    if placement.item_fields:
        for page in page_ranges(document._body):
            if uses_item_fields(page.elements, placement.item_fields):
                for element in page.inner_sections:
                    issues.add(
                        "CONTINUOUS_SECTION_ON_ITEM_PAGE",
                        sections_at[element],
                        "分節符號（接續本頁）",
                    )
