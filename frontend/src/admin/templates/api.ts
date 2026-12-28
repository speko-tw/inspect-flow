import { listAllPages, request } from '../api'
import { withRequestDeadline } from '../requestDeadline'
import type { NumericCondition } from '../../ui/inspectionStandard'

/** 範本寫入期限到達時代表結果未知，頁面必須先重新讀取核對。 */
export class TemplateWriteTimeoutError extends Error {
  constructor() {
    super('範本寫入逾時，結果尚未確認。')
    this.name = 'TemplateWriteTimeoutError'
  }
}

/** 範本寫入結果確認的讀取期限錯誤，不代表原寫入失敗。 */
export class TemplateReadTimeoutError extends Error {
  constructor() {
    super('讀取確認逾時。')
    this.name = 'TemplateReadTimeoutError'
  }
}

function templateWrite<T>(path: string, init: RequestInit): Promise<T> {
  return withRequestDeadline(
    (signal) => request<T>(path, { ...init, signal }),
    () => new TemplateWriteTimeoutError(),
  )
}

export interface TemplateCategory {
  id: string
  name: string
  // 列表與寫入回應都會帶；範本樹用它顯示還沒展開的類別的系統數。
  system_count?: number
}

export interface TemplateSystem {
  /** TPL-R48：未設定代碼時只顯示名稱。 */
  code?: string | null
  id: string
  category_id: string
  name: string
  // 列表與寫入回應都會帶；範本樹用它顯示還沒展開的系統的項目數。
  item_count?: number
}

export interface MeasurementField {
  id?: string
  client_id?: string
  clientKey?: string
  nameLinked?: boolean
  name: string
  field_type: 'text' | 'number'
  unit: string | null
}

export interface InspectionPoint {
  id?: string
  clientKey?: string
  sequence: number
  title: string
  instruction: string
  text_standard: { text: string } | null
  numeric_standard: {
    value: string | null
    condition: NumericCondition
    unit: string
    tolerance: string | null
    range_form?: 'interval' | 'tolerance' | null
    lower_bound?: string | null
    upper_bound?: string | null
    measurement_field_id?: string
    measurement_field_client_id?: string
    measurement_field_client_key?: string
  } | null
  measurement_fields: MeasurementField[]
  evidence_requirements: Array<{
    id?: string
    evidence_type?: 'photo'
    required?: boolean
    min_count: number
    max_count?: number | null
  }>
}

export interface TemplateItem {
  id?: string
  system_id: string
  sequence: number
  title: string
  instruction: string
  inspection_points: InspectionPoint[]
}

export interface TemplateSystemCollection {
  items: TemplateItem[]
}

export function listTemplateCategories(): Promise<TemplateCategory[]> {
  return listAllPages('/template-categories')
}

export function createTemplateCategory(
  name: string,
): Promise<TemplateCategory> {
  return templateWrite('/template-categories', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function renameTemplateCategory(
  id: string,
  name: string,
): Promise<TemplateCategory> {
  return templateWrite(`/template-categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })
}

export function deleteTemplateCategory(id: string): Promise<void> {
  return templateWrite(`/template-categories/${id}`, { method: 'DELETE' })
}

export function listTemplateSystems(
  categoryId: string,
): Promise<TemplateSystem[]> {
  return listAllPages(`/template-categories/${categoryId}/systems`)
}

export function createTemplateSystem(
  categoryId: string,
  name: string,
  code?: string | null,
): Promise<TemplateSystem> {
  return templateWrite(`/template-categories/${categoryId}/systems`, {
    method: 'POST',
    body: JSON.stringify({ name, code }),
  })
}

export function renameTemplateSystem(
  id: string,
  name: string,
  code?: string | null,
): Promise<TemplateSystem> {
  return templateWrite(`/template-systems/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name, code }),
  })
}

export function deleteTemplateSystem(id: string): Promise<void> {
  return templateWrite(`/template-systems/${id}`, { method: 'DELETE' })
}

export function getSystemTemplates(
  systemId: string,
): Promise<TemplateSystemCollection> {
  return listAllPages<TemplateItem>(
    `/template-systems/${systemId}/templates`,
  ).then((items) => ({ items }))
}

export function createTemplateItem(item: TemplateItem): Promise<TemplateItem> {
  return templateWrite('/templates', {
    method: 'POST',
    body: JSON.stringify(item),
  })
}

export function updateTemplateItem(
  id: string,
  item: TemplateItem,
): Promise<TemplateItem> {
  return templateWrite(`/templates/${id}`, {
    method: 'PUT',
    body: JSON.stringify(item),
  })
}

export function deleteTemplateItem(id: string): Promise<void> {
  return templateWrite(`/templates/${id}`, { method: 'DELETE' })
}
