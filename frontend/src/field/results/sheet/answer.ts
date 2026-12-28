import {
  formatInspectionStandard,
  NUMERIC_CONDITIONS,
  type NumericCondition,
} from '../../../ui/inspectionStandard'
import type {
  DraftPut,
  CompleteBody,
  FieldSheetDetail,
  Outcome,
  ResultPut,
  SheetPoint,
} from '../../../sheets'

/** SHT-R60：半填與已判定共用輸入形狀，版本由伺服器快照提供。 */
export type SheetAnswer = {
  outcome: Outcome | null
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
  comment: string
  na_kind: 'NONE' | 'CANNOT_MEASURE' | null
  na_reason: string
  measurements: Record<string, string>
}

/** 重新進入時優先帶回草稿，避免舊結果蓋掉改判到一半的輸入。 */
export function answerFrom(point: SheetPoint): SheetAnswer {
  const source = point.draft ?? point.result
  return {
    outcome: source?.outcome ?? null,
    severity: source?.severity ?? null,
    comment: source?.comment ?? '',
    na_kind: source?.na_kind ?? null,
    na_reason: source?.na_reason ?? '',
    measurements: Object.fromEntries(
      source?.measurements.map((field) => [field.field_id, field.value]) ?? [],
    ),
  }
}

/** 未填的選填欄位省略；切換判定時不送不相容的嚴重度與原因。 */
export function answerBody(value: SheetAnswer): DraftPut {
  return {
    expected_version: null,
    outcome: value.outcome,
    severity: value.outcome === 'FAIL' ? value.severity : null,
    comment: value.comment.trim() || null,
    na_kind: value.outcome === 'NA' ? value.na_kind : null,
    na_reason: value.outcome === 'NA' ? value.na_reason.trim() || null : null,
    measurements: Object.entries(value.measurements)
      .filter(([, text]) => text.trim())
      .map(([field_id, text]) => ({ field_id, value: text.trim() })),
  }
}

/** SHT-R64～R69：照片不擋暫存／判定，必填與整張起訖仍由後端覆核。 */
export function answerErrors(
  point: SheetPoint,
  value: SheetAnswer,
  sheet: FieldSheetDetail,
): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!value.outcome) errors['/outcome'] = 'field.required'
  if (value.outcome === 'FAIL') {
    if (!value.severity) errors['/severity'] = 'field.required'
    if (!value.comment.trim()) errors['/comment'] = 'field.required'
  }
  if (value.outcome === 'NA') {
    if (!value.na_kind) errors['/na_kind'] = 'field.required'
    if (value.na_kind === 'CANNOT_MEASURE' && !value.na_reason.trim())
      errors['/na_reason'] = 'field.required'
    return errors
  }
  const times: { START?: string; END?: string } = {}
  for (const row of sheet.points) {
    row.measurement_fields.forEach((field) => {
      const text =
        row.point_id === point.point_id
          ? value.measurements[field.field_id]
          : row.result?.measurements.find(
              (item) => item.field_id === field.field_id,
            )?.value
      if (text && field.time_role && field.field_type === 'datetime')
        times[field.time_role] = text
    })
  }
  point.measurement_fields.forEach((field, index) => {
    const text = value.measurements[field.field_id]?.trim() ?? ''
    const path = `/measurements/${index}/value`
    if (field.required && !text) errors[path] = 'field.required'
    if (
      text &&
      field.field_type === 'number' &&
      !/^-?\d+(?:\.\d+)?$/.test(text)
    )
      errors[path] = 'field.invalid'
    if (
      text &&
      field.field_type === 'datetime' &&
      !Number.isFinite(Date.parse(text))
    )
      errors[path] = 'field.invalid'
    if (field.time_role && times.START && times.END && times.END < times.START)
      errors[path] = 'inspection_result.end_before_start'
  })
  return errors
}

/** F32：自動保存需填齊答案及已上傳照片，不把佇列中的照片當證據。 */
export function readyAnswer(
  point: SheetPoint,
  value: SheetAnswer,
  sheet: FieldSheetDetail,
): boolean {
  return (
    Object.keys(answerErrors(point, value, sheet)).length === 0 &&
    (value.outcome === 'NA' ||
      point.photo_count >= Math.max(1, point.min_photos))
  )
}

/** 結果版本與草稿版本各自帶入；半填不得冒充有效結果。 */
export function resultBody(point: SheetPoint, value: SheetAnswer): ResultPut {
  const { expected_version: _, ...body } = answerBody(value)
  void _
  return {
    ...body,
    outcome: value.outcome!,
    measurements: value.outcome === 'NA' ? [] : body.measurements,
    expected_revision: point.result?.revision ?? null,
  }
}

/** 用同一小數位數的整數比對，避免 0.4−0.3 被浮點誤差判成超標。 */
function exactValues(...raw: (string | null | undefined)[]): bigint[] | null {
  const texts = raw.map((value) => value?.trim() ?? '')
  if (
    texts.some(
      (value) => value.length > 64 || !/^-?\d+(?:\.\d+)?$/.test(value),
    )
  )
    return null
  const scale = Math.max(
    ...texts.map((value) => value.split('.')[1]?.length ?? 0),
  )
  return texts.map((value) =>
    BigInt(
      value.replace('.', '') +
        '0'.repeat(scale - (value.split('.')[1]?.length ?? 0)),
    ),
  )
}

/** SHT-R66：只在選符合且能完整解析數值標準時提醒，不代判或阻擋。 */
export function outsideStandard(
  point: SheetPoint,
  value: SheetAnswer,
): boolean {
  const standard = point.numeric_standard
  if (!standard || value.outcome !== 'PASS') return false
  const measured = value.measurements[standard.measurement_field_id ?? '']
  if (standard.condition === 'range') {
    if (standard.range_form === 'interval') {
      const lower = exactValues(measured, standard.lower_bound)
      const upper = exactValues(measured, standard.upper_bound)
      return Boolean(
        (lower && lower[0]! < lower[1]!) || (upper && upper[0]! > upper[1]!),
      )
    }
    const values = exactValues(measured, standard.value, standard.tolerance)
    if (!values) return false
    const difference = values[0]! - values[1]!
    return (difference < 0n ? -difference : difference) > values[2]!
  }
  const values = exactValues(measured, standard.value)
  if (!values) return false
  const [actual, limit] = values as [bigint, bigint]
  switch (standard.condition) {
    case '<=':
      return actual > limit
    case '<':
      return actual >= limit
    case '>=':
      return actual < limit
    case '>':
      return actual <= limit
    case '=':
      return actual !== limit
    default:
      return false
  }
}

/** 只用伺服器完整數算進度；草稿、缺照片與需重填都不能灌水。 */
export function remaining(sheet: FieldSheetDetail): number {
  return Math.max(
    0,
    sheet.progress.point_count - sheet.progress.complete_count,
  )
}

export { taiwanToday } from '../../fieldTime'

/** 契約的標準沿用共用格式，範圍與容差不可印成空白或內部代碼。 */
export function standardText(point: SheetPoint): string {
  const standard = point.numeric_standard
  if (standard && !NUMERIC_CONDITIONS.includes(standard.condition))
    return point.text_standard?.text || '依圖說與規範'
  return formatInspectionStandard({
    text_standard: point.text_standard,
    numeric_standard: standard
      ? {
          ...standard,
          condition: standard.condition as NumericCondition,
          range_form:
            standard.range_form === 'interval' ? 'interval' : 'tolerance',
        }
      : null,
    measurement_fields: point.measurement_fields.map((field) => ({
      id: field.field_id,
      unit: field.unit,
    })),
  })
}

/** CMV-R22：未代登不帶身分資料，成員只送成員鍵，外部只送姓名。 */
export function completionBody(value: CompleteBody): CompleteBody {
  const common = {
    inspection_date: value.inspection_date,
    proxy_entry: Boolean(value.proxy_entry),
  }
  if (!value.proxy_entry) return common
  return value.actual_inspector_identity_type === 'EXTERNAL'
    ? {
        ...common,
        actual_inspector_identity_type: 'EXTERNAL',
        actual_inspector: value.actual_inspector?.trim(),
      }
    : {
        ...common,
        actual_inspector_identity_type: 'PROJECT_MEMBER',
        actual_inspector_project_member_id:
          value.actual_inspector_project_member_id,
      }
}
