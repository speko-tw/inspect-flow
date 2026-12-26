import type { DefaultTemplate, DeliveryReport, ReportDefaults } from './types'

/** 合成契約範例；B2/B5 真實接線後移除此檔及 showcase。 */
export const exampleReport: DeliveryReport = {
  id: 'demo-report',
  name: 'DEMO 自主檢查報告',
  document_number: 'DEMO-RPT-001',
  letter: 'A',
  next_letter: 'B',
  send_no: 1,
  issued_on: '2026-12-22',
  sent_on: null,
  status: 'ISSUED',
  lifecycle: 'CURRENT',
  is_latest_sent: false,
  latest_sent_href: '#latest-sent',
  owner_response: null,
  paper_returned_on: null,
}

/** 合成專案設定，對應 RPT-AC44 的起始號 100。 */
export const exampleDefaults: ReportDefaults = {
  default_template_id: 'demo-template',
  report_number_start: 100,
}

/** 合成可選樣板，實際候選名單由 B5 容器取得。 */
export const exampleTemplates: DefaultTemplate[] = [
  { id: 'demo-template', name: '通用自主檢查表', available: true },
  { id: 'demo-owner', name: 'DEMO 業主查驗表', available: true },
]

/** B5 編號高水位的合成範例，正式整合時以後端讀值取代。 */
export const exampleHighestAssigned = 100
