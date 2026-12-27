import { ContractError } from './contract'
import type { DeficiencyOut, DraftOut, FollowUpOut, ResultOut } from './types'

/**
 * 寫入成功後的回應讀取結果。
 * `unreadable` 代表伺服器已經寫入、但回應形狀不對（缺欄位或嚴格契約檢查擋下）：
 * 畫面不得把它當成失敗，也不得插入半殘資料或自動重送，只能重讀清單核對。
 */
export type WriteRead<T> = { kind: 'ok'; value: T } | { kind: 'unreadable' }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * 畫面真的會讀取的欄位才檢查：缺了就會在畫面上當掉的那幾個。
 * 不做 uuid、時間格式等嚴格比對（那是開發期的契約檢查），避免把正常回應誤判。
 */
export const isResultOut = (value: unknown): value is ResultOut =>
  isObject(value) &&
  typeof value.point_id === 'string' &&
  typeof value.revision === 'number' &&
  Array.isArray(value.measurements) &&
  isObject(value.filled_by)

/** 草稿回應；欄位同上，畫面會讀 measurements 與 version。 */
export const isDraftOut = (value: unknown): value is DraftOut =>
  isObject(value) &&
  typeof value.point_id === 'string' &&
  typeof value.version === 'number' &&
  Array.isArray(value.measurements) &&
  isObject(value.saved_by)

/** 改善紀錄：畫面會讀 photos 與 created_at。 */
export const isFollowUpOut = (value: unknown): value is FollowUpOut =>
  isObject(value) &&
  typeof value.id === 'string' &&
  Array.isArray(value.photos) &&
  typeof value.created_at === 'string' &&
  isObject(value.created_by)

/** 缺失：畫面會讀 allowed_actions 與 follow_ups。 */
export const isDeficiencyOut = (value: unknown): value is DeficiencyOut =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.point_id === 'string' &&
  typeof value.seq === 'number' &&
  Array.isArray(value.allowed_actions) &&
  Array.isArray(value.follow_ups)

/** 回應符合畫面需要的形狀才採用；不符一律視為讀不懂，不拋錯。 */
export function readWritten<T>(
  value: unknown,
  valid: (value: unknown) => value is T,
): WriteRead<T> {
  return valid(value) ? { kind: 'ok', value } : { kind: 'unreadable' }
}

/** 伺服器已回成功，但內容讀不懂（缺欄位、格式不符）；不是斷線，也不能自動重送。 */
export class UnreadableResponseError extends Error {
  constructor(subject: string) {
    super(`${subject} response has an unexpected shape`)
    this.name = 'UnreadableResponseError'
  }
}

/**
 * 嚴格契約檢查下，傳輸層會在寫入成功後直接拋 `ContractError`
 * （正式版則放行，由 `readWritten` 擋）；兩條路都要當成「已寫入、讀不懂」。
 */
export function isUnreadableWrite(error: unknown): boolean {
  return (
    error instanceof ContractError || error instanceof UnreadableResponseError
  )
}
