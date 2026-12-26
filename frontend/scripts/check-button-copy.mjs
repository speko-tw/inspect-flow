#!/usr/bin/env node
// @ts-check
// UDS-AC25：只讀報告先揭露遷移清單，不以改詞破壞後續批次的責任邊界。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
/**
 * #1305 共用詞庫（UDS-R25）：同一件事一個說法。舊詞在既有頁面仍存在，
 * 依 `button-copy-legacy-baseline.json` 逐檔列為待遷移，只准減少；
 * 新增或檔案內數量變多的舊詞會讓檢查失敗。對應的新詞在
 * `src/terms.ts` 的 `BUTTON_COPY`。
 * @type {{pattern: RegExp, use: string}[]}
 */
export const LEGACY_COPY = [
  { pattern: /^登記處置$|^登記$/, use: '處理缺失' },
  { pattern: /^處置$/, use: '處理缺失（報告用詞才用「處置」）' },
  { pattern: /^暫存$|^儲存並離開$|^先存並離開$/, use: '暫存離開' },
  {
    pattern: /^儲存並(?:到)?下一項$|^暫存，下一項$|^儲存，下一項$/,
    use: '下一項（暫存是自動的）',
  },
  { pattern: /^返回$|^返回上一頁$|^回上一頁$/, use: '返回＋上一頁名稱' },
]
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

/** @param {string} label */
export function legacyFor(label) {
  for (const rule of LEGACY_COPY) if (rule.pattern.test(label)) return rule.use
  return ''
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
  /** @type {Finding[]} */
  const legacy = []
  let labelsChecked = 0
  let dynamicLabels = 0
  /** @param {ts.Node} node @param {string[]} labels @param {string} context */
  function check(node, labels, context) {
    for (const raw of new Set(labels)) {
      const label = raw.replace(/\s+/g, ' ').trim()
      if (!label) continue
      labelsChecked++
      if (label.includes('${…}')) dynamicLabels++
      const use = legacyFor(label)
      if (use) {
        legacy.push({
          file,
          line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
          label,
          reason: `舊詞，改用「${use}」`,
        })
      }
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
  return {
    findings,
    legacy,
    labelsChecked,
    dynamicLabels,
    ...scanQuantity(file, ast),
  }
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

const baselineFile = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'button-copy-legacy-baseline.json',
)

/** 報告模式永遠保留 gate 的既有通過條件，讀檔或解析失敗仍屬工具錯誤。
 * 唯一會失敗的是新增舊詞：某檔的舊詞數超過基準檔（只准減少）。
 * @param {{updateBaseline?: boolean}} [options] */
export function report(options = {}) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const files = filesIn(path.join(root, 'src'))
  let total = 0
  let labels = 0
  let dynamic = 0
  let quantity = 0
  let manual = 0
  /** @type {Record<string, number>} */
  const legacyCounts = {}
  for (const file of files) {
    const relative = path.relative(root, file).replaceAll('\\', '/')
    const result = scanSource(relative, readFileSync(file, 'utf8'))
    if (result.legacy.length > 0) legacyCounts[relative] = result.legacy.length
    for (const item of result.legacy) {
      console.log(
        `[舊詞待遷移] ${item.file}:${item.line} ${JSON.stringify(item.label)}` +
          ` — ${item.reason}`,
      )
    }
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
  if (options.updateBaseline) {
    writeFileSync(baselineFile, JSON.stringify(legacyCounts, null, 2) + '\n')
    console.log(`已更新舊詞基準：${Object.keys(legacyCounts).length} 檔。`)
  }
  /** @type {string[]} */
  let exceeded = []
  try {
    exceeded = compareLegacy(legacyCounts)
  } catch (error) {
    console.error(/** @type {Error} */ (error).message)
    process.exitCode = 1
    return { total, labels, dynamic, quantity, manual, exceeded }
  }
  for (const line of exceeded) console.log(`新增舊詞：${line}`)
  if (exceeded.length > 0) process.exitCode = 1
  return { total, labels, dynamic, quantity, manual, exceeded }
}

/** 讀舊詞基準檔：讀不到、不是合法 JSON 或內容不是「檔名 → 數字」都直接報錯，
 * 不能退成空基準默默放行（工具錯誤要看得見）。
 * @param {string} [file] @returns {Record<string, number>} */
export function loadBaseline(file = baselineFile) {
  /** @type {unknown} */
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(
      `舊詞基準檔讀不到或不是合法 JSON：${file}（${/** @type {Error} */ (error).message}）`,
      { cause: error },
    )
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    Object.values(parsed).some(
      (value) => typeof value !== 'number' || !Number.isInteger(value),
    )
  ) {
    throw new Error(`舊詞基準檔格式不對（須為 檔名 → 整數）：${file}`)
  }
  return /** @type {Record<string, number>} */ (parsed)
}

/** 與基準檔比對：回傳超出基準的檔案說明（空陣列代表沒有新增舊詞）。
 * @param {Record<string, number>} counts @param {string} [file]
 * @returns {string[]} */
export function compareLegacy(counts, file = baselineFile) {
  const baseline = loadBaseline(file)
  return Object.entries(counts)
    .filter(([name, count]) => count > (baseline[name] ?? 0))
    .map(
      ([name, count]) =>
        `${name} 有 ${count} 處舊詞，基準為 ${baseline[name] ?? 0}；` +
        '請改用共用詞庫（src/terms.ts 的 BUTTON_COPY）。',
    )
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  report({ updateBaseline: process.argv.includes('--update-baseline') })
