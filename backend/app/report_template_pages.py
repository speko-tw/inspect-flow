"""RPT-R08：判斷自訂樣板哪些內容在同一頁；上傳檢查與產製共用。"""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from copy import deepcopy
from dataclasses import dataclass
from typing import Any

from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph

_WRAPPERS = {
    qn("w:sdt"),
    qn("w:sdtContent"),
    qn("w:customXml"),
    qn("w:ins"),
    qn("w:del"),
    qn("w:moveFrom"),
    qn("w:moveTo"),
}
# 拆段時兩邊都要保留的格式設定。
_PROPERTIES = {qn("w:pPr"), qn("w:rPr"), qn("w:sdtPr"), qn("w:sdtEndPr")}
_OBJECTS = {qn("w:drawing"), qn("w:pict"), qn("w:object"), qn("w:sym")}
# 這兩種分節不保證換頁，前後內容可能印在同一頁。
_SAME_PAGE_SECTIONS = {"continuous", "nextColumn"}


@dataclass(frozen=True)
class PageRange:
    """作者以分頁隔開的一段主文件；同一範圍的內容要一起重複。"""

    elements: list[Any]
    # 範圍中間、不換頁的分節；所在段落依文件順序列出。
    inner_sections: tuple[Any, ...] = ()


def container_blocks(element) -> Iterator[Any]:
    """展開透明容器，維持 Word 區塊順序與段落編號。"""
    for child in element.iterchildren():
        if child.tag in {qn("w:p"), qn("w:tbl")}:
            yield child
        elif child.tag in _WRAPPERS:
            yield from container_blocks(child)


def expand_blocks(elements: Iterable[Any]) -> Iterator[Any]:
    """展開包住段落或表格的透明容器，維持文件順序。"""
    for element in elements:
        if element.tag in {qn("w:p"), qn("w:tbl")}:
            yield element
        else:
            yield from container_blocks(element)


def page_ranges(body) -> list[PageRange]:
    """以作者自己放的分頁切開主文件；沒有分頁就是一整段。

    分頁符號後面還有文字的段落會先拆開，讓每個範圍都從段落開頭算起。
    """
    root = body._element
    for paragraph in root.findall(qn("w:p")):
        _split_at_page_breaks(paragraph, body)
    same_page = _same_page_sections(root)
    groups: list[list[Any]] = [[]]
    for element in root.iterchildren():
        if element.tag == qn("w:sectPr"):
            continue
        if groups[-1] and _starts_page(element, body):
            groups.append([])
        groups[-1].append(element)
        if _ends_page(element, same_page):
            groups.append([])
    return [_page_range(group, same_page) for group in groups if group]


def start_on_new_page(elements: list[Any], body) -> None:
    """重複列印的第二份起要換頁，且不能多出一張空白頁。

    前一份與這一份的結構相同：看結尾就知道前面有沒有換過頁。
    """
    blocks = list(expand_blocks(elements))
    if not blocks:
        return
    first = _first_paragraph(blocks[0])
    breaks_before = first is not None and _breaks_before(first, body)
    section = _section_of(blocks[-1])
    ends_with_break = _ends_with_page_break(blocks[-1])
    if section is not None:
        # 這一節怎麼開始，由它自己的類型決定，不是前一份的分節符號。
        _set_section_start(section, new_page=not ends_with_break)
    elif not ends_with_break:
        if breaks_before and first is blocks[0]:
            return
        elements[0].addprevious(_page_break())
    if first is not None and breaks_before:
        Paragraph(first, body).paragraph_format.page_break_before = False


def _page_range(elements, same_page) -> PageRange:
    blocks = list(expand_blocks(elements))
    # 最後一段的分節剛好在換頁處，不會把同一頁的內容切開。
    return PageRange(
        elements,
        tuple(
            block
            for block in blocks[:-1]
            if (section := _section_of(block)) is not None
            and section in same_page
        ),
    )


def _same_page_sections(root) -> set[Any]:
    """後面不換頁的分節。換不換頁由「下一節」的類型決定。"""
    sections = [
        node
        for node in root.iter(qn("w:sectPr"))
        if node.getparent().tag in {qn("w:pPr"), qn("w:body")}
    ]
    return {
        section
        for section, following in zip(sections, sections[1:], strict=False)
        if _section_type(following) in _SAME_PAGE_SECTIONS
    }


def _section_type(section) -> str | None:
    kind = section.find(qn("w:type"))
    return None if kind is None else kind.get(qn("w:val"))


def _set_section_start(section, *, new_page: bool) -> None:
    kind = section.find(qn("w:type"))
    if new_page and _section_type(section) not in _SAME_PAGE_SECTIONS:
        return
    if kind is None:
        kind = OxmlElement("w:type")
        # 綱要規定 type 排在頁首頁尾與註腳設定之後、版面設定之前。
        leading = {
            qn("w:headerReference"),
            qn("w:footerReference"),
            qn("w:footnotePr"),
            qn("w:endnotePr"),
        }
        section.insert(sum(node.tag in leading for node in section), kind)
    kind.set(qn("w:val"), "nextPage" if new_page else "continuous")


def _section_of(block):
    if block.tag != qn("w:p"):
        return None
    return block.find(qn("w:pPr") + "/" + qn("w:sectPr"))


def _first_paragraph(block):
    """區塊的第一段；表格看第一格，LibreOffice 把表格前的分頁記在那裡。"""
    if block.tag == qn("w:p"):
        return block
    cell = block.find(qn("w:tr") + "/" + qn("w:tc"))
    first = None if cell is None else next(container_blocks(cell), None)
    return first if first is not None and first.tag == qn("w:p") else None


def _starts_page(element, body) -> bool:
    block = next(expand_blocks([element]), None)
    first = None if block is None else _first_paragraph(block)
    return first is not None and _breaks_before(first, body)


def _breaks_before(element, body) -> bool:
    """段落或它的樣式設了「段落前分頁」。"""
    paragraph = Paragraph(element, body)
    value = paragraph.paragraph_format.page_break_before
    style: Any = paragraph.style
    # 分頁設定常跟著「標題」樣式，不寫在段落本身。
    while value is None and style is not None:
        value = style.paragraph_format.page_break_before
        style = style.base_style
    return bool(value)


def _ends_page(element, same_page) -> bool:
    """這個區塊之後的內容從新的一頁開始。"""
    blocks = list(expand_blocks([element]))
    if not blocks:
        return False
    section = _section_of(blocks[-1])
    return _ends_with_page_break(blocks[-1]) or (
        section is not None and section not in same_page
    )


def _page_breaks(paragraph) -> list[Any]:
    """段落自己的手動分頁；文字方塊內與已刪除的不算。"""
    result = []
    for node in paragraph.iter(qn("w:br")):
        if node.get(qn("w:type")) != "page":
            continue
        for ancestor in node.iterancestors():
            if ancestor.tag in {qn("w:del"), qn("w:moveFrom")}:
                break
            if ancestor.tag == qn("w:p"):
                if ancestor is paragraph:
                    result.append(node)
                break
    return result


def _is_content(node) -> bool:
    return node.tag in _OBJECTS or (
        node.tag == qn("w:t") and bool((node.text or "").strip())
    )


def _content_around(paragraph, line_break) -> tuple[bool, bool]:
    """分頁符號前、後各自有沒有看得見的內容。"""
    before = after = passed = False
    for node in paragraph.iter():
        if node is line_break:
            passed = True
        elif _is_content(node):
            if passed:
                after = True
            else:
                before = True
    return before, after


def _ends_with_page_break(block) -> bool:
    if block.tag != qn("w:p"):
        # 表格裡的分頁符號不會讓後面的內容換頁。
        return False
    breaks = _page_breaks(block)
    return bool(breaks) and not _content_around(block, breaks[-1])[1]


def _split_at_page_breaks(paragraph, body) -> None:
    """分頁後還有內容時，後半改成「段落前分頁」的獨立段落。

    LibreOffice 把分頁和下一頁的標題存在同一段；不拆開的話，標題會被當成
    前一頁的內容跟著重複。
    """
    while breaks := _page_breaks(paragraph):
        before, after = _content_around(paragraph, breaks[0])
        if not after:
            return
        # 連續兩個分頁是作者要的空白頁，留一個空段落保住它。
        if before or _breaks_before(paragraph, body):
            head = deepcopy(paragraph)
            _trim(head, _page_breaks(head)[0], keep_before=True)
            section = _section_of(head)
            if section is not None:
                section.getparent().remove(section)
            paragraph.addprevious(head)
        _trim(paragraph, breaks[0], keep_before=False)
        Paragraph(paragraph, body).paragraph_format.page_break_before = True


def _trim(paragraph, line_break, *, keep_before: bool) -> None:
    """去掉分頁符號與它一側的內容，保留段落與文字的格式。"""
    node = line_break
    while node is not paragraph:
        for sibling in list(node.itersiblings(preceding=not keep_before)):
            if sibling.tag not in _PROPERTIES:
                sibling.getparent().remove(sibling)
        node = node.getparent()
    line_break.getparent().remove(line_break)


def _page_break():
    paragraph = OxmlElement("w:p")
    run = OxmlElement("w:r")
    line_break = OxmlElement("w:br")
    line_break.set(qn("w:type"), "page")
    run.append(line_break)
    paragraph.append(run)
    return paragraph
