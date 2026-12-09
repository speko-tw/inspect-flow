// 進入支援頁前的頁面（SUP-R05）。各入口以 `location.state.from` 傳來，
// 只存 pathname，不含 query 與 hash；這裡再做一次防禦性整理，因為
// state 可能被瀏覽器歷程還原成任何值。

import { isSafeRedirectPath } from '../auth/safeRedirect'
import { ROUTES } from '../routes'

/**
 * 取出安全的來源頁 pathname；不是站內路徑、或來源本身就是支援頁
 * （手冊、Q&A 之間互相跳轉）時回傳 `null`，視為直接開啟。
 */
export function supportOriginFrom(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null
  const from = (state as { from?: unknown }).from
  if (!isSafeRedirectPath(from)) return null
  const pathname = from.split(/[?#]/, 1)[0]
  const supportRoot = ROUTES.support.path
  if (pathname === supportRoot || pathname.startsWith(`${supportRoot}/`)) {
    return null
  }
  return pathname
}
