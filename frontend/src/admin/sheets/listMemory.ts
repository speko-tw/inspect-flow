import type { Sheet, SheetStats } from '../../sheets'
import { onSignedOut } from '../../auth/sessionMemory'

/** 返回詳情之前保留的已載入頁面，不從統計猜出未載入資料。 */
export type ListData = {
  key: string
  rows: Sheet[]
  stats: SheetStats | null
  cursor: string | null
}
/** 以帳號、專案與查詢隔離，且每次返回後消耗快取。 */
export const listMemory = new Map<
  string,
  { data: ListData; scrollY: number; locationKey: string }
>()
/** 登出清除前一帳號的查驗單與返回位置（ADM-R44）。 */
export function clearSheetListMemory() {
  listMemory.clear()
}
onSignedOut(clearSheetListMemory)
