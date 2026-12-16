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
    returnQuery?: unknown
    returnTo?: unknown
  } | null
  const returnTo =
    routeState?.returnTo === ROUTES.adminProjects.path
      ? ROUTES.adminProjects.path
      : ROUTES.projectListManage.path
  const returnQuery =
    returnTo === ROUTES.projectListManage.path &&
    typeof routeState?.returnQuery === 'string' &&
    !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(routeState.returnQuery.trim())
      ? routeState.returnQuery
      : ''
  const returnState = returnQuery ? { projectQuery: returnQuery } : undefined
  const returnPath = returnQuery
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

  function created(project: Project) {
    if (!active.current) return
    const state = {
      projectNotice: `已新增專案「${project.name}」`,
      returnTo,
      ...(returnQuery ? { returnQuery } : {}),
      ...(hasDuplicateCodeWarning(project)
        ? { duplicateProjectCode: project.project_code }
        : {}),
    }
    guard.allowNavigation(() =>
      navigate(`/projects/${project.id}`, { replace: true, state }),
    )
  }

  return (
    <section aria-label="新增專案">
      <UnsavedLeaveBox guard={guard} />
      <BackLink state={returnState} to={returnPath}>
        {returnTo === ROUTES.projectListManage.path
          ? '返回專案管理'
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
