#!/usr/bin/env node
// @ts-check
// UDS-AC25：只讀報告先揭露遷移清單，不以改詞破壞後續批次的責任邊界。
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { scanQuantity } from './button-quantity.mjs'

const forbidden = new Set([
  '確定',
  '確認',
  '提交',
  '送出',
  '完成',
  '套用',
  '檢查',
  '更多',
  'OK',
  '好',
  '是',
  '否',
  '處理',
  '執行',
  '其他',
  '進階',
])
const exceptions = new Set([
  '確認完成任務',
  '繼續編輯',
  '保留任務',
  '開啟專案',
  '更正',
  '知道了',
  '前往修改',
  '停用這個項目',
  '取消任務',
  // SHT-R97、SHT-R91：開單不跳確認框，「建立並派出」是 terms.ts 列管的
  // 例外詞；完成的確認鈕固定「確認完成」。
  '建立並派出',
  '確認完成',
])
const labelProps = new Set([
  'confirmLabel',
  'cancelLabel',
  'submitLabel',
  'pendingContent',
])

/**
 * @typedef {{file: string, line: number,
 *   label: string, reason: string}} Finding
 */

/** 僅提取可證明的文字分支，動態資料以標記保留，不猜測執行結果。
 * @param {ts.Node | undefined} node
 * @returns {string[]}
 */
function texts(node) {
  if (!node) return ['']
  if (ts.isStringLiteralLike(node)) return [node.text]
  if (ts.isJsxText(node)) return [node.text.replace(/\s+/g, ' ').trim()]
  if (ts.isJsxExpression(node)) return texts(node.expression)
  if (ts.isConditionalExpression(node)) {
    return [...texts(node.whenTrue), ...texts(node.whenFalse)]
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text +
        node.templateSpans.map((span) => '${…}' + span.literal.text).join(''),
    ]
  }
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    let labels = ['']
    for (const child of node.children) {
      const parts = texts(child)
      labels = labels.flatMap((label) => parts.map((part) => label + part))
      if (labels.length > 64) return ['${…}']
    }
    return labels
  }
  if (ts.isJsxSelfClosingElement(node)) return ['']
  return ['${…}']
}

/** @param {string} label @param {string} file @param {string} context */
function reasonFor(label, file, context) {
  if (exceptions.has(label)) return ''
  if (
    label === '確認' &&
    /admin\/evidence\/OfficePhotoEditor\.tsx$/.test(file)
  ) {
    return ''
  }
  if (label === '留在此頁' && /[Tt]emporary|[Pp]assword/.test(file)) return ''
  if (/^(?:編修|套用編修)/.test(label) && /admin\/evidence\//.test(file)) {
    return ''
  }
  if (forbidden.has(label)) return '禁止單獨使用，需具體動作與對象'
  if (/^建立/.test(label)) return '同義詞：建立 → 新增（需核對動作語意）'
  if (/^編輯/.test(label)) return '同義詞：編輯 → 修改'
  if (/^放棄/.test(label)) return '同義詞：放棄 → 捨棄或取消（需核對語意）'
  if (/^保留編輯|^繼續(?:處理|編修)/.test(label)) {
    return '離頁安全選項統一為繼續編輯'
  }
  if (/^重新讀取/.test(label)) return '讀取失敗統一為重新載入'
  if (
    /^重試/.test(label) &&
    /\b(?:fetch|reload|load|read)\w*/i.test(context)
  ) {
    return '疑似讀取重試：應使用重新載入，需人工核對'
  }
  return ''
}

/** 檢查 JSX 按鈕與共用確認框標籤，不把一般段落或測試字串算成按鈕。
 * @param {string} file
 * @param {string} source
 */
export function scanSource(file, source) {
  const ast = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const diagnostics = /** @type {ts.SourceFile & {
    parseDiagnostics?: readonly ts.Diagnostic[]}} */ (ast).parseDiagnostics
  if (diagnostics?.length) throw new Error(`${file}: 無法解析來源，停止掃描`)
  /** @type {Finding[]} */
  const findings = []
  let labelsChecked = 0
  let dynamicLabels = 0
  /** @param {ts.Node} node @param {string[]} labels @param {string} context */
  function check(node, labels, context) {
    for (const raw of new Set(labels)) {
      const label = raw.replace(/\s+/g, ' ').trim()
      if (!label) continue
      labelsChecked++
      if (label.includes('${…}')) dynamicLabels++
      const reason = reasonFor(label, file, context)
      if (!reason) continue
      findings.push({
        file,
        line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
        label,
        reason,
      })
    }
  }
  /** @param {ts.Node} node */
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node
      const name = opening.tagName.getText(ast)
      const attrs = opening.attributes.properties
      const button = /^(?:button|Button|IconButton|FormSubmitButton)$/.test(
        name,
      )
      const buttonLink =
        /^(?:a|Link|NavLink)$/.test(name) &&
        attrs.some(
          (attr) =>
            ts.isJsxAttribute(attr) &&
            /^(?:className|role)$/.test(attr.name.getText(ast)) &&
            /btn|button/.test(attr.initializer?.getText(ast) ?? ''),
        )
      if (ts.isJsxElement(node) && (button || buttonLink)) {
        check(node, texts(node), opening.getText(ast))
      }
      for (const attr of attrs) {
        if (
          ts.isJsxAttribute(attr) &&
          (labelProps.has(attr.name.getText(ast)) ||
            ((button || buttonLink) &&
              /^(?:label|aria-label)$/.test(attr.name.getText(ast))))
        ) {
          check(attr, texts(attr.initializer), opening.getText(ast))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return { findings, labelsChecked, dynamicLabels, ...scanQuantity(file, ast) }
}

/** @param {string} directory @returns {string[]} */
function filesIn(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) return filesIn(file)
      return /\.tsx?$/.test(file) && !/\.(?:test|spec)\./.test(file)
        ? [file]
        : []
    })
    .sort()
}

/** 報告模式永遠保留 gate 的既有通過條件，讀檔或解析失敗仍屬工具錯誤。 */
export function report() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const files = filesIn(path.join(root, 'src'))
  let total = 0
  let labels = 0
  let dynamic = 0
  let quantity = 0
  let manual = 0
  for (const file of files) {
    const result = scanSource(
      path.relative(root, file).replaceAll('\\', '/'),
      readFileSync(file, 'utf8'),
    )
    labels += result.labelsChecked
    dynamic += result.dynamicLabels
    total += result.findings.length
    quantity += result.candidates.length
    manual += result.manual.length
    for (const { label, items } of [
      { label: '數量候選', items: result.candidates },
      { label: '待人工核對', items: result.manual },
    ]) {
      for (const item of items) {
        console.log(
          `[${label}] ${item.file}:${item.line} ${item.scope} ` +
            `primary=${item.counts.primary} ` +
            `secondary=${item.counts.secondary} ` +
            `visible=${item.counts.visible} — ${item.reason}`,
        )
      }
    }
    for (const item of result.findings) {
      console.log(
        `${item.file}:${item.line} ${JSON.stringify(item.label)}` +
          ` — ${item.reason}`,
      )
    }
  }
  console.log(
    `按鈕文案掃描（報告模式）：${total} 筆待遷移；` +
      `${files.length} 檔，${labels} 個文字分支，${dynamic} 個含動態值。`,
  )
  console.log(
    `數量掃描（報告模式）：${quantity} 筆數量候選；` +
      `${manual} 筆待人工核對。`,
  )
  console.log('限制：不執行頁面；條件、迴圈、動態樣式與跨元件內容須人工驗收。')
  return { total, labels, dynamic, quantity, manual }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  report()
