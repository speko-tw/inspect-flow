import type { ReportSheetRow, SheetType } from './sourceApi'

/** 畫面上的類型用字；與全站「進料／施工／測試」一致。 */
export const SHEET_TYPE_LABELS: Record<SheetType, string> = {
  INTAKE: '進料',
  BUILD: '施工',
  TEST: '測試',
}

/** 不能選的原因（白話）；列在「顯示：全部」時出現。 */
export function ineligibleText(row: ReportSheetRow): string | null {
  if (row.eligible) return null
  if (row.ineligible_reason === 'VOIDED') return '已作廢，不能做報告'
  return '還沒完成，完成後才能做報告'
}

/** 全選與勾選只認「已完成、沒作廢」的單。 */
export function isSelectable(row: ReportSheetRow): boolean {
  return row.eligible
}

/** 進料看「進場日」，其他看「檢查日」（RPT 畫面契約）。 */
export function dateLabel(row: ReportSheetRow): string | null {
  if (!row.inspection_date) return null
  const day = row.inspection_date.slice(0, 10).replaceAll('-', '/')
  return `${row.inspection_type === 'INTAKE' ? '進場日' : '檢查日'} ${day}`
}

/** 位置一行：樓層、分區、補充說明；都沒有就不顯示。 */
export function locationText(row: ReportSheetRow): string | null {
  const parts = [
    row.location.floor,
    row.location.name,
    row.location.text,
  ].filter((part): part is string => Boolean(part))
  return parts.length ? parts.join(' ') : null
}

/**
 * 判定摘要：「符合 a/b」（b 是有判定的項目，不含不適用），有不適用再寫
 * 「、不適用 n」。不符合另外用紅色標籤（見 `nonconformingCount`）。
 */
export function conformText(row: ReportSheetRow): string | null {
  const { conforming, nonconforming, not_applicable: na } = row.result_summary
  const judged = conforming + nonconforming
  const parts = [
    judged > 0 ? `符合 ${conforming}/${judged}` : null,
    na > 0 ? `不適用 ${na}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length ? parts.join('、') : null
}

/** 這張單有幾項不符合；有才標紅。 */
export function nonconformingCount(row: ReportSheetRow): number {
  return row.result_summary.nonconforming
}

/** 副行：檢查表・位置・日期・符合 a/b；沒資料的欄位不寫。 */
export function sublineParts(row: ReportSheetRow): string[] {
  return [
    row.checklist_name,
    locationText(row),
    dateLabel(row),
    conformText(row),
  ].filter((part): part is string => Boolean(part))
}

/** 已收進別份報告的編號（含還沒核發的草稿）。 */
export function reportNumbers(row: ReportSheetRow): string[] {
  return row.report_refs.map((ref) => ref.number)
}

/** 選取結果的檢查：層級衝突擋下，其餘只提醒。 */
export interface SelectionCheck {
  levelConflict: boolean
  types: SheetType[]
  openDefects: number
  groupCount: number
}

function groupKey(row: ReportSheetRow): string {
  return `${row.system.name}\u0000${row.inspection_type}`
}

export function checkSelection(rows: ReportSheetRow[]): SelectionCheck {
  const levels = new Set(rows.map((row) => row.inspection_level))
  const types = [...new Set(rows.map((row) => row.inspection_type))].sort()
  return {
    levelConflict: levels.size > 1,
    types,
    openDefects: rows.reduce((sum, row) => sum + row.open_defects, 0),
    groupCount: new Set(rows.map(groupKey)).size,
  }
}

/** 混合類型提醒的白話。 */
export function mixedTypesText(types: SheetType[]): string | null {
  if (types.length < 2) return null
  const names = types.map((type) => SHEET_TYPE_LABELS[type]).join('、')
  return `你選了${names}${types.length} 種類型，報告會各印各的表頭`
}

/**
 * 預定標題；規則與後端 `form_defaults` 相同（契約見
 * `fixtures/report-name-contract.json`，前後端測試共用）：
 * 一個分項是「名稱查驗報告 日期」，多個是「首個名稱等 N 項查驗報告 日期」。
 * N 是分項（查驗單上的檢查表）的個數，不是查驗單張數。
 */
export function expectedTitle(rows: ReportSheetRow[], today: Date): string {
  const titles = rows.flatMap((row) =>
    row.items?.length
      ? row.items.map((item) => item.title)
      : row.checklist_name.split('、'),
  )
  if (titles.length === 0) return ''
  return composeName(titles, today)
}

/** 名稱規則本身（給契約測試直接驗）。 */
export function composeName(titles: string[], today: Date): string {
  const day = `${today.getFullYear()}/${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}`
  const scope =
    titles.length === 1 ? titles[0] : `${titles[0]}等 ${titles.length} 項`
  return `${scope}查驗報告 ${day}`
}

/** 篩選選項：由未篩選的完整清單整理，篩選後選項不會消失。 */
export interface FilterOptions {
  systems: string[]
  zones: { id: string; label: string }[]
  batches: { id: string; name: string }[]
}

export function filterOptions(rows: ReportSheetRow[]): FilterOptions {
  const zones = new Map<string, string>()
  const batches = new Map<string, string>()
  for (const row of rows) {
    if (row.location.zone_id)
      zones.set(
        row.location.zone_id,
        [row.location.floor, row.location.name].filter(Boolean).join(' ') ||
          '未命名位置',
      )
    if (row.batch) batches.set(row.batch.id, row.batch.name)
  }
  return {
    systems: [...new Set(rows.map((row) => row.system.name))].sort((a, b) =>
      a.localeCompare(b, 'zh-TW'),
    ),
    zones: [...zones].map(([id, label]) => ({ id, label })),
    batches: [...batches].map(([id, name]) => ({ id, name })),
  }
}

/** 目前有幾個篩選條件在作用（手機「篩選（n）」）。 */
export function activeFilterCount(filters: {
  inspection_type?: string
  system_name?: string
  zone_id?: string
  batch_id?: string
  inspection_date_from?: string
  inspection_date_to?: string
  in_report?: string
}): number {
  let count = 0
  for (const key of [
    'inspection_type',
    'system_name',
    'zone_id',
    'batch_id',
  ] as const)
    if (filters[key]) count += 1
  if (filters.inspection_date_from || filters.inspection_date_to) count += 1
  return count
}
