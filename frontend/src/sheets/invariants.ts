// 查驗單契約的「不可能狀態」檢查：形狀正確還不夠，範例與假資料也不能出現
// 規格排除的組合（例如草稿單已有結果、待填單沒有指派人、作廢單還能刪除
// 有紀錄的單）。只給測試用，不在正式打包內；規則出處是 SHT 的狀態與
// 動作、動作矩陣、R41、R81、R85 與 ADM-R89。

import type {
  FieldSheet,
  Sheet,
  SheetAction,
  SheetStatus,
  WorkflowSummary,
} from './types'

// 每個狀態可能出現的動作（動作矩陣的聯集；依角色與紀錄的細節另行檢查）。
const ACTIONS: Record<SheetStatus, SheetAction[]> = {
  DRAFT: ['edit', 'dispatch', 'assign', 'delete'],
  PENDING: ['start', 'edit', 'assign', 'cancel', 'delete'],
  IN_PROGRESS: ['fill', 'complete', 'edit', 'assign', 'cancel', 'delete'],
  COMPLETED: ['correct_basics', 'make_report', 'cancel'],
  CANCELLED: ['restore', 'delete'],
}

const STATUS_ORDER: Record<SheetStatus, number> = {
  PENDING: 1,
  IN_PROGRESS: 2,
  DRAFT: 2,
  COMPLETED: 3,
  CANCELLED: 4,
}

/** 一張單（摘要或詳情）違反規格的地方；空陣列代表沒有。 */
export function sheetProblems(sheet: Sheet): string[] {
  const out: string[] = []
  const bad = (message: string) => out.push(`${sheet.name}：${message}`)
  const { status, progress } = sheet
  if (status === 'DRAFT') {
    if (sheet.dispatched_at) bad('草稿不該有派出時間')
    if (sheet.has_record || progress.judged_count > 0) bad('草稿不會有紀錄')
  } else {
    if (!sheet.assignee) bad('派出後一定有指派人')
    if (!sheet.dispatched_at) bad('派出後一定有派出時間')
  }
  if (status === 'PENDING') {
    if (sheet.started_at) bad('待填不該有開始時間')
    if (sheet.has_record || progress.judged_count > 0) {
      bad('待填（還沒按開始）不會有紀錄')
    }
  }
  if (status === 'IN_PROGRESS' && !sheet.started_at) bad('進行中要有開始時間')
  if (status === 'COMPLETED') {
    if (!sheet.completed_at || !sheet.inspection_date) {
      bad('完成要有完成時間與實際檢查日')
    }
    if (
      progress.judged_count !== progress.point_count ||
      progress.complete_count !== progress.point_count
    ) {
      bad('完成的單每一項都已填齊')
    }
  } else if (sheet.completed_at && status !== 'CANCELLED') {
    bad('未完成不該有完成時間')
  }
  if ((status === 'CANCELLED') !== (sheet.cancelled !== null)) {
    bad('只有已作廢的單有 cancelled')
  }
  if (sheet.cancelled?.from_status === 'DRAFT') bad('草稿不能作廢')
  if (progress.judged_count > progress.point_count) bad('已判定超過項數')
  if (progress.complete_count > progress.point_count) bad('填齊超過項數')
  if (progress.fail_count + progress.na_count > progress.judged_count) {
    bad('不符合與不適用加起來超過已判定')
  }
  if (progress.judged_count > 0 && !sheet.has_record) bad('有結果就有紀錄')
  if ((progress.draft_count ?? 0) > 0 && !sheet.has_record) {
    bad('有暫存就有紀錄')
  }
  if (sheet.deficiency.open > sheet.deficiency.total) bad('未改善超過總數')
  if (
    sheet.deficiency.total > 0 &&
    status !== 'COMPLETED' &&
    sheet.cancelled?.from_status !== 'COMPLETED'
  ) {
    bad('只有完成過的單有缺失')
  }
  if (sheet.overdue.is_overdue !== sheet.overdue.days > 0) {
    bad('逾期旗標與天數不一致')
  }
  if (
    sheet.overdue.is_overdue &&
    (!sheet.due_date || (status !== 'PENDING' && status !== 'IN_PROGRESS'))
  ) {
    bad('只有待填與進行中且有預定日的單會逾期')
  }
  if (sheet.report_refs.length > 0 && status !== 'COMPLETED') {
    bad('只有完成的單會被報告收錄')
  }
  if ((sheet.intake !== null) !== (sheet.inspection_type === 'INTAKE')) {
    bad('進料欄位只屬於進料單')
  }
  if ((sheet.test !== null) !== (sheet.inspection_type === 'TEST')) {
    bad('測試欄位只屬於測試單')
  }
  if (sheet.inspection_type === 'INTAKE' && sheet.phase !== null) {
    bad('進料單沒有時機')
  }
  if (sheet.inspection_type === 'BUILD' && sheet.zone === null) {
    bad('施工單一定有位置')
  }
  const allowed = new Set(ACTIONS[status])
  for (const action of sheet.allowed_actions) {
    if (!allowed.has(action)) bad(`${status} 不會有動作 ${action}`)
  }
  if (sheet.allowed_actions.includes('delete') && sheet.has_record) {
    bad('有紀錄的單不能刪除')
  }
  if (sheet.allowed_actions.includes('make_report')) {
    if (sheet.report_refs.length > 0) bad('已收進報告的單不再「做成報告」')
  }
  return out
}

/** 我的查驗單的一列。 */
export function fieldSheetProblems(sheet: FieldSheet): string[] {
  const out: string[] = []
  const bad = (message: string) => out.push(`${sheet.name}：${message}`)
  if (!sheet.assignee && sheet.status !== 'DRAFT') bad('派出後一定有指派人')
  if (sheet.overdue.is_overdue !== sheet.overdue.days > 0) {
    bad('逾期旗標與天數不一致')
  }
  if (
    sheet.status === 'COMPLETED' &&
    sheet.progress.complete_count !== sheet.progress.point_count
  ) {
    bad('完成的單每一項都已填齊')
  }
  return out
}

/** 我的查驗單清單不會有草稿與作廢單（單頁詳情可以是作廢）。 */
export function fieldListProblems(items: FieldSheet[]): string[] {
  return items
    .filter((item) => item.status === 'DRAFT' || item.status === 'CANCELLED')
    .map((item) => `${item.name}：現場清單不會有草稿與作廢單`)
}

/** SHT-R81：缺失待處理在前，再依狀態、建立時間、id。 */
export function listOrderProblems(items: Sheet[]): string[] {
  const key = (sheet: Sheet) => [
    sheet.status === 'COMPLETED' && sheet.deficiency.open > 0 ? 0 : 1,
    STATUS_ORDER[sheet.status],
    sheet.created_at,
    sheet.id,
  ]
  const out: string[] = []
  for (let i = 1; i < items.length; i += 1) {
    const before = key(items[i - 1])
    const after = key(items[i])
    for (let k = 0; k < before.length; k += 1) {
      if (before[k] === after[k]) continue
      if (before[k] > after[k]) {
        out.push(`${items[i - 1].name} 與 ${items[i].name} 的順序違反 R81`)
      }
      break
    }
  }
  return out
}

/** 主清單（`ALL`）不含已作廢的單。 */
export function mainListProblems(items: Sheet[]): string[] {
  return items
    .filter((sheet) => sheet.status === 'CANCELLED')
    .map((sheet) => `${sheet.name}：已作廢的單不在主清單`)
}

/** 概況：各數字之間不能自相矛盾（SHT-R83～R85、ADM-R89）。 */
export function summaryProblems(summary: WorkflowSummary): string[] {
  const out: string[] = []
  const bad = (message: string) => out.push(message)
  const { cards, matrix, task_counts: counts, next_steps: steps } = summary
  const total = matrix.totals.all
  if (summary.draft_count !== null && summary.draft_count !== counts.DRAFT) {
    bad('draft_count 與 task_counts.DRAFT 不同')
  }
  if (summary.draft_count === null && counts.DRAFT !== 0) {
    bad('看不到草稿的角色，草稿數要是 0')
  }
  if (cards.waiting !== counts.PENDING) bad('待填卡與 PENDING 張數不同')
  if (cards.deficiency_open !== total.deficiency_open) {
    bad('缺失待處理卡與矩陣合計不同')
  }
  if (cards.reportable > counts.COMPLETED) bad('可出報告超過已完成')
  const counted = counts.PENDING + counts.IN_PROGRESS + counts.COMPLETED
  if (total.total !== counted) bad('矩陣合計與非草稿非作廢張數不同')
  if (total.done + total.deficiency_open > counts.COMPLETED) {
    bad('完成加缺失超過已完成張數')
  }
  const cellTotal = (key: 'total' | 'done' | 'deficiency_open') =>
    matrix.rows.reduce(
      (sum, row) =>
        sum +
        (['INTAKE', 'BUILD', 'TEST'] as const).reduce(
          (inner, type) => inner + (row.cells[type]?.[key] ?? 0),
          0,
        ),
      0,
    )
  for (const key of ['total', 'done', 'deficiency_open'] as const) {
    if (cellTotal(key) !== total[key]) bad(`矩陣 ${key} 的格子加總與合計不同`)
  }
  if (
    summary.onboarding.has_checklists !==
    summary.inspection_item_count > 0
  ) {
    bad('onboarding.has_checklists 與檢查表數不同')
  }
  const sheetsExist = counted + counts.DRAFT + counts.CANCELLED > 0
  if (summary.onboarding.has_sheets !== sheetsExist) {
    bad('onboarding.has_sheets 與張數不同')
  }
  // 同一個呼叫者：草稿數不能一半有、一半 null（SHT-R58）。
  const cellDrafts = matrix.rows.flatMap((row) =>
    (['INTAKE', 'BUILD', 'TEST'] as const).flatMap((type) => {
      const cell = row.cells[type]
      return cell ? [cell.draft] : []
    }),
  )
  if (summary.draft_count === null) {
    if (cellDrafts.some((draft) => draft !== null)) {
      bad('看不到草稿的角色，格子的 draft 也要是 null')
    }
  } else {
    if (cellDrafts.some((draft) => draft === null)) {
      bad('看得到草稿的角色，格子的 draft 不能是 null')
    }
    const sum = cellDrafts.reduce<number>((n, draft) => n + (draft ?? 0), 0)
    if (sum !== summary.draft_count)
      bad('格子的 draft 加總與 draft_count 不同')
  }
  const step = (code: string) => steps.find((item) => item.code === code)
  if (
    steps.map((item) => item.code).join() !==
    [
      'add_members',
      'add_inspection_items',
      'create_tasks',
      'dispatch_draft_tasks',
      'complete_reinspection',
      'create_report',
    ].join()
  ) {
    bad('next_steps 的順序不對')
  }
  if (step('add_members')?.count !== summary.member_count) {
    bad('add_members 的 count 不是成員數')
  }
  if (step('add_inspection_items')?.count !== summary.inspection_item_count) {
    bad('add_inspection_items 的 count 不是檢查表數')
  }
  if (step('dispatch_draft_tasks')?.count !== counts.DRAFT) {
    bad('dispatch_draft_tasks 的 count 不是草稿數')
  }
  if (
    step('complete_reinspection')?.count !==
    summary.pending_reinspection_task_count
  ) {
    bad('complete_reinspection 的 count 不是待重填單數')
  }
  if (step('create_report')?.count !== cards.reportable) {
    bad('create_report 的 count 不是可出報告數')
  }
  for (const item of steps) {
    const zeroPending =
      item.code === 'add_members' || item.code === 'add_inspection_items'
    if (
      item.code !== 'create_tasks' &&
      item.pending !== (zeroPending ? item.count === 0 : item.count > 0)
    ) {
      bad(`${item.code} 的 pending 與 count 不一致`)
    }
  }
  const first = steps.find((item) => item.pending)
  if ((summary.primary_step ?? null) !== (first?.code ?? null)) {
    bad('primary_step 不是第一個 pending')
  }
  return out
}

/** 遞迴找出一份資料裡長得像單、現場單與概況的物件。 */
export function collectShapes(value: unknown): {
  sheets: Sheet[]
  fieldSheets: FieldSheet[]
  summaries: WorkflowSummary[]
} {
  const found = {
    sheets: [] as Sheet[],
    fieldSheets: [] as FieldSheet[],
    summaries: [] as WorkflowSummary[],
  }
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(visit)
    } else if (typeof node === 'object' && node !== null) {
      const record = node as Record<string, unknown>
      if ('creation_group_id' in record && 'allowed_actions' in record) {
        found.sheets.push(record as unknown as Sheet)
      } else if (
        'project_lifecycle_state' in record &&
        'project_name' in record
      ) {
        found.fieldSheets.push(record as unknown as FieldSheet)
      } else if ('next_steps' in record && 'primary_step' in record) {
        found.summaries.push(record as unknown as WorkflowSummary)
      }
      Object.values(record).forEach(visit)
    }
  }
  visit(value)
  return found
}
