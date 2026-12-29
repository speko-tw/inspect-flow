import {
  ADMIN_REQUEST_DEADLINE_MS,
  withReadDeadline,
  withRequestDeadline,
} from '../../requestDeadline'

/** 範本建議寫入逾時只表示結果未知，不能推論伺服器未完成。 */
export class SuggestionWriteTimeoutError extends Error {
  constructor() {
    super('範本建議寫入逾時，結果尚未確認。')
    this.name = 'SuggestionWriteTimeoutError'
  }
}

/** 範本建議讀取核對逾時；原寫入結果仍依畫面鎖定處理。 */
export class SuggestionReadTimeoutError extends Error {
  constructor() {
    super('範本建議讀取核對逾時。')
    this.name = 'SuggestionReadTimeoutError'
  }
}

/** TPL-R31～R33 寫入共用 30 秒期限，不自動重送。 */
export const SUGGESTION_WRITE_TIMEOUT_MS = ADMIN_REQUEST_DEADLINE_MS

/** 期限內執行既有端點；逾時會忽略晚到結果並要求先核對。 */
export function withSuggestionWriteDeadline<T>(
  start: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return withRequestDeadline(
    start,
    () => new SuggestionWriteTimeoutError(),
    SUGGESTION_WRITE_TIMEOUT_MS,
  )
}

/** 等待既有 identity GET；讀取失敗不代表先前寫入沒有完成。 */
export function withSuggestionReadDeadline<T>(read: Promise<T>): Promise<T> {
  return withReadDeadline(
    read,
    () => new SuggestionReadTimeoutError(),
    undefined,
    SUGGESTION_WRITE_TIMEOUT_MS,
  )
}

/** 需要先以同一件建議的 GET 核對後才能解除的寫入鎖。 */
export type SuggestionWriteLockKind = 'unknown' | 'known' | 'refresh'

const volatileSuggestionWriteLocks = new Map<string, SuggestionWriteLockKind>()

function suggestionWriteLockKey(id: string): string {
  return `template-suggestion-write:${id}`
}

/** 讀取同一分頁工作階段留下的寫入核對鎖。 */
export function getSuggestionWriteLock(
  id: string,
): SuggestionWriteLockKind | null {
  const key = suggestionWriteLockKey(id)
  try {
    const stored = window.sessionStorage.getItem(key)
    if (stored === 'unknown' || stored === 'known' || stored === 'refresh') {
      volatileSuggestionWriteLocks.set(key, stored)
      return stored
    }
  } catch {
    // 儲存空間不可用時，SPA 仍以記憶體鎖保護目前分頁。
  }
  return volatileSuggestionWriteLocks.get(key) ?? null
}

/** 保留寫入結果狀態，避免離開詳情頁後直接重送。 */
export function setSuggestionWriteLock(
  id: string,
  kind: SuggestionWriteLockKind,
): void {
  const key = suggestionWriteLockKey(id)
  volatileSuggestionWriteLocks.set(key, kind)
  try {
    window.sessionStorage.setItem(key, kind)
  } catch {
    // 儲存空間不可用時仍保留目前 SPA 的記憶體鎖。
  }
}

/** 只有同一件建議的 fresh GET 成功後才解除寫入鎖。 */
export function clearSuggestionWriteLock(id: string): void {
  const key = suggestionWriteLockKey(id)
  volatileSuggestionWriteLocks.delete(key)
  try {
    window.sessionStorage.removeItem(key)
  } catch {
    // 儲存空間不可用時仍清除目前 SPA 的記憶體鎖。
  }
}
