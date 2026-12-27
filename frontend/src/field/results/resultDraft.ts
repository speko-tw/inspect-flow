import type { FieldInspectionResult } from '../api'
import type { Draft } from './resultTypes'

/** 尚未作答的空草稿。 */
export const emptyDraft: Draft = {
  outcome: '',
  severity: '',
  comment: '',
  naReason: '',
  naKind: '',
  measurements: {},
}

/** 由已存結果還原作答草稿；沒有結果時給空草稿。 */
export function draftFrom(result: FieldInspectionResult | null): Draft {
  if (!result) return { ...emptyDraft, measurements: {} }
  return {
    outcome: result.outcome,
    severity: result.severity ?? '',
    comment: result.comment ?? '',
    naReason: result.na_reason ?? '',
    naKind: result.na_kind ?? 'CANNOT_MEASURE',
    measurements: Object.fromEntries(
      result.measurements.map((row) => [row.field_id, row.value]),
    ),
  }
}

/** 草稿是否與已存內容相同，用來判斷有沒有未儲存的修改。 */
export function sameDraft(left: Draft, right: Draft) {
  return JSON.stringify(left) === JSON.stringify(right)
}
