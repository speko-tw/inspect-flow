import type { CurrentUser } from '../../auth/api'
import AccessDeniedPage from '../../components/layout/AccessDeniedPage'
import { hasGlobalDashboardAccess } from './api'
import ProjectsConsole from './ProjectsConsole'

/** ADM-R06：全部專案只對系統管理員與跨專案管理者開放。 */
export default function DashboardPage({ user }: { user: CurrentUser }) {
  return hasGlobalDashboardAccess(user) ? (
    <ProjectsConsole user={user} />
  ) : (
    <AccessDeniedPage />
  )
}
