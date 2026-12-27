import ts from 'typescript'

/**
 * #1305 全站用語統一：正式畫面文字不得再出現的舊詞。
 * 對照以 `terms.ts` 與 inspection-sheet 規格為準：任務→查驗單、
 * 查核項目→檢查表（整張）或檢查項目（單項）、項次／查核項次→檢查項目、
 * 查核計畫→逾期或停滯的查驗單等、分區→位置。
 */
export const OLD_TERMS = /任務|查核項目|查核項次|項次|查核計畫|分區/u

/** 同一行寫了這個標記就視為有理由的例外（後面要寫原因）。 */
export const LINE_MARK = 'old-terms-ok:'

export type Hit = { line: number; text: string }

/**
 * 找出字串、模板字串與 JSX 文字裡的舊詞。用編譯器解析，所以註解、
 * 識別字不會誤報；畫面文字不論單行或多行都抓得到。
 */
export function findOldTerms(source: string, fileName: string): Hit[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    kind,
  )
  const lines = source.split('\n')
  const hits: Hit[] = []
  const visit = (node: ts.Node) => {
    let text: string | null = null
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      text = node.text
    }
    if (text !== null && OLD_TERMS.test(text)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
      // 多行 JSX 文字以實際含舊詞的那一行為準，標記也要寫在那一行。
      let at = line
      if (ts.isJsxText(node)) {
        const offset = text.split('\n').findIndex((row) => OLD_TERMS.test(row))
        const raw = node.getText(sf).split('\n')
        const real = raw.findIndex((row) => OLD_TERMS.test(row))
        at = line + Math.max(real, offset > 0 ? 0 : 0)
      }
      if (!lines[at - 1]?.includes(LINE_MARK)) {
        hits.push({ line: at, text: text.trim().slice(0, 40) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}
