import ProjectZonesPage from './zones/ProjectZonesPage'
import ProjectBatchesPage from './batches/ProjectBatchesPage'
import { useProjectLifecycleState } from './projectHome/ProjectSectionShell'
import { useProjectOriginTracking } from './projectHome/projectOrigin'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  matchPath,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router'

import type { CurrentUser } from '../auth/api'
import {
  canBrowseTemplates,
  canManageTemplateLibrary,
  landingPath,
} from '../auth/landing'
import { useCurrentUser } from '../auth/useCurrentUser'
import ChangePasswordPage from '../auth/ChangePasswordPage'
import WelcomePage from '../auth/WelcomePage'
import { ConfirmBox } from '../ui/ConfirmBox'
import { Notice } from '../ui/Notice'
import { useUnsavedNavigationGuard } from '../ui/navigation'
import AppHeader, { memberNavItems } from '../layout/AppHeader'
import AccessDeniedPage from '../components/layout/AccessDeniedPage'
import { NAV_LABELS } from '../layout/navigationLabels'
import {
  canAccessRoute,
  nestedRoutePath,
  routeForPath,
  ROUTES,
} from '../routes'
import RequireValidRouteIds from '../RequireValidRouteIds'
import RouteNotFound from '../RouteNotFound'
import { hasGlobalDashboardAccess } from './dashboard/api'
import CompaniesPage from './CompaniesPage'
import PeoplePage, { AccountCreationProvider } from './people/PeoplePage'
import ProjectHomePage from './projectHome/ProjectHomePage'
import IntakeQuantitiesPage from './intake/IntakeQuantitiesPage'
import ProjectEditPage from './projects/ProjectEditPage'
import ProjectCreatePage from './projects/ProjectCreatePage'
import ProjectsPage from './projects/ProjectsPage'
import ProjectSectionPage from './projectHome/ProjectSectionPage'
import SheetDetailPage from './sheets/detail/SheetDetailPage'
import { WorkflowSummaryProvider } from './projectHome/WorkflowSummaryProvider'
import { listMyProjects } from './projects/api'
import MyProjectsPage from './projects/MyProjectsPage'
import TemporaryPassword from './TemporaryPassword'
import { TemplateTabs } from './templates/TemplateTabs'

const OpenSheetPage = lazy(() => import('./sheets/open/OpenSheetPage'))
const OpenManyPage = lazy(() => import('./sheets/open-many/OpenManyPage'))

const AuditLogPage = lazy(() => import('./audit-log/AuditLogPage'))
const TemplatesPage = lazy(() => import('./templates/TemplatesPage'))
const ReportTemplatesPage = lazy(() => import('./reports/ReportTemplatesPage'))
const ReportHistoryPage = lazy(() => import('./reports/ReportHistoryPage'))
const ReportWorkspace = lazy(() => import('./reports/ReportWorkspace'))
const ReportNewPage = lazy(() => import('./reports/new/ReportNewPage'))
const SuggestionRoutes = lazy(
  () => import('./templates/suggestions/SuggestionRoutes'),
)
const ProjectTemplatesPage = lazy(
  () => import('./checklists/list/ChecklistLibraryPage'),
)
const ChecklistsPage = lazy(() => import('./checklists/list/ChecklistsPage'))
const ChecklistEditorPage = lazy(
  () => import('./checklists/editor/ChecklistEditorPage'),
)
const DashboardPage = lazy(() => import('./dashboard/DashboardPage'))
const DashboardTaskPage = lazy(() => import('./dashboard/DashboardTaskPage'))

const PROJECT_PAGE_ROUTES = [
  ROUTES.projectIntakeQuantities,
  ROUTES.projectHome,
  ROUTES.projectEdit,
  ROUTES.projectMembers,
  ROUTES.projectMemberNew,
  ROUTES.projectMemberEdit,
  ROUTES.projectItems,
  ROUTES.projectBatches,
  ROUTES.projectZones,
  ROUTES.projectZoneNew,
  ROUTES.projectInspectionTemplates,
  ROUTES.projectItemNew,
  ROUTES.projectSheetNew,
  ROUTES.projectSheetsMany,
  ROUTES.projectProgress,
  ROUTES.projectReports,
  ROUTES.projectProgressTask,
  ROUTES.projectSheetPhotos,
  ROUTES.projectSheetDeficiencies,
  ROUTES.projectSheetLog,
  ROUTES.projectItemChange,
]

type DashboardAccessState = { kind: 'allowed' } | { kind: 'denied' }

/** 切單時重建頁面，避免前一張單的狀態或確認框殘留。 */
function SheetDetailRoute({
  canCreate,
  canReadHistory,
  permissions,
}: {
  canCreate: boolean
  canReadHistory: boolean
  permissions: readonly string[]
}) {
  const { sheetId } = useParams()
  const lifecycle = useProjectLifecycleState()
  const { user } = useCurrentUser()
  return (
    <SheetDetailPage
      key={sheetId}
      userId={user.id}
      canReadHistory={canReadHistory}
      permissions={permissions}
      showMistakes={permissions.includes('inspection_task.inspect')}
      canCreate={
        canCreate && lifecycle !== 'CLOSED' && lifecycle !== 'ARCHIVED'
      }
    />
  )
}

/** 詳情分頁沿用清單的專案守衛，寫入能力由後端提示決定。 */
function SheetDetailSection() {
  return (
    <ProjectSectionPage section="sheets">
      {(permissions) => (
        <SheetDetailRoute
          canCreate={permissions.includes('inspection_task.create')}
          canReadHistory={permissions.includes(
            'inspection_result.read_history',
          )}
          permissions={permissions}
        />
      )}
    </ProjectSectionPage>
  )
}

function AdminRouteSuspense({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p>載入中…</p>}>{children}</Suspense>
}

/** ADM-R54：換專案時重建表單，避免沿用上一筆的錯誤與確認草稿。 */
function ProjectEditRoute() {
  const { projectId = '' } = useParams()
  return <ProjectEditPage key={projectId} />
}

/** 開單頁需要目前登入者，才能把「結果未確認」的暫存綁給同一個人。 */
function OpenSheetRoute({
  permissions,
  canApplyTemplates,
}: {
  permissions: string[]
  canApplyTemplates: boolean
}) {
  const { user } = useCurrentUser()
  return (
    <OpenSheetPage
      viewerPermissions={permissions}
      canApplyTemplates={canApplyTemplates}
      userId={user.id}
    />
  )
}

/** 一次開多張：同樣需要目前登入者，暫存的未確認送出才只給同一個人。 */
function OpenManyRoute({
  permissions,
  canApplyTemplates,
}: {
  permissions: string[]
  canApplyTemplates: boolean
}) {
  const { user } = useCurrentUser()
  return (
    <OpenManyPage
      viewerPermissions={permissions}
      canApplyTemplates={canApplyTemplates}
      userId={user.id}
    />
  )
}

function ProjectTemplatesRoute() {
  const { projectId = '' } = useParams()
  const { user } = useCurrentUser()
  const canManageTemplates = canManageTemplateLibrary(user)
  const canBrowseTemplateLibrary = canBrowseTemplates(user)
  const [membership, setMembership] = useState<{
    projectId: string
    isMember: boolean
  } | null>(null)

  useEffect(() => {
    if (user.is_admin) return
    let active = true
    listMyProjects()
      .then((projects) => {
        if (active) {
          setMembership({
            projectId,
            isMember: projects.some((project) => project.id === projectId),
          })
        }
      })
      .catch(() => {
        if (active) setMembership({ projectId, isMember: false })
      })
    return () => {
      active = false
    }
  }, [canManageTemplates, projectId, user.is_admin])

  const isProjectMember =
    membership?.projectId === projectId ? membership.isMember : null

  // ADM-R17、TPL-R23：兼具跨專案管理權的非成員範本管理員直接瀏覽獨立頁，
  // 不載入 workflow-summary；成員仍由 ProjectSectionPage 依 ADM-R25 分流。
  if (
    !canAccessRoute(user, ROUTES.projectInspectionTemplates) ||
    (!user.is_admin && !canBrowseTemplateLibrary)
  ) {
    return <Navigate replace to={landingPath(user)} />
  }

  if (!user.is_admin && isProjectMember !== true) {
    if (isProjectMember === null) {
      return <p role="status">正在確認專案權限…</p>
    }
    // TPL-R23：僅有範本管理權的非成員不得載入專案內容或套用頁；
    // 獨立頁只留給兼具跨專案管理權的範本管理者（Admin 走成員分支）。
    if (!canManageTemplates || user.management_rights?.all_projects !== true) {
      return <Navigate replace to={landingPath(user)} />
    }
    return (
      <AdminRouteSuspense>
        <ProjectTemplatesPage standalone viewerPermissions={[]} />
      </AdminRouteSuspense>
    )
  }

  return (
    <ProjectSectionPage section="checklists">
      {(viewerPermissions, canApplyTemplates) => (
        <AdminRouteSuspense>
          <ProjectTemplatesPage
            canApplyTemplates={canApplyTemplates}
            viewerPermissions={viewerPermissions}
          />
        </AdminRouteSuspense>
      )}
    </ProjectSectionPage>
  )
}

// 兩種管理外殼共用同一份專案路由，避免權限分流時路徑或守衛逐漸不一致。
// 專案與查核項目的路由參數先驗格式，見 RequireValidRouteIds。安全規則：
// 新的專案子路由必須放在這個 layout route 底下；放在外面就不受 id 守衛
// 保護，特製網址會直接打到別的 API 端點。
const PROJECT_ROUTES = (
  <Route element={<RequireValidRouteIds />}>
    <Route
      element={<IntakeQuantitiesPage />}
      path={nestedRoutePath(ROUTES.projectIntakeQuantities, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectHomePage />}
      path={nestedRoutePath(ROUTES.projectHome, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectEditRoute />}
      path={nestedRoutePath(ROUTES.projectEdit, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectSectionPage section="members" />}
      path={nestedRoutePath(ROUTES.projectMembers, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectSectionPage section="members" />}
      path={nestedRoutePath(ROUTES.projectMemberNew, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectSectionPage section="members" />}
      path={nestedRoutePath(ROUTES.projectMemberEdit, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="checklists">
          {(viewerPermissions, canApplyTemplates) => (
            <AdminRouteSuspense>
              <ChecklistsPage
                viewerPermissions={viewerPermissions}
                canApplyTemplates={canApplyTemplates}
              />
            </AdminRouteSuspense>
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectItems, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectBatchesPage />}
      path={nestedRoutePath(ROUTES.projectBatches, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectZonesPage />}
      path={nestedRoutePath(ROUTES.projectZones, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectZonesPage />}
      path={nestedRoutePath(ROUTES.projectZoneNew, ROUTES.adminShell)}
    />
    <Route
      element={<ProjectTemplatesRoute />}
      path={nestedRoutePath(
        ROUTES.projectInspectionTemplates,
        ROUTES.adminShell,
      )}
    />
    <Route
      element={<ProjectSectionPage section="sheets" />}
      path={nestedRoutePath(ROUTES.projectProgress, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="reports">
          {(permissions) => (
            <ReportWorkspace
              canGenerate={permissions.includes('report.generate')}
              canManage={permissions.includes('report.issue')}
              canReadHistory={permissions.includes('report.read_history')}
            />
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectReports, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="reports">
          {(permissions) => (
            <ReportNewPage
              canGenerate={permissions.includes('report.generate')}
            />
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectReportNew, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="reports">
          {(permissions) => (
            <ReportWorkspace
              canGenerate={permissions.includes('report.generate')}
              canManage={permissions.includes('report.issue')}
              canReadHistory={permissions.includes('report.read_history')}
            />
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectReport, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="reports">
          <AdminRouteSuspense>
            <ReportHistoryPage />
          </AdminRouteSuspense>
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectReportHistory, ROUTES.adminShell)}
    />
    {/* 靜態開單入口先於單頁識別字；寫入權限與專案狀態由頁面覆核。 */}
    <Route
      element={
        <ProjectSectionPage section="sheets">
          {(permissions, canApplyTemplates) => (
            <AdminRouteSuspense>
              <OpenSheetRoute
                permissions={permissions}
                canApplyTemplates={canApplyTemplates}
              />
            </AdminRouteSuspense>
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectSheetNew, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="sheets">
          {(permissions, canApplyTemplates) => (
            <AdminRouteSuspense>
              <OpenManyRoute
                permissions={permissions}
                canApplyTemplates={canApplyTemplates}
              />
            </AdminRouteSuspense>
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectSheetsMany, ROUTES.adminShell)}
    />
    <Route
      element={<SheetDetailSection />}
      path={nestedRoutePath(ROUTES.projectProgressTask, ROUTES.adminShell)}
    />
    <Route
      element={<SheetDetailSection />}
      path={nestedRoutePath(ROUTES.projectSheetPhotos, ROUTES.adminShell)}
    />
    <Route
      element={<SheetDetailSection />}
      path={nestedRoutePath(
        ROUTES.projectSheetDeficiencies,
        ROUTES.adminShell,
      )}
    />
    <Route
      element={<SheetDetailSection />}
      path={nestedRoutePath(ROUTES.projectSheetLog, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="checklists">
          {(viewerPermissions) => (
            <AdminRouteSuspense>
              <ChecklistEditorPage viewerPermissions={viewerPermissions} />
            </AdminRouteSuspense>
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectItemNew, ROUTES.adminShell)}
    />
    <Route
      element={
        <ProjectSectionPage section="checklists">
          {(viewerPermissions) => (
            <AdminRouteSuspense>
              <ChecklistEditorPage viewerPermissions={viewerPermissions} />
            </AdminRouteSuspense>
          )}
        </ProjectSectionPage>
      }
      path={nestedRoutePath(ROUTES.projectItemChange, ROUTES.adminShell)}
    />
  </Route>
)

const DASHBOARD_NAV_ITEM = {
  to: ROUTES.dashboardIndex.path,
  label: NAV_LABELS.overview,
}

export default function AdminPage() {
  const { user } = useCurrentUser()
  // 先於所有子頁記錄專案進入來源，專案頁外框才讀得到最新的值。
  useProjectOriginTracking()
  return (
    <WorkflowSummaryProvider key={user.id}>
      <AccountCreationProvider>
        <AdminPageContent />
      </AccountCreationProvider>
    </WorkflowSummaryProvider>
  )
}

/** ADM-R15、#499：結果出現時才掛載 blocker，避免攔截新增表單載入流程。 */
function TemporaryPasswordResult({
  children,
  onDone,
}: {
  children: ReactNode
  onDone: () => void
}) {
  const guard = useUnsavedNavigationGuard(
    true,
    '臨時密碼抄下了嗎？離開後就無法再查看。',
  )
  return (
    <>
      {guard.pending && (
        <ConfirmBox
          cancelLabel="留在此頁"
          confirmLabel="離開此頁"
          onCancel={guard.stay}
          onConfirm={guard.leave}
          title="臨時密碼抄下了嗎？"
        >
          <p>離開後就無法再次查看臨時密碼。</p>
          <p>忘了抄也沒關係，可以在人員頁按「重設臨時密碼」重新產生。</p>
        </ConfirmBox>
      )}
      <section
        aria-labelledby="temporary-password-heading"
        className="temporary-password-result notice-success"
        role="status"
      >
        {children}
        <button onClick={() => guard.allowNavigation(onDone)} type="button">
          已交給他，回到人員清單
        </button>
      </section>
    </>
  )
}

function AdminPageContent() {
  const { user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()
  const [temporaryPassword, setTemporaryPassword] = useState<{
    username: string
    password: string
    locationKey: string
    path: string
    source: 'created' | 'reset' | 'invitation'
    displayName?: string
  } | null>(null)
  const passwordRecipient =
    temporaryPassword?.displayName || temporaryPassword?.username
  const resultHeadingRef = useRef<HTMLHeadingElement>(null)
  const hasGlobalAccess = hasGlobalDashboardAccess(user)
  const dashboardAccess: DashboardAccessState = {
    kind: hasGlobalAccess ? 'allowed' : 'denied',
  }

  useEffect(() => {
    if (temporaryPassword) resultHeadingRef.current?.focus()
  }, [temporaryPassword])

  if (
    temporaryPassword &&
    (location.pathname !== temporaryPassword.path ||
      location.key !== temporaryPassword.locationKey)
  ) {
    setTemporaryPassword(null)
  }

  // 從別頁導來時可帶一則提示（例如變更密碼成功後）。
  const notice = (location.state as { notice?: unknown } | null)?.notice

  const isProjectSectionRoute =
    location.pathname !== ROUTES.projectNew.path &&
    PROJECT_PAGE_ROUTES.some((route) =>
      matchPath({ path: route.path, end: true }, location.pathname),
    )

  if (!user.is_admin) {
    return <MemberAdminShell dashboardAccess={dashboardAccess} user={user} />
  }

  return (
    <div className="app-shell">
      <AppHeader
        badge={
          isProjectSectionRoute ||
          location.pathname.toLowerCase().startsWith('/accounts') ? (
            <p className="topbar-badge">Admin</p>
          ) : (
            <h1 className="topbar-badge">Admin</h1>
          )
        }
        navItems={adminNavigationItems(user, dashboardAccess)}
        navLabel="管理功能"
        user={user}
      />
      <main>
        <TemplateTabs user={user} />
        {typeof notice === 'string' && <Notice>{notice}</Notice>}
        {temporaryPassword &&
        location.pathname === temporaryPassword.path &&
        location.key === temporaryPassword.locationKey ? (
          <TemporaryPasswordResult
            onDone={() => {
              setTemporaryPassword(null)
              navigate(ROUTES.adminPeople.path.replace('/:personId?', ''), {
                replace: true,
              })
            }}
          >
            <h1
              id="temporary-password-heading"
              ref={resultHeadingRef}
              tabIndex={-1}
            >
              {temporaryPassword.source === 'reset'
                ? `已重設${passwordRecipient}的臨時密碼`
                : temporaryPassword.source === 'invitation'
                  ? `已提供${passwordRecipient}的臨時密碼`
                  : `已新增人員：${passwordRecipient}`}
            </h1>
            <p>帳號：{temporaryPassword.username}</p>
            <p>
              {temporaryPassword.source !== 'reset'
                ? '他第一次登入必須先改成自己的密碼。' +
                  '離開此頁後就看不到這組密碼。'
                : '他舊的密碼和所有登入都已失效；' +
                  '他下次登入必須先改成自己的密碼。' +
                  '離開此頁後就看不到這組密碼。'}
            </p>
            <TemporaryPassword password={temporaryPassword.password} />
          </TemporaryPasswordResult>
        ) : (
          <Routes>
            <Route path={ROUTES.welcome.path} element={<WelcomePage />} />
            <Route
              index
              element={
                location.pathname === ROUTES.settings.path ? (
                  <ChangePasswordPage />
                ) : (
                  <Navigate
                    replace
                    state={location.state}
                    to={ROUTES.adminPeople.path.replace('/:personId?', '')}
                  />
                )
              }
            />
            <Route
              path={nestedRoutePath(ROUTES.adminAccountNew, ROUTES.adminShell)}
              element={<PeoplePage onTemporaryPassword={() => undefined} />}
            />
            <Route
              path={nestedRoutePath(ROUTES.adminPeople, ROUTES.adminShell)}
              element={
                <PeoplePage
                  onTemporaryPassword={(
                    username,
                    password,
                    source,
                    displayName,
                  ) =>
                    setTemporaryPassword({
                      username,
                      password,
                      locationKey: location.key,
                      path: location.pathname,
                      source: source ?? 'created',
                      displayName,
                    })
                  }
                />
              }
            />
            <Route
              path={nestedRoutePath(ROUTES.adminCompanies, ROUTES.adminShell)}
              element={<CompaniesPage />}
            />
            <Route
              path={nestedRoutePath(ROUTES.adminCompanyNew, ROUTES.adminShell)}
              element={<CompaniesPage />}
            />
            <Route element={<RequireValidRouteIds />}>
              <Route
                path={nestedRoutePath(
                  ROUTES.adminCompanyDetail,
                  ROUTES.adminShell,
                )}
                element={<CompaniesPage />}
              />
            </Route>
            <Route
              path={nestedRoutePath(ROUTES.adminProjects, ROUTES.adminShell)}
              element={
                <MyProjectsPage
                  canCreateProject={user.can_create_project}
                  isSystemAdmin
                />
              }
            />
            <Route
              element={<ProjectCreatePage />}
              path={nestedRoutePath(ROUTES.projectNew, ROUTES.adminShell)}
            />
            <Route
              path={nestedRoutePath(ROUTES.dashboard, ROUTES.adminShell)}
              element={<DashboardRoute access={dashboardAccess} user={user} />}
            />
            <Route
              path={nestedRoutePath(ROUTES.adminAuditLogs, ROUTES.adminShell)}
              element={
                <AdminRouteSuspense>
                  <AuditLogPage />
                </AdminRouteSuspense>
              }
            />
            <Route
              path={nestedRoutePath(
                ROUTES.projectListManage,
                ROUTES.adminShell,
              )}
              element={<ProjectsPage />}
            />
            {PROJECT_ROUTES}
            <Route
              path={nestedRoutePath(ROUTES.reportTemplates, ROUTES.adminShell)}
              element={
                <AdminRouteSuspense>
                  <ReportTemplatesPage canManage />
                </AdminRouteSuspense>
              }
            />
            <Route
              path={nestedRoutePath(
                ROUTES.reportTemplateDetail,
                ROUTES.adminShell,
              )}
              element={
                <AdminRouteSuspense>
                  <ReportTemplatesPage canManage />
                </AdminRouteSuspense>
              }
            />
            <Route
              path={nestedRoutePath(ROUTES.adminTemplates, ROUTES.adminShell)}
              element={
                <AdminRouteSuspense>
                  <TemplatesPage canManage />
                </AdminRouteSuspense>
              }
            />
            <Route
              path={nestedRoutePath(
                ROUTES.reviewSuggestions,
                ROUTES.adminShell,
              )}
              element={
                <AdminRouteSuspense>
                  <SuggestionRoutes mode="review" />
                </AdminRouteSuspense>
              }
            />
            <Route
              path={nestedRoutePath(ROUTES.mySuggestions, ROUTES.settings)}
              element={
                <AdminRouteSuspense>
                  <SuggestionRoutes mode="mine" />
                </AdminRouteSuspense>
              }
            />
            <Route path="*" element={<RouteNotFound />} />
          </Routes>
        )}
      </main>
    </div>
  )
}

// 非系統管理者的管理頁外殼（#480）：頂部導覽只列有權限的項目。
// 人員與公司管理依 people 管理權（P3 起沒有角色管理頁）。
function MemberAdminShell({
  dashboardAccess,
  user,
}: {
  dashboardAccess: DashboardAccessState
  user: CurrentUser
}) {
  const location = useLocation()
  // 從別頁導來時帶的提示（例如套用範本成功後）。
  const notice = (location.state as { notice?: unknown } | null)?.notice
  const indexTarget = landingPath(user)
  const canManageAccounts = canAccessRoute(user, ROUTES.adminIndex)
  const registeredRoute = routeForPath(location.pathname)
  const restrictedPage = Boolean(
    registeredRoute && !canAccessRoute(user, registeredRoute),
  )
  return (
    <div className="app-shell">
      <AppHeader
        navItems={memberNavigationItems(user, dashboardAccess)}
        navLabel="全站導覽"
        user={user}
      />
      <main>
        <TemplateTabs user={user} />
        {typeof notice === 'string' && <Notice>{notice}</Notice>}
        <Routes>
          <Route path={ROUTES.welcome.path} element={<WelcomePage />} />
          <Route
            index
            element={
              location.pathname === ROUTES.settings.path ? (
                <ChangePasswordPage />
              ) : (
                <Navigate replace state={location.state} to={indexTarget} />
              )
            }
          />
          <Route
            path={nestedRoutePath(ROUTES.adminProjects, ROUTES.adminShell)}
            element={
              // 專案查閱權限可進入唯讀清單，不改變現場帳號的首頁落點。
              canAccessRoute(user, ROUTES.adminProjects) ? (
                <MyProjectsPage canCreateProject={user.can_create_project} />
              ) : (
                <AccessDeniedPage />
              )
            }
          />
          <Route
            path={nestedRoutePath(ROUTES.adminAccountNew, ROUTES.adminShell)}
            element={<PeoplePage onTemporaryPassword={() => undefined} />}
          />
          <Route
            element={<ProjectCreatePage />}
            path={nestedRoutePath(ROUTES.projectNew, ROUTES.adminShell)}
          />
          {canManageAccounts && (
            <Route
              path={nestedRoutePath(ROUTES.adminPeople, ROUTES.adminShell)}
              element={<PeoplePage onTemporaryPassword={() => undefined} />}
            />
          )}
          {canManageAccounts && (
            <>
              <Route
                path={nestedRoutePath(
                  ROUTES.adminCompanies,
                  ROUTES.adminShell,
                )}
                element={<CompaniesPage />}
              />
              <Route
                path={nestedRoutePath(
                  ROUTES.adminCompanyNew,
                  ROUTES.adminShell,
                )}
                element={<CompaniesPage />}
              />
              <Route element={<RequireValidRouteIds />}>
                <Route
                  path={nestedRoutePath(
                    ROUTES.adminCompanyDetail,
                    ROUTES.adminShell,
                  )}
                  element={<CompaniesPage />}
                />
              </Route>
            </>
          )}
          <Route
            path={nestedRoutePath(ROUTES.dashboard, ROUTES.adminShell)}
            element={<DashboardRoute access={dashboardAccess} user={user} />}
          />
          <Route
            path={nestedRoutePath(ROUTES.projectListManage, ROUTES.adminShell)}
            element={
              canAccessRoute(user, ROUTES.projectListManage) ? (
                <ProjectsPage />
              ) : (
                <AccessDeniedPage />
              )
            }
          />
          {PROJECT_ROUTES}
          {canAccessRoute(user, ROUTES.reportTemplates) && (
            <Route
              path={nestedRoutePath(ROUTES.reportTemplates, ROUTES.adminShell)}
              element={
                <AdminRouteSuspense>
                  <ReportTemplatesPage
                    canManage={canManageTemplateLibrary(user)}
                  />
                </AdminRouteSuspense>
              }
            />
          )}
          {canAccessRoute(user, ROUTES.reportTemplateDetail) && (
            <Route
              path={nestedRoutePath(
                ROUTES.reportTemplateDetail,
                ROUTES.adminShell,
              )}
              element={
                <AdminRouteSuspense>
                  <ReportTemplatesPage
                    canManage={canManageTemplateLibrary(user)}
                  />
                </AdminRouteSuspense>
              }
            />
          )}
          {canAccessRoute(user, ROUTES.adminTemplates) && (
            <Route
              path={nestedRoutePath(ROUTES.adminTemplates, ROUTES.adminShell)}
              element={
                <AdminRouteSuspense>
                  <TemplatesPage canManage={canManageTemplateLibrary(user)} />
                </AdminRouteSuspense>
              }
            />
          )}
          {canAccessRoute(user, ROUTES.reviewSuggestions) && (
            <Route
              path={nestedRoutePath(
                ROUTES.reviewSuggestions,
                ROUTES.adminShell,
              )}
              element={
                <AdminRouteSuspense>
                  <SuggestionRoutes mode="review" />
                </AdminRouteSuspense>
              }
            />
          )}
          <Route
            path={nestedRoutePath(ROUTES.mySuggestions, ROUTES.settings)}
            element={
              <AdminRouteSuspense>
                <SuggestionRoutes mode="mine" />
              </AdminRouteSuspense>
            }
          />
          <Route
            path="*"
            element={
              // 使用者、公司、角色是管理者專用頁，其下任何路徑（例如
              // /accounts/users/abc）沿用無權限頁；其他不存在的網址一律
              // 顯示找不到（#493）。
              restrictedPage ? <AccessDeniedPage /> : <RouteNotFound />
            }
          />
        </Routes>
      </main>
    </div>
  )
}

function memberNavigationItems(
  user: CurrentUser,
  access: DashboardAccessState,
) {
  const items = memberNavItems(user)
  if (
    canAccessRoute(user, ROUTES.adminProjects) &&
    !items.some((item) => item.to === ROUTES.adminProjects.path)
  ) {
    items.unshift({
      to: ROUTES.adminProjects.path,
      label: NAV_LABELS.projects,
    })
  }
  if (
    access.kind === 'allowed' &&
    !items.some((item) => item.to === DASHBOARD_NAV_ITEM.to)
  ) {
    items.push(DASHBOARD_NAV_ITEM)
  }
  return items
}

function adminNavigationItems(
  user: CurrentUser,
  access: DashboardAccessState,
) {
  const items = memberNavItems(user)
  if (canAccessRoute(user, ROUTES.adminProjects)) {
    if (!items.some((item) => item.to === ROUTES.adminProjects.path)) {
      items.push({ to: ROUTES.adminProjects.path, label: NAV_LABELS.projects })
    }
  }
  if (
    (user.is_admin || access.kind === 'allowed') &&
    !items.some((item) => item.to === DASHBOARD_NAV_ITEM.to)
  ) {
    items.push(DASHBOARD_NAV_ITEM)
  }
  return items
}

function DashboardRoute({
  access,
  user,
}: {
  access: DashboardAccessState
  user: CurrentUser
}) {
  if (access.kind === 'denied') {
    return <AccessDeniedPage />
  }
  return (
    <AdminRouteSuspense>
      <Routes>
        <Route element={<DashboardPage user={user} />} index />
        <Route
          element={
            hasGlobalDashboardAccess(user) ? (
              <DashboardTaskPage />
            ) : (
              <DashboardTaskDenied />
            )
          }
          path={nestedRoutePath(ROUTES.dashboardTasks, ROUTES.dashboard)}
        />
        <Route
          element={
            hasGlobalDashboardAccess(user) ? (
              <DashboardTaskPage />
            ) : (
              <DashboardTaskDenied />
            )
          }
          path={nestedRoutePath(ROUTES.dashboardTask, ROUTES.dashboard)}
        />
        <Route path="*" element={<RouteNotFound />} />
      </Routes>
    </AdminRouteSuspense>
  )
}

function DashboardTaskDenied() {
  return <AccessDeniedPage />
}
