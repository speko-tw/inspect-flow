// 假資料的規則：把一張單的儲存內容換算成「這個角色此刻看到的樣子」
// （進度、缺失、逾期、可用動作），以及清單篩選、排序與樓層順序。
// 規則照規格（SHT-R41、R56、R58、R81～R86 與動作矩陣）寫成純函式，方便
// 單獨測試，也讓 engine.ts 專心處理請求。

import type {
  CompletionProblem,
  DeficiencyAction,
  DeficiencyOut,
  DraftOut,
  ReportRef,
  ResultOut,
  Sheet,
  SheetAction,
  SheetDetail,
  SheetListQuery,
  SheetRole,
  SheetStatus,
} from '../types'
import type { World } from './world'

const RANK: Record<SheetRole, number> = {
  viewer: 0,
  inspector: 1,
  engineer: 2,
  manager: 3,
}

export function atLeast(role: SheetRole, minimum: SheetRole): boolean {
  return RANK[role] >= RANK[minimum]
}

/** 單被收進的報告；契約的 `report_refs` 本來就只含未取消、未被取代者。 */
export function liveReports(refs: ReportRef[] | undefined): ReportRef[] {
  return refs ?? []
}

export function openDeficiencyCount(list: DeficiencyOut[]): number {
  return list.filter((item) => item.state !== 'IMPROVED').length
}

function hasRequiredValues(
  point: SheetDetail['points'][number],
  result: ResultOut | undefined,
): boolean {
  if (!result) return false
  if (result.outcome === 'NA') return true
  return point.measurement_fields
    .filter((field) => field.required)
    .every((field) =>
      result.measurements.some(
        (value) => value.field_id === field.field_id && value.value !== '',
      ),
    )
}

/** 某項是否「填齊」：判定、必填實測、照片都齊，且沒有暫存（SHT-R61）。 */
export function isComplete(
  point: SheetDetail['points'][number],
  result: ResultOut | undefined,
  draft: DraftOut | undefined,
): boolean {
  if (draft) return false
  if (!hasRequiredValues(point, result)) return false
  return result?.outcome === 'NA' || point.photo_count >= point.min_photos
}

function daysBetween(from: string, to: string): number {
  const ms =
    new Date(`${to}T00:00:00Z`).getTime() -
    new Date(`${from}T00:00:00Z`).getTime()
  return Math.round(ms / 86400000)
}

/** 動作矩陣（SHT「動作矩陣」）；只是顯示用的提示，不是授權。 */
export function allowedActions(
  role: SheetRole,
  status: SheetStatus,
  hasRecord: boolean,
  cancelledFrom: SheetStatus | null,
  inReport: boolean,
  lifecycle: 'ACTIVE' | 'CLOSED' | 'ARCHIVED' = 'ACTIVE',
): SheetAction[] {
  // 封存：全部凍結；結案：查驗資料唯讀，只剩報告操作（R55）。
  if (lifecycle === 'ARCHIVED') return []
  if (lifecycle === 'CLOSED') {
    return status === 'COMPLETED' && atLeast(role, 'engineer') && !inReport
      ? ['make_report']
      : []
  }
  const actions: SheetAction[] = []
  const engineer = atLeast(role, 'engineer')
  const manager = atLeast(role, 'manager')
  const inspector = atLeast(role, 'inspector')
  switch (status) {
    case 'DRAFT':
      if (engineer) actions.push('edit', 'dispatch', 'assign', 'delete')
      break
    case 'PENDING':
      if (inspector) actions.push('start')
      if (engineer) actions.push('edit', 'assign', 'cancel', 'delete')
      break
    case 'IN_PROGRESS':
      if (inspector) actions.push('fill', 'complete')
      if (engineer) actions.push('edit', 'assign', 'cancel')
      if (manager && !hasRecord) actions.push('delete')
      break
    case 'COMPLETED':
      if (engineer) actions.push('correct_basics')
      if (engineer && !inReport) actions.push('make_report')
      if (manager) actions.push('cancel')
      break
    case 'CANCELLED': {
      const wasCompleted = cancelledFrom === 'COMPLETED'
      if (wasCompleted ? manager : engineer) actions.push('restore')
      if (!hasRecord) {
        const wasPending = cancelledFrom === 'PENDING'
        if (wasPending ? engineer : manager) actions.push('delete')
      }
      break
    }
  }
  return actions
}

/** 草稿單只有工程師以上看得到（SHT-R58）。 */
export function visibleTo(role: SheetRole, sheet: SheetDetail): boolean {
  return sheet.status !== 'DRAFT' || atLeast(role, 'engineer')
}

/** 依目前世界與角色算出一張單對外的完整內容。 */
export function presentSheet(
  world: World,
  role: SheetRole,
  stored: SheetDetail,
): SheetDetail {
  const results = world.results.get(stored.id) ?? []
  const voided = world.voided.get(stored.id) ?? []
  const drafts = world.drafts.get(stored.id) ?? []
  const deficiencies = world.deficiencies.get(stored.id) ?? []
  const refs = world.reports.get(stored.id) ?? []
  const canSeeUnissued = atLeast(role, 'inspector')
  const canSeeDrafts = canSeeUnissued
  const points = stored.points.map((point) => {
    const result = results.find((item) => item.point_id === point.point_id)
    const draft = drafts.find((item) => item.point_id === point.point_id)
    return {
      ...point,
      result: result ?? null,
      draft: canSeeDrafts ? (draft ?? null) : null,
      // 舊結果已因標準變更標為歷史、還沒重填的項目（SHT-R48）。
      needs_refill:
        !result &&
        voided.some(
          (item) =>
            item.point_id === point.point_id &&
            item.void_reason === 'STANDARD_CHANGED',
        ),
    }
  })
  const completeCount = stored.points.filter((point) =>
    isComplete(
      point,
      results.find((item) => item.point_id === point.point_id),
      canSeeDrafts
        ? drafts.find((item) => item.point_id === point.point_id)
        : undefined,
    ),
  ).length
  const hasRecord = recordCounts(world, stored).any
  const overdueDays =
    stored.due_date &&
    (stored.status === 'PENDING' || stored.status === 'IN_PROGRESS')
      ? daysBetween(stored.due_date, world.clock.today)
      : 0
  const live = liveReports(refs).filter(
    (ref) => canSeeUnissued || ref.state === 'ISSUED',
  )
  return {
    ...stored,
    points,
    progress: {
      point_count: stored.points.length,
      judged_count: results.length,
      complete_count: completeCount,
      draft_count: canSeeDrafts ? drafts.length : null,
      fail_count: results.filter((item) => item.outcome === 'FAIL').length,
      na_count: results.filter((item) => item.outcome === 'NA').length,
    },
    deficiency: {
      total: deficiencies.length,
      open: openDeficiencyCount(deficiencies),
    },
    // 模擬環境沒有跨項共用的照片，以各項照片數加總代替去重後總數。
    photo_count: points.reduce((sum, point) => sum + point.photo_count, 0),
    has_record: hasRecord,
    overdue: { is_overdue: overdueDays > 0, days: Math.max(0, overdueDays) },
    report_refs: live,
    allowed_actions: allowedActions(
      role,
      stored.status,
      hasRecord,
      stored.cancelled?.from_status ?? null,
      liveReports(refs).length > 0,
      world.project.lifecycle,
    ),
    last_photo: canSeeUnissued ? stored.last_photo : null,
  }
}

const DETAIL_ONLY = [
  'points',
  'actual_inspector',
  'proxy_entry',
  'completed_by_user',
  'last_photo',
] as const

/** 摘要（清單、動作回應）＝詳情去掉只在單頁才有的欄位。 */
export function summarize(detail: SheetDetail): Sheet {
  const copy: Record<string, unknown> = { ...detail }
  for (const key of DETAIL_ONLY) delete copy[key]
  return copy as unknown as Sheet
}

// ---- 清單篩選與排序 ----

export type ListFilters = Pick<
  SheetListQuery,
  | 'inspection_type'
  | 'system_name'
  | 'assignee_id'
  | 'dispatched_by_me'
  | 'in_report'
  | 'batch_id'
  | 'zone_id'
  | 'q'
  | 'name_exact'
>

const fold = (text: string) => text.trim().toLowerCase()

export function matchesFilters(
  world: World,
  mePerson: string,
  sheet: SheetDetail,
  filters: ListFilters,
  skip: Array<keyof ListFilters> = [],
): boolean {
  const active = (key: keyof ListFilters) =>
    !skip.includes(key) && filters[key] !== undefined && filters[key] !== null
  if (
    active('inspection_type') &&
    sheet.inspection_type !== filters.inspection_type
  )
    return false
  if (
    active('system_name') &&
    fold(sheet.system.name) !== fold(filters.system_name ?? '')
  )
    return false
  if (active('assignee_id')) {
    if (filters.assignee_id === 'NONE') {
      if (sheet.assignee) return false
    } else if (sheet.assignee?.id !== filters.assignee_id) return false
  }
  if (active('dispatched_by_me') && filters.dispatched_by_me) {
    const open = sheet.status === 'PENDING' || sheet.status === 'IN_PROGRESS'
    if (!open || world.dispatchedBy.get(sheet.id) !== mePerson) return false
  }
  if (active('in_report')) {
    const refs = liveReports(world.reports.get(sheet.id))
    if (sheet.status !== 'COMPLETED') return false
    if (filters.in_report === 'NONE' && refs.length > 0) return false
    if (filters.in_report === 'ANY' && refs.length === 0) return false
  }
  if (active('batch_id') && sheet.batch?.id !== filters.batch_id) return false
  if (active('zone_id') && sheet.zone?.id !== filters.zone_id) return false
  if (active('q')) {
    const needle = fold(filters.q ?? '')
    const haystack = [
      sheet.name,
      sheet.checklist.title,
      sheet.zone?.name,
      sheet.location_text,
      sheet.intake?.delivery_no,
    ]
      .filter(Boolean)
      .map((text) => fold(String(text)))
    if (!haystack.some((text) => text.includes(needle))) return false
  }
  if (
    active('name_exact') &&
    fold(sheet.name) !== fold(filters.name_exact ?? '')
  )
    return false
  return true
}

const STATUS_ORDER: Record<SheetStatus, number> = {
  PENDING: 1,
  IN_PROGRESS: 2,
  DRAFT: 2,
  COMPLETED: 3,
  CANCELLED: 4,
}

/** SHT-R81：缺失待處理在前，再依狀態、建立時間、id。 */
export function listOrder(
  bySystem: boolean,
): (a: SheetDetail, b: SheetDetail) => number {
  return (a, b) => {
    if (bySystem) {
      const system = fold(a.system.name).localeCompare(fold(b.system.name))
      if (system !== 0) return system
    }
    const open = (sheet: SheetDetail) =>
      sheet.status === 'COMPLETED' && sheet.deficiency.open > 0 ? 0 : 1
    return (
      open(a) - open(b) ||
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id)
    )
  }
}

/** 樓層排序（由下往上）：地下、地上、屋頂、其他字串、無樓層。 */
export function floorRank(floor: string | null): [number, number, string] {
  if (floor === null) return [4, 0, '']
  const basement = /^B(\d+)$/i.exec(floor)
  if (basement) return [0, -Number(basement[1]), floor]
  const above = /^(\d+)F$/i.exec(floor)
  if (above) return [1, Number(above[1]), floor]
  if (['RF', 'R', '屋頂', 'PH'].includes(floor.toUpperCase())) {
    return [2, 0, floor]
  }
  return [3, 0, floor]
}

export function compareFloors(a: string | null, b: string | null): number {
  const left = floorRank(a)
  const right = floorRank(b)
  return (
    left[0] - right[0] ||
    left[1] - right[1] ||
    left[2].localeCompare(right[2], 'zh-Hant', { numeric: true })
  )
}

/** 完成前預檢的問題清單；完成端點被擋下時回同一份（`details.problems`）。 */
export function completionProblems(detail: SheetDetail): CompletionProblem[] {
  return detail.points.flatMap((point): CompletionProblem[] => {
    const base = { item_id: detail.checklist.id, point_id: point.point_id }
    if (point.draft) return [{ kind: 'draft_pending', ...base }]
    if (point.needs_refill) return [{ kind: 'needs_refill', ...base }]
    if (!point.result) return [{ kind: 'result_missing', ...base }]
    if (isComplete(point, point.result, undefined)) return []
    if (
      point.result.outcome !== 'NA' &&
      point.photo_count < point.min_photos
    ) {
      return [
        {
          kind: 'photos_insufficient',
          ...base,
          required: point.min_photos,
          covered: point.photo_count,
        },
      ]
    }
    return [{ kind: 'result_incomplete', ...base }]
  })
}

/**
 * 一張單的紀錄張數（SHT-R41）：有效與歷史的結果、暫存、照片，加缺失。
 * `has_record`、刪除被擋下的 `details` 與檢查表的使用統計都用它，
 * 才不會出現「有紀錄卻顯示 0」。
 */
export function recordCounts(world: World, sheet: SheetDetail) {
  const results =
    (world.results.get(sheet.id)?.length ?? 0) +
    (world.voided.get(sheet.id)?.length ?? 0)
  const drafts =
    (world.drafts.get(sheet.id)?.length ?? 0) +
    (world.voidedDrafts.get(sheet.id)?.length ?? 0)
  const photos =
    sheet.points.reduce((sum, point) => sum + point.photo_count, 0) +
    (world.voidedPhotos.get(sheet.id) ?? 0)
  const deficiencies = world.deficiencies.get(sheet.id)?.length ?? 0
  return {
    results,
    drafts,
    photos,
    deficiencies,
    corrections: 0,
    any: results + drafts + photos + deficiencies > 0,
  }
}

/** 角色看得到的單（含已作廢；草稿只有工程師以上看得到，SHT-R58）。 */
export function visibleSheets(world: World, role: SheetRole): SheetDetail[] {
  return world.sheets.filter((sheet) => visibleTo(role, sheet))
}

/** 缺失上可做的動作：只在已完成的單、專案進行中；查核人員登記改善中，工程師以上其餘。 */
export function deficiencyActions(
  role: SheetRole,
  lifecycle: 'ACTIVE' | 'CLOSED' | 'ARCHIVED',
  status: SheetStatus,
): DeficiencyAction[] {
  if (lifecycle !== 'ACTIVE' || status !== 'COMPLETED') return []
  const actions: DeficiencyAction[] = []
  if (atLeast(role, 'inspector')) actions.push('register_improving')
  if (atLeast(role, 'engineer')) actions.push('register_improved', 'add_place')
  return actions
}
