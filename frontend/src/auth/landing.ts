import type { CurrentUser } from './api'
import { isSafeRedirectPath } from './safeRedirect'
import type { PreviousSession } from './sessionMemory'
import {
  canAccessRoute,
  isProjectManager,
  routeForPath,
  ROUTES,
} from '../routes'
import type { LandingLabelKey } from '../terms'
import { landingLabel as getLandingLabel } from '../terms'
import { listMyProjects } from '../projects/myProjects'
import { getProjectWorkflowPermissions } from '../projects/workflowSummary'

type AccessSummary = Pick<
  CurrentUser,
  | 'is_admin'
  | 'can_inspect_tasks'
  | 'can_create_project'
  | 'has_project_access'
  | 'project_roles'
> &
  Partial<
    Pick<
      CurrentUser,
      | 'can_browse_templates'
      | 'can_manage_template_library'
      | 'management_rights'
    >
  > &
  Partial<Pick<CurrentUser, 'id'>>

/** 保留範本頁面既有讀取與管理判斷，供頁面內分流使用。 */
export function canManageTemplateLibrary(user: {
  is_admin: boolean
  can_manage_template_library?: boolean
}): boolean {
  return Boolean(user.is_admin || user.can_manage_template_library)
}

/** 判斷範本庫是否可讀取；僅供直接路由守衛與頁面呈現。 */
export function canBrowseTemplates(user: {
  is_admin: boolean
  has_template_access?: boolean
  can_browse_templates?: boolean
  can_manage_template_library?: boolean
}): boolean {
  return Boolean(user.can_browse_templates || canManageTemplateLibrary(user))
}

/** 依權限摘要選擇固定的登入落點順序。 */
export function landingPath(user: AccessSummary): string {
  if (canAccessRoute(user, ROUTES.dashboardIndex))
    return ROUTES.dashboardIndex.path
  // ADM-R23：任一專案的固定角色為專案經理者先到「我的專案」。
  if (isProjectManager(user) && user.has_project_access)
    return ROUTES.adminProjects.path
  if (canAccessRoute(user, ROUTES.fieldTasks)) return ROUTES.fieldTasks.path
  if (canAccessRoute(user, ROUTES.adminProjects))
    return ROUTES.adminProjects.path
  // #1071 裁定：無專案角色時，範本管理優先於人員管理。
  if (canManageTemplateLibrary(user)) return ROUTES.adminTemplates.path
  if (canAccessRoute(user, ROUTES.adminPeople))
    return ROUTES.adminPeople.path.replace('/:personId?', '')
  if (canAccessRoute(user, ROUTES.adminAuditLogs))
    return ROUTES.adminAuditLogs.path
  return ROUTES.welcome.path
}

/** 登入時依專案數把專案經理或唯讀成員送進單一專案。 */
export async function resolveLandingPath(
  user: AccessSummary,
  getProjects: typeof listMyProjects = listMyProjects,
  getPermissions: typeof getProjectWorkflowPermissions = getProjectWorkflowPermissions,
): Promise<string> {
  const defaultPath = landingPath(user)
  if (defaultPath !== ROUTES.adminProjects.path) return defaultPath
  const memberCanLandInsideProject =
    user.has_project_access &&
    (isProjectManager(user) || !user.can_inspect_tasks)
  if (!memberCanLandInsideProject) return landingPath(user)
  try {
    const projects = (await getProjects()).filter(
      (project) => project.lifecycle_state !== 'ARCHIVED',
    )
    if (projects.length !== 1) return landingPath(user)
    const project = projects[0]
    if (isProjectManager(user)) {
      return ROUTES.projectHome.path.replace(':projectId', project.id)
    }
    const summary = await getPermissions(project.id)
    const codes = summary.viewer_permission_codes
    const section = codes.includes('inspection_task.read')
      ? ROUTES.projectProgress.path
      : codes.includes('project.read')
        ? ROUTES.projectHome.path
        : null
    return section
      ? section.replace(':projectId', project.id)
      : landingPath(user)
  } catch {
    return landingPath(user)
  }
}

/** 落點的白話名稱，用在「返回…」連結上。 */
export function landingLabel(path: string): string {
  const labels: Array<[string, LandingLabelKey]> = [
    [ROUTES.adminPeople.path.replace('/:personId?', ''), 'people'],
    [ROUTES.adminProjects.path, 'projects'],
    [ROUTES.dashboardIndex.path, 'overview'],
    [ROUTES.adminTemplates.path, 'templates'],
    [ROUTES.adminAuditLogs.path, 'records'],
    [ROUTES.welcome.path, 'welcome'],
    [ROUTES.settings.path, 'settings'],
    [ROUTES.fieldTasks.path, 'tasks'],
  ]
  const match = labels.find(([target]) => target === path)
  return getLandingLabel(match?.[1] ?? 'tasks')
}

/** 判斷登入後能否返回原頁；API 仍負責真正授權。 */
export function canVisit(user: AccessSummary, path: string): boolean {
  const pathname = path.split(/[?#]/)[0]
  if (!pathname) return false
  const route = routeForPath(pathname)
  return route ? canAccessRoute(user, route) : false
}

/** 驗證安全的原頁與前次登入身分後，決定登入成功目的地。 */
export async function loginTarget(
  user: AccessSummary & Pick<CurrentUser, 'id'>,
  from: unknown,
  previous: PreviousSession,
  getProjects: typeof listMyProjects = listMyProjects,
  getPermissions: typeof getProjectWorkflowPermissions = getProjectWorkflowPermissions,
): Promise<string> {
  const mayReturn =
    previous.kind === 'none' ||
    (previous.kind === 'user' && previous.userId === user.id)
  if (mayReturn && isSafeRedirectPath(from) && canVisit(user, from)) {
    return from
  }
  return resolveLandingPath(user, getProjects, getPermissions)
}
