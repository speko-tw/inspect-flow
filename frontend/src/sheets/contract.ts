// 查驗單（SHT）契約的執行期驗證。
//
// 型別、形狀與端點表由後端 schema 產生（contract.generated.ts），這裡只放
// 驗證邏輯。形狀用簡短字串描述一個欄位：
//
//   原始型別  string／int／number／bool／uuid／date／utc／decimal／any／record
//   引用      其他模型或列舉的名稱（例如 `Sheet`、`InspectionType`）
//   陣列      在後面加 `[]`（例如 `Sheet[]`）
//   可空與聯集  用 `|` 串接（例如 `string|null`、`record|string[]|null`）
//   可省略的鍵  在最後加 `?`（例如 `int?`）
//
// 驗證是「精確」的：多出來的鍵與缺少的必填鍵都算錯，所以前後端任何一邊
// 增減欄位而沒同步，共用範例（fixtures）就會驗證失敗。

import { enums, errorDetails, shapes } from './contract.generated'

/** 一個模型：欄位名稱對應形狀字串，或整個模型是一個別名（如陣列）。 */
export type ModelShape = string | Readonly<Record<string, string>>

/** 從後端請求 schema 產生的欄位限制，供 mock 複用。 */
export interface InputConstraint {
  trim?: boolean
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  pattern?: string
}

/** 回應或範例與契約不符。 */
export class ContractError extends Error {
  readonly problems: string[]

  constructor(model: string, problems: string[]) {
    super(`${model} 與契約不符：${problems.slice(0, 5).join('；')}`)
    this.name = 'ContractError'
    this.problems = problems
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
// 數量是十進位字串（SHT-R07）；精度、正負與尾零由後端 schema 把關。
const DECIMAL_PATTERN = /^\d+(\.\d+)?$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function isRealDate(text: string): boolean {
  const parsed = new Date(`${text.slice(0, 10)}T00:00:00Z`)
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === text.slice(0, 10)
  )
}

function matchPrimitive(base: string, value: unknown): string | null {
  switch (base) {
    case 'string':
      return typeof value === 'string' ? null : 'expected string'
    case 'int':
      return Number.isInteger(value) ? null : 'expected integer'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : 'expected number'
    case 'bool':
      return typeof value === 'boolean' ? null : 'expected boolean'
    case 'null':
      return value === null ? null : 'expected null'
    case 'any':
      return null
    case 'record':
      return isRecord(value) ? null : 'expected object'
    case 'uuid':
      return typeof value === 'string' && UUID_PATTERN.test(value)
        ? null
        : 'expected uuid'
    case 'date':
      return typeof value === 'string' &&
        DATE_PATTERN.test(value) &&
        isRealDate(value)
        ? null
        : 'expected YYYY-MM-DD'
    case 'utc':
      return typeof value === 'string' &&
        UTC_PATTERN.test(value) &&
        isRealDate(value) &&
        Number.isFinite(new Date(value).getTime()) &&
        new Date(value).toISOString().replace('.000Z', 'Z') === value
        ? null
        : 'expected UTC timestamp ending in Z'
    case 'decimal':
      return typeof value === 'string' && DECIMAL_PATTERN.test(value)
        ? null
        : 'expected decimal string'
    default:
      return `unknown primitive ${base}`
  }
}

const PRIMITIVES = new Set([
  'string',
  'int',
  'number',
  'bool',
  'null',
  'any',
  'record',
  'uuid',
  'date',
  'utc',
  'decimal',
])

function matchAlternative(
  alternative: string,
  value: unknown,
  path: string,
  problems: string[],
): void {
  if (alternative.endsWith('[]')) {
    if (!Array.isArray(value)) {
      problems.push(`${path || '/'}: expected array, got ${describe(value)}`)
      return
    }
    const base = alternative.slice(0, -2)
    value.forEach((item, index) =>
      matchAlternative(base, item, `${path}/${index}`, problems),
    )
    return
  }
  if (PRIMITIVES.has(alternative)) {
    const problem = matchPrimitive(alternative, value)
    if (problem) problems.push(`${path || '/'}: ${problem}`)
    return
  }
  const allowed = enums[alternative]
  if (allowed) {
    if (typeof value !== 'string' || !allowed.includes(value)) {
      problems.push(
        `${path || '/'}: expected ${alternative} (${allowed.join('|')})`,
      )
    }
    return
  }
  matchModel(alternative, value, path, problems)
}

function matchType(
  typeString: string,
  value: unknown,
  path: string,
  problems: string[],
): void {
  const alternatives = typeString.split('|')
  if (alternatives.length === 1) {
    matchAlternative(typeString, value, path, problems)
    return
  }
  const attempts = alternatives.map((alternative) => {
    const found: string[] = []
    matchAlternative(alternative, value, path, found)
    return found
  })
  if (attempts.some((found) => found.length === 0)) return
  problems.push(
    `${path || '/'}: no alternative of ${typeString} matches ` +
      `${describe(value)}`,
  )
}

function matchModel(
  name: string,
  value: unknown,
  path: string,
  problems: string[],
): void {
  const shape = shapes[name]
  if (shape === undefined) {
    problems.push(`${path || '/'}: unknown model ${name}`)
    return
  }
  if (typeof shape === 'string') {
    matchType(shape, value, path, problems)
    return
  }
  if (!isRecord(value)) {
    problems.push(`${path || '/'}: expected ${name} object`)
    return
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(shape, key))
      problems.push(`${path}/${key}: unknown key`)
  }
  for (const [key, declared] of Object.entries(shape)) {
    const optional = declared.endsWith('?')
    const typeString = optional ? declared.slice(0, -1) : declared
    if (!(key in value) || value[key] === undefined) {
      if (!optional) problems.push(`${path}/${key}: missing`)
      continue
    }
    matchType(typeString, value[key], `${path}/${key}`, problems)
  }
}

/** 逐項列出 `value` 與模型 `name` 不符之處；空陣列代表符合。 */
export function contractProblems(name: string, value: unknown): string[] {
  const problems: string[] = []
  matchModel(name, value, '', problems)
  return problems
}

/** 不符時拋出 `ContractError`，符合時回傳原值。 */
export function assertContract<T>(name: string, value: unknown): T {
  const problems = contractProblems(name, value)
  if (problems.length > 0) throw new ContractError(name, problems)
  return value as T
}

/**
 * 有型別的 `error.details` 與模型不符之處。依「端點＋錯誤碼」綁定：
 * 綁定的端點必須符合模型；同名錯誤碼出現在其他端點時不帶 details。
 * 沒有型別化的錯誤碼回傳空陣列。
 */
export function errorDetailsProblems(
  endpoint: string,
  code: string,
  details: unknown,
): string[] {
  const model = errorDetails[`${endpoint}|${code}`]
  if (model !== undefined) return contractProblems(model, details)
  const boundElsewhere = Object.keys(errorDetails).some((key) =>
    key.endsWith(`|${code}`),
  )
  return boundElsewhere && details !== undefined && details !== null
    ? [`${endpoint} 的 ${code} 不帶 details`]
    : []
}
