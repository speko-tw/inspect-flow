"""RPT-R06、RPT-AC34：樣板 Word 檔裡可以放哪些內容。

樣板只需要文字、表格、圖片與版面設定。採允許清單：關聯種類、檔案宣告
的內容類型、內文引用的元素、Word 欄位都要在清單內，不認得的一律退回並
說明怎麼移除。清單依 Word 與 LibreOffice 實際存出的檔案訂定，含常見的
公司敏感度標籤、增益集面板、圖示、圖表與流程圖。
"""

from __future__ import annotations

import posixpath
import re
from dataclasses import dataclass, field
from importlib import import_module
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

etree = import_module("lxml.etree")

HAS_MACRO = "TEMPLATE_HAS_MACRO"
EMBEDDED_FILE = "TEMPLATE_EMBEDDED_FILE"
UNSUPPORTED = "TEMPLATE_UNSUPPORTED_CONTENT"
LINKED_FIELD = "TEMPLATE_LINKED_FIELD"
UNSAFE_LINK = "TEMPLATE_UNSAFE_HYPERLINK"
UNREADABLE = "INVALID_DOCX_PACKAGE"

_CONTENT_TYPES = "[Content_Types].xml"
_OFFICE = (
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
)
_PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships/"
_MICROSOFT = "http://schemas.microsoft.com/office/"

# 內容是 XML 的關聯。
_XML_RELATIONS = frozenset(
    {
        _PACKAGE + "metadata/core-properties",
        *(
            _OFFICE + name
            for name in (
                "officeDocument",
                "extended-properties",
                "custom-properties",
                "styles",
                "settings",
                "webSettings",
                "fontTable",
                "theme",
                "themeOverride",
                "numbering",
                "footnotes",
                "endnotes",
                "comments",
                "header",
                "footer",
                "customXml",
                "customXmlProps",
                "glossaryDocument",
                "keyMapCustomizations",
                "chart",
                "chartUserShapes",
                "diagramData",
                "diagramLayout",
                "diagramQuickStyle",
                "diagramColors",
            )
        ),
        *(
            _MICROSOFT + name
            for name in (
                "2007/relationships/stylesWithEffects",
                "2007/relationships/diagramDrawing",
                "2011/relationships/people",
                "2011/relationships/commentsExtended",
                "2011/relationships/chartStyle",
                "2011/relationships/chartColorStyle",
                "2011/relationships/webextension",
                "2011/relationships/webextensiontaskpanes",
                "2014/relationships/chartEx",
                "2016/09/relationships/commentsIds",
                "2018/08/relationships/commentsExtensible",
                "2019/05/relationships/documenttasks",
                "2020/02/relationships/classificationlabels",
                "2020/10/relationships/intelligence",
            )
        ),
    }
)
_IMAGE_RELATIONS = frozenset(
    {
        _PACKAGE + "metadata/thumbnail",
        _OFFICE + "image",
        _MICROSOFT + "2007/relationships/hdphoto",
    }
)
_FONT_RELATION = _OFFICE + "font"
_PRINTER_RELATION = _OFFICE + "printerSettings"
# 圖表自己的數據表；直接插在內文的 Excel 物件也用這種關聯，所以要看來源。
_CHART_DATA_RELATION = _OFFICE + "package"
_HYPERLINK_RELATION = _OFFICE + "hyperlink"

# 說得出名稱的內容給專屬說明；其餘用通用說明。
_MACRO_WORDS = ("vbaproject", "vbadata", "macroenabled")
_EMBEDDED_NAMES = frozenset(
    {
        "aFChunk",
        "oleObject",
        "package",
        "control",
        "activeXControlBinary",
        "subDocument",
        "frame",
        "audio",
        "video",
        "media",
        "model3d",
    }
)
_WORD_NAMESPACES = (
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "http://purl.oclc.org/ooxml/wordprocessingml/main",
)
# 內文要求併入或執行其他檔案的元素；不論用哪種關聯都不接受。
_EMBEDDED_ELEMENTS = frozenset(
    {
        *(
            f"{{{namespace}}}{name}"
            for namespace in _WORD_NAMESPACES
            for name in ("altChunk", "subDoc", "control")
        ),
        "{urn:schemas-microsoft-com:office:office}OLEObject",
    }
)
# 合併列印的主文件開啟時會去找資料來源；報告資料一律由系統帶入。
_UNSUPPORTED_ELEMENTS = frozenset(
    f"{{{namespace}}}mailMerge" for namespace in _WORD_NAMESPACES
)

# 樣板可以用的 Word 欄位：頁碼、日期、文件屬性、目錄與索引、交互參照、
# 編號、算式與條件、表單核取方塊等，內容都來自這份文件自己。欄位會留在
# 交付給業主的 Word 裡，所以其他種類一律退回。
_ALLOWED_FIELDS = frozenset(
    (
        "PAGE NUMPAGES SECTION SECTIONPAGES NUMWORDS NUMCHARS REVNUM "
        "DATE TIME CREATEDATE SAVEDATE PRINTDATE EDITTIME "
        "TITLE SUBJECT AUTHOR KEYWORDS COMMENTS LASTSAVEDBY FILENAME "
        "FILESIZE TEMPLATE INFO DOCPROPERTY DOCVARIABLE "
        "USERNAME USERINITIALS USERADDRESS "
        "TOC TC INDEX XE TOA TA BIBLIOGRAPHY CITATION "
        "REF PAGEREF NOTEREF FTNREF STYLEREF HYPERLINK "
        "SEQ LISTNUM AUTONUM AUTONUMLGL AUTONUMOUT BIDIOUTLINE "
        "IF COMPARE QUOTE SYMBOL EQ ADVANCE SHAPE BARCODE DISPLAYBARCODE "
        "FORMTEXT FORMCHECKBOX FORMDROPDOWN"
    ).split()
)
_FIELD_NAME = re.compile(r'\s*([^\s\\"]*)')
_LINK_ARGUMENT = re.compile(r'"([^"]*)"?|\\([A-Za-z])|([^\s"]+)')
# 這幾個開關後面接的是段落名稱、提示文字與視窗名稱，不是連結目標。
_LINK_SWITCHES = frozenset("lot")
_CURLY_QUOTES = str.maketrans("“”„", '"""')
# 指令裡的圖形或另一個欄位；內容要等更新時才知道。
_COMPUTED = "\ufffc"

_COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006"
_FIELD_TAGS = {
    **{
        f"{{{namespace}}}{name}": kind
        for namespace in _WORD_NAMESPACES
        for kind, names in {
            "mark": "fldChar",
            "simple": "fldSimple",
            "code": "instrText delInstrText",
            "text": "t delText",
            "space": "p tab ptab br cr",
            "object": "sym noBreakHyphen softHyphen drawing pict object",
            "revision": "ins del moveFrom moveTo",
            # 欄位不能跨出這些範圍，各自獨立判斷。
            "story": "txbxContent footnote endnote comment docPartBody",
        }.items()
        for name in names.split()
    },
    f"{{{_COMPATIBILITY}}}Choice": "story",
    f"{{{_COMPATIBILITY}}}Fallback": "story",
}


class _ContentError(Exception):
    """找到第一個不能收的內容；代碼對應給使用者的說明。"""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


@dataclass
class _Field:
    """讀到一半的欄位；指令常被拆成好幾段，讀完才合併判斷。"""

    code: list[str] = field(default_factory=list)
    in_code: bool = True
    revisions: set[tuple[str, ...]] = field(default_factory=set)


class _ElementScanner:
    """依序看元素與欄位、不建立整棵樹，大檔案也不占記憶體。"""

    def __init__(self) -> None:
        self._stories: list[list[_Field]] = [[]]
        self._revisions: list[str] = []
        self._text: list[str] | None = None

    def start(self, tag: str, attributes) -> None:
        if tag in _EMBEDDED_ELEMENTS:
            raise _ContentError(EMBEDDED_FILE)
        if tag in _UNSUPPORTED_ELEMENTS:
            raise _ContentError(UNSUPPORTED)
        if self._text is not None:
            # 文字裡不會再有其他元素；無法確定欄位內容時一律退回。
            raise _ContentError(LINKED_FIELD)
        kind = _FIELD_TAGS.get(tag)
        if kind is None:
            return
        if kind == "mark":
            self._mark(_attribute(tag, attributes, "fldCharType"))
        elif kind in {"code", "text"}:
            self._text = []
        elif kind == "revision":
            self._revisions.append(tag)
        elif kind == "space":
            self._add_code(" ")
        else:
            self._add_code(_COMPUTED)
            if kind == "simple":
                code = _attribute(tag, attributes, "instr")
                if code is None:
                    raise _ContentError(LINKED_FIELD)
                _check_field(code)
            if kind != "object":
                self._stories.append([])

    def data(self, text: str) -> None:
        if self._text is not None:
            self._text.append(text)

    def end(self, tag: str) -> None:
        kind = _FIELD_TAGS.get(tag)
        if kind in {"code", "text"}:
            text = "".join(self._text or ())
            self._text = None
            if not self._add_code(text) and kind == "code" and text.strip():
                # 不在任何欄位裡的指令，不同程式的讀法不同。
                raise _ContentError(LINKED_FIELD)
        elif kind == "revision":
            self._revisions.pop()
        elif kind in {"simple", "story"} and self._stories.pop():
            raise _ContentError(LINKED_FIELD)

    def doctype(self, *_: object) -> None:
        # Office 存出的檔案沒有 DTD。
        raise _ContentError(UNREADABLE)

    def close(self) -> bool:
        """回傳欄位是否都有結尾；提早停下時也會被呼叫，不能在這裡拋錯。"""
        return self._stories == [[]]

    def _add_code(self, text: str) -> bool:
        """目前在欄位指令裡就接上去；不在就回 False。"""
        fields = self._stories[-1]
        if not fields or not fields[-1].in_code:
            return False
        fields[-1].code.append(text)
        fields[-1].revisions.add(tuple(self._revisions))
        return True

    def _mark(self, kind: str | None) -> None:
        fields = self._stories[-1]
        if kind == "begin":
            self._add_code(_COMPUTED)
            fields.append(_Field())
        elif not fields or kind not in {"separate", "end"}:
            raise _ContentError(LINKED_FIELD)
        current = fields[-1]
        current.revisions.add(tuple(self._revisions))
        if kind == "begin":
            return
        if current.in_code:
            _check_field("".join(current.code))
        current.in_code = False
        if kind == "end":
            fields.pop()
            if len(current.revisions) > 1:
                # 只有一部分被插入或刪除：接受修訂後會變成另一個欄位。
                raise _ContentError(LINKED_FIELD)


def _attribute(tag: str, attributes, name: str) -> str | None:
    return attributes.get(f"{tag.partition('}')[0]}}}{name}")


def _check_field(code: str) -> None:
    """RPT-R06：欄位種類要在清單內；超連結另外看連到哪裡。"""
    match = _FIELD_NAME.match(code)
    name = match.group(1).upper() if match else ""
    if not code.strip() or name.startswith("="):
        return
    if name not in _ALLOWED_FIELDS:
        raise _ContentError(LINKED_FIELD)
    if name == "HYPERLINK" and match:
        _check_link(code[match.end() :])


def _check_link(arguments: str) -> None:
    if _COMPUTED in arguments:
        raise _ContentError(UNSAFE_LINK)
    skip = False
    for quoted, switch, bare in _LINK_ARGUMENT.findall(
        arguments.translate(_CURLY_QUOTES)
    ):
        if switch:
            skip = switch.lower() in _LINK_SWITCHES
        elif skip:
            skip = False
        elif not link_target_allowed(quoted or bare):
            raise _ContentError(UNSAFE_LINK)


def link_target_allowed(target: str) -> bool:
    """超連結只能開網頁、寄信，或指向這份文件自己的相對位置。"""
    target = target.strip()
    try:
        scheme = urlsplit(target).scheme.lower()
    except ValueError:
        return False
    return not target.startswith(("\\", "//")) and scheme in {
        "",
        "http",
        "https",
        "mailto",
    }


def find_unsupported_content(archive: ZipFile) -> str | None:
    """回傳第一個不能收的內容代碼；全部可以就回 None。"""
    try:
        _check(archive)
    except _ContentError as exc:
        return exc.code
    except etree.XMLSyntaxError:
        return UNREADABLE
    return None


def _check(archive: ZipFile) -> None:
    names: dict[str, str] = {}
    for name in archive.namelist():
        # 檔名不分大小寫；同名兩份時不同程式會讀到不同內容。
        if names.setdefault(name.lower(), name) != name:
            raise _ContentError(UNREADABLE)
    if len(names) != len(archive.namelist()):
        raise _ContentError(UNREADABLE)
    types = _content_types(archive)
    for lowered, name in names.items():
        if any(word in types(lowered).lower() for word in _MACRO_WORDS):
            raise _ContentError(HAS_MACRO)
        if lowered.endswith(".rels"):
            _check_relations(archive.read(name), lowered, names, types)
    for lowered, name in names.items():
        if not _is_xml(types(lowered)):
            continue
        complete = etree.fromstring(
            archive.read(name),
            etree.XMLParser(
                target=_ElementScanner(),
                resolve_entities=False,
                no_network=True,
                load_dtd=False,
            ),
        )
        if not complete:
            raise _ContentError(LINKED_FIELD)


def _content_types(archive: ZipFile):
    """依 [Content_Types].xml 查檔案宣告的類型；沒有宣告回空字串。"""
    root = etree.fromstring(
        archive.read(_CONTENT_TYPES),
        etree.XMLParser(
            resolve_entities=False, no_network=True, load_dtd=False
        ),
    )
    defaults: dict[str, str] = {}
    overrides: dict[str, str] = {}
    for node in root.iterchildren("{*}Default", "{*}Override"):
        content_type = node.get("ContentType", "")
        if node.get("PartName") is not None:
            overrides[node.get("PartName").lstrip("/").lower()] = content_type
        else:
            defaults[node.get("Extension", "").lower()] = content_type

    def lookup(name: str) -> str:
        return overrides.get(name) or defaults.get(name.rpartition(".")[2], "")

    return lookup


def _is_xml(content_type: str) -> bool:
    kind = content_type.partition(";")[0].strip().lower()
    return kind in {"application/xml", "text/xml"} or (
        kind.startswith("application/")
        and kind.endswith("+xml")
        and kind != "application/xhtml+xml"
    )


def _is_font(content_type: str) -> bool:
    kind = content_type.lower()
    return kind.endswith("obfuscatedfont") or kind.startswith(
        ("application/x-font", "font/")
    )


def _check_relations(content: bytes, rels: str, names, types) -> None:
    folder, _, filename = rels.rpartition("_rels/")
    root = etree.fromstring(
        content,
        etree.XMLParser(
            resolve_entities=False, no_network=True, load_dtd=False
        ),
    )
    for relation in root.iterchildren("{*}Relationship"):
        if relation.get("TargetMode", "").lower() == "external":
            # 外部連結另有檢查，只放行一般超連結。
            continue
        kind = relation.get("Type", "")
        if kind == _HYPERLINK_RELATION:
            continue
        target = relation.get("Target", "")
        # 檔名可以寫成編碼，各程式的讀法不一；找得到的都要合格。
        found = {
            path
            for path in (
                _part_path(folder, target),
                _part_path(folder, unquote(target)),
            )
            if path in names
        }
        for path in found:
            if not _relation_allowed(kind, folder + filename, types(path)):
                raise _ContentError(_reason(kind))
        if not found:
            raise _ContentError(UNREADABLE)


def _part_path(folder: str, target: str) -> str:
    target = target.replace("\\", "/")
    return posixpath.normpath(
        target.lstrip("/")
        if target.startswith("/")
        else posixpath.join(folder, target)
    ).lower()


def _relation_allowed(kind: str, source: str, content_type: str) -> bool:
    if kind in _XML_RELATIONS:
        allowed = _is_xml
    elif kind in _IMAGE_RELATIONS:
        allowed = _is_image
    elif kind == _FONT_RELATION:
        allowed = _is_font
    elif kind == _PRINTER_RELATION:
        allowed = _is_printer_settings
    elif kind == _CHART_DATA_RELATION and source.startswith("word/charts/"):
        allowed = _is_workbook
    else:
        return False
    return allowed(content_type)


def _is_image(content_type: str) -> bool:
    return content_type.lower().startswith("image/")


def _is_printer_settings(content_type: str) -> bool:
    return content_type.lower().endswith(".printersettings")


def _is_workbook(content_type: str) -> bool:
    return content_type.lower().endswith(".spreadsheetml.sheet")


def _reason(kind: str) -> str:
    name = kind.rpartition("/")[2]
    if any(word in name.lower() for word in _MACRO_WORDS):
        return HAS_MACRO
    if name in _EMBEDDED_NAMES:
        return EMBEDDED_FILE
    return UNSUPPORTED
