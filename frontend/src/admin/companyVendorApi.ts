// 公司廠商基本資料、聯絡窗口與工項類別 API（DOM-R48、R80、R85～R89）。

import { listAllPages, request } from './api'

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

export interface WorkCategory {
  id: string
  name: string
  code: string
  name_en: string | null
  sort_order: number | null
}

export type WorkCategoryRef = Pick<WorkCategory, 'id' | 'name' | 'code'>

export interface WorkCategoryInput {
  name: string
  code: string
  name_en: string | null
  sort_order: number | null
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
  return request(`${company(id)}/report-profile`, {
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
  return request(`${company(id)}/vendor-profile`, {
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
  return request(`${company(id)}/contacts`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}

export function listCompanyWorkCategories(
  id: string,
): Promise<{ items: WorkCategoryRef[] }> {
  return request(`${company(id)}/work-categories`)
}

export function replaceCompanyWorkCategories(
  id: string,
  workCategoryIds: string[],
): Promise<{ items: WorkCategoryRef[] }> {
  return request(`${company(id)}/work-categories`, {
    method: 'PUT',
    body: JSON.stringify({ work_category_ids: workCategoryIds }),
  })
}

export function getCompanyChecks(id: string): Promise<CompanyChecks> {
  return request(`${company(id)}/checks`)
}

/** 工項類別不多：走完所有分頁，畫面再依排序與代碼排列。 */
export async function listWorkCategories(): Promise<WorkCategory[]> {
  return sortWorkCategories(
    await listAllPages<WorkCategory>('/work-categories'),
  )
}

export function createWorkCategory(
  input: WorkCategoryInput,
): Promise<WorkCategory> {
  return request('/work-categories', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function updateWorkCategory(
  id: string,
  input: Partial<WorkCategoryInput>,
): Promise<WorkCategory> {
  return request(`/work-categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function deleteWorkCategory(id: string): Promise<void> {
  return request(`/work-categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

/** DOM-R86：依排序（空值排最後）、代碼排列，與後端清單說明一致。 */
export function sortWorkCategories<
  T extends WorkCategoryRef & { sort_order?: number | null },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const left = a.sort_order ?? Number.POSITIVE_INFINITY
    const right = b.sort_order ?? Number.POSITIVE_INFINITY
    if (left !== right) return left < right ? -1 : 1
    return a.code.localeCompare(b.code, 'en', { sensitivity: 'base' })
  })
}

/** DOM-R88 缺漏路徑的白話名稱。 */
export const VENDOR_MISSING_LABELS: Record<string, string> = {
  '/report_name': '全名',
  '/vendor_code': '廠商代碼',
  '/work_category_ids': '工項類別',
  '/contacts': '聯絡窗口',
}
