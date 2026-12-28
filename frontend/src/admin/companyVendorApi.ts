// 公司廠商基本資料與聯絡窗口 API（DOM-R48、R80、R85、R89、R91）。

import { request, writeRequest } from './api'

/** DOM-R80：報告用公司資料與 Logo 旗標（未填為 null）。 */
export interface ReportProfile {
  report_name: string | null
  report_name_en: string | null
  tax_id: string | null
  address: string | null
  phone: string | null
  fax: string | null
  email: string | null
  website: string | null
  has_logo: boolean
}

/** DOM-R48、R80：廠商代碼、ERP 廠商代號與備註。 */
export interface VendorProfile {
  vendor_code: string | null
  erp_vendor_code: string | null
  remarks: string | null
  work_scope: string | null
}

export interface Contact {
  id: string
  name: string
  title: string | null
  phone: string
  email: string | null
  is_primary: boolean
}

/** 沒有 `id` 代表新增一位窗口。 */
export interface ContactInput {
  id?: string
  name: string
  title: string | null
  phone: string
  email: string | null
  is_primary: boolean
}

/** DOM-R88：加入專案作為廠商前尚缺的欄位路徑，以及同統編的其他公司。 */
export interface CompanyChecks {
  missing_for_vendor: string[]
  tax_id_duplicates: Array<{ id: string; name: string }>
}

const company = (id: string) => `/companies/${encodeURIComponent(id)}`

export function getReportProfile(id: string): Promise<ReportProfile> {
  return request(`${company(id)}/report-profile`)
}

export function patchReportProfile(
  id: string,
  values: Partial<Omit<ReportProfile, 'has_logo'>>,
): Promise<ReportProfile> {
  return writeRequest(`${company(id)}/report-profile`, {
    method: 'PATCH',
    body: JSON.stringify(values),
  })
}

export function getVendorProfile(id: string): Promise<VendorProfile> {
  return request(`${company(id)}/vendor-profile`)
}

export function patchVendorProfile(
  id: string,
  values: Partial<VendorProfile>,
): Promise<VendorProfile> {
  return writeRequest(`${company(id)}/vendor-profile`, {
    method: 'PATCH',
    body: JSON.stringify(values),
  })
}

export function listContacts(id: string): Promise<{ items: Contact[] }> {
  return request(`${company(id)}/contacts`)
}

export function replaceContacts(
  id: string,
  items: ContactInput[],
): Promise<{ items: Contact[] }> {
  return writeRequest(`${company(id)}/contacts`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}

export function getCompanyChecks(id: string): Promise<CompanyChecks> {
  return request(`${company(id)}/checks`)
}

/** DOM-R88 缺漏路徑的白話名稱。 */
export const VENDOR_MISSING_LABELS: Record<string, string> = {
  '/report_name': '全名',
  '/vendor_code': '廠商代碼',
  '/contacts': '聯絡窗口',
}
