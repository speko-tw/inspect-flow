import { ContractError, assertContract } from '../sheets/contract'

/**
 * 寫入成功後的回應讀取結果。
 * `unreadable` 代表伺服器已經寫入、但回應形狀不對（缺欄位或嚴格契約檢查擋下）：
 * 畫面不得把它當成失敗，也不得插入半殘資料或自動重送，只能重讀清單核對。
 */
export type WriteRead<T> = { kind: 'ok'; value: T } | { kind: 'unreadable' }

/** 回應形狀符合契約才採用；不符一律視為讀不懂，不拋錯。 */
export function readWritten<T>(model: string, value: unknown): WriteRead<T> {
  try {
    return { kind: 'ok', value: assertContract<T>(model, value) }
  } catch (error) {
    if (error instanceof ContractError) return { kind: 'unreadable' }
    throw error
  }
}

/**
 * 嚴格契約檢查下，傳輸層會在寫入成功後直接拋 `ContractError`
 * （正式版則放行，由 `readWritten` 擋）；兩條路都要當成「已寫入、讀不懂」。
 */
export function isUnreadableWrite(error: unknown): boolean {
  return error instanceof ContractError
}
