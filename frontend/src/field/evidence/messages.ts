// 照片上傳與修改失敗時給現場人員的白話說明（FEV-R08、FEV-AC10）。
// 只用 `error.code` 與狀態碼對應，不顯示技術細節或識別碼（FEV-R15）。

import { errorDetailStrings, HttpError } from '../../http'
import { outageKindOf } from '../../maintenance/maintenanceState'
import { projectLockLabel } from '../../projects/lifecycle'
import { isUnreadableWrite } from '../../sheets/writeGuard'
import { UploadTimeoutError } from './evidenceApi'

const CODE_MESSAGES: Record<string, string> = {
  'evidence.file_too_large': '照片檔案太大，無法上傳。請捨棄後重新拍攝。',
  'evidence.invalid_image': '照片格式無法辨識。請捨棄後重新拍攝。',
  'evidence.sha256_mismatch': '照片在傳輸中不完整。請按「手動重送」再試一次。',
  'evidence.invalid_target':
    '選的檢查項目與這個檢查表不符。請捨棄後重新選擇檢查項目。',
  'evidence.requirement_changed':
    '這個檢查表的標準剛更新，舊檢查項目已失效。請重新整理頁面後再拍。',
  'evidence.task_locked':
    '這張查驗單目前只能查看照片，可能已完成或取消。請返回我的查驗單確認狀態。',
  'inspection_plan.archived':
    '所屬專案已封存，照片只能查看，無法新增、修改或刪除。',
  'evidence.idempotency_conflict':
    '這張照片和先前送出的內容不一樣。請刪除後重新拍攝。',
  'evidence.photo_deleted': '這張照片已被刪除。',
  'evidence.photo_locked': '這張照片已被鎖定，不能修改或刪除。',
  'permission.denied':
    '你目前沒有權限在這張查驗單新增、修改或刪除照片。請返回我的查驗單確認。',
}

/** 離線或連不上伺服器；照片仍留在畫面（FEV-AC11）。 */
export const OFFLINE_MESSAGE =
  '目前連不上網路，照片仍留在這個畫面。網路恢復後請按「手動重送」。'

/** 持續遇到伺服器暫時性錯誤（5xx、408、429）。 */
const SERVER_BUSY_MESSAGE =
  '伺服器暫時無法處理，照片仍留在這個畫面。請稍後按「手動重送」。'

/** 代理維護（UDS-R40）：上傳暫停，恢復後由使用者重送。 */
const MAINTENANCE_PAUSED_MESSAGE =
  '系統維護中，上傳已暫停，照片仍留在這個畫面。恢復後請按「手動重送」。'

/** 代理連不上 app（502／504）：照片不一定已收到，重送時以冪等鍵去重。 */
const UPSTREAM_PAUSED_MESSAGE =
  '暫時連不上伺服器，照片仍留在這個畫面。恢復後請按「手動重送」。'

/** 照片已送到伺服器，但回應的格式讀不懂：不是斷線，先確認再手動重送。 */
const UNREADABLE_MESSAGE =
  '照片已送出，但伺服器回的資料格式讀不懂，不是網路問題。請先看清單裡有沒有這張照片；沒有再按「手動重送」，同一張照片不會重複。'

/** 上傳失敗的說明文字；會帶出下一步（重送或捨棄）。 */
export function uploadFailureMessage(error: unknown): string {
  if (error instanceof UploadTimeoutError) return OFFLINE_MESSAGE
  if (isUnreadableWrite(error)) return UNREADABLE_MESSAGE
  const outage = outageKindOf(error)
  if (outage === 'maintenance') return MAINTENANCE_PAUSED_MESSAGE
  if (outage === 'upstream') return UPSTREAM_PAUSED_MESSAGE
  if (!(error instanceof HttpError)) return OFFLINE_MESSAGE
  // 專案在頁面開著時被結案／封存：照片還在畫面上，不能叫人捨棄。
  const locked = projectLockLabel(error.code)
  if (locked) {
    return `${locked}，這張照片還沒上傳，請先不要捨棄，聯絡專案經理恢復專案後再按「手動重送」。`
  }
  if (error.code && CODE_MESSAGES[error.code]) {
    return CODE_MESSAGES[error.code]
  }
  if (error.status === 413) return CODE_MESSAGES['evidence.file_too_large']
  if (error.status === 403) return CODE_MESSAGES['permission.denied']
  if (error.status === 404) {
    return '找不到這張查驗單，可能已被取消派送。請返回我的查驗單。'
  }
  if (error.status === 401) return '登入狀態已失效，請重新登入後再上傳。'
  if (error.status >= 500 || error.status === 408 || error.status === 429) {
    return SERVER_BUSY_MESSAGE
  }
  return '照片無法上傳。請捨棄後重新拍攝，若仍失敗請聯絡管理員。'
}

/** 修改註記、對應與刪除失敗的說明文字。 */
export function mutationFailureMessage(error: unknown): string {
  if (!(error instanceof HttpError)) {
    return '目前連不上網路，請稍後再試。'
  }
  if (errorDetailStrings(error.details)[0] === 'deleted') {
    return '這張照片已被刪除。'
  }
  if (error.code === 'evidence.invalid_target') {
    return '選的檢查項目與這個檢查表不符。請按「返回修改」重新選擇檢查項目。'
  }
  const locked = projectLockLabel(error.code)
  if (locked) {
    return `${locked}，照片只能查看，無法修改或刪除。請聯絡專案經理恢復專案。`
  }
  if (error.code && CODE_MESSAGES[error.code]) {
    return CODE_MESSAGES[error.code]
  }
  if (error.status === 403) return CODE_MESSAGES['permission.denied']
  if (error.status === 404) return '找不到這張照片，可能已被刪除。'
  if (error.status === 409)
    return '照片或查驗單狀態已改變，目前無法修改或刪除。請重新整理後確認。'
  if (error.status === 422) return '送出的內容有誤，請檢查後再試。'
  if (error.status >= 500) return '伺服器暫時無法處理，請稍後再試。'
  return '操作失敗，請稍後再試。'
}

/**
 * 上傳失敗後是否仍提供「手動重送」：可重試的失敗用盡自動次數後，
 * 代理維護或上游中斷（UDS-R40）、傳輸不完整（雜湊不符）、專案暫時結案或封存；其餘 4xx 只能捨棄後重拍（FEV-R08）。
 */
export function canResend(error: unknown, retryable: boolean): boolean {
  if (retryable || outageKindOf(error) || isUnreadableWrite(error)) return true
  return (
    error instanceof HttpError &&
    (error.code === 'evidence.sha256_mismatch' ||
      // 專案恢復後同一張照片可原樣重送，所以保留手動重送。
      projectLockLabel(error.code) !== null)
  )
}

/** FEV-R10：照片已消失或鎖定時，同步清單與覆蓋以免沿用舊狀態。 */
export function shouldRefreshPhoto(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.status === 404 ||
      (error.status === 409 && error.code === 'evidence.photo_locked'))
  )
}
