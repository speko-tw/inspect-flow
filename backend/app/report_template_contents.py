"""RPT-R06、RPT-AC34：樣板 Word 檔裡可以放哪些內容。

樣板只需要文字、表格、圖片與版面設定。採允許清單：關聯種類、檔案宣告
的內容類型、內文引用的元素都要在清單內，不認得的一律退回並說明怎麼移除。
清單依 Word 與 LibreOffice 實際存出的檔案訂定，含常見的公司敏感度標籤、
增益集面板、圖示、圖表與流程圖。
"""

from __future__ import annotations

import posixpath
from importlib import import_module
from urllib.parse import unquote
from zipfile import ZipFile

etree = import_module("lxml.etree")

HAS_MACRO = "TEMPLATE_HAS_MACRO"
EMBEDDED_FILE = "TEMPLATE_EMBEDDED_FILE"
UNSUPPORTED = "TEMPLATE_UNSUPPORTED_CONTENT"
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


class _ContentError(Exception):
    """找到第一個不能收的內容；代碼對應給使用者的說明。"""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


class _ElementScanner:
    """只看元素名稱、不建立整棵樹，大檔案也不占記憶體。"""

    def start(self, tag: str, _attributes: object) -> None:
        if tag in _EMBEDDED_ELEMENTS:
            raise _ContentError(EMBEDDED_FILE)

    def doctype(self, *_: object) -> None:
        # Office 存出的檔案沒有 DTD。
        raise _ContentError(UNREADABLE)

    def close(self) -> None:
        return None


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
        if _is_xml(types(lowered)):
            etree.fromstring(
                archive.read(name),
                etree.XMLParser(
                    target=_ElementScanner(),
                    resolve_entities=False,
                    no_network=True,
                    load_dtd=False,
                ),
            )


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
        target = unquote(relation.get("Target", "")).replace("\\", "/")
        path = posixpath.normpath(
            target.lstrip("/")
            if target.startswith("/")
            else posixpath.join(folder, target)
        ).lower()
        content_type = types(path) if path in names else None
        if not _relation_allowed(kind, folder + filename, content_type):
            raise _ContentError(_reason(kind))


def _relation_allowed(kind: str, source: str, content_type) -> bool:
    if kind == _HYPERLINK_RELATION:
        return True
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
    # 找不到檔案時由後續的讀檔步驟回報，這裡不重複判斷。
    return content_type is None or allowed(content_type)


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
