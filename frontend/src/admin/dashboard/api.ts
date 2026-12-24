import { request, type Page } from '../api'

/** ADM-R06：判斷是否可查全部專案（Admin 或跨專案管理權）。 */
export function hasGlobalDashboardAccess(user: {
  is_admin: boolean
  management_rights?: {
    people?: boolean
    all_projects?: boolean
    templates?: boolean
  }
}): boolean {
  return user.is_admin || user.management_rights?.all_projects === true
}

/** ADM-R57：逾期計畫明細的主管白名單。 */
export interface OverduePlan {
  plan_id: string
  name: string
  planned_completion_date: string
  overdue_days: number
  unfinished_task_count: number
  reschedule_count: number
}

/** 同一授權範圍的完整計數與逾期分頁。 */
export interface OverduePlanPage extends Page<OverduePlan> {
  as_of_date: string
  overdue_count: number
  undated_count: number
}

/** 日期與逾期天數由伺服器按臺灣當日計算。 */
export function listOverduePlans(
  projectId?: string,
  cursor?: string | null,
): Promise<OverduePlanPage> {
  const query = new URLSearchParams({ limit: '50' })
  if (projectId) query.set('project_id', projectId)
  if (cursor) query.set('cursor', cursor)
  return request(`/admin/dashboard/overdue-plans?${query}`)
}

/** ADM-R06：全部進度權限可讀的任務欄位白名單。 */
export interface DashboardTask {
  plan_archived?: boolean
  task_id: string
  name: string
  status: string
  location: {
    zone_name: string | null
    location_text: string | null
  }
  suggested_assignee: {
    user_id: string
    name_zh: string | null
    is_active?: boolean
  } | null
}

/** 可依游標續讀的專案任務清單。 */
export type DashboardTaskPage = Page<DashboardTask>

/** 讀取全部進度權限可見的單一專案任務清單。 */
export function listDashboardTasks(
  projectId: string,
  options: { cursor?: string | null; limit?: number } = {},
): Promise<DashboardTaskPage> {
  const query = new URLSearchParams({
    limit: String(options.limit ?? 50),
  })
  if (options.cursor) query.set('cursor', options.cursor)
  return request(
    '/admin/dashboard/projects/' +
      encodeURIComponent(projectId) +
      '/tasks?' +
      query.toString(),
  )
}

/** 讀取單一任務的四項白名單資料，
 * 不讀取照片或查核結果。
 */
export function getDashboardTask(
  projectId: string,
  taskId: string,
): Promise<DashboardTask> {
  return request(
    '/admin/dashboard/projects/' +
      encodeURIComponent(projectId) +
      '/tasks/' +
      encodeURIComponent(taskId),
  )
}
