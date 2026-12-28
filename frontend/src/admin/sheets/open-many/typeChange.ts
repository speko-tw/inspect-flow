import type { InspectionType } from '../../../sheets'
import { TYPE_LABELS } from '../sheetFacts'
import type { ManyRow } from './manyForm'

const crossesIntake = (from: InspectionType, to: InspectionType) =>
  (from === 'INTAKE') !== (to === 'INTAKE')

/** SHT-R97：欄位語意不同時先保留另一類型值，不當作新類型的輸入。 */
export function preserveRowType(
  row: ManyRow,
  from: InspectionType,
  to: InspectionType,
): ManyRow {
  if (!crossesIntake(from, to)) return row
  if (!row.tag && !row.new_batch && !row.inactive_type_values) return row
  return {
    ...row,
    tag: row.inactive_type_values?.tag ?? '',
    new_batch: row.inactive_type_values?.new_batch ?? '',
    inactive_type_values: { tag: row.tag, new_batch: row.new_batch },
  }
}

/** 只有實際填值的欄位與列需要提示，不讓空白列產生無關警告。 */
export function typeChangeNotice(
  rows: ManyRow[],
  from: InspectionType,
  to: InspectionType,
): string {
  if (!crossesIntake(from, to)) return ''
  const fields =
    from === 'INTAKE'
      ? ([['tag', '送貨單號']] as const)
      : ([
          ['tag', '批次'],
          ['new_batch', '待新增批次'],
        ] as const)
  return fields
    .flatMap(([key, label]) => {
      const filled = rows.flatMap((row, index) =>
        row[key].trim() ? [index + 1] : [],
      )
      if (!filled.length) return []
      return [
        `第 ${filled.join('、')} 列的${label}在${TYPE_LABELS[to]}不適用，` +
          `已保留；切回可恢復，送出不帶入。`,
      ]
    })
    .join('')
}
