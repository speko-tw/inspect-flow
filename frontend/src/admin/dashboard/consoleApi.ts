import { request, type Page } from '../api'
import type { ProjectLifecycleState } from '../../projects/lifecycle'

/** #1080：全部統計由伺服器依完整篩選範圍彙總。 */
export interface ConsoleSummary {
  project_count: number
  active_project_count: number
  pending_count: number
  in_progress_count: number
  completed_count: number
  completion_rate: number
  overdue_count: number
  stalled_count: number
  undispatched_count: number
  no_manager_count: number
}
/** 專案欄位白名單不含查核內容。 */
export interface ConsoleProject {
  project_id: string
  name: string
  project_code: string
  lifecycle_state: ProjectLifecycleState
  planned_completion_date: string | null
  updated_at: string
  last_activity_at: string | null
  pending_count: number
  in_progress_count: number
  completion_denominator_count: number
  completed_count: number
  completion_rate: number
  overdue_count: number
  stalled_count: number
  undispatched_count: number
  manager_count: number
  member_count: number
  can_open_project: boolean
  managers: { user_id: string; name: string }[]
}
/** 經理彙總含其全部符合篩選的專案，多經理專案分別計入。 */
export interface ConsoleManager {
  manager_id: string
  name: string
  project_count: number
  completion_denominator_count: number
  completed_count: number
  completion_rate: number
  overdue_count: number
  stalled_count: number
  undispatched_count: number
}
/** ADM-R05：不同歸屬不混算。 */
export interface ConsolePerson {
  user_id: string
  name: string
  username: string
  project_count: number
  assigned_pending_count: number
  assigned_in_progress_count: number
  started_in_progress_count: number
  completed_by_count: number
  overdue_count: number
  recent_completed_count: number
  stalled_count: number
}
/** 三種檢視的最小投影聯集，由查詢的 view 決定。 */
export type ConsoleRow = ConsoleProject | ConsoleManager | ConsolePerson
/** 核可原型的三種檢視方式。 */
export type ConsoleView = 'projects' | 'managers' | 'people'
/** 篩選變更即重設分頁，單一專案摘要另帶 projectId。 */
export interface ConsoleOptions {
  view: ConsoleView
  lifecycle: string
  anomaly: string
  sort: string
  q: string
  projectId?: string
  managerName?: string
  managerId?: string
  cursor?: string | null
}
/** 穩定分頁；不預載全部專案或在瀏覽器加總。 */
export function listConsole(options: ConsoleOptions): Promise<
  Page<ConsoleRow> & {
    summary: ConsoleSummary
    filtered_project_count: number
  }
> {
  const params = new URLSearchParams({
    view: options.view,
    lifecycle: options.lifecycle,
    sort: options.sort,
    limit: '10',
  })
  if (options.q.trim()) params.set('q', options.q.trim())
  if (options.anomaly) params.set('anomaly', options.anomaly)
  if (options.projectId) params.set('project_id', options.projectId)
  if (options.managerId) params.set('manager_id', options.managerId)
  if (options.cursor) params.set('cursor', options.cursor)
  return request(`/admin/dashboard/console?${params}`)
}

/** 直接依專案 ID 查最小進度，不受列表第一頁上限影響。 */
export function getConsoleProject(projectId: string) {
  return listConsole({
    view: 'projects',
    lifecycle: 'all',
    anomaly: '',
    sort: 'name',
    q: '',
    projectId,
  }).then((page) => (page.items as ConsoleProject[])[0] ?? null)
}
