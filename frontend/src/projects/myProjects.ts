import type { ProjectLifecycleState } from './lifecycle'
import { request } from '../http'
import { ManagementApiError } from '../shared/managementApiError'

/** `GET /me/projects` 回傳目前人員參與的專案摘要（#290、#480）。 */
export interface MyProject {
  lifecycle_state?: ProjectLifecycleState
  id: string
  project_code: string
  name: string
  client_name: string
  site_location: string
  planned_start_date: string | null
  planned_completion_date: string | null
  /** 本人在這個專案的唯一固定角色鍵（DOM-R19）；舊資料尚無角色時為空。 */
  role_id: string | null
  role_name: string | null
  /** 我在這個專案有內業權限碼；唯讀專案此值為 false。 */
  has_office_access: boolean
  can_apply_templates: boolean
}

/** 取得目前人員參與的專案清單。 */
export function listMyProjects(): Promise<MyProject[]> {
  return request('/me/projects', undefined, ManagementApiError)
}
