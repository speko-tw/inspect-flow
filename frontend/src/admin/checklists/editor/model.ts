import { newIdempotencyKey } from '../../../field/uploadQueue/idempotencyKey'
import type {
  ChecklistPointOut,
  MeasurementFieldIn,
  PointIn,
} from '../../../sheets'
import {
  filledPointRows,
  parseInspectionStandard,
  validatePointRows,
  type PointRow,
} from '../../templates/batchRows'
import {
  formatInspectionStandard,
  type NumericCondition,
} from '../../../ui/inspectionStandard'
import { createBlankPointRow } from '../../templates/pointRowIdentity'

/** 實測欄保留穩定 client_id；重排項目或欄位不會改變數值標準綁定。 */
export type EditorRow = PointRow & {
  serverId?: string
  fields: (MeasurementFieldIn & { serverId?: string })[]
  boundField?: string
}

/** 新增實測欄預設必填；日期時間不帶單位（SHT-R09）。 */
export function newField(name = ''): MeasurementFieldIn {
  return {
    client_id: newIdempotencyKey(),
    name,
    field_type: 'text',
    unit: null,
    required: true,
    time_role: null,
  }
}

/** 六欄舊資料與八欄貼上共用同一入口，一列只建立一個實測欄。 */
export function reconcileRows(rows: PointRow[]): EditorRow[] {
  const used = new Set<string>()
  return rows.map((row) => {
    const previous = row as Partial<EditorRow>
    const copied = !!previous.serverId && row.id !== previous.serverId
    let fields = previous.fields?.map((field) =>
      copied
        ? { ...field, serverId: undefined, client_id: newIdempotencyKey() }
        : field,
    )
    let boundField = previous.boundField
    if (copied) {
      const index =
        previous.fields?.findIndex(
          (field) => field.client_id === boundField,
        ) ?? -1
      boundField = fields?.[index]?.client_id
    }
    if (!fields) {
      const type =
        row.measurement === '日期時間'
          ? 'datetime'
          : row.measurement === '數值' || row.judgment === 'numeric'
            ? 'number'
            : 'text'
      fields =
        row.measurement || row.judgment === 'numeric'
          ? [
              {
                ...newField(row.title),
                field_type: type,
                unit: type === 'number' ? row.unit || null : null,
                required: row.optional !== '是',
              },
            ]
          : []
    }
    // 複製一列時欄位也配置新身分，避免不同項目共用 client_id。
    fields = fields.map((field) => {
      let next = field
      if (used.has(field.client_id)) {
        next = {
          ...field,
          serverId: undefined,
          client_id: newIdempotencyKey(),
        }
        if (boundField === field.client_id) boundField = next.client_id
      }
      used.add(next.client_id)
      return next
    })
    if (row.judgment === 'numeric') {
      const bound = fields.find((field) => field.client_id === boundField)
      if (!bound) {
        const numeric = fields.find((field) => field.field_type === 'number')
        const field = numeric ?? {
          ...newField(row.title),
          field_type: 'number' as const,
          unit: row.unit,
        }
        if (!numeric) fields = [...fields, field]
        boundField = field.client_id
      }
    } else boundField = undefined
    const unit =
      fields.find((field) => field.client_id === boundField)?.unit ??
      fields.find((field) => field.field_type === 'number')?.unit ??
      ''
    return {
      ...row,
      serverId: copied ? undefined : previous.serverId,
      fields,
      boundField,
      unit,
    }
  })
}

/** 從資料層回應還原可編輯內容，保留多實測欄、選填與起訖。 */
export function fromPoint(point: ChecklistPointOut): EditorRow {
  return {
    id: point.id,
    serverId: point.id,
    title: point.title,
    instruction: point.instruction,
    judgment: point.numeric_standard
      ? 'numeric'
      : point.text_standard
        ? 'text'
        : 'none',
    standard:
      point.numeric_standard || point.text_standard
        ? formatInspectionStandard({
            ...point,
            measurement_fields: [],
            numeric_standard: point.numeric_standard
              ? {
                  ...point.numeric_standard,
                  // 單位只由實測欄維護，標準輸入保留數值表達式。
                  unit: '',
                  range_form: point.numeric_standard.range_form as
                    'interval' | 'tolerance' | null,
                  condition: point.numeric_standard
                    .condition as NumericCondition,
                }
              : null,
          })
        : '',
    unit:
      point.numeric_standard?.unit ??
      point.measurement_fields.find((f) => f.field_type === 'number')?.unit ??
      '',
    photos: String(point.evidence_requirements[0]?.min_count ?? 1),
    fields: point.measurement_fields.map((field) => ({
      client_id: field.id,
      serverId: field.id,
      name: field.name,
      field_type: field.field_type,
      unit:
        field.unit ??
        (field.id === point.numeric_standard?.measurement_field_id
          ? point.numeric_standard.unit
          : null),
      required: field.required,
      time_role: field.time_role,
    })),
    boundField: point.numeric_standard?.measurement_field_id ?? undefined,
  }
}

/** 至少一個項目與整張表唯一開始／結束角色在送出前一起檢查。 */
export function validateRows(rows: EditorRow[]): Record<string, string> {
  const current = reconcileRows(rows)
  const errors = validatePointRows(current)
  const roles = new Set<string>()
  for (const row of filledPointRows(current) as EditorRow[]) {
    if (row.title.trim().length > 256)
      errors[`${row.id}:title`] = '檢查項目名稱最多 256 字'
    if (row.instruction.length > 2000)
      errors[`${row.id}:instruction`] = '說明最多 2000 字'
    row.fields.forEach((field, i) => {
      const key = `${row.id}:field-${i}`
      if (!field.name.trim() || field.name.length > 256)
        errors[key] = '實測欄名稱須為 1～256 字'
      const unit = field.unit
      if (field.field_type === 'number' && !unit?.trim())
        errors[key] = '數值實測欄請填單位'
      if (field.time_role) {
        if (field.field_type !== 'datetime')
          errors[key] = '只有日期時間欄可設開始或結束'
        else if (roles.has(field.time_role))
          errors[key] = '整張檢查表只能各有一個開始與結束欄'
        roles.add(field.time_role)
      }
    })
  }
  return Object.fromEntries(
    Object.entries(errors).map(([key, value]) => [
      key,
      value.replaceAll('項次', '檢查項目'), // old-terms-ok: 轉換未換詞的來源
    ]),
  )
}

/** 只送資料層契約欄位；數值標準綁定選定的實測欄（SHT-R09）。 */
export function toPoints(rows: EditorRow[]): PointIn[] {
  return (filledPointRows(reconcileRows(rows)) as EditorRow[]).map(
    (row, index) => {
      const standard =
        row.judgment === 'numeric'
          ? parseInspectionStandard(row.standard, row.unit)
          : null
      return {
        ...(row.serverId ? { id: row.serverId } : {}),
        sequence: index + 1,
        title: row.title.trim(),
        instruction: row.instruction,
        text_standard:
          row.judgment === 'text' ? { text: row.standard.trim() } : null,
        numeric_standard: standard
          ? { ...standard, measurement_field_client_id: row.boundField! }
          : null,
        measurement_fields: row.fields.map((field) => ({
          ...(field.serverId ? { id: field.serverId } : {}),
          client_id: field.client_id,
          field_type: field.field_type,
          required: field.required,
          name: field.name.trim(),
          unit: field.field_type === 'number' ? field.unit?.trim() : null,
          time_role: field.field_type === 'datetime' ? field.time_role : null,
        })),
        evidence_requirements: [{ min_count: Number(row.photos || '1') }],
      }
    },
  )
}

/** 新表先給一列輸入入口，空白列不計入儲存內容。 */
export function blankRows(): EditorRow[] {
  return reconcileRows([createBlankPointRow()])
}
