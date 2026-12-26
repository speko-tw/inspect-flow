import type { SheetAnswer } from './answer'

/** 只保留未確認送達的輸入與版本，重建後仍須核對伺服器版本。 */
export type SheetEdit = {
  value: SheetAnswer
  baseline: SheetAnswer
  generation: number
  resultRevision: number | null
  draftVersion: number | null
}
/** 單一帳號在一張查驗單上未確認送達的編輯集合。 */
export type SheetEdits = Record<string, SheetEdit>
/** 草稿在此次分頁輸入開始時所依據的正式結果版本。 */
export type DraftBaseRevisions = Record<string, number | null | 'unknown'>

function key(id: string, ownerId: string) {
  return `inspectflow.field.unsaved:${ownerId}:${id}`
}
function draftBaseKey(id: string, ownerId: string) {
  return `inspectflow.field.draft-bases:${ownerId}:${id}`
}
function answer(value: unknown): value is SheetAnswer {
  if (!value || typeof value !== 'object') return false
  const row = value as SheetAnswer
  return (
    [null, 'PASS', 'FAIL', 'NA'].includes(row.outcome) &&
    [null, 'MINOR', 'MODERATE', 'SEVERE'].includes(row.severity) &&
    [null, 'NONE', 'CANNOT_MEASURE'].includes(row.na_kind) &&
    typeof row.comment === 'string' &&
    typeof row.na_reason === 'string' &&
    Boolean(row.measurements) &&
    typeof row.measurements === 'object' &&
    !Array.isArray(row.measurements) &&
    Object.values(row.measurements).every((text) => typeof text === 'string')
  )
}
function revision(value: unknown) {
  return value === null || (Number.isInteger(value) && Number(value) > 0)
}
function draftBaseRevision(value: unknown) {
  return value === 'unknown' || revision(value)
}

/** sessionStorage 隨分頁隔離，原帳號重新載入才會恢復該單的輸入。 */
export function recoverEdits(id: string, ownerId: string): SheetEdits {
  try {
    const raw = sessionStorage.getItem(key(id, ownerId))
    if (!raw) return {}
    const rows: unknown = JSON.parse(raw)
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return {}
    if (
      !Object.values(rows).every((row: unknown) => {
        if (!row || typeof row !== 'object') return false
        const edit = row as SheetEdit
        return (
          answer(edit.value) &&
          answer(edit.baseline) &&
          Number.isInteger(edit.generation) &&
          edit.generation > 0 &&
          revision(edit.resultRevision) &&
          revision(edit.draftVersion)
        )
      })
    )
      return {}
    return rows as SheetEdits
  } catch {
    // 裝置停用儲存或舊資料損毀時仍可從伺服器讀取。
    return {}
  }
}

/** 每次輸入同步備份；只有收到寫入確認或明確還原原值才清除。 */
export function rememberEdits(
  id: string,
  ownerId: string,
  edits: SheetEdits,
): boolean {
  try {
    if (Object.keys(edits).length === 0)
      sessionStorage.removeItem(key(id, ownerId))
    else sessionStorage.setItem(key(id, ownerId), JSON.stringify(edits))
    return true
  } catch {
    return false
  }
}

/** 重建逐項頁時，避免以剛重讀的版本覆蓋輸入開始後的結果。 */
export function recoverDraftBaseRevisions(
  id: string,
  ownerId: string,
): DraftBaseRevisions {
  try {
    const raw = sessionStorage.getItem(draftBaseKey(id, ownerId))
    if (!raw) return {}
    const rows: unknown = JSON.parse(raw)
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return {}
    if (
      !Object.entries(rows).every(
        ([pointId, value]) => pointId && draftBaseRevision(value),
      )
    )
      return {}
    return rows as DraftBaseRevisions
  } catch {
    return {}
  }
}

/** 草稿升格或刪除後清除基準；尚未升格的草稿保留跨頁基準。 */
export function rememberDraftBaseRevisions(
  id: string,
  ownerId: string,
  revisions: DraftBaseRevisions,
): boolean {
  try {
    const storageKey = draftBaseKey(id, ownerId)
    if (Object.keys(revisions).length === 0)
      sessionStorage.removeItem(storageKey)
    else sessionStorage.setItem(storageKey, JSON.stringify(revisions))
    return true
  } catch {
    return false
  }
}
