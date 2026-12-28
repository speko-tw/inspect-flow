import type { SheetListQuery } from '../../../sheets'
import { SHEET_STATUS_BADGES } from '../../../ui/statusBadge'
import { TYPE_LABELS } from '../sheetFacts'

export const VIEWS = [
  ['ALL', '全部'],
  ['DRAFT', SHEET_STATUS_BADGES.DRAFT.label],
  ['PENDING', SHEET_STATUS_BADGES.PENDING.label],
  ['IN_PROGRESS', SHEET_STATUS_BADGES.IN_PROGRESS.label],
  ['DEFICIENCY_OPEN', SHEET_STATUS_BADGES.DEFICIENCY_OPEN.label],
  ['OVERDUE', SHEET_STATUS_BADGES.OVERDUE.label],
  ['COMPLETED_CLEAN', SHEET_STATUS_BADGES.COMPLETED.label],
] as const
export const FILTERS = [
  ['inspection_type', '類型'],
  ['system_name', '系統'],
  ['assignee_id', '負責人'],
  ['view', '狀態'],
  ['q', '搜尋'],
  ['dispatched_by_me', '只看我派的'],
  ['in_report', '報告'],
  ['batch_id', '批次'],
  ['zone_id', '位置'],
  ['name_exact', '分項名稱'],
] as const

/** 網址只轉成查詢參數，篩選與排序均交給資料層（SHT-R80）。 */
export function listQuery(params: URLSearchParams): SheetListQuery {
  const query: Record<string, string | boolean | number> = {
    sort: 'BY_SYSTEM',
    limit: 50,
  }
  const aliases: Record<string, string> = {
    type: 'inspection_type',
    system: 'system_name',
    assignee: 'assignee_id',
    batch: 'batch_id',
    zone: 'zone_id',
  }
  for (const [key, value] of params) {
    const name = aliases[key] ?? key
    const choices: Record<string, readonly string[]> = {
      view: ['ALL', ...VIEWS.map(([id]) => id), 'COMPLETED'],
      inspection_type: Object.keys(TYPE_LABELS),
      in_report: ['NONE', 'ANY'],
      dispatched_by_me: ['true'],
    }
    if (choices[name] && !choices[name].includes(value)) continue
    if (
      ['assignee_id', 'batch_id', 'zone_id'].includes(name) &&
      !(name === 'assignee_id' && value === 'NONE') &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    )
      continue
    if (FILTERS.some(([field]) => field === name) && value) {
      query[name] = name === 'dispatched_by_me' ? value === 'true' : value
    }
  }
  // 已作廢一律在按需讀取的收合區，不混入主要清單。
  if (query.view === 'VOIDED') query.view = 'ALL'
  return query as SheetListQuery
}
