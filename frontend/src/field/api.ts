import type { ProjectLifecycleState } from '../projects/lifecycle'
// Field 清單請求使用同站 Cookie；回應欄位在此檢查後交給畫面。

import { HttpError, request } from '../http'
import {
  NUMERIC_CONDITIONS,
  type NumericCondition,
} from '../ui/inspectionStandard'

/** 工作台的 API 回傳非預期狀態碼時拋出。 */
export class FieldApiError extends HttpError {
  constructor(status: number, code?: string, details?: unknown) {
    super(status, code, details)
    this.name = 'FieldApiError'
  }
}

function getJson<T>(path: string): Promise<T> {
  return request<T>(path, undefined, FieldApiError)
}

export interface FieldTask {
  project_lifecycle_state?: ProjectLifecycleState
  plan_archived?: boolean
  id: string
  project_id: string
  project_name: string
  name: string
  status: 'PENDING' | 'IN_PROGRESS'
  dispatched_at: string
  location: { zone_name: string | null; location_text: string | null }
  suggested_assignee: { name_zh: string | null; is_active?: boolean } | null
  item_summary: { first_title: string | null; item_count: number }
  /**
   * CMV-R10：由有效的不符合結果即時推導；後端清單與詳情都會回傳。
   * 省略時視為沒有缺失，只在已完成任務才會顯示「有缺失」。
   */
  has_defects?: boolean
}

/** FUI-R05 的近期已完成列項，和未完成清單使用獨立狀態型別。 */
export interface CompletedFieldTask extends Omit<FieldTask, 'status'> {
  status: 'COMPLETED'
  completed_at: string
}

export interface FieldTaskPage {
  items: FieldTask[]
  next_cursor: string | null
}

/** FUI-R05 的已完成分頁，包含供區塊標題顯示的總筆數。 */
export interface CompletedFieldTaskPage {
  items: CompletedFieldTask[]
  next_cursor: string | null
  total_count: number
}

/** 詳情只給顯示名稱、啟用狀態與「是否為本人」，不給 ID 或帳號。 */
export interface FieldPerson {
  is_active?: boolean
  name_zh: string | null
  is_me: boolean
}

export interface FieldTaskDetail extends Omit<
  FieldTask,
  'item_summary' | 'status' | 'suggested_assignee'
> {
  status: FieldTask['status'] | 'COMPLETED' | 'CANCELLED'
  suggested_assignee: FieldPerson | null
  /** 實際開始者；尚未開始為 null。 */
  started_by: FieldPerson | null
  /** CMV-R22：完成者與實際檢查人來自完成紀錄，不從作答者推測。
   * 舊版詳情快取可能尚無這三欄，畫面需如實顯示未記錄。
   */
  completed_by?: FieldPerson | null
  actual_inspector?: string | null
  proxy_entry?: boolean
  /** 僅 CANCELLED 任務有值。 */
  cancellation_reason: string | null
  items: Array<{
    title: string
    instruction: string | null
    inspection_points: Array<{
      sequence: number
      title: string
      instruction: string | null
      text_standard: { text: string } | null
      numeric_standard: {
        value: string | null
        condition: NumericCondition
        unit: string
        tolerance: string | null
        range_form: 'interval' | 'tolerance' | null
        lower_bound: string | null
        upper_bound: string | null
        measurement_field_id: string | null
      } | null
      measurement_fields: Array<{
        id: string
        name: string
        field_type: 'text' | 'number'
        unit: string | null
      }>
      evidence_requirements: Array<{
        evidence_type: string
        required: boolean
        min_count: number
        max_count: number | null
      }>
    }>
  }>
}

/** 任務快照中查核項目的型別。 */
type FieldTaskItem = FieldTaskDetail['items'][number]

/** 任務快照中的單一項次定義。 */
export type FieldTaskPoint = FieldTaskItem['inspection_points'][number]

/** CMV-R06：現場作答表依快照順序列出每個項次及其有效結果。 */
export interface FieldResultTable {
  items: Array<{
    item_id: string
    title: string
    item_status: string
    needs_reinspection: boolean
    points: Array<{
      point_id: string
      sequence: number
      title: string
      measurement_fields: FieldTaskPoint['measurement_fields']
      result: FieldInspectionResult | null
    }>
  }>
  has_defects: boolean
}

/** CMV-R01～R03：伺服器已驗證的單一項次結果。 */
export interface FieldInspectionResult {
  point_id: string
  outcome: 'PASS' | 'FAIL' | 'NA'
  na_kind?: 'NONE' | 'CANNOT_MEASURE' | null
  severity: 'MINOR' | 'MODERATE' | 'SEVERE' | null
  comment: string | null
  na_reason: string | null
  measurements: Array<{ field_id: string; value: string; unit: string | null }>
  revision: number
  recorded_by: { name_zh: string | null; is_me: boolean }
  updated_at: string
}

/** CMV-R09：完成預檢只提示，最終完成仍由後端重新驗證。 */
export interface FieldCompletionCheck {
  ready: boolean
  problems: Array<{
    item_id: string
    point_id: string | null
    kind: string
    field?: string
    measurement_field_id?: string
    reason?: string
    required?: number
    covered?: number
  }>
  summary: {
    point_count: number
    answered_count: number
    pass_count: number
    fail_count: number
    na_count: number
  }
}

/** CMV-R11：完成後更正紀錄只回傳實際變更與更正者快照。 */
export interface FieldCorrection {
  id: string
  target_type: string
  target_id: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  reason: string | null
  corrected_by: { name_zh: string | null }
  is_original_inspector: boolean
  corrected_at: string
}

/** 讀取目前有效結果；缺少結果時保留 null，不預設判定。 */
export async function fetchFieldResults(
  taskId: string,
): Promise<FieldResultTable> {
  const body = await request<unknown>(
    `/field/inspection-tasks/${encodeURIComponent(taskId)}/results`,
    undefined,
    FieldApiError,
  )
  const table = parseFieldResultTable(body)
  if (!table) {
    throw new Error('Field result response has an unexpected shape')
  }
  return table
}

function parseFieldResultTable(value: unknown): FieldResultTable | null {
  if (!isRecord(value) || typeof value.has_defects !== 'boolean') return null
  if (
    !Array.isArray(value.items) ||
    !value.items.every(
      (item: unknown) =>
        isRecord(item) &&
        typeof item.item_id === 'string' &&
        typeof item.title === 'string' &&
        Array.isArray(item.points) &&
        item.points.every(
          (point: unknown) =>
            isRecord(point) &&
            typeof point.point_id === 'string' &&
            Number.isInteger(point.sequence) &&
            typeof point.title === 'string' &&
            Array.isArray(point.measurement_fields) &&
            point.measurement_fields.every(
              (field: unknown) =>
                isRecord(field) &&
                typeof field.field_id === 'string' &&
                (field.id === undefined ||
                  (typeof field.id === 'string' &&
                    field.id === field.field_id)) &&
                typeof field.name === 'string' &&
                (field.field_type === 'text' ||
                  field.field_type === 'number') &&
                optionalText(field.unit),
            ) &&
            (point.result === null || isFieldInspectionResult(point.result)),
        ),
    )
  ) {
    return null
  }

  const wire = value as unknown as {
    has_defects: boolean
    items: Array<{
      item_id: string
      title: string
      item_status: string
      needs_reinspection: boolean
      points: Array<{
        point_id: string
        sequence: number
        title: string
        measurement_fields: Array<{
          field_id: string
          name: string
          field_type: 'text' | 'number'
          unit: string | null
        }>
        result: FieldInspectionResult | null
      }>
    }>
  }
  return {
    has_defects: wire.has_defects,
    items: wire.items.map((item) => ({
      ...item,
      points: item.points.map((point) => ({
        ...point,
        measurement_fields: point.measurement_fields.map((field) => ({
          id: field.field_id,
          name: field.name,
          field_type: field.field_type,
          unit: field.unit,
        })),
      })),
    })),
  } as FieldResultTable
}

function isFieldInspectionResult(
  value: unknown,
): value is FieldInspectionResult {
  return (
    isRecord(value) &&
    typeof value.point_id === 'string' &&
    ['PASS', 'FAIL', 'NA'].includes(String(value.outcome)) &&
    (value.severity === null ||
      ['MINOR', 'MODERATE', 'SEVERE'].includes(String(value.severity))) &&
    optionalText(value.comment) &&
    optionalText(value.na_reason) &&
    (value.na_kind === undefined ||
      value.na_kind === null ||
      value.na_kind === 'NONE' ||
      value.na_kind === 'CANNOT_MEASURE') &&
    Number.isInteger(value.revision) &&
    Number(value.revision) > 0 &&
    typeof value.updated_at === 'string' &&
    isRecord(value.recorded_by) &&
    optionalText(value.recorded_by.name_zh) &&
    typeof value.recorded_by.is_me === 'boolean' &&
    Array.isArray(value.measurements) &&
    value.measurements.every(
      (row: unknown) =>
        isRecord(row) &&
        typeof row.field_id === 'string' &&
        typeof row.value === 'string' &&
        optionalText(row.unit),
    )
  )
}

/** 完整替換單一項次；revision 用於避免並行作答被靜默覆蓋。 */
export async function saveFieldResult(
  taskId: string,
  pointId: string,
  body: {
    outcome: FieldInspectionResult['outcome']
    severity?: FieldInspectionResult['severity']
    comment?: string
    na_reason?: string
    na_kind?: 'NONE' | 'CANNOT_MEASURE'
    measurements: Array<{ field_id: string; value: string }>
    expected_revision?: number
  },
): Promise<FieldInspectionResult> {
  return request<FieldInspectionResult>(
    `/inspection-tasks/${encodeURIComponent(taskId)}/results/` +
      encodeURIComponent(pointId),
    { method: 'PUT', body: JSON.stringify(body) },
    FieldApiError,
  )
}

/** 取得伺服器的即時完成缺項摘要。 */
export async function fetchFieldCompletionCheck(
  taskId: string,
): Promise<FieldCompletionCheck> {
  return request<FieldCompletionCheck>(
    `/field/inspection-tasks/${encodeURIComponent(taskId)}/completion-check`,
    undefined,
    FieldApiError,
  )
}

/**
 * CMV-R22：完成只送出代登欄位，完成條件由後端覆核。
 * 代登須帶身分種類；專案成員只送 ProjectMember id（姓名由後端帶入），
 * 外部人員送 EXTERNAL 加姓名。
 */
export type FieldCompleteBody =
  | { proxy_entry: false }
  | {
      proxy_entry: true
      actual_inspector_identity_type: 'EXTERNAL'
      actual_inspector: string
    }
  | {
      proxy_entry: true
      actual_inspector_identity_type: 'PROJECT_MEMBER'
      actual_inspector_project_member_id: string
    }

export async function completeFieldTask(
  taskId: string,
  body: FieldCompleteBody,
): Promise<void> {
  await request<unknown>(
    `/inspection-tasks/${encodeURIComponent(taskId)}:complete`,
    { method: 'POST', body: JSON.stringify(body) },
    FieldApiError,
  )
}

/** CMV-R22：代登可選的實際檢查人（只有成員鍵與顯示姓名）。 */
export interface FieldInspectorCandidate {
  project_member_id: string
  name: string
}

/** 取得同專案帳號有效的成員；後端依姓名排序，不分頁。 */
export async function fetchFieldInspectorCandidates(
  taskId: string,
): Promise<FieldInspectorCandidate[]> {
  const body = await request<{ items?: unknown }>(
    `/inspection-tasks/${encodeURIComponent(taskId)}/inspector-candidates`,
    undefined,
    FieldApiError,
  )
  if (!Array.isArray(body.items)) return []
  return body.items.filter(
    (item): item is FieldInspectorCandidate =>
      isRecord(item) &&
      typeof item.project_member_id === 'string' &&
      typeof item.name === 'string',
  )
}

/** 完成後只能更正註解、原因與實測值，不得改判定或嚴重度。 */
export async function correctFieldResult(
  taskId: string,
  pointId: string,
  body: {
    expected_revision: number
    comment?: string | null
    na_reason?: string | null
    measurements?: Array<{ field_id: string; value: string }>
    reason?: string
  },
): Promise<FieldInspectionResult> {
  return request<FieldInspectionResult>(
    `/inspection-tasks/${encodeURIComponent(taskId)}/results/` +
      encodeURIComponent(pointId),
    { method: 'PATCH', body: JSON.stringify(body) },
    FieldApiError,
  )
}

/** 讀取任務的更正歷程，保留原檢查人比對結果。 */
export async function fetchFieldCorrections(
  taskId: string,
): Promise<FieldCorrection[]> {
  const rows: FieldCorrection[] = []
  let cursor: string | null = null
  do {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
    const page: { items: FieldCorrection[]; next_cursor?: string | null } =
      await request(
        `/inspection-tasks/${encodeURIComponent(taskId)}/corrections${query}`,
        undefined,
        FieldApiError,
      )
    rows.push(...page.items)
    cursor = page.next_cursor ?? null
  } while (cursor)
  return rows
}

/** CMV-R16：以專案摘要權限碼判斷現場畫面能否讀取更正紀錄。 */
export function fetchFieldWorkflowPermissions(
  projectId: string,
): Promise<{ viewer_permission_codes?: string[] }> {
  return request(
    `/projects/${encodeURIComponent(projectId)}/workflow-summary`,
    undefined,
    FieldApiError,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalText(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function numericText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    Number.isFinite(Number(value))
  )
}

function optionalNumericText(value: unknown): value is string | null {
  return value === null || numericText(value)
}

function isFieldTask(value: unknown): value is FieldTask {
  if (!isRecord(value)) return false
  const location = value.location
  const assignee = value.suggested_assignee
  const summary = value.item_summary
  return (
    typeof value.id === 'string' &&
    typeof value.project_id === 'string' &&
    typeof value.project_name === 'string' &&
    typeof value.name === 'string' &&
    (value.status === 'PENDING' || value.status === 'IN_PROGRESS') &&
    typeof value.dispatched_at === 'string' &&
    isRecord(location) &&
    optionalText(location.zone_name) &&
    optionalText(location.location_text) &&
    (assignee === null ||
      (isRecord(assignee) && optionalText(assignee.name_zh))) &&
    isRecord(summary) &&
    optionalText(summary.first_title) &&
    Number.isInteger(summary.item_count) &&
    Number(summary.item_count) >= 0
  )
}

function isCompletedFieldTask(value: unknown): value is CompletedFieldTask {
  // FUI-R05：只在專用查詢驗證 COMPLETED，未完成清單仍拒絕此狀態。
  return (
    isRecord(value) &&
    value.status === 'COMPLETED' &&
    typeof value.completed_at === 'string' &&
    isFieldTask({ ...value, status: 'IN_PROGRESS' })
  )
}

function isNumericStandard(value: unknown): boolean {
  if (value === null) return true
  if (
    !isRecord(value) ||
    !optionalNumericText(value.value) ||
    !NUMERIC_CONDITIONS.includes(String(value.condition)) ||
    typeof value.unit !== 'string' ||
    !optionalNumericText(value.tolerance) ||
    (value.range_form !== null &&
      value.range_form !== 'interval' &&
      value.range_form !== 'tolerance') ||
    !optionalNumericText(value.lower_bound) ||
    !optionalNumericText(value.upper_bound) ||
    !optionalText(value.measurement_field_id)
  ) {
    return false
  }
  if (value.condition !== 'range') return numericText(value.value)
  if (value.range_form === 'interval') {
    return numericText(value.lower_bound) || numericText(value.upper_bound)
  }
  return numericText(value.value) && numericText(value.tolerance)
}

function isPoint(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    Number.isInteger(value.sequence) &&
    typeof value.title === 'string' &&
    optionalText(value.instruction) &&
    (value.text_standard === null ||
      (isRecord(value.text_standard) &&
        typeof value.text_standard.text === 'string')) &&
    isNumericStandard(value.numeric_standard) &&
    Array.isArray(value.measurement_fields) &&
    value.measurement_fields.every(
      (field: unknown) =>
        isRecord(field) &&
        typeof field.id === 'string' &&
        typeof field.name === 'string' &&
        (field.field_type === 'text' || field.field_type === 'number') &&
        optionalText(field.unit),
    ) &&
    Array.isArray(value.evidence_requirements) &&
    value.evidence_requirements.every(
      (evidence: unknown) =>
        isRecord(evidence) &&
        typeof evidence.evidence_type === 'string' &&
        typeof evidence.required === 'boolean' &&
        Number.isInteger(evidence.min_count) &&
        Number(evidence.min_count) >= 0 &&
        (evidence.max_count === null ||
          (Number.isInteger(evidence.max_count) &&
            Number(evidence.max_count) >= 0)),
    )
  )
}

function isFieldPerson(value: unknown): value is FieldPerson {
  return (
    isRecord(value) &&
    optionalText(value.name_zh) &&
    typeof value.is_me === 'boolean'
  )
}

function isFieldTaskDetail(value: unknown): value is FieldTaskDetail {
  if (!isRecord(value)) return false
  return (
    (value.suggested_assignee === null ||
      isFieldPerson(value.suggested_assignee)) &&
    (value.started_by === null || isFieldPerson(value.started_by)) &&
    (value.completed_by === undefined ||
      value.completed_by === null ||
      isFieldPerson(value.completed_by)) &&
    (value.actual_inspector === undefined ||
      optionalText(value.actual_inspector)) &&
    (value.proxy_entry === undefined ||
      typeof value.proxy_entry === 'boolean') &&
    optionalText(value.cancellation_reason) &&
    isFieldTask({
      ...value,
      status: 'PENDING',
      item_summary: {
        first_title: null,
        item_count: 0,
      },
    }) &&
    ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(
      String(value.status),
    ) &&
    Array.isArray(value.items) &&
    value.items.every(
      (item: unknown) =>
        isRecord(item) &&
        typeof item.title === 'string' &&
        optionalText(item.instruction) &&
        Array.isArray(item.inspection_points) &&
        item.inspection_points.every(isPoint),
    )
  )
}

export async function fetchFieldTaskDetail(
  taskId: string,
): Promise<FieldTaskDetail> {
  const body = await getJson<unknown>(
    `/field/inspection-tasks/${encodeURIComponent(taskId)}`,
  )
  if (!isFieldTaskDetail(body)) {
    throw new Error('Field task detail response has an unexpected shape')
  }
  return body
}

/**
 * 開始查核（`POST /api/v1/inspection-tasks/{id}:start`）。後端覆核狀態、
 * 權限與計畫封存；非 2xx 拋出帶 `status` 與 `code` 的 `FieldApiError`。
 * 成功時只回傳後端確認的狀態，畫面不做樂觀更新。
 */
export async function startFieldTask(
  taskId: string,
): Promise<{ id: string; status: FieldTaskDetail['status'] }> {
  const body = await request<unknown>(
    `/inspection-tasks/${encodeURIComponent(taskId)}:start`,
    { method: 'POST' },
    FieldApiError,
  )
  if (
    !isRecord(body) ||
    typeof body.id !== 'string' ||
    !['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(
      String(body.status),
    )
  ) {
    throw new Error('Start task response has an unexpected shape')
  }
  return {
    id: body.id,
    status: body.status as FieldTaskDetail['status'],
  }
}

export async function fetchFieldTasks(params: {
  assignedToMe: boolean
  status: FieldTask['status'] | null
  cursor?: string | null
  limit?: number
}): Promise<FieldTaskPage> {
  const query = new URLSearchParams({
    assigned_to_me: String(params.assignedToMe),
    limit: String(params.limit ?? 10),
  })
  if (params.status) query.set('status', params.status)
  if (params.cursor) query.set('cursor', params.cursor)
  const body = await getJson<unknown>(`/field/inspection-tasks?${query}`)
  if (
    !isRecord(body) ||
    !Array.isArray(body.items) ||
    !body.items.every(isFieldTask) ||
    !optionalText(body.next_cursor)
  ) {
    throw new Error('Field task list response has an unexpected shape')
  }
  return { items: body.items, next_cursor: body.next_cursor }
}

/** 讀取相同權限範圍內最近 N 天完成的 Field Task（FUI-R05）。 */
export async function fetchRecentCompletedTasks(params: {
  assignedToMe: boolean
  completedWithinDays?: number
  cursor?: string | null
  limit?: number
}): Promise<CompletedFieldTaskPage> {
  const query = new URLSearchParams({
    assigned_to_me: String(params.assignedToMe),
    status: 'COMPLETED',
    completed_within_days: String(params.completedWithinDays ?? 14),
    limit: String(params.limit ?? 10),
  })
  if (params.cursor) query.set('cursor', params.cursor)
  const body = await getJson<unknown>(`/field/inspection-tasks?${query}`)
  if (
    !isRecord(body) ||
    !Array.isArray(body.items) ||
    !body.items.every(isCompletedFieldTask) ||
    !optionalText(body.next_cursor) ||
    !Number.isInteger(body.total_count) ||
    Number(body.total_count) < 0
  ) {
    throw new Error('Completed field task response has an unexpected shape')
  }
  return {
    items: body.items,
    next_cursor: body.next_cursor,
    total_count: Number(body.total_count),
  }
}
