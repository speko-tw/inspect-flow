// 手冊用的小型 Markdown 解析器（SUP-R24、R25）。
//
// 語法子集：二、三級標題、段落、有序與無序清單、表格、粗體、站內連結
// `[[slug]]`／`[[faq:id]]`（可加 `|顯示文字`）、經白名單的 `[文字](網址)`，
// 以及提示框 `:::tip`／`:::warn`。其他語法（原始 HTML、圖片、巢狀清單、
// 一級與四級以上標題）一律不渲染，並列入 `issues`，由建置檢查擋下。
//
// 輸出是結構化資料，不是 HTML 字串：渲染層用 React 元素組出來，所以
// 內容裡的 `<script>` 之類只會變成純文字。

import type { Block, Inline } from './types'

export interface MarkdownIssue {
  /** 原檔行號（從 1 起算）。 */
  line: number
  message: string
}

export interface ParsedMarkdown {
  blocks: Block[]
  issues: MarkdownIssue[]
}

/** 連結網址的判定結果。 */
export type HrefKind =
  | { kind: 'internal'; pathname: string; hash: string }
  | { kind: 'external'; href: string }
  | { kind: 'blocked' }

const INTERNAL_PATTERN =
  /^(\/support(?:\/(?:manual|faq)(?:\/[a-z0-9-]+)?)?)(#[a-z0-9-]+)?$/

/**
 * 連結網址白名單：只放行支援中心的站內路徑與 `https:` 網址。
 * `javascript:`、`data:`、`mailto:`、`tel:`、相對路徑與其他一律封鎖，
 * 手冊是不可信輸入（SUP-R12）。
 */
export function classifyHref(href: string): HrefKind {
  const internal = INTERNAL_PATTERN.exec(href)
  if (internal) {
    return {
      kind: 'internal',
      pathname: internal[1],
      hash: internal[2] ?? '',
    }
  }
  try {
    const url = new URL(href)
    if (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === ''
    ) {
      return { kind: 'external', href: url.href }
    }
  } catch {
    // 不是絕對網址，往下封鎖。
  }
  return { kind: 'blocked' }
}

const INLINE_PATTERN =
  /\*\*([^*]+?)\*\*|\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]|\[([^\]]+?)\]\(([^)\s]*)\)/g
const RAW_HTML_PATTERN = /<\/?[A-Za-z!?]/
// 全形空白到 CJK 統一表意文字，加上全形標點區。
const CJK_PATTERN = new RegExp('[\u3000-\u9fff\uff00-\uffef]')

type Report = (message: string) => void

function pushText(out: Inline[], text: string, report: Report) {
  if (text === '') return
  if (/\*\*|\[\[|\]\]|\]\(/.test(text)) report('語法沒有正確結尾：' + text)
  // 其餘 Markdown 行內語法一律不渲染；與其變成字面符號讓讀者困惑，
  // 不如在建置時報錯，請作者改寫。
  if (text.includes('`')) report('不支援行內程式碼（反引號）：' + text)
  if (/\*[^*\s][^*]*\*/.test(text)) {
    report('不支援斜體（*文字*），強調請用 **粗體**：' + text)
  }
  if (/~~/.test(text)) report('不支援刪除線（~~）：' + text)
  out.push({ t: 'text', text })
}

/** 解析一行文字裡的行內元素。 */
export function parseInline(source: string, report: Report): Inline[] {
  if (RAW_HTML_PATTERN.test(source)) {
    report('不支援原始 HTML：' + source)
  }
  if (/!\[/.test(source)) report('不支援圖片：' + source)
  const out: Inline[] = []
  let last = 0
  for (const match of source.matchAll(INLINE_PATTERN)) {
    pushText(out, source.slice(last, match.index), report)
    last = match.index + match[0].length
    if (match[1] !== undefined) {
      out.push({ t: 'bold', children: [{ t: 'text', text: match[1] }] })
    } else if (match[2] !== undefined) {
      const target = match[2].trim()
      const label = match[3]?.trim() || null
      if (target.startsWith('faq:')) {
        out.push({ t: 'faq', id: target.slice(4), label })
      } else {
        out.push({ t: 'page', slug: target, label })
      }
    } else {
      out.push({ t: 'link', label: match[4], href: match[5] })
    }
  }
  pushText(out, source.slice(last), report)
  return out
}

interface SourceLine {
  text: string
  line: number
}

const HEADING = /^(#{1,6})\s+(.*\S)\s*$/
const BULLET = /^[-*]\s+(.*)$/
const ORDERED = /^\d+\.\s+(.*)$/
const TABLE_ROW = /^\|.*\|\s*$/
const TABLE_SEPARATOR = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/
const CALLOUT_OPEN = /^:::(\S*)\s*$/
const BLOCKQUOTE = /^>/
const RULE = /^(?:-{3,}|\*{3,}|_{3,})\s*$/

function isBlockStart(text: string): boolean {
  return (
    HEADING.test(text) ||
    BULLET.test(text) ||
    ORDERED.test(text) ||
    TABLE_ROW.test(text) ||
    BLOCKQUOTE.test(text) ||
    RULE.test(text) ||
    text.startsWith(':::')
  )
}

/** 段落換行：中文與中文之間不補空白，其餘補一個空白。 */
function joinLines(lines: string[]): string {
  let result = ''
  for (const line of lines) {
    if (result === '') {
      result = line
    } else {
      const glue =
        CJK_PATTERN.test(result.slice(-1)) && CJK_PATTERN.test(line[0])
          ? ''
          : ' '
      result += glue + line
    }
  }
  return result
}

function splitRow(text: string): string[] {
  return text
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

interface Context {
  issues: MarkdownIssue[]
  headingCount: number
}

function parseBlocks(
  lines: SourceLine[],
  context: Context,
  nested: boolean,
): Block[] {
  const blocks: Block[] = []
  let index = 0
  const reportAt = (line: number) => (message: string) =>
    context.issues.push({ line, message })

  while (index < lines.length) {
    const { text, line } = lines[index]
    if (text.trim() === '') {
      index += 1
      continue
    }
    const report = reportAt(line)

    const callout = CALLOUT_OPEN.exec(text)
    if (callout) {
      const kind = callout[1]
      if (nested || (kind !== 'tip' && kind !== 'warn')) {
        report(
          nested
            ? '提示框不能巢狀'
            : `不支援的區塊 :::${kind}（只有 tip、warn）`,
        )
        index += 1
        continue
      }
      let close = index + 1
      while (close < lines.length && lines[close].text.trim() !== ':::') {
        close += 1
      }
      if (close >= lines.length) {
        report('提示框沒有結尾 :::')
        index = lines.length
        continue
      }
      blocks.push({
        t: 'callout',
        kind,
        blocks: parseBlocks(lines.slice(index + 1, close), context, true),
      })
      index = close + 1
      continue
    }

    const heading = HEADING.exec(text)
    if (heading) {
      const level = heading[1].length
      if (nested || (level !== 2 && level !== 3)) {
        report(
          nested
            ? '提示框內不能放標題'
            : `標題只能用二、三級（## 或 ###）：${text}`,
        )
      } else {
        context.headingCount += 1
        if (parseInline(heading[2], report).some((p) => p.t !== 'text')) {
          report(`標題不支援粗體與連結，請寫純文字：${text}`)
        }
        blocks.push({
          t: level === 2 ? 'h2' : 'h3',
          id: `section-${context.headingCount}`,
          text: heading[2],
        })
      }
      index += 1
      continue
    }

    if (BLOCKQUOTE.test(text) || RULE.test(text)) {
      report(
        BLOCKQUOTE.test(text)
          ? '不支援引用區塊（>），請改用 :::tip 或 :::warn'
          : '不支援分隔線（---）',
      )
      index += 1
      continue
    }

    if (TABLE_ROW.test(text)) {
      const start = index
      while (index < lines.length && TABLE_ROW.test(lines[index].text)) {
        index += 1
      }
      const rows = lines.slice(start, index)
      if (rows.length < 2 || !TABLE_SEPARATOR.test(rows[1].text)) {
        report('表格第二行必須是分隔線（|---|---|）')
        continue
      }
      const head = splitRow(rows[0].text)
      const body: Inline[][][] = []
      for (const row of rows.slice(2)) {
        const cells = splitRow(row.text)
        if (cells.length !== head.length) {
          reportAt(row.line)('表格欄數與標題列不同')
        }
        body.push(cells.map((cell) => parseInline(cell, reportAt(row.line))))
      }
      blocks.push({
        t: 'table',
        head: head.map((cell) => parseInline(cell, reportAt(rows[0].line))),
        rows: body,
      })
      continue
    }

    const bullet = BULLET.exec(text)
    const ordered = ORDERED.exec(text)
    if (bullet || ordered) {
      const pattern = bullet ? BULLET : ORDERED
      const items: Inline[][] = []
      while (index < lines.length) {
        const current = pattern.exec(lines[index].text)
        if (!current) break
        const itemLine = lines[index].line
        const parts = [current[1].trim()]
        index += 1
        // 縮排的後續行屬於同一項；縮排的清單符號是巢狀清單，不支援。
        while (
          index < lines.length &&
          /^\s{2,}\S/.test(lines[index].text) &&
          !pattern.test(lines[index].text)
        ) {
          if (BULLET.test(lines[index].text.trim())) {
            reportAt(lines[index].line)('不支援巢狀清單')
          }
          parts.push(lines[index].text.trim())
          index += 1
        }
        items.push(parseInline(joinLines(parts), reportAt(itemLine)))
      }
      blocks.push({ t: bullet ? 'ul' : 'ol', items })
      continue
    }

    const parts: string[] = []
    while (
      index < lines.length &&
      lines[index].text.trim() !== '' &&
      !isBlockStart(lines[index].text)
    ) {
      parts.push(lines[index].text.trim())
      index += 1
    }
    if (parts.length === 0) {
      // 例如 `::: tip`、`:::tip 標題`：像區塊開頭卻不符合任何寫法。
      // 至少吃掉一行，否則解析器會停在原地無窮迴圈（審查 A1）。
      report(
        text.startsWith(':::')
          ? '不支援的 ::: 寫法（只能 :::tip 或 :::warn，後面不可接文字）'
          : `無法解析的行：${text}`,
      )
      index += 1
      continue
    }
    blocks.push({ t: 'p', inline: parseInline(joinLines(parts), report) })
  }
  return blocks
}

/** 解析手冊內文；`startLine` 是內文第一行在原檔的行號。 */
export function parseMarkdown(body: string, startLine = 1): ParsedMarkdown {
  const lines = body
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((text, offset) => ({ text, line: startLine + offset }))
  const context: Context = { issues: [], headingCount: 0 }
  const blocks = parseBlocks(lines, context, false)
  return { blocks, issues: context.issues }
}

/** 行內元素的純文字（連結只取顯示文字）。 */
export function inlineText(inline: Inline[]): string {
  return inline
    .map((part) => {
      switch (part.t) {
        case 'text':
          return part.text
        case 'bold':
          return inlineText(part.children)
        case 'page':
        case 'faq':
          return part.label ?? ''
        case 'link':
          return part.label
      }
    })
    .join('')
}

/** 整份內容的純文字，搜尋索引用。 */
export function blocksText(blocks: Block[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    switch (block.t) {
      case 'h2':
      case 'h3':
        parts.push(block.text)
        break
      case 'p':
        parts.push(inlineText(block.inline))
        break
      case 'ul':
      case 'ol':
        for (const item of block.items) parts.push(inlineText(item))
        break
      case 'table':
        for (const cell of block.head) parts.push(inlineText(cell))
        for (const row of block.rows) {
          for (const cell of row) parts.push(inlineText(cell))
        }
        break
      case 'callout':
        parts.push(blocksText(block.blocks))
        break
    }
  }
  return parts.join(' ')
}
