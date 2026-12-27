// 讀取或操作失敗時，各頁要說的話只有兩種根本不同的情況：
// 連不上（網路、逾時、伺服器忙）可以稍後再試；資料格式不符（後端回了
// 前端不認得的形狀）重試也沒用，要請使用者重新整理、仍然一樣就回報。
// 分開說清楚，使用者才知道該做什麼。

import { HttpError } from '../http'
import { SheetsShapeError, SheetsTimeoutError } from './api'

export type SheetsFailureKind =
  /** 連不上或太久沒回：網路、逾時、5xx、408、429。 */
  | 'unreachable'
  /** 回應形狀和預期不同。 */
  | 'shape'
  /** 伺服器明確拒絕（4xx）。 */
  | 'rejected'

/** 把錯誤歸成三類；不認得的例外（例如 fetch 的 TypeError）視為連不上。 */
export function sheetsFailureKind(error: unknown): SheetsFailureKind {
  if (error instanceof SheetsShapeError) return 'shape'
  if (error instanceof SheetsTimeoutError) return 'unreachable'
  if (error instanceof HttpError) {
    const { status } = error
    if (status >= 500 || status === 408 || status === 429) return 'unreachable'
    return 'rejected'
  }
  return 'unreachable'
}

/**
 * 讀不到資料時的說明（清單、詳情、設定頁的載入失敗用）。
 * `subject` 是畫面上叫的名字，例如「查驗單」「位置」。
 */
export function readFailureText(error: unknown, subject: string): string {
  switch (sheetsFailureKind(error)) {
    case 'shape':
      return `收到的${subject}資料格式不對（可能系統剛更新）。請重新整理頁面；還是一樣請回報。`
    case 'rejected':
      return `讀不到${subject}，可能已刪除或沒有權限。請重新載入。`
    default:
      return `連不上伺服器，讀不到${subject}。請檢查網路後重新載入。`
  }
}

/**
 * 各頁原本就有自己的讀取失敗文字（依狀態碼或畫面情境）。只在兩種「文字沒說對」
 * 的情況換成共用說明：資料格式不符，以及根本連不上（沒有 HTTP 回應）；
 * 其餘（伺服器明確回了狀態碼）維持 `fallback`。
 */
export function readFailureOr(
  error: unknown,
  subject: string,
  fallback: string,
): string {
  if (error instanceof SheetsShapeError) return readFailureText(error, subject)
  if (error instanceof SheetsTimeoutError || !(error instanceof HttpError))
    return readFailureText(error, subject)
  return fallback
}
