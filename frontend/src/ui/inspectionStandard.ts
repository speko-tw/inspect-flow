/**
 * 數值標準的條件值域；`<`、`>` 是不含等於的嚴格比較（TPL-R06）。
 * 前端各處共用此型別，避免後端新增條件時漏改某一處。
 */
export type NumericCondition = '<=' | '>=' | '<' | '>' | '=' | 'range'

/** 後端回應驗證用的條件白名單，與 `NumericCondition` 同步。 */
export const NUMERIC_CONDITIONS: readonly string[] = [
  '<=',
  '>=',
  '<',
  '>',
  '=',
  'range',
]

type NumericStandard = {
  value: string | null
  condition: NumericCondition
  unit: string | null
  tolerance: string | null
  range_form?: 'interval' | 'tolerance' | null
  lower_bound?: string | null
  upper_bound?: string | null
  measurement_field_id?: string | null
  measurement_field_client_key?: string
}

type InspectionPointStandard = {
  text_standard: { text: string } | null
  numeric_standard: NumericStandard | null
  measurement_fields: Array<{
    id?: string
    clientKey?: string
    unit: string | null
  }>
}

export function formatInspectionStandard(
  point: InspectionPointStandard,
  options: { requireCompleteInterval?: boolean } = {},
): string {
  const standard = point.numeric_standard
  if (!standard) return point.text_standard?.text.trim() || '標準未設定'

  const bound = point.measurement_fields.find(
    (field) =>
      (standard.measurement_field_client_key &&
        field.clientKey === standard.measurement_field_client_key) ||
      (standard.measurement_field_id &&
        field.id === standard.measurement_field_id),
  )
  const unit = (bound?.unit ?? standard.unit ?? '').trim()
  const suffix = unit ? ` ${unit}` : ''

  if (standard.condition === 'range') {
    if ((standard.range_form ?? 'tolerance') === 'interval') {
      const lower = standard.lower_bound?.trim()
      const upper = standard.upper_bound?.trim()
      if (options.requireCompleteInterval && (!lower || !upper)) {
        return '標準未設定'
      }
      if (lower && upper) return `${lower}～${upper}${suffix}`
      if (lower) return `≥ ${lower}${suffix}`
      if (upper) return `≤ ${upper}${suffix}`
      return '標準未設定'
    }
    const value = standard.value?.trim()
    const tolerance = standard.tolerance?.trim()
    return value && tolerance
      ? `${value} ± ${tolerance}${suffix}`
      : '標準未設定'
  }

  const value = standard.value?.trim()
  if (!value) return '標準未設定'
  const symbol = {
    '<=': '≤',
    '>=': '≥',
    '<': '<',
    '>': '>',
    '=': '＝',
  }[standard.condition]
  const tolerance = standard.tolerance?.trim()
  const extra = tolerance ? ` ± ${tolerance}` : ''
  return `${symbol} ${value}${extra}${suffix}`
}
