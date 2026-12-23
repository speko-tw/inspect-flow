import { errorDetailStrings, HttpError, httpErrorMessage } from '../../http'

/** 是哪個操作失敗；同一個錯誤碼在不同操作旁要說不同的「下一步」。 */
export type ReportAction = 'save' | 'select' | 'number' | 'discard' | 'keep'

/** 錯誤說明；`reload` 表示畫面要提供「載入最新內容」。 */
export interface ReportErrorView {
  message: string
  reload: boolean
}

const ACTION_LABELS: Record<ReportAction, string> = {
  save: '儲存',
  select: '修改挑選範圍',
  number: '套用編號組成',
  discard: '捨棄草稿',
  keep: '儲存這個決定',
}

/** 專案已封存時，報告只能查看與下載。 */
export const ARCHIVED_MESSAGE =
  '專案已封存，報告只能查看與下載。要修改或產生報告，' +
  '請先由專案經理或系統管理員在專案概況恢復專案。'

/**
 * 畫面處理的後端錯誤碼；與後端 ErrorCode 的對照由契約測試把關
 * （fixtures/report-errors-contract.json）。新增、改名都要同步。
 */
export const HANDLED_REPORT_CODES = [
  'project.archived',
  'project.closed',
  'report.attempt_superseded',
  'report.document_number_conflict',
  'report.document_number_too_long',
  'report.form_conflict',
  'report.generating',
  'report.generation_busy',
  'report.numbering_conflict',
  'report.selection_conflict',
  'report.selection_outdated',
  'report.source_changed',
] as const

/**
 * 把表單、挑選範圍、編號與捨棄的錯誤轉成「原因＋下一步」。
 * 依後端專用錯誤碼判斷，不看狀態碼也不猜；不認得的才退回通用說明，
 * 且優先使用後端附的白話 `details`。
 */
export function describeReportError(
  error: unknown,
  action: ReportAction,
): ReportErrorView {
  if (!(error instanceof HttpError)) {
    return { message: httpErrorMessage(error), reload: false }
  }
  switch (error.code) {
    case 'report.form_conflict':
      return {
        message:
          '別的分頁或同事剛改過這份報告，你的修改還沒有存進去。' +
          '畫面上填的內容先保留，請載入最新內容後再重填一次。',
        reload: true,
      }
    case 'report.selection_conflict':
      return {
        message:
          '別的分頁或同事剛改過這份報告，你的挑選還沒有存進去。' +
          '請載入最新內容，確認後再挑選一次。',
        reload: true,
      }
    case 'report.numbering_conflict':
      return {
        message:
          '這份報告在你套用前已被別處修改（別的分頁或同事），' +
          '編號組成沒有套用。請載入最新內容後再套用。',
        reload: true,
      }
    case 'report.generating':
      return {
        message:
          '這份報告正在產生預覽（別的分頁或同事剛按了產生），' +
          `現在不能${ACTION_LABELS[action]}。` +
          '請等產生完成後，載入最新內容再試。',
        reload: true,
      }
    case 'report.document_number_too_long':
      return {
        message:
          '文件編號超過 100 個字。請縮短前綴、樓層範圍、' +
          '系統代碼或文件類型後再套用。',
        reload: false,
      }
    case 'project.archived':
      return { message: ARCHIVED_MESSAGE, reload: false }
    case 'project.closed':
      return {
        message: '專案已結案，這個操作目前不能執行。',
        reload: false,
      }
    default: {
      const details = errorDetailStrings(error.details)
      if ((error.status === 409 || error.status === 422) && details.length) {
        return { message: details.join('；'), reload: error.status === 409 }
      }
      return { message: httpErrorMessage(error), reload: false }
    }
  }
}
