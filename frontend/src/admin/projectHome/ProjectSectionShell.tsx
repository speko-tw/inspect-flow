import {
  ProjectLifecycleBadge,
  ProjectReadonlyNotice,
  type ProjectLifecycleState,
} from '../../projects/lifecycle'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useLocation } from 'react-router'

import { ROUTES } from '../../routes'
import { PAGE_TITLES } from '../../terms'

import './ProjectSectionShell.css'

const SECTIONS = [
  { id: 'home', label: PAGE_TITLES.projectHome, route: ROUTES.projectHome },
  {
    id: 'progress',
    label: PAGE_TITLES.projectProgress,
    route: ROUTES.projectProgress,
  },
  {
    id: 'reports',
    label: PAGE_TITLES.projectReports,
    route: ROUTES.projectReports,
  },
  {
    id: 'planning',
    label: PAGE_TITLES.projectPlanning,
    route: ROUTES.projectPlanning,
  },
  {
    id: 'inspection-items',
    label: PAGE_TITLES.projectItems,
    route: ROUTES.projectItems,
  },
  {
    id: 'members',
    label: PAGE_TITLES.projectMembers,
    route: ROUTES.projectMembers,
  },
]

const SECTION_PERMISSIONS: Record<ProjectSection, string[]> = {
  home: [],
  // ADM-R17：所有專案成員都能讀取名冊，管理操作由頁面另行控管。
  members: [],
  // 列表允許專案成員讀取；修改與套用範本仍由各自權限把關。
  'inspection-items': [],
  // 導覽只認 project_zone.read，是 GET /projects/{id}/zones 讀取權限的子集，
  // 所以導覽可見的人一定讀得到列表。inspection_plan.read 只為了顯示計畫用
  // 的分區名稱，不單獨開出分區區段；只有 manage 沒有 read 者不顯示入口
  // （ADM-R17；維持既有 API 契約）。
  zones: ['project_zone.read'],
  planning: ['inspection_plan.read'],
  progress: ['inspection_task.read'],
  reports: ['inspection_result.read'],
}

/** 依 ADM-R17 限定專案首頁與正式區段的路由識別字。 */
export type ProjectSection = (typeof SECTIONS)[number]['id'] | 'zones'

const LifecycleChangeContext = createContext<
  (state: ProjectLifecycleState) => void
>(() => {})

/** DOM-R94：後端明確回報生命週期變動時，同步外殼與目前子頁的唯讀狀態。 */
export function useProjectLifecycleChange() {
  return useContext(LifecycleChangeContext)
}

const ProjectCodeContext = createContext<string | null>(null)
/** 區段殼載入的專案狀態；測試可直接提供，不必掛完整外殼。 */
export const ProjectLifecycleContext =
  createContext<ProjectLifecycleState>('ACTIVE')

/** 子頁共用外殼狀態，不因 Admin 的角色例外重新打開寫入入口。 */
export function useProjectLifecycleState(): ProjectLifecycleState {
  return useContext(ProjectLifecycleContext)
}

/** 讓專案區段沿用外殼已載入的代號，不追加權限或 API 讀取。 */
export function useProjectCode(): string | null {
  return useContext(ProjectCodeContext)
}

/**
 * 依 ADM-R17 篩選專案區段入口並提供共用頁面外殼。
 * 無對應讀取權限的入口不顯示；實際存取仍由區段 API 驗證。
 */
export default function ProjectSectionShell({
  project,
  projectId,
  activeSection,
  viewerPermissions,
  backTo,
  backLabel,
  backState,
  readonlyAction,
  children,
}: {
  project: {
    project_code: string
    name: string
    lifecycle_state?: ProjectLifecycleState
  } | null
  projectId: string
  activeSection: ProjectSection
  viewerPermissions: string[]
  backTo?: string
  backLabel?: string
  backState?: unknown
  /** 結案／封存說明條內的恢復捷徑，只有首頁且有管理權者提供。 */
  readonlyAction?: ReactNode
  children: ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [observedLifecycle, setObservedLifecycle] = useState<{
    projectId: string
    state: ProjectLifecycleState
  } | null>(null)
  const lifecycle =
    observedLifecycle?.projectId === projectId
      ? observedLifecycle.state
      : (project?.lifecycle_state ?? 'ACTIVE')
  const location = useLocation()
  const [menuRoute, setMenuRoute] = useState(location.key)
  if (menuRoute !== location.key) {
    // 在新區段提交前收合，避免先畫出舊抽屜再由 effect 觸發第二次渲染。
    setMenuRoute(location.key)
    setMenuOpen(false)
  }
  const triggerRef = useRef<HTMLButtonElement>(null)
  const navigationRef = useRef<HTMLDivElement>(null)
  const [mobile, setMobile] = useState(
    () =>
      window.matchMedia?.('(max-width: 40rem)').matches ??
      window.innerWidth <= 640,
  )
  const routeState = location.state as {
    highlightedItemIds?: unknown
    highlightSource?: unknown
    returnTo?: unknown
    projectListReturnTo?: unknown
    returnQuery?: unknown
  } | null
  const sectionBackTo =
    routeState?.projectListReturnTo === ROUTES.projectListManage.path ||
    routeState?.returnTo === ROUTES.projectListManage.path
      ? ROUTES.projectListManage.path
      : ROUTES.adminProjects.path
  const sectionBackLabel =
    sectionBackTo === ROUTES.projectListManage.path ? '專案管理' : '我的專案'
  const sectionReturnState =
    sectionBackTo === ROUTES.projectListManage.path
      ? {
          returnTo: ROUTES.projectListManage.path,
          ...(typeof routeState?.returnQuery === 'string'
            ? { returnQuery: routeState.returnQuery }
            : {}),
        }
      : undefined
  const sectionBackState =
    sectionBackTo === ROUTES.projectListManage.path &&
    typeof routeState?.returnQuery === 'string'
      ? { projectQuery: routeState.returnQuery }
      : undefined
  const highlightedItemIds = Array.isArray(routeState?.highlightedItemIds)
    ? routeState.highlightedItemIds.filter(
        (id): id is string => typeof id === 'string',
      )
    : []
  const currentSection =
    SECTIONS.find(
      (section) =>
        section.id === activeSection ||
        (activeSection === 'zones' && section.id === 'inspection-items'),
    ) ?? SECTIONS[0]

  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 40rem)')
    function updateViewport() {
      const narrow = media?.matches ?? window.innerWidth <= 640
      setMobile(narrow)
      if (!narrow) setMenuOpen(false)
      else if (navigationRef.current?.contains(document.activeElement))
        // 轉回手機會收起導覽，焦點不能留在即將 hidden 的連結。
        triggerRef.current?.focus({ preventScroll: true })
    }
    media?.addEventListener('change', updateViewport)
    window.addEventListener('resize', updateViewport)
    return () => {
      media?.removeEventListener('change', updateViewport)
      window.removeEventListener('resize', updateViewport)
    }
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    // 抽屜是文流內的 disclosure；開啟後直接到目前頁，不困住 Tab。
    const nav = navigationRef.current
    const selected = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    ;(selected ?? nav?.querySelector<HTMLElement>('a'))?.focus()
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      setMenuOpen(false)
      triggerRef.current?.focus()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [menuOpen])

  const navigation = (
    <nav aria-label="專案區段" className="project-section-nav">
      {SECTIONS.filter(
        (section) =>
          SECTION_PERMISSIONS[section.id].length === 0 ||
          SECTION_PERMISSIONS[section.id].some((permission) =>
            viewerPermissions.includes(permission),
          ),
      ).map((section) => (
        <Link
          aria-current={
            activeSection === section.id ||
            (activeSection === 'zones' && section.id === 'inspection-items')
              ? 'page'
              : undefined
          }
          key={section.id}
          onClick={() => setMenuOpen(false)}
          state={
            section.id === 'inspection-items' && highlightedItemIds.length > 0
              ? {
                  ...(sectionReturnState ?? {}),
                  highlightedItemIds,
                  // 標亮文字依來源（剛新增／剛套用），切分頁後不能掉。
                  ...(routeState?.highlightSource === 'created'
                    ? { highlightSource: 'created' }
                    : {}),
                }
              : routeState?.returnTo === ROUTES.projectListManage.path
                ? sectionReturnState
                : undefined
          }
          to={section.route.path.replace(':projectId', projectId)}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  )

  return (
    <ProjectLifecycleContext.Provider value={lifecycle}>
      <ProjectCodeContext.Provider value={project?.project_code ?? null}>
        <div className="project-home-layout">
          <header className="project-home-header">
            <nav aria-label="麵包屑" className="project-breadcrumbs">
              <ol>
                <li>
                  <Link
                    state={backState ?? sectionBackState}
                    to={backTo ?? sectionBackTo}
                  >
                    {backLabel?.replace(/^返回/, '') ?? sectionBackLabel}
                  </Link>
                </li>
                <li>
                  {activeSection === 'home' ? (
                    <span aria-current="page">
                      {project?.project_code ?? '專案'}
                    </span>
                  ) : (
                    <Link
                      to={ROUTES.projectHome.path.replace(
                        ':projectId',
                        projectId,
                      )}
                    >
                      {project?.project_code ?? '專案'}
                    </Link>
                  )}
                </li>
                {activeSection !== 'home' && (
                  <li>
                    <span aria-current="page">{currentSection.label}</span>
                  </li>
                )}
              </ol>
            </nav>
            {/* 標題與狀態徽章同列，放不下才整個徽章換行並靠左。 */}
            <div className="project-home-title-row">
              <h1>
                {project ? (
                  <>
                    <span className="project-title-code">
                      {`${project.project_code}｜`}
                    </span>
                    <span className="project-title-name">{project.name}</span>
                  </>
                ) : (
                  '專案'
                )}
              </h1>
              {project && <ProjectLifecycleBadge state={lifecycle} />}
            </div>
            <ProjectReadonlyNotice
              action={readonlyAction}
              autoReveal={false}
              state={lifecycle}
            />
          </header>
          <button
            aria-expanded={menuOpen}
            aria-controls="project-mobile-sections"
            aria-label={`切換專案頁面，目前在${currentSection.label}`}
            className="project-section-menu-button"
            ref={triggerRef}
            onClick={() => setMenuOpen((open) => !open)}
            type="button"
          >
            {currentSection.label} {menuOpen ? '▴' : '▾'}
          </button>
          <div
            className="project-section-tabs"
            hidden={mobile && !menuOpen}
            id="project-mobile-sections"
            ref={navigationRef}
          >
            {navigation}
          </div>
          <div className="project-home-body">
            <div className="project-section-content">
              <LifecycleChangeContext.Provider
                value={(state) => setObservedLifecycle({ projectId, state })}
              >
                {children}
              </LifecycleChangeContext.Provider>
            </div>
          </div>
        </div>
      </ProjectCodeContext.Provider>
    </ProjectLifecycleContext.Provider>
  )
}
