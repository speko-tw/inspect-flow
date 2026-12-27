import type { OpenForm } from '../open/openForm'
import { EMPTY_PASTE, type PasteState } from './ManyPaste'
import {
  isFilled,
  rowFromForm,
  withTrailingBlank,
  type ManyRow,
} from './manyForm'

/** 切到「一張」時存起來的完整草稿：切回來時第 2 列起的內容原樣還你。 */
export type Draft = { shared: OpenForm; rows: ManyRow[]; paste: PasteState }

export type Started = {
  shared: OpenForm
  rows: ManyRow[]
  paste: PasteState
  /** 單張改了「每一列都會套用」的共用欄位時，要在頁上說明。 */
  notice: string
}

/** 單張頁改了、但表格列沒有自己欄位的共用設定。 */
const SHARED_ONLY = [
  'system',
  'arrival_date',
  'phase',
  'storage_location',
  'medium',
  'test_pressure',
] as const

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b)

/**
 * 把單張頁改過的共用欄位合回共用設定，回傳說明文字。
 * 列內有自己欄位的（檢查表、派給、預定完成日、位置）由 rowFromForm 只改第 1 列；
 * 列內沒有的（系統、進場日…）只能改共用，所以要明說「每一列都會套用」。
 */
function mergeShared(
  carry: OpenForm,
  draft: Draft,
): { shared: OpenForm; rows: ManyRow[]; notes: string[] } {
  let shared = draft.shared
  let rows = draft.rows
  const notes: string[] = []
  if (carry.inspection_type !== shared.inspection_type) {
    const flips =
      (carry.inspection_type === 'INTAKE') !==
      (shared.inspection_type === 'INTAKE')
    shared = {
      ...shared,
      inspection_type: carry.inspection_type,
      checklist_id: carry.checklist_id,
      system: carry.system,
    }
    // 類型一換，各列另選的檢查表回到沿用；批次與送貨單號的意思也變了。
    rows = rows.map((row) => ({
      ...row,
      checklist_id: null,
      tag: flips ? '' : row.tag,
      new_batch: flips ? '' : row.new_batch,
    }))
    notes.push('類型已改，其他列另選的檢查表改回沿用。')
  }
  for (const key of SHARED_ONLY) {
    if (same(carry[key], shared[key])) continue
    shared = { ...shared, [key]: carry[key] }
    if (key === 'system')
      notes.push(`共用的系統已改成「${carry.system.name}」，每一列都會套用。`)
    else if (key === 'arrival_date')
      notes.push(
        `共用的進場日已改成 ${carry.arrival_date ?? '未填'}，每一列都會套用。`,
      )
    else notes.push('共用的其他設定已改，每一列都會套用。')
  }
  if (carry.later !== shared.later) shared = { ...shared, later: carry.later }
  return { shared, rows, notes }
}

/** 從單張頁切過來時的起始內容（有多列草稿就原樣還原並合回第 1 列）。 */
export function startFromCarry(
  state: { carry?: OpenForm; draft?: Draft } | null,
): Started | null {
  const carry = state?.carry
  if (!carry) return null
  const draft = state?.draft
  if (draft) {
    const merged = mergeShared(carry, draft)
    const at = merged.rows.findIndex(isFilled)
    const row = rowFromForm(carry, merged.shared, merged.rows[at])
    const next = [...merged.rows]
    if (at >= 0) next[at] = row
    else if (isFilled(row)) next[0] = row
    return {
      shared: merged.shared,
      rows: withTrailingBlank(next),
      paste: draft.paste,
      notice: merged.notes.join(''),
    }
  }
  const row = rowFromForm(carry, carry)
  row.zone_ids = carry.locations
    .map((item) => item.zone_id)
    .filter((id): id is string => Boolean(id))
  return {
    shared: {
      ...carry,
      name: '',
      locations: [],
      delivery_no: null,
      batch_id: null,
      received_qty_unit: null,
      location_text: undefined,
      from_task_id: undefined,
    },
    rows: withTrailingBlank([row]),
    paste: EMPTY_PASTE,
    notice: '',
  }
}
