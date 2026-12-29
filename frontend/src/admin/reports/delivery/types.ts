import type { ReactNode } from 'react'
import { HttpError } from '../../../http'

/** 同一操作列收納列印與登記，避免桌面及手機出現兩組主操作。 */
export type PrintPanelRenderer = (
  actions: ReactNode,
  hidden: boolean,
) => ReactNode

/** RPT-R33：登記是事件，不是報告狀態。 */
export type EventKind =
  'SENT' | 'OWNER_ACCEPTED' | 'OWNER_REJECTED' | 'PAPER_RETURNED'

/** 登記請求，B2 接線時保持與規格相同的欄位。 */
export type EventInput =
  | {
      kind: 'PRINT_READY'
      occurred_on?: never
      note?: never
      responder_name?: never
      reply_channel?: never
    }
  | {
      kind: EventKind
      occurred_on: string
      note?: string
      responder_name?: string
      reply_channel?: 'EMAIL' | 'MESSAGE' | 'PHONE' | 'IN_PERSON'
    }

/** 只需要報告身分與登記資格；資格由容器依後端結果提供。 */
export type DeliveryReport = {
  id: string
  name: string
  document_number: string
  letter: string
  next_letter: string
  send_no: number
  issued_on: string
  sent_on: string | null
  status: 'ISSUED' | 'SUPERSEDED' | 'DRAFT' | 'PENDING_ISSUE'
  lifecycle:
    | 'CURRENT'
    | 'SUPERSEDED_SENT'
    | 'SUPERSEDED_UNSENT'
    | 'WORKING'
    | 'GENERATING'
    | 'CANCELLED'
  is_latest_sent: boolean
  latest_sent_href: string
  owner_response: {
    kind: 'OWNER_ACCEPTED' | 'OWNER_REJECTED'
    occurred_on: string
    note?: string | null
    actor_name?: string | null
    responder_name?: string | null
    reply_channel?: 'EMAIL' | 'MESSAGE' | 'PHONE' | 'IN_PERSON' | null
  } | null
  paper_returned_on: string | null
  paper_return_note?: string | null
}

/** 歷程頁可掛入作廢操作，原事件由歷程容器保留。 */
export type DeliveryEvent = {
  id: string
  kind: EventKind
  occurred_on: string
  note: string | null
  actor_name: string
  voided: boolean
}

/** RPT-R37：伺服器設定與唯讀配號高水位。 */
export type ReportDefaults = {
  default_template_id: string | null
  report_number_start: number | null
  highest_assigned_number?: number | null
  default_template_name?: string | null
}

/** 僅列全域與本專案樣板，不可用項目仍保留以顯示退回提示。 */
export type DefaultTemplate = {
  id: string
  name: string
  available: boolean
}

/** 台北日曆日避免跨時區午夜造成登記日期偏移。 */
export function taipeiToday() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei',
  }).format(new Date())
}

/** 後端 adapter 丟出代碼；畫面不直接顯示內部代碼或例外文字。 */
export function deliveryError(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  if (code.includes('saved_read_failed'))
    return '已登記，但最新內容讀不到。請重新載入確認，暫時不要再次登記'
  if (code.includes('result_unknown'))
    return '連線逾時，登記結果尚未確認。請重新載入確認，暫時不要再次登記'
  if (code.includes('NOT_LATEST_SENT'))
    return '這份不是最近一份已送出的版本，請到最新那份登記'
  if (code.includes('void_blocked_by_later_issue'))
    return '登記之後已核發了新的版本，不能作廢'
  if (code.includes('void_blocked_by_dependents'))
    return '請先作廢依附的回覆或退回'
  if (code.includes('event_already_voided')) return '這筆已經收回了'
  if (code.includes('print_ready_already_registered'))
    return '這份已經標示過了，請重新確認有效日期'
  if (code.includes('already_')) return '這份已經登記過了'
  if (code.includes('NOT_ACCEPTED'))
    return '業主接受查驗的登記已改變，請重新確認'
  if (code.includes('PAPER_RETURNED'))
    return '這個版次已登記紙本退回，請先更正這份報告'
  if (code.includes('403') || code.includes('permission'))
    return '你沒有執行這個操作的權限'
  if (code.includes('event_date_invalid')) return '日期不在可登記範圍內'
  if (code.includes('NOT_CURRENT')) return '只有現行已核發版可以登記送出'
  if (code.includes('NOT_SENT'))
    return '請先登記送出，再登記業主回覆或紙本退回'
  if (code.includes('template_unavailable'))
    return '這份報告樣板已無法使用，請重新選擇'
  if (code.includes('field.invalid')) return '起始號只能往上調，請重新確認'
  if (code.includes('http_4')) return '這次操作已被拒絕，請重新確認資料'
  return '操作未完成，請重新載入確認資料後再試'
}

/** 回呼沒有回傳明確拒絕代碼時，不能假設伺服器沒有寫入。 */
export function deliveryWriteFailure(error: unknown): Error {
  if (
    error instanceof HttpError &&
    error.status >= 400 &&
    error.status < 500
  ) {
    const details = error.details as { reason?: string } | null
    const numberError =
      error.status === 422 &&
      error.fields?.some(
        (field) =>
          field.path === '/report_number_start' &&
          field.code === 'field.invalid',
      )
    return new Error(
      `${error.code ?? ''} http_${error.status} ${details?.reason ?? ''}` +
        (numberError ? ' field.invalid' : ''),
      { cause: error },
    )
  }
  const known = [
    'NOT_LATEST_SENT',
    'event_already_voided',
    'void_blocked_',
    'event_date_invalid',
    'already_',
    'http_4',
    'result_unknown',
    'saved_read_failed',
    'template_unavailable',
    'field.invalid',
    'NOT_CURRENT',
    'NOT_ACCEPTED',
    'PAPER_RETURNED',
    'print_ready_already_registered',
    'project.archived',
  ]
  if (
    error instanceof Error &&
    known.some((code) => error.message.includes(code))
  )
    return error
  return new Error('result_unknown')
}
