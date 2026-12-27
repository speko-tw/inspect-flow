import { onSignedOut } from '../auth/sessionMemory'
import type { DeficiencyCreate, Severity } from '../sheets'
import { newIdempotencyKey } from '../field/uploadQueue/idempotencyKey'
import {
  attemptKey,
  clearAllAttempts,
  loadAttempt,
  purgeOtherUsers,
  removeAttempt,
  saveAttempt,
} from '../shared/attemptStorage'

/**
 * 「新增另一處缺失」的輸入與冪等鍵。只有「已送出過」的請求才存進瀏覽器：
 * 結果不明時鍵不能換，否則伺服器已建立、畫面再送一次會多出一筆（缺失只增不刪）。
 * 還沒送出的輸入不保留，取消就清掉。依使用者與單隔離，換人登入看不到前一人的。
 */
export interface AddPlaceDraft {
  pointId: string
  placeNote: string
  description: string
  severity: Severity | ''
  /** 送出過的請求；結果不明時鎖住內容，只能用同一把鍵、同一份內容再確認。 */
  attempt?: { key: string; body: DeficiencyCreate; pointId: string }
  uncertain: boolean
  /** 超過保留期限才還原：仍用原鍵確認一次，確認後清除。 */
  expired?: boolean
}

const KIND = 'add-place.v1'

// 登出時清掉所有人的暫存（模組載入之後才發生的登出）；
// 載入之前就已存在的他人資料由 `readAddPlaceDraft` 的使用者隔離與清除處理。
onSignedOut(clearAllAttempts)

function isStored(value: unknown): value is AddPlaceDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as AddPlaceDraft
  const attempt = draft.attempt
  return (
    typeof draft.pointId === 'string' &&
    typeof draft.placeNote === 'string' &&
    typeof draft.description === 'string' &&
    ['', 'MINOR', 'MODERATE', 'SEVERE'].includes(draft.severity) &&
    Boolean(attempt) &&
    typeof attempt!.key === 'string' &&
    typeof attempt!.pointId === 'string' &&
    Boolean(attempt!.body) &&
    typeof attempt!.body.description === 'string'
  )
}

/** 取目前草稿；有未確認的請求（含重新整理前送出的）就還原成「結果不明」。 */
export function readAddPlaceDraft(
  userId: string,
  sheetId: string,
  fallbackPointId: string,
): AddPlaceDraft {
  purgeOtherUsers(KIND, userId)
  const stored = loadAttempt(attemptKey(KIND, userId, sheetId), isStored)
  if (stored)
    return { ...stored.value, uncertain: true, expired: stored.expired }
  return {
    pointId: fallbackPointId,
    placeNote: '',
    description: '',
    severity: '',
    uncertain: false,
  }
}

/** 只有送出過的請求需要保留；沒有請求就沒有東西要存。 */
export function writeAddPlaceDraft(
  userId: string,
  sheetId: string,
  next: AddPlaceDraft,
): void {
  const key = attemptKey(KIND, userId, sheetId)
  if (next.attempt) saveAttempt(key, next)
  else removeAttempt(key)
}

/** 確認成功、被明確拒絕或使用者取消後，才丟掉鍵與輸入。 */
export function clearAddPlaceDraft(userId: string, sheetId: string): void {
  removeAttempt(attemptKey(KIND, userId, sheetId))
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
