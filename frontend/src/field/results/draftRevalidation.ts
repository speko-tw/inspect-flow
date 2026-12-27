import { validFieldText } from '../../ui/fieldErrors'
import type { FieldTaskPoint } from '../api'
import type { Draft, Point } from './resultTypes'

/**
 * 使用者改動草稿後，判斷某個舊的欄位錯誤是否已經排除。
 * 回傳 true 代表該錯誤可以從畫面移除；不認得的錯誤碼一律保留。
 */
export function draftFieldErrorResolved(
  path: string,
  code: string,
  context: {
    next: Draft
    current: Point | undefined
    correctionReason: string
    correctionReasonRequired: boolean
  },
): boolean {
  const { next, current, correctionReason, correctionReasonRequired } = context
  if (!['field.required', 'field.invalid', 'field.too_long'].includes(code)) {
    return false
  }
  if (path === '/outcome') return Boolean(next.outcome)
  if (path === '/na_kind') {
    return next.outcome !== 'NA' || Boolean(next.naKind)
  }
  if (path === '/severity') {
    return next.outcome !== 'FAIL' || Boolean(next.severity)
  }
  if (path === '/comment') {
    return next.outcome !== 'FAIL' || validFieldText(next.comment, 1000, true)
  }
  if (path === '/na_reason') {
    return next.outcome !== 'NA' || validFieldText(next.naReason, 500, true)
  }
  if (path === '/reason') {
    return validFieldText(correctionReason, 200, correctionReasonRequired)
  }
  const validMeasurement = (
    field: FieldTaskPoint['measurement_fields'][number],
  ) => {
    const value = next.measurements[field.id] ?? ''
    return (
      validFieldText(
        value,
        field.field_type === 'number' ? 32 : 500,
        next.outcome !== 'NA',
      ) &&
      (field.field_type !== 'number' ||
        !value.trim() ||
        /^-?[0-9]+(?:\.[0-9]+)?$/.test(value.trim()))
    )
  }
  if (path === '/measurements') {
    return Boolean(current?.fields.every(validMeasurement))
  }
  const measurement = /^\/measurements\/(\d+)\/value$/.exec(path)
  if (!measurement) return false
  const field = current?.fields[Number(measurement[1])]
  if (!field) return false
  return validMeasurement(field)
}
