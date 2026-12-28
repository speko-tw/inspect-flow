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

/** 同分頁優先恢復；App 重開時只取原帳號、同一張單的未確認備份。 */
export function recoverEdits(id: string, ownerId: string): SheetEdits {
  try {
    const storageKey = key(id, ownerId)
    const raw =
      sessionStorage.getItem(storageKey) ?? localStorage.getItem(storageKey)
    if (raw) sessionStorage.setItem(storageKey, raw)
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
  const storageKey = key(id, ownerId)
  try {
    const previous = sessionStorage.getItem(storageKey)
    if (Object.keys(edits).length === 0) {
      sessionStorage.removeItem(storageKey)
      // 另一分頁較新的備份不能被本頁確認動作刪掉。
      if (localStorage.getItem(storageKey) === previous)
        localStorage.removeItem(storageKey)
    } else {
      const raw = JSON.stringify(edits)
      sessionStorage.setItem(storageKey, raw)
      localStorage.setItem(storageKey, raw)
    }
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

/** 不適用免送實測值；切回原判定仍須保留使用者先前輸入。 */
export type RetainedAnswers = Record<string, SheetAnswer>

function measurementsKey(id: string, ownerId: string) {
  return `inspectflow.field.measurements:${ownerId}:${id}`
}

/** 只讀原帳號、原查驗單的輸入，不將暫時免填的保留值冒充正式結果。 */
export function recoverAnswerInputs(
  id: string,
  ownerId: string,
): RetainedAnswers {
  try {
    const rows: unknown = JSON.parse(
      localStorage.getItem(measurementsKey(id, ownerId)) ?? '{}',
    )
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return {}
    if (!Object.values(rows).every(answer)) return {}
    return rows as RetainedAnswers
  } catch {
    return {}
  }
}

/** 改判只改送出形狀；保留值在完成整張單後清除。 */
export function rememberAnswerInputs(
  id: string,
  ownerId: string,
  rows: RetainedAnswers,
) {
  try {
    const storageKey = measurementsKey(id, ownerId)
    if (Object.keys(rows).length)
      localStorage.setItem(storageKey, JSON.stringify(rows))
    else localStorage.removeItem(storageKey)
  } catch {
    /* 裝置拒絕持久儲存時仍保留本次頁面記憶。 */
  }
}
