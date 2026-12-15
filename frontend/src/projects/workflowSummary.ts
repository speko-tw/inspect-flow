import { request } from '../http'
import { ManagementApiError } from '../shared/managementApiError'

/** 專案流程摘要中可確認頁面讀取權限的欄位。 */
export interface ProjectWorkflowPermissions {
  viewer_permission_codes: string[]
}

/** 讀取目前人員對專案的有效權限；後端仍負責實際授權。 */
export function getProjectWorkflowPermissions(
  projectId: string,
): Promise<ProjectWorkflowPermissions> {
  return request(
    `/projects/${encodeURIComponent(projectId)}/workflow-summary`,
    undefined,
    ManagementApiError,
  )
}
