"""ECMA-376 WordprocessingML：自行產製的屬性節點依 schema 順序輸出。

順序對應 python-docx 的 CT_* 宣告與 OOXML 的 CT_TcMar／CT_Borders。
這是屬性容器的序列，不重排文件段落、runs、文字或表格列。
"""

from lxml.etree import QName

PROPERTY_ORDER = {
    "tcPr": (
        "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar "
        "textDirection tcFitText vAlign hideMark headers cellIns cellDel "
        "cellMerge tcPrChange "
    ).split(),
    "tblPr": (
        "tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize "
        "tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd "
        "tblLayout tblCellMar tblLook tblCaption tblDescription "
        "tblPrChange "
    ).split(),
    "trPr": (
        "cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit "
        "trHeight tblHeader tblCellSpacing jc hidden ins del trPrChange "
    ).split(),
    "pPr": (
        "pStyle keepNext keepLines pageBreakBefore framePr widowControl "
        "numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens "
        "kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE "
        "autoSpaceDN bidi adjustRightInd snapToGrid spacing ind "
        "contextualSpacing mirrorIndents suppressOverlap jc textDirection "
        "textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr "
        "sectPr pPrChange "
    ).split(),
    "rPr": (
        "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline "
        "shadow emboss imprint noProof snapToGrid vanish webHidden color "
        "spacing w kern position sz szCs highlight u effect bdr shd "
        "fitText vertAlign rtl cs em lang eastAsianLayout specVanish "
        "oMath rPrChange "
    ).split(),
    "sectPr": (
        "headerReference footerReference footnotePr endnotePr type pgSz "
        "pgMar paperSrc pgBorders lnNumType pgNumType cols formProt "
        "vAlign noEndnote titlePg textDirection bidi rtlGutter docGrid "
        "printerSettings sectPrChange "
    ).split(),
    "settings": (
        "writeProtection view zoom removePersonalInformation "
        "removeDateAndTime doNotDisplayPageBoundaries "
        "displayBackgroundShape printPostScriptOverText "
        "printFractionalCharacterWidth printFormsData embedTrueTypeFonts "
        "embedSystemFonts saveSubsetFonts saveFormsData mirrorMargins "
        "alignBordersAndEdges bordersDoNotSurroundHeader "
        "bordersDoNotSurroundFooter gutterAtTop hideSpellingErrors "
        "hideGrammaticalErrors activeWritingStyle proofState formsDesign "
        "attachedTemplate linkStyles stylePaneFormatFilter "
        "stylePaneSortMethod documentType mailMerge revisionView "
        "trackRevisions doNotTrackMoves doNotTrackFormatting "
        "documentProtection autoFormatOverride styleLockTheme "
        "styleLockQFSet defaultTabStop autoHyphenation "
        "consecutiveHyphenLimit hyphenationZone doNotHyphenateCaps "
        "showEnvelope summaryLength clickAndTypeStyle defaultTableStyle "
        "evenAndOddHeaders bookFoldRevPrinting bookFoldPrinting "
        "bookFoldPrintingSheets drawingGridHorizontalSpacing "
        "drawingGridVerticalSpacing displayHorizontalDrawingGridEvery "
        "displayVerticalDrawingGridEvery "
        "doNotUseMarginsForDrawingGridOrigin drawingGridHorizontalOrigin "
        "drawingGridVerticalOrigin doNotShadeFormData "
        "noPunctuationKerning characterSpacingControl printTwoOnOne "
        "strictFirstAndLastChars noLineBreaksAfter noLineBreaksBefore "
        "savePreviewPicture doNotValidateAgainstSchema saveInvalidXml "
        "ignoreMixedContent alwaysShowPlaceholderText "
        "doNotDemarcateInvalidXml saveXmlDataOnly useXSLTWhenSaving "
        "saveThroughXslt showXMLTags alwaysMergeEmptyNamespace "
        "updateFields hdrShapeDefaults footnotePr endnotePr compat "
        "docVars rsids mathPr attachedSchema themeFontLang "
        "clrSchemeMapping doNotIncludeSubdocsInStats "
        "doNotAutoCompressPictures forceUpgrade captions "
        "readModeInkLockDown smartTagType schemaLibrary shapeDefaults "
        "doNotEmbedSmartTags decimalSymbol listSeparator "
    ).split(),
    "tcMar": ("top left start bottom right end ").split(),
    "tblCellMar": ("top left start bottom right end ").split(),
    "tcBorders": (
        "top left start bottom right end insideH insideV tl2br tr2bl "
    ).split(),
    "tblBorders": (
        "top left start bottom right end insideH insideV tl2br tr2bl "
    ).split(),
    "pBdr": ("top left bottom right between bar ").split(),
}


def append_ordered(parent, child):
    """加入唯一屬性時依 schema 插入，與呼叫 setter 的先後無關。"""
    names = PROPERTY_ORDER[QName(parent).localname]
    rank = {name: index for index, name in enumerate(names)}
    target = rank[QName(child).localname]
    for previous in list(parent):
        if previous.tag == child.tag:
            parent.remove(previous)
    for index, sibling in enumerate(parent):
        if rank.get(QName(sibling).localname, len(rank)) > target:
            parent.insert(index, child)
            return
    parent.append(child)


def normalize_xml_properties(root):
    """只重排 Word 屬性容器；DrawingML 同名元素不套用 Word 規則。"""
    namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    for element in root.iter():
        if not isinstance(element.tag, str):
            continue
        tag = QName(element)
        if tag.namespace != namespace:
            continue
        names = PROPERTY_ORDER.get(tag.localname)
        if names is None:
            continue
        ranks = {name: index for index, name in enumerate(names)}
        element[:] = sorted(
            element,
            key=lambda child: (
                ranks.get(QName(child).localname, len(ranks))
                if isinstance(child.tag, str)
                else len(ranks)
            ),
        )


def normalize_properties(document):
    """保存前核整產製過的 XML 屬性；保留文字、資料與所有屬性值。"""
    roots = [
        document._element,
        document.styles._element,
        document.settings._element,
    ]
    for section in document.sections:
        for container in (
            section.header,
            section.first_page_header,
            section.even_page_header,
            section.footer,
            section.first_page_footer,
            section.even_page_footer,
        ):
            roots.append(container._element)
    seen = set()
    for root in roots:
        if id(root) not in seen:
            normalize_xml_properties(root)
            seen.add(id(root))
