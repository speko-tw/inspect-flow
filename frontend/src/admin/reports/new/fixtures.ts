import type { ReportSheetRow } from './sourceApi'

/** 測試用的一張可選查驗單；要改的欄位用 overrides 蓋。 */
export function sheetRow(
  id: string,
  overrides: Partial<ReportSheetRow> = {},
): ReportSheetRow {
  return {
    id,
    task_id: id,
    name: `DEMO 單 ${id}`,
    checklist_name: 'DEMO 檢查表',
    inspection_type: 'BUILD',
    system: { name: '給排水', code: 'PL' },
    batch: null,
    location: { zone_id: 'z1', name: '機房', floor: '1F', text: null },
    inspection_level: 1,
    inspection_date: '2026-12-20',
    eligible: true,
    ineligible_reason: null,
    result_summary: { conforming: 4, nonconforming: 1, not_applicable: 0 },
    open_defects: 0,
    report_refs: [],
    ...overrides,
  }
}
