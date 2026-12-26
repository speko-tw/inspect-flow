import { consoleReturnSearch } from '../dashboard/consoleState'
import { getConsoleProject } from '../dashboard/consoleApi'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { useCurrentUser } from '../../auth/useCurrentUser'
import { BackLink } from '../../layout/BackLink'
import { canAccessRoute, ROUTES } from '../../routes'
import {
  UnsavedLeaveBox,
  useUnsavedNavigationGuard,
} from '../../ui/navigation'
import ProjectDeniedPage from '../projectHome/ProjectDeniedPage'
import { hasDuplicateCodeWarning, type Project } from './api'
import { ProjectCreationForm } from './ProjectCreationForm'
import './ProjectCards.css'

/** ADM-R54：管理者與可開案成員共用的獨立新增頁。 */
export default function ProjectCreatePage() {
  const { user } = useCurrentUser()
  const navigate = useNavigate()
  const location = useLocation()
  const [dirty, setDirty] = useState(false)
  const active = useRef(true)
  const guard = useUnsavedNavigationGuard(dirty)
  const routeState = location.state as {
    consoleSearch?: unknown
    returnQuery?: unknown
    returnTo?: unknown
  } | null
  const returnTo =
    routeState?.returnTo === ROUTES.dashboardIndex.path
      ? ROUTES.dashboardIndex.path
      : routeState?.returnTo === ROUTES.adminProjects.path
        ? ROUTES.adminProjects.path
        : ROUTES.projectListManage.path
  const returnQuery =
    returnTo === ROUTES.projectListManage.path &&
    typeof routeState?.returnQuery === 'string' &&
    !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(routeState.returnQuery.trim())
      ? routeState.returnQuery
      : ''
  const returnState = returnQuery ? { projectQuery: returnQuery } : undefined
  const consoleSearch = consoleReturnSearch(routeState?.consoleSearch)
  const returnPath =
    returnTo === ROUTES.dashboardIndex.path
      ? returnTo + consoleSearch
      : returnQuery
        ? `${returnTo}?q=${encodeURIComponent(returnQuery)}`
        : returnTo

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  if (!canAccessRoute(user, ROUTES.projectNew)) {
    return <ProjectDeniedPage />
  }

  function cancel() {
    navigate(returnPath, { state: returnState })
  }

  async function created(project: Project) {
    if (!active.current) return
    const state = {
      projectNotice: `已新增專案「${project.name}」`,
      returnTo,
      ...(returnTo === ROUTES.dashboardIndex.path ? { consoleSearch } : {}),
      ...(returnQuery ? { returnQuery } : {}),
      ...(hasDuplicateCodeWarning(project)
        ? { duplicateProjectCode: project.project_code }
        : {}),
    }
    let destination = `/projects/${project.id}`
    if (!user.is_admin && user.management_rights.all_projects) {
      // 管理權不等於成員；建案時指定他人為經理就回到安全摘要。
      destination = `/overview/projects/${project.id}/sheets`
      try {
        const summary = await getConsoleProject(project.id)
        if (summary?.can_open_project) destination = `/projects/${project.id}`
      } catch {
        /* 已建立的專案仍可從安全摘要入口查看。 */
      }
    }
    if (!active.current) return
    guard.allowNavigation(() =>
      navigate(destination, { replace: true, state }),
    )
  }

  return (
    <section aria-label="新增專案">
      <UnsavedLeaveBox guard={guard} />
      <BackLink state={returnState} to={returnPath}>
        {returnTo === ROUTES.projectListManage.path
          ? '返回專案管理'
          : returnTo === ROUTES.dashboardIndex.path
            ? '返回全部專案'
            : '返回我的專案'}
      </BackLink>
      <ProjectCreationForm
        isAdmin={user.is_admin}
        onCancel={cancel}
        onCreated={created}
        onDirtyChange={setDirty}
      />
    </section>
  )
}
