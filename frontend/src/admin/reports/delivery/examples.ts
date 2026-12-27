import contract from '../fixtures/report-v2-contract.json'
import type { DeliveryReport, ReportDefaults, DefaultTemplate } from './types'

/** 集中合成範例的轉接；正式接線後由 B2/B5 整合任務移除。 */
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

/** B5 範例與報告範例共用同一份合成資料。 */
export const exampleDefaults: ReportDefaults = contract.delivery.defaults
/** 示範候選樣板；正式清單由 B5 提供。 */
export const exampleTemplates: DefaultTemplate[] = contract.delivery.templates
/** 配號高水位不得由前端清單推算。 */
export const exampleHighestAssigned = contract.delivery.highest_assigned
