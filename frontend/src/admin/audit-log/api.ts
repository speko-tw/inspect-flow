import { request } from '../api'

export interface AuditLogEntry {
  id: string
  created_at: string
  created_by: string
  actor_snapshot: string
  project_id: string | null
  event_type: string
  entity_type: string
  entity_id: string
  before: unknown
  after: unknown
}

export interface AuditLogPage {
  items: AuditLogEntry[]
  next_cursor: string | null
}

/** 表示一名符合篩選條件的操作者摘要，供管理者依操作者瀏覽稽核紀錄。 */
export interface AuditLogOperatorSummary {
  actor_id: string
  actor_snapshot: string
  username: string | null
  is_deleted: boolean
  count: number
  last_at: string
}

/** 表示操作者摘要的 cursor 分頁結果，供清單逐頁載入。 */
export interface AuditLogOperatorPage {
  items: AuditLogOperatorSummary[]
  next_cursor: string | null
}

export interface AuditLogFilters {
  project_id: string
  actor_id: string
  from: string
  to: string
  event_type: string
}

export function listAuditLogs(
  filters: AuditLogFilters,
  cursor: string | null,
): Promise<AuditLogPage> {
  return request(`/audit-logs?${auditQuery(filters, cursor).toString()}`)
}

/** Admin 專用唯讀彙總；沿用紀錄查詢相同篩選與游標。 */
export function listAuditLogOperators(
  filters: AuditLogFilters,
  cursor: string | null,
): Promise<AuditLogOperatorPage> {
  return request(
    `/audit-logs/operators?${auditQuery(filters, cursor).toString()}`,
  )
}

function auditQuery(
  filters: AuditLogFilters,
  cursor: string | null,
): URLSearchParams {
  const query = new URLSearchParams({ limit: '50' })
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value)
  }
  if (cursor) query.set('cursor', cursor)
  return query
}
