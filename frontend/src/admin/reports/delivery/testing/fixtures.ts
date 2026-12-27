import contract from '../../fixtures/report-v2-contract.json'
import type { DeliveryReport, ReportDefaults, DefaultTemplate } from '../types'

/** 測試與隔離展示共用的合成資料；正式報告入口不得引用。 */
export const exampleReport: DeliveryReport = {
  id: contract.detail.id,
  name: contract.detail.name,
  document_number: contract.detail.document_number,
  letter: contract.detail.letter,
  next_letter: contract.delivery.next_letter,
  send_no: contract.detail.send_no,
  issued_on: contract.detail.issued_at.slice(0, 10),
  sent_on: null,
  status: 'ISSUED',
  lifecycle: 'CURRENT',
  is_latest_sent: false,
  latest_sent_href: '#latest-sent',
  owner_response: null,
  paper_returned_on: null,
}

/** 設定案例與報告案例共用同一份合成契約。 */
export const exampleDefaults: ReportDefaults = contract.delivery.defaults
/** 測試用候選樣板；正式頁由後端提供。 */
export const exampleTemplates: DefaultTemplate[] = contract.delivery.templates
/** 配號高水位不得由前端清單推算。 */
export const exampleHighestAssigned = contract.delivery.highest_assigned
