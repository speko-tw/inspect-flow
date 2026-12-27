import { onSignedOut, onUserRemembered } from '../auth/sessionMemory'
import type { DeficiencyCreate, Severity } from '../sheets'
import { newIdempotencyKey } from '../field/uploadQueue/idempotencyKey'

/**
 * 「新增另一處缺失」的輸入與冪等鍵，只存記憶體：關閉再開啟、切分頁都保留，
 * 結果不明時鍵不能換，否則伺服器已建立、畫面再送一次會多出一筆（缺失只增不刪）。
 */
export interface AddPlaceDraft {
  pointId: string
  placeNote: string
  description: string
  severity: Severity | ''
  /** 送出過的請求；結果不明時鎖住內容，只能用同一把鍵、同一份內容再確認。 */
  attempt?: { key: string; body: DeficiencyCreate; pointId: string }
  uncertain: boolean
}

const drafts = new Map<string, AddPlaceDraft>()
let owner: string | null = null

onSignedOut(() => {
  owner = null
  drafts.clear()
})
onUserRemembered((id) => {
  if (owner !== null && owner !== id) drafts.clear()
  owner = id
})

/** 取目前草稿；沒有就用預設值。 */
export function readAddPlaceDraft(
  sheetId: string,
  fallbackPointId: string,
): AddPlaceDraft {
  return (
    drafts.get(sheetId) ?? {
      pointId: fallbackPointId,
      placeNote: '',
      description: '',
      severity: '',
      uncertain: false,
    }
  )
}

/** 寫回草稿；結果不明時（有 attempt）不接受改內容。 */
export function writeAddPlaceDraft(
  sheetId: string,
  next: AddPlaceDraft,
): void {
  drafts.set(sheetId, next)
}

/** 確定寫入或確定被拒後，才丟掉鍵與輸入。 */
export function clearAddPlaceDraft(sheetId: string): void {
  drafts.delete(sheetId)
}

/** 取得這次送出要用的鍵與內容：有未確認的請求就沿用，否則新建。 */
export function attemptFor(
  draft: AddPlaceDraft,
  body: DeficiencyCreate,
): NonNullable<AddPlaceDraft['attempt']> {
  return (
    draft.attempt ?? {
      key: newIdempotencyKey(),
      body,
      pointId: draft.pointId,
    }
  )
}
