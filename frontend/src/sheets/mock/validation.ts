// 請求形狀與限制來自後端，服務層的跨欄位及資源檢查由各 handler 負責。
import { contractProblems } from '../contract'
import type { InputConstraint } from '../contract'
import { inputConstraints, shapes } from '../contract.generated'
import { fromMilli, invalid, toMilli } from './support'

function constrain(value: unknown, rule: InputConstraint, path: string) {
  if (value == null) return value
  if (typeof value === 'string') {
    const text = rule.trim ? value.trim() : value
    const length = [...text].length
    if (
      (rule.minLength !== undefined && length < rule.minLength) ||
      (rule.maxLength !== undefined && length > rule.maxLength) ||
      (rule.pattern !== undefined && !new RegExp(rule.pattern).test(text))
    )
      invalid(path)
    return text
  }
  if (Array.isArray(value)) {
    if (
      (rule.minItems !== undefined && value.length < rule.minItems) ||
      (rule.maxItems !== undefined && value.length > rule.maxItems)
    )
      invalid(path)
  }
  if (typeof value === 'number') {
    if (
      (rule.minimum !== undefined && value < rule.minimum) ||
      (rule.maximum !== undefined && value > rule.maximum) ||
      (rule.exclusiveMinimum !== undefined &&
        value <= rule.exclusiveMinimum) ||
      (rule.exclusiveMaximum !== undefined && value >= rule.exclusiveMaximum)
    )
      invalid(path)
  }
  return value
}

function normalize(type: string, value: unknown, path: string): unknown {
  if (value == null) return value
  const alternatives = type.replace(/\?$/, '').split('|')
  // 只有可空、原始型別與列舉聯集；物件與陣列只在自己的分支展開。
  const base = alternatives.find((part) => part !== 'null')!
  if (base === 'decimal') {
    if (typeof value !== 'string' || !/^\d{1,9}(\.\d{1,3})?$/.test(value))
      return invalid(path)
    const milli = toMilli(value)
    if (milli <= 0n) return invalid(path)
    return fromMilli(milli)
  }
  if (base.endsWith('[]') && Array.isArray(value)) {
    return value.map((item, i) =>
      normalize(base.slice(0, -2), item, `${path}/${i}`),
    )
  }
  const shape = shapes[base]
  if (!shape || typeof value !== 'object' || Array.isArray(value)) return value
  if (typeof shape === 'string') return normalize(shape, value, path)
  return Object.fromEntries(
    Object.entries(value).map(([key, input]) => {
      const child = `${path}/${key}`
      const rule = inputConstraints[base]?.[key] ?? {}
      const normalized = constrain(input, rule, child)
      return [
        key,
        Object.hasOwn(shape, key)
          ? normalize(shape[key], normalized, child)
          : normalized,
      ]
    }),
  )
}

/** 驗證前複製及正規化輸入；失敗不改呼叫者的物件或 mock 世界。 */
export function validateInput(model: string, value: unknown): unknown {
  const normalized = normalize(model, value, '')
  const problems = contractProblems(model, normalized)
  if (problems.length) {
    const [path, issue] = problems[0].split(': ', 2)
    // 已知 schema 的必填欄位缺漏依 API-R12 回 field.required。
    invalid(path, issue === 'missing' ? 'field.required' : 'field.invalid')
  }
  return normalized
}
