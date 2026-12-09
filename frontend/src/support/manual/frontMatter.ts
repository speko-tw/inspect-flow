// 手冊檔頭（front matter）的小型解析器（SUP-R24）。
//
// 只支援手冊需要的 YAML 子集：`key: value` 單行，值可以是字串（可加
// 引號）、布林、整數，或 `[a, b, "c d"]` 形式的行內陣列。不支援巢狀、
// 多行與錨點，遇到就回報錯誤，不猜測意圖。零相依，所以不需要新增
// 執行期套件。
//
// 注意：`frontend/vite.config.ts` 直接 import 本檔（正式建置用它判斷
// 草稿，SUP-AC22），而設定檔是在 Node 裡執行、沒有經過 Vite 轉換。所以
// 本檔必須維持零相依（不 import 任何其他模組）、只用 Node 的型別剝除
// 就能執行的語法（不用 enum、namespace、參數屬性等需要轉譯的 TypeScript
// 功能），也不能用瀏覽器專用 API。

export type FrontMatterValue = string | boolean | number | string[]

export interface FrontMatterResult {
  data: Record<string, FrontMatterValue>
  /** 檔頭之後的內文。 */
  body: string
  /** 內文第一行在原檔中的行號（從 1 起算），錯誤訊息用。 */
  bodyStartLine: number
  errors: string[]
}

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

function unquote(raw: string): string | null {
  const first = raw[0]
  if (first !== '"' && first !== "'") return raw
  if (raw.length < 2 || raw[raw.length - 1] !== first) return null
  return raw.slice(1, -1)
}

function parseArray(raw: string): string[] | null {
  const inner = raw.slice(1, -1).trim()
  if (inner === '') return []
  const items: string[] = []
  // 以逗號切分；引號內的逗號不切。
  let current = ''
  let quote: string | null = null
  for (const char of inner) {
    if (quote) {
      current += char
      if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
      current += char
    } else if (char === ',') {
      items.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  if (quote) return null
  items.push(current.trim())
  const values: string[] = []
  for (const item of items) {
    const value = unquote(item)
    if (value === null || value === '') return null
    values.push(value)
  }
  return values
}

function parseValue(raw: string): FrontMatterValue | null {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (/^-?\d+$/.test(raw)) return Number(raw)
  if (raw.startsWith('[')) {
    return raw.endsWith(']') ? parseArray(raw) : null
  }
  return unquote(raw)
}

/** 解析檔頭；沒有檔頭或格式不合時 `errors` 說明原因。 */
export function parseFrontMatter(source: string): FrontMatterResult {
  const text = (
    source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
  ).replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const empty: FrontMatterResult = {
    data: {},
    body: text,
    bodyStartLine: 1,
    errors: [],
  }
  if (lines[0] !== '---') {
    return { ...empty, errors: ['缺少檔頭：第一行必須是 ---'] }
  }
  const end = lines.indexOf('---', 1)
  if (end === -1) {
    return { ...empty, errors: ['檔頭沒有結尾：找不到第二個 ---'] }
  }
  const data: Record<string, FrontMatterValue> = {}
  const errors: string[] = []
  for (let index = 1; index < end; index += 1) {
    const line = lines[index]
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const colon = line.indexOf(':')
    const key = colon === -1 ? '' : line.slice(0, colon).trim()
    if (!KEY_PATTERN.test(key)) {
      errors.push(`檔頭第 ${index + 1} 行格式不符（需要 key: value）`)
      continue
    }
    if (Object.hasOwn(data, key)) {
      errors.push(`檔頭欄位重複：${key}`)
      continue
    }
    const raw = line.slice(colon + 1).trim()
    const value = raw === '' ? null : parseValue(raw)
    if (value === null) {
      errors.push(`檔頭欄位 ${key} 的值無法解析：${raw || '（空白）'}`)
      continue
    }
    data[key] = value
  }
  return {
    data,
    body: lines.slice(end + 1).join('\n'),
    bodyStartLine: end + 2,
    errors,
  }
}
