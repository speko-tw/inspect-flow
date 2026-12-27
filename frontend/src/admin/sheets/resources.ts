import {
  installSheetsMockFromEnv,
  readFailureText,
  SheetsApiError,
  SheetsShapeError,
  SheetsTimeoutError,
} from '../../sheets'
import { HttpError } from '../../http'

// T23/T24 共用資料層的開關只安裝一次，換頁不重設記憶體中的異動。
export const sheetsReady = installSheetsMockFromEnv()

/** 保留伺服器拒絕的事實，讓使用者重新載入或找有權限的人。 */
export function sheetError(error: unknown): string {
  // 回應形狀不對：重試沒用，要請使用者重新整理或回報。
  if (error instanceof SheetsShapeError)
    return readFailureText(error, '查驗單')
  // 逾時：寫入不知道有沒有成功，不能說失敗也不能說成功。
  if (error instanceof SheetsTimeoutError)
    return error.uncertain
      ? '還不確定有沒有成功，請重新載入確認。'
      : '這次讀取等太久，請重新載入。'
  if (error instanceof SheetsApiError) {
    if (error.status === 403) return '沒有操作權限，請找專案工程師或經理。'
    if (error.status === 404) return '找不到這張查驗單，可能已刪除或無權限。'
    if (error.code === 'inspection_task.has_record')
      return '這張單已有紀錄，不能刪除。請重新載入，再改用作廢。'
    if (error.code === 'inspection_task.in_issued_report')
      return '不能作廢：已收進已核發的報告，請專案經理更正報告。'
    if (error.status === 409)
      return '資料已變動或目前狀態不能操作，請重新載入後再試。'
    if (error.status === 422) return '資料不完整或沒有變動，請檢查欄位。'
  }
  return '無法完成操作，請稍後重新載入。你填的內容還在。'
}

/** 寫入逾時：結果未知，要給「重新載入核對」而不是「再試一次」。 */
export function isUncertainWrite(error: unknown): boolean {
  return error instanceof SheetsTimeoutError && error.uncertain
}

/**
 * 讀取失敗（清單、詳情）的說明：資料格式不符與連不上要分開講，
 * 其餘維持原本依狀態碼的說明。
 */
export function readError(error: unknown, subject = '查驗單'): string {
  if (error instanceof SheetsShapeError) return readFailureText(error, subject)
  // 讀取逾時或根本沒連上（fetch 的 TypeError）：不是伺服器拒絕。
  if (
    (error instanceof SheetsTimeoutError || !(error instanceof HttpError)) &&
    !(error instanceof SheetsApiError)
  )
    return readFailureText(error, subject)
  return sheetError(error)
}
